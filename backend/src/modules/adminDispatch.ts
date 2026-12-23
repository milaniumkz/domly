import {assertSpecialDateAvailable} from './bookingValidation';
import {recordAdminScheduleOverride} from './adminScheduleOverride';
import {validatePackagePeriod,refreshPackageUsage} from './packageUsage';
import {ApiError} from '../common/api';
import {Database} from '../infrastructure/db/Database';
import {NotificationService} from './domainServices';
import {workWeekDates,workingScheduleWeeks} from './workingSchedule';

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function dispatchInput(input:any={}){
 const date=String(input.date??''),time=String(input.time??'');
 if(!/^20\d\d-\d\d-\d\d$/.test(date)||!Number.isFinite(Date.parse(date+'T00:00:00Z'))||new Date(date+'T00:00:00Z').toISOString().slice(0,10)!==date||!/^([01]\d|2[0-3]):(00|30)$/.test(time))throw new ApiError(400,'invalid_dispatch_time','Выберите дату и время с шагом 30 минут.');
 const reason=String(input.reason??'').trim();
 if(reason.length>2000)throw new ApiError(400,'invalid_reason','Причина не должна превышать 2000 символов.');
 return {date,time,reason};
}
function confirmWarnings(warnings:string[],input:any){
 if(warnings.length&&(input.override!==true||String(input.reason??'').trim().length<5))throw new ApiError(409,'dispatch_warning','Требуется подтверждение исключения и причина (не менее 5 символов): '+warnings.join(' '));
}
/** Both preview and save revalidate under the same booking lock. No client bypass flags. */
export async function dispatchOrder(db:Database,notifications:NotificationService,actor:string,id:string,input:any){
 if(!uuid.test(id))throw new ApiError(400,'invalid_order','Выберите заказ.');
 const {date,time,reason}=dispatchInput(input);
 return db.atomic(async()=>{
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended('domly:booking-create-reschedule',0))");
  await db.query('SELECT id FROM customer_packages WHERE id=(SELECT customer_package_id FROM service_orders WHERE id=$1) FOR UPDATE',[id]);
  const o=(await db.query("SELECT *,scheduled_date::text AS day FROM service_orders WHERE id=$1 FOR UPDATE",[id])).rows[0];
  if(!o)throw new ApiError(404,'not_found','Заказ не найден.');
  if(o.manual_dispatch && date!==o.day)assertSpecialDateAvailable(date);
  if(!['assigned','pending_assignment','waiting_cleaner','confirmed'].includes(o.status))throw new ApiError(409,'invalid_transition','Перенос доступен только для оплаченной, ещё не начатой уборки.');
  if(Date.parse(date+'T'+time+':00+05:00')<=Date.now())throw new ApiError(409,'past_booking','Нельзя перенести уборку в прошлое.');
  if(input.expectedUpdatedAt&&new Date(input.expectedUpdatedAt).getTime()!==new Date(o.updated_at).getTime())throw new ApiError(409,'order_changed','Заказ изменился. Обновите календарь.');
  const members=(await db.query('SELECT * FROM order_team_members WHERE order_id=$1 ORDER BY slot_number FOR UPDATE',[id])).rows;
  if(members.some(m=>['in_progress','completed'].includes(m.status)))throw new ApiError(409,'order_started','Участник команды уже начал уборку.');
  if(members.some(m=>m.status!=='accepted'||!m.cleaner_id))throw new ApiError(409,'team_incomplete','Сначала назначьте и подтвердите всю команду в разделе заказов.');
  const from=String(input.fromCleanerId??o.cleaner_id??''),to=String(input.toCleanerId??from);
  if(!uuid.test(to)||!uuid.test(from))throw new ApiError(400,'invalid_cleaner','Сначала назначьте исполнителя в разделе заказов.');
  if(members.length?!members.some(m=>m.cleaner_id===from&&m.status==='accepted'):from!==o.cleaner_id)throw new ApiError(409,'assignment_changed','Назначение изменилось. Обновите календарь.');
  if(from!==to&&members.some(m=>m.cleaner_id===to))throw new ApiError(409,'already_in_team','Уборщица уже в команде.');
  const crew=members.length?members.filter(m=>m.cleaner_id).map(m=>({id:m.cleaner_id===from?to:m.cleaner_id,area:Number(m.allocated_area)})):[{id:to,area:Number(o.area)}];
  const duration=Number(o.estimated_duration_minutes)||((Date.parse('2000-01-01T'+o.end_time+'Z')-Date.parse('2000-01-01T'+o.start_time+'Z'))/60000+1440)%1440;
  if(!(duration>0))throw new ApiError(409,'unknown_duration','Сначала проверьте длительность уборки.');
  const end=new Date(Date.parse(date+'T'+time+':00Z')+duration*60000).toISOString().slice(11,16);
  const warnings:string[]=[];
  for(const c of crew){
   const u=(await db.query("SELECT u.id,u.full_name FROM app_users u JOIN cleaner_profiles p ON p.user_id=u.id WHERE u.id=$1 AND u.role='cleaner' AND u.status='approved' AND u.deleted_at IS NULL AND NOT u.store_review_only AND p.verification_status='approved' FOR UPDATE OF u",[c.id])).rows[0];
   if(!u)throw new ApiError(409,'cleaner_inactive','Исполнитель не активен или не прошёл проверку.');
   const overlap=(await db.query(`SELECT id FROM cleaner_order_workloads WHERE cleaner_id=$1 AND id<>$2 AND status NOT IN ('cancelled','draft')
    AND scheduled_date+start_time<cleaning_end_at($3::date,$4::time,$5::time,$6::int)
    AND cleaning_end_at(scheduled_date,start_time,end_time,estimated_duration_minutes)>$3::date+$4::time LIMIT 1`,[c.id,id,date,time,end,duration])).rows[0];
   if(overlap)warnings.push(`${u.full_name??'Уборщица'}: время пересекается с другим заказом.`);
   const check=(await db.query(`SELECT
    EXISTS(SELECT 1 FROM cleaner_working_days wd JOIN cleaner_work_schedule_requests r ON r.id=wd.request_id AND r.status='approved'
      WHERE wd.cleaner_id=$1 AND wd.work_date=$2::date AND wd.start_time<=$3::time AND wd.end_time>=$3::time
      AND cleaning_end_at($2::date,$3::time,$4::time,$5::int)<=$2::date+wd.end_time+INTERVAL '2 hours') AS shift,
    domly_cleaner_gap_allowed($1,$2,$3,$4,$5,$7) AS gap,
    $6::numeric+COALESCE((SELECT SUM(area) FROM cleaner_order_workloads WHERE cleaner_id=$1 AND scheduled_date=$2 AND id<>$7 AND status NOT IN ('cancelled','draft')),0) AS area`,[c.id,date,time,end,duration,c.area,id])).rows[0];
   const name=u.full_name??'Уборщица';
   if(!check.shift)warnings.push(`${name}: заказ выходит за график или смена не утверждена.`);
   if(!check.gap)warnings.push(`${name}: между заказами меньше 90 минут на дорогу.`);
   if(Number(check.area)>230)warnings.push(`${name}: площадь за день ${check.area} м² превышает 230 м².`);
  }
  if(time<'10:00')warnings.push('Начало раньше 10:00.');
  if(o.customer_package_id){
   const p=(await db.query('SELECT *,freeze_until::text AS freeze_until FROM customer_packages WHERE id=$1',[o.customer_package_id])).rows[0];
   if(p?.status==='frozen'||p?.freeze_until&&String(p.freeze_until).slice(0,10)>date)throw new ApiError(409,'package_frozen','Пакет заморожен.');
  }
  if(input.preview===true)return {warnings,date,time,endTime:end,durationMinutes:duration,revision:o.updated_at};
  confirmWarnings(warnings,input);
  if(o.customer_package_id)await validatePackagePeriod(db,o.customer_package_id,date,time,id);
  if(members.length){
   await db.query('UPDATE order_team_members SET cleaner_id=$3,updated_at=NOW() WHERE order_id=$1 AND cleaner_id=$2',[id,from,to]);
   await db.query('UPDATE service_orders SET cleaner_id=(SELECT cleaner_id FROM order_team_members WHERE order_id=$1 AND slot_number=0) WHERE id=$1',[id]);
  }else await db.query('UPDATE service_orders SET cleaner_id=$2 WHERE id=$1',[id,to]);
  const saved=(await db.query('UPDATE service_orders SET scheduled_date=$2,start_time=$3,end_time=$4,usage_period_id=NULL,updated_at=NOW() WHERE id=$1 RETURNING *',[id,date,time,end])).rows[0];
  if(input.override===true&&warnings.length){
   for(const member of crew)await recordAdminScheduleOverride(db,id,member.id,actor,reason);
  }
  if(o.customer_package_id)await refreshPackageUsage(db,o.customer_package_id);
  await db.query("UPDATE order_offers SET status='expired' WHERE order_id=$1 AND status='offered'",[id]);
  if(from!==to){
   await db.query('DELETE FROM chat_participants cp USING chats c WHERE cp.chat_id=c.id AND c.order_id=$1 AND cp.user_id=$2',[id,from]);
   await db.query('INSERT INTO chat_participants(chat_id,user_id) SELECT id,$2 FROM chats WHERE order_id=$1 ON CONFLICT DO NOTHING',[id,to]);
  }
  const payload={fromCleanerId:from,toCleanerId:to,previousDate:o.day,previousTime:o.start_time,date,time,warnings,reason};
  await db.query("INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,payload) VALUES($1,'order.dispatch_changed','order',$2,$3::jsonb)",[actor,id,JSON.stringify(payload)]);
  await db.query("INSERT INTO order_status_history(order_id,old_status,new_status,actor_id,comment) VALUES($1,$2,$2,$3,$4)",[id,o.status,actor,`Перенос администратором: ${date} ${time}. ${reason}`]);
  for(const userId of new Set([o.customer_id,from,...crew.map(c=>c.id)]))await notifications.create({userId,titleRu:'Изменение уборки',bodyRu: userId===from && from!==to ? `Заказ №${o.numeric_id} передан другому исполнителю. Вам больше не нужно на него выезжать.` : `Администратор изменил заказ №${o.numeric_id}. Новые дата и время: ${date}, ${time}–${end}. Проверьте детали заказа.`,targetType:'order',targetId:id});
  return {order:saved,warnings};
 });
}

export async function dispatchShift(db:Database,notifications:NotificationService,actor:string,cleaner:string,input:any){
 if(!uuid.test(cleaner)||typeof input.working!=='boolean')throw new ApiError(400,'invalid_shift','Выберите уборщицу и режим работы.');
 const {date,reason}=dispatchInput({...input,time:input.startTime??'10:00'});
 const start=String(input.startTime??'10:00'),end=String(input.endTime??'18:00');
 if(input.working&&(!/^([01]\d|2[0-3]):(00|30)$/.test(end)||end<=start))throw new ApiError(400,'invalid_shift_time','Проверьте начало и конец смены.');
 if(date<workingScheduleWeeks().today)throw new ApiError(400,'past_shift','Прошедшие смены изменять нельзя.');
 return db.atomic(async()=>{
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended('domly:booking-create-reschedule',0))");
  const user=(await db.query("SELECT id FROM app_users WHERE id=$1 AND role='cleaner' AND deleted_at IS NULL AND NOT store_review_only FOR UPDATE",[cleaner])).rows[0];
  if(!user)throw new ApiError(404,'not_found','Уборщица не найдена.');
  const conflicts=(await db.query(`SELECT id FROM cleaner_order_workloads WHERE cleaner_id=$1 AND scheduled_date=$2 AND status NOT IN ('cancelled','draft','completed')
    AND ($3::boolean=FALSE OR start_time<$4::time OR start_time>$5::time OR cleaning_end_at(scheduled_date,start_time,end_time,estimated_duration_minutes)>scheduled_date+$5::time+INTERVAL '2 hours')`,[cleaner,date,input.working,start,end])).rows;
  const warnings=conflicts.length?['На эту дату есть заказы вне новой смены. Заказы сохранятся; перенесите их отдельно.']:[];
  const revision=(await db.query("SELECT COALESCE(string_agg(id::text||status,',' ORDER BY id),'') AS revision FROM cleaner_work_schedule_requests WHERE cleaner_id=$1 AND week_start=date_trunc('week',$2::date)::date",[cleaner,date])).rows[0].revision;
  if(input.preview===true)return {warnings,revision};
  if(input.expectedRevision!==revision)throw new ApiError(409,'schedule_changed','График изменился. Закройте окно и откройте смену заново.');
  confirmWarnings(warnings,input);
  const d=new Date(date+'T00:00:00Z');d.setUTCDate(d.getUTCDate()-(d.getUTCDay()+6)%7);const week=d.toISOString().slice(0,10);
  const old=(await db.query("SELECT * FROM cleaner_work_schedule_requests WHERE cleaner_id=$1 AND week_start=$2 AND status='approved' ORDER BY created_at DESC LIMIT 1",[cleaner,week])).rows[0];
  const shifts=(await db.query('SELECT work_date::text AS date,start_time::text,end_time::text FROM cleaner_working_days WHERE cleaner_id=$1 AND work_date BETWEEN $2::date AND $2::date+6',[cleaner,week])).rows;
  const days=workWeekDates(week).map(day=>{if(day===date)return {date:day,working:input.working,startTime:start,endTime:end};const s=shifts.find(s=>s.date===day);return {date:day,working:!!s,...(s?{startTime:s.start_time.slice(0,5),endTime:s.end_time.slice(0,5)}:{})};});
  await db.query("UPDATE cleaner_work_schedule_requests SET status='superseded' WHERE cleaner_id=$1 AND week_start=$2 AND status IN ('approved','pending')",[cleaner,week]);
  const request=(await db.query("INSERT INTO cleaner_work_schedule_requests(cleaner_id,week_start,days,status,reviewed_by,reviewed_at,review_comment) VALUES($1,$2,$3::jsonb,'approved',$4,NOW(),$5) RETURNING id",[cleaner,week,JSON.stringify(days),actor,reason])).rows[0];
  await db.query('DELETE FROM cleaner_working_days WHERE cleaner_id=$1 AND work_date BETWEEN $2::date AND $2::date+6',[cleaner,week]);
  for(const day of days)if(day.working)await db.query('INSERT INTO cleaner_working_days(cleaner_id,work_date,start_time,end_time,request_id) VALUES($1,$2,$3,$4,$5)',[cleaner,day.date,day.startTime,day.endTime,request.id]);
  await db.query("INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,payload) VALUES($1,'work_schedule.admin_edited','work_schedule',$2,$3::jsonb)",[actor,request.id,JSON.stringify({date,cleaner,previousRequestId:old?.id,days,warnings,reason})]);
  await notifications.create({userId:cleaner,titleRu:'График изменён администратором',bodyRu:`${date}: ${input.working?`${start}–${end}`:'выходной'}. Проверьте график и заказы.`,targetType:'work_schedule',targetId:request.id});
  return {changed:true,warnings};
 });
}

/** Atomic seven-day editor used by the approved reference UI. */
export async function dispatchWeek(db:Database,notifications:NotificationService,actor:string,cleaner:string,input:any){
 if(!uuid.test(cleaner)||!Array.isArray(input.days)||input.days.length!==7)throw new ApiError(400,'invalid_shift','Укажите семь дней недели.');
 const seen=new Set<string>(),today=workingScheduleWeeks().today;
 const submitted=input.days.map((d:any)=>{
  if(typeof d.working!=='boolean')throw new ApiError(400,'invalid_shift','Укажите рабочий день или выходной.');
  const {date}=dispatchInput({date:d.date,time:d.startTime??'10:00'});
  if(seen.has(date))throw new ApiError(400,'invalid_shift','Даты не должны повторяться.');seen.add(date);
  const start=String(d.startTime??'10:00'),end=String(d.endTime??'18:00');
  if(d.working&&(!/^([01]\d|2[0-3]):(00|30)$/.test(end)||end<=start))throw new ApiError(400,'invalid_shift_time','Проверьте начало и конец смены.');
  return {date,working:d.working,startTime:start,endTime:end};
 }).sort((a:any,b:any)=>a.date.localeCompare(b.date));
 const week=submitted[0].date,expected=workWeekDates(week);
 if(new Date(week+'T12:00:00Z').getUTCDay()!==1||submitted.some((d:any,i:number)=>d.date!==expected[i]))throw new ApiError(400,'invalid_work_week','Выберите одну неделю с понедельника по воскресенье.');
 if(expected[6]<today)throw new ApiError(400,'past_shift','Прошедшие недели изменять нельзя.');
 const reason=String(input.reason??'').trim();if(reason.length>2000)throw new ApiError(400,'invalid_reason','Причина слишком длинная.');
 return db.atomic(async()=>{
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended('domly:booking-create-reschedule',0))");
  const user=(await db.query("SELECT id FROM app_users WHERE id=$1 AND role='cleaner' AND deleted_at IS NULL AND NOT store_review_only FOR UPDATE",[cleaner])).rows[0];
  if(!user)throw new ApiError(404,'not_found','Уборщица не найдена.');
  const previous=(await db.query('SELECT work_date::text AS date,start_time::text,end_time::text FROM cleaner_working_days WHERE cleaner_id=$1 AND work_date BETWEEN $2::date AND $2::date+6',[cleaner,week])).rows;
  const days=submitted.map((d:any)=>{if(d.date>=today)return d;const old=previous.find(r=>r.date===d.date);return {date:d.date,working:!!old,...(old?{startTime:old.start_time.slice(0,5),endTime:old.end_time.slice(0,5)}:{})};});
  const warnings:string[]=[];
  for(const d of days.filter((d:any)=>d.date>=today)){
   const conflict=(await db.query(`SELECT count(*)::int AS n FROM cleaner_order_workloads WHERE cleaner_id=$1 AND scheduled_date=$2 AND status NOT IN ('cancelled','draft','completed')
    AND ($3::boolean=FALSE OR start_time<$4::time OR start_time>$5::time OR cleaning_end_at(scheduled_date,start_time,end_time,estimated_duration_minutes)>scheduled_date+$5::time+INTERVAL '2 hours')`,[cleaner,d.date,d.working,d.startTime??'10:00',d.endTime??'18:00'])).rows[0];
   if(conflict.n)warnings.push(`${d.date}: ${conflict.n} назначений вне новой смены. Заказы сохранятся; перенесите их отдельно.`);
  }
  const revision=(await db.query("SELECT COALESCE(string_agg(id::text||status,',' ORDER BY id),'') AS revision FROM cleaner_work_schedule_requests WHERE cleaner_id=$1 AND week_start=$2",[cleaner,week])).rows[0].revision;
  if(input.preview===true)return {warnings,revision};
  if(input.expectedRevision!==revision)throw new ApiError(409,'schedule_changed','График изменился. Откройте редактор заново.');
  confirmWarnings(warnings,input);
  await db.query("UPDATE cleaner_work_schedule_requests SET status='superseded' WHERE cleaner_id=$1 AND week_start=$2 AND status IN ('approved','pending')",[cleaner,week]);
  const request=(await db.query("INSERT INTO cleaner_work_schedule_requests(cleaner_id,week_start,days,status,reviewed_by,reviewed_at,review_comment) VALUES($1,$2,$3::jsonb,'approved',$4,NOW(),$5) RETURNING id",[cleaner,week,JSON.stringify(days),actor,reason])).rows[0];
  await db.query('DELETE FROM cleaner_working_days WHERE cleaner_id=$1 AND work_date BETWEEN $2::date AND $2::date+6',[cleaner,week]);
  for(const d of days)if(d.working)await db.query('INSERT INTO cleaner_working_days(cleaner_id,work_date,start_time,end_time,request_id) VALUES($1,$2,$3,$4,$5)',[cleaner,d.date,d.startTime,d.endTime,request.id]);
  await db.query("UPDATE order_offers f SET expires_at=NOW() FROM service_orders o WHERE o.id=f.order_id AND f.cleaner_id=$1 AND f.status='offered' AND o.scheduled_date BETWEEN $2::date AND $2::date+6",[cleaner,week]);
  await db.query("INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,payload) VALUES($1,'work_schedule.admin_week_edited','work_schedule',$2,$3::jsonb)",[actor,request.id,JSON.stringify({cleaner,week,days,warnings,reason})]);
  await notifications.create({userId:cleaner,titleRu:'График изменён администратором',bodyRu:`Изменён график на неделю с ${week}. Проверьте новые смены и заказы.`,targetType:'work_schedule',targetId:request.id});
  return {changed:true,warnings};
 });
}

export async function reviewDispatchSchedule(db:Database,notifications:NotificationService,actor:string,id:string,input:any){
 if(!uuid.test(id))throw new ApiError(400,'invalid_request','Выберите заявку.');
 return db.atomic(async()=>{
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended('domly:booking-create-reschedule',0))");
  const owner=(await db.query('SELECT r.cleaner_id FROM cleaner_work_schedule_requests r JOIN app_users u ON u.id=r.cleaner_id WHERE r.id=$1 AND NOT u.store_review_only',[id])).rows[0];
  if(!owner)throw new ApiError(404,'not_found','Заявка не найдена.');
  await db.query('SELECT id FROM app_users WHERE id=$1 FOR UPDATE',[owner.cleaner_id]);
  const request=(await db.query('SELECT *,week_start::text AS week FROM cleaner_work_schedule_requests WHERE id=$1 FOR UPDATE',[id])).rows[0];
  if(request.status!=='pending')throw new ApiError(409,'schedule_changed','Заявка уже рассмотрена или заменена.');
  if(addWeekEnd(request.week)<workingScheduleWeeks().today)throw new ApiError(409,'schedule_expired','Эта неделя уже закончилась.');
  const warnings:string[]=[];
  for(const d of request.days){if(d.date<workingScheduleWeeks().today)continue;const row=(await db.query(`SELECT count(*)::int AS n FROM cleaner_order_workloads WHERE cleaner_id=$1 AND scheduled_date=$2 AND status NOT IN ('cancelled','draft','completed')
   AND ($3::boolean=FALSE OR start_time<$4::time OR start_time>$5::time OR cleaning_end_at(scheduled_date,start_time,end_time,estimated_duration_minutes)>scheduled_date+$5::time+INTERVAL '2 hours')`,[request.cleaner_id,d.date,d.working,d.startTime??'10:00',d.endTime??'18:00'])).rows[0];if(row.n)warnings.push(`${d.date}: ${row.n} заказов вне предлагаемой смены.`);}
  const revision=request.id+':'+request.status;
  if(input.preview===true)return {warnings,revision};
  if(input.expectedRevision!==revision)throw new ApiError(409,'schedule_changed','Заявка изменилась. Откройте её заново.');
  const reason=String(input.reason??'').trim();if(reason.length>2000)throw new ApiError(400,'invalid_reason','Причина слишком длинная.');
  confirmWarnings(warnings,input);
  const {reviewWorkingSchedule}=await import('./workingSchedule');
  const saved=await reviewWorkingSchedule(db,id,actor,'approved',reason);
  await notifications.create({userId:request.cleaner_id,titleRu:'График работы одобрен',bodyRu:'Новые заказы будут предлагаться в утверждённое время.',targetType:'work_schedule',targetId:id,dedupeKey:'work-review-'+id+'-approved'});
  return {changed:true,request:saved};
 });
}
function addWeekEnd(week:string){return workWeekDates(week)[6];}
