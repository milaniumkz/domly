const {Database}=require('./dist/infrastructure/db/Database');
const {FcmService}=require('./dist/modules/integrations');
const {NotificationService,SchedulingService}=require('./dist/modules/domainServices');
const {validatePackagePeriod,refreshPackageUsage}=require('./dist/modules/packageUsage');
const db=new Database(process.env.DATABASE_URL);
const date='2026-12-06',time='14:30';
(async()=>{
 const result=await db.atomic(async()=>{
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended('domly:booking-create-reschedule',0))");
  const {rows:[order]}=await db.query(`SELECT o.*,o.scheduled_date::text AS day,p.status AS payment_status_live
    FROM service_orders o JOIN app_users u ON u.id=o.customer_id
    JOIN customer_packages cp ON cp.id=o.customer_package_id
    JOIN payments p ON p.id=cp.purchase_payment_id
    WHERE o.numeric_id=86 AND o.scheduled_date=$2
    AND encode(sha256(convert_to(regexp_replace(u.phone,'[^0-9]','','g'),'UTF8')),'hex')=$1
    FOR UPDATE OF o,cp`,[process.env.CASE_DIGEST,date]);
  if(!order)throw Error('order_not_found');
  const {rows:cleaners}=await db.query(`SELECT u.id FROM app_users u JOIN cleaner_profiles p ON p.user_id=u.id
    WHERE u.role='cleaner' AND u.status='approved' AND u.deleted_at IS NULL AND NOT u.store_review_only
    AND p.verification_status='approved' AND lower(COALESCE(u.full_name,'')) ~ '(^|[[:space:]])жаннур([[:space:]]|$)' FOR UPDATE OF u`);
  if(cleaners.length!==1){
   const {rows}=await db.query(`SELECT COALESCE(substring(lower(u.full_name) FROM '(жан[а-яёәіңғүұқөһ]+)'), 'other') AS match, u.status,
     COALESCE(p.verification_status::text,'none') AS verification, u.deleted_at IS NOT NULL AS deleted, COUNT(*)::int AS count
     FROM app_users u LEFT JOIN cleaner_profiles p ON p.user_id=u.id WHERE u.role='cleaner'
     AND lower(u.full_name) LIKE '%жан%' GROUP BY 1,2,3,4 ORDER BY 1`);
   return {assigned:false,reason:'cleaner_not_resolved',candidates:rows};
  }
  const cleaner=cleaners[0];
  if(order.status==='assigned'&&order.cleaner_id===cleaner.id&&order.start_time.slice(0,5)===time)return {alreadyAssigned:true,start:time,end:order.end_time.slice(0,5)};
  if(!['waiting_cleaner','pending_assignment'].includes(order.status)||order.cleaner_id||order.manual_dispatch||order.payment_status_live!=='paid'||Number(order.payable_amount)>0||order.start_time.slice(0,5)!=='11:00')throw Error('order_state_changed');
  const {rows:members}=await db.query('SELECT * FROM order_team_members WHERE order_id=$1 FOR UPDATE',[order.id]);
  if(Number(order.required_cleaners)!==1||members.length>1||members.some(m=>['accepted','in_progress','completed'].includes(m.status)))throw Error('team_assignment_requires_review');
  const duration=Number(order.estimated_duration_minutes);
  if(!(duration>0&&duration<570))throw Error('invalid_duration');
  const end=new Date(Date.parse(date+'T'+time+':00Z')+duration*60000).toISOString().slice(11,16);
  const {rows:[slot]}=await db.query('SELECT domly_cleaner_slot_allowed($1,$2,$3,$4,$5,$6,$7) AS allowed',[cleaner.id,date,time,end,duration,members[0]?.allocated_area??order.area,order.id]);
  let gapException=false;
  if(!slot.allowed){
   const {rows:[check]}=await db.query(`SELECT EXISTS(SELECT 1 FROM cleaner_working_days wd JOIN cleaner_work_schedule_requests r ON r.id=wd.request_id AND r.status='approved'
    WHERE wd.cleaner_id=$1 AND wd.work_date=$2::date AND wd.start_time<=$3::time AND wd.end_time>=$3::time
    AND $2::date+$4::time<=$2::date+wd.end_time+INTERVAL '2 hours') AS shift,
    domly_cleaner_gap_allowed($1,$2,$3,$4,$5,$7) AS gap,
    $6::numeric+COALESCE((SELECT SUM(area) FROM cleaner_order_workloads WHERE cleaner_id=$1 AND scheduled_date=$2::date AND id<>$7 AND status NOT IN ('cancelled','draft')),0) AS area,
    (SELECT jsonb_agg(jsonb_build_array(start_time,end_time)) FROM cleaner_order_workloads WHERE cleaner_id=$1 AND scheduled_date=$2::date AND id<>$7 AND status NOT IN ('cancelled','draft')) AS occupied`,
    [cleaner.id,date,time,end,duration,members[0]?.allocated_area??order.area,order.id]);
   if(!check.shift||check.gap||Number(check.area)>230||members.length!==1) return {assigned:false, reason:'slot_unavailable',...check};
   gapException=true;
  }
  await validatePackagePeriod(db,order.customer_package_id,date,time,order.id);
  await db.query("UPDATE service_orders SET start_time=$2,end_time=$3,usage_period_id=NULL,updated_at=NOW() WHERE id=$1",[order.id,time,end]);
  if(members.length){
   const {rows:overlap}=await db.query(`SELECT 1 FROM cleaner_order_workloads w
     WHERE w.cleaner_id=$1 AND w.id<>$2 AND w.status NOT IN ('cancelled','completed','draft')
     AND w.scheduled_date+w.start_time<cleaning_end_at($3::date,$4::time,$5::time,$6::int)
     AND cleaning_end_at(w.scheduled_date,w.start_time,w.end_time,w.estimated_duration_minutes)>$3::date+$4::time`,[cleaner.id,order.id,date,time,end,duration]);
   if(overlap.length)throw Error('cleaner_overlap');
   await db.query("UPDATE order_team_members SET cleaner_id=$2,status='accepted',accepted_at=NOW(),updated_at=NOW() WHERE id=$1",[members[0].id,cleaner.id]);
   if(members[0].cleaner_id&&members[0].cleaner_id!==cleaner.id)
    await db.query('DELETE FROM chat_participants cp USING chats c WHERE cp.chat_id=c.id AND c.order_id=$1 AND cp.user_id=$2',[order.id,members[0].cleaner_id]);
   await db.query('INSERT INTO chat_participants(chat_id,user_id) SELECT id,$2 FROM chats WHERE order_id=$1 ON CONFLICT DO NOTHING',[order.id,cleaner.id]);
   await db.query("UPDATE service_orders SET cleaner_id=$2,status='assigned',updated_at=NOW() WHERE id=$1",[order.id,cleaner.id]);
   await db.query("INSERT INTO order_status_history(order_id,old_status,new_status,comment) VALUES($1,$2,'assigned',$3)",[order.id,order.status,'Перенос на 14:30 и назначение по поручению администратора. Разрешено исключение по времени на дорогу.']);
  }else{
   const assignment=await new SchedulingService(db).assignOrder(order.id,cleaner.id,null,'Перенос на 14:30 и назначение по поручению администратора');
   if(assignment.order.status!=='assigned'||assignment.order.cleaner_id!==cleaner.id)throw Error('assignment_not_confirmed');
  }
  await refreshPackageUsage(db,order.customer_package_id);
  await db.query("UPDATE order_offers SET status='expired' WHERE order_id=$1 AND status='offered'",[order.id]);
  await db.query("INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,payload) VALUES($1,'order.dispatch_changed','order',$2,$3)",[null,order.id,{previousTime:order.start_time,date,time,end,gapException,reason:'Согласовано исключение по времени на дорогу',source:'authorized_operator_request'}]);
  const notifications=new NotificationService(db,new FcmService());
  for(const userId of [order.customer_id,cleaner.id])await notifications.create({userId,titleRu:'Время уборки изменено',bodyRu:'Уборка назначена на 6 декабря, '+time+'–'+end+'.',targetType:'order',targetId:order.id,dedupeKey:'dispatch-86-20261206-1430'});
  return {assigned:true,start:time,end,gapException};
 });
 console.log('DISPATCH_RESULT '+JSON.stringify(result));
})().catch(error=>{console.error('DISPATCH_ERROR '+(error.code??error.message));process.exitCode=1;}).finally(()=>db.close());
