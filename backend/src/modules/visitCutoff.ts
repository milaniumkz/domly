import {Queryable} from '../domain/repositories/UnitOfWork';
import type {NotificationService} from './domainServices';
import {ApiError} from '../common/api';

type Notices = Pick<NotificationService,'create'>;
const active = "o.status IN ('pending_assignment','waiting_cleaner','assigned','confirmed','pending_payment') AND o.started_at IS NULL AND o.completed_at IS NULL";
const columns = `o.id,o.customer_id,o.customer_package_id,o.status,o.scheduled_date::text AS day,
  to_char(o.start_time,'HH24:MI') AS at_time,to_char(o.scheduled_date-1,'DD.MM.YYYY') AS deadline,
  EXISTS (SELECT 1 FROM customer_packages cp WHERE cp.id=o.customer_package_id AND cp.status IN ('active','expired')) AS reserved,
  (o.scheduled_date-1+time '17:00') AT TIME ZONE 'Asia/Almaty' AS cutoff`;

export async function visitPolicy(db:Queryable,id:string,lock=false,now?:Date) {
  const row=(await db.query(`SELECT ${columns},COALESCE($2::timestamptz,clock_timestamp()) AS moment
    FROM service_orders o WHERE o.id=$1 ${lock?'FOR UPDATE OF o':''}`,[id,now??null])).rows[0];
  if(!row)throw new ApiError(404,'not_found','Заказ не найден.');
  const late=Boolean(row.reserved && row.cutoff && new Date(row.moment)>=new Date(row.cutoff));
  return {...row,late,revision:[row.id,row.day,row.at_time,row.customer_package_id,late].join(':')};
}
export function policyNotice(v:any, morning:boolean) {
  const date=v.day.split('-').reverse().join('.');
  const titleRu=morning?'Завтра у вас уборка':'Условия отмены и переноса';
  const terms=v.late?'Срок бесплатной отмены истёк. При отмене уборка не вернётся в пакет. Для переноса нужна ещё одна уборка.':
    `Отменить или перенести уборку без потери можно до 17:00 ${v.deadline} по времени Астаны. С 17:00 для переноса нужна ещё одна уборка, при отмене уборка не вернётся в пакет.`;
  const kk=v.late?'Тегін бас тарту мерзімі өтті. Бас тартсаңыз, тазалау пакетке қайтарылмайды. Уақытын өзгерту үшін тағы бір тазалау қажет.':
    `${v.deadline} күні Астана уақытымен 17:00-ге дейін бас тартуға немесе уақытын өзгертуге болады. 17:00-ден бастап уақытын өзгерту үшін тағы бір тазалау қажет, бас тартсаңыз, тазалау пакетке қайтарылмайды.`;
  return {userId:v.customer_id,targetType:'order',targetId:v.id,titleRu,
    titleKk:morning?'Ертең үйіңіз тазаланады':'Бас тарту және уақытын өзгерту шарттары',
    bodyRu:`Уборка ${date} в ${v.at_time}. ${terms}`,bodyKk:`Тазалау ${date} сағат ${v.at_time}. ${kk}`};
}
export async function notifyAssignmentTerms(db:Queryable,n:Notices,id:string) {
  const v=await visitPolicy(db,id);
  if(v.day && v.at_time && ['assigned','confirmed'].includes(v.status))
    await n.create(policyNotice(v,false));
}
export async function morningVisits(db:Queryable,n:Notices,now=new Date()){
  const local="($1::timestamptz AT TIME ZONE 'Asia/Almaty')";
  const rows=(await db.query(`SELECT ${columns} FROM service_orders o JOIN app_users u ON u.id=o.customer_id
    WHERE ${active} AND o.scheduled_date=${local}::date+1 AND o.start_time IS NOT NULL
    AND o.created_at <= ((${local}::date+time '09:00') AT TIME ZONE 'Asia/Almaty')
    AND ${local}::time>=time '09:00' AND ${local}::time<time '17:00'
    AND NOT u.store_review_only AND u.deleted_at IS NULL AND u.status<>'blocked'
    AND NOT EXISTS(SELECT 1 FROM notifications n WHERE n.user_id=o.customer_id
      AND n.dedupe_key='visit-morning-'||o.id::text||'-'||o.scheduled_date::text)`,[now])).rows;
  for(const v of rows)await n.create({...policyNotice(v,true),dedupeKey:'visit-morning-'+v.id+'-'+v.day,
    visitTime:v.at_time});
}
export async function reminderCurrent(db:Queryable,id:string,key:string,time:string){
  return (await db.query(`SELECT 1 FROM service_orders o WHERE o.id=$1 AND ${active}
    AND o.scheduled_date=(now() AT TIME ZONE 'Asia/Almaty')::date+1
    AND (now() AT TIME ZONE 'Asia/Almaty')::time<time '17:00'
    AND $2='visit-morning-'||o.id::text||'-'||o.scheduled_date::text AND to_char(o.start_time,'HH24:MI')=$3`,[id,key,time])).rows.length>0;
}
