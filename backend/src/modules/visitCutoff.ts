import {Queryable} from '../domain/repositories/UnitOfWork';
import type {NotificationService} from './domainServices';
import {ApiError} from '../common/api';

type Notices = Pick<NotificationService,'create'>;
const active = "o.status IN ('pending_assignment','waiting_cleaner','assigned','confirmed','pending_payment') AND o.started_at IS NULL AND o.completed_at IS NULL";
const columns = `o.id,o.customer_id,o.customer_package_id,o.status,o.scheduled_date::text AS day,
  to_char(o.start_time,'HH24:MI') AS at_time,to_char(o.scheduled_date-1,'DD.MM.YYYY') AS deadline,
  EXISTS (SELECT 1 FROM customer_packages cp WHERE cp.id=o.customer_package_id AND cp.status IN ('active','expired')) AS reserved,
  COALESCE((SELECT COALESCE((cp.purchase_config->'packageSnapshot'->>'cleaning_count')::numeric,p.cleaning_count)=1
    AND COALESCE((cp.purchase_config->'packageSnapshot'->>'months')::numeric,p.months)=1
    FROM customer_packages cp JOIN catalog_packages p ON p.id=cp.package_id WHERE cp.id=o.customer_package_id),TRUE) AS one_off,
  (SELECT cp.package_id FROM customer_packages cp WHERE cp.id=o.customer_package_id) AS package_id,
  EXISTS (SELECT 1 FROM payments p WHERE p.order_id=o.id AND p.status='paid') AS paid,
  (o.scheduled_date-1+time '17:00') AT TIME ZONE 'Asia/Almaty' AS cutoff`;

export async function visitPolicy(db:Queryable,id:string,lock=false,now?:Date) {
  const row=(await db.query(`SELECT ${columns},COALESCE($2::timestamptz,clock_timestamp()) AS moment
    FROM service_orders o WHERE o.id=$1 ${lock?'FOR UPDATE OF o':''}`,[id,now??null])).rows[0];
  if(!row)throw new ApiError(404,'not_found','Заказ не найден.');
  const late=Boolean((row.reserved || (row.one_off && row.paid)) && row.cutoff && new Date(row.moment)>=new Date(row.cutoff));
  return {...row,late,revision:[row.id,row.day,row.at_time,row.customer_package_id,row.one_off,late].join(':')};
}
export function policyNotice(v:any, morning:boolean) {
  const date=v.day.split('-').reverse().join('.');
  const titleRu=morning?'Завтра у вас уборка':'Условия отмены и переноса уборки';
  const terms=v.late
    ? `Срок бесплатной отмены и переноса истёк — 17:00 ${v.deadline} (по времени Астаны).`
    : `Бесплатно отменить или перенести её можно до 17:00 ${v.deadline} (по времени Астаны).`;
  const consequences=v.one_off
    ? '• При отмене уборка сгорает. Оплаченная сумма не возвращается и не переносится на другую дату.\n• Перенос требует повторной оплаты.'
    : '• При отмене уборка сгорает.\n• При переносе списывается ещё одна уборка.';
  const kk=v.late
    ? `Тегін бас тарту және уақытын өзгерту мерзімі өтті — ${v.deadline} күні 17:00 (Астана уақытымен).`
    : `${v.deadline} күні Астана уақытымен 17:00-ге дейін тегін бас тартуға немесе уақытын өзгертуге болады.`;
  return {userId:v.customer_id,targetType:'order',targetId:v.id,titleRu,
    titleKk:morning?'Ертең үйіңіз тазаланады':'Бас тарту және уақытын өзгерту шарттары',
    bodyRu:morning
      ? 'Напоминание: завтра у вас уборка. Будем рады всё провести по плану!\n\nПеренести её без потерь можно до 17:00 сегодня. При переносе после 17:00 запись аннулируется.'
      : `Ваша уборка назначена на ${date} в ${v.at_time}.\n\n${terms}\n\nПосле 17:00 ${v.deadline}:\n\n${consequences}`,
    bodyKk:morning
      ? 'Еске саламыз: ертең үйіңіз тазаланады. Барлығын жоспар бойынша өткізуге қуаныштымыз!\n\nБүгін 17:00-ге дейін уақытын шығынсыз өзгертуге болады. 17:00-ден кейін өзгертсеңіз, жазба жойылады.'
      : `Тазалау ${date} күні сағат ${v.at_time}-ға жоспарланған.\n\n${kk}\n\n${v.deadline} күні 17:00-ден кейін:\n\n• Бас тартсаңыз, тазалау күйіп кетеді.\n• ${v.one_off?'Төленген сома қайтарылмайды. Уақытын өзгерту үшін қайта төлеу қажет.':'Уақытын өзгерту үшін тағы бір тазалау есептен шығарылады.'}`};
}
export async function notifyAssignmentTerms(db:Queryable,n:Notices,id:string) {
  const v=await visitPolicy(db,id);
  if(v.day && v.at_time && ['assigned','confirmed'].includes(v.status))
    await n.create(policyNotice(v,false));
}
/** Refresh only the old wording for an unchanged upcoming visit; never resend a push. */
export async function refreshUpcomingPolicyNotices(db:Queryable) {
  const rows=(await db.query(`SELECT n.id,n.target_id,n.title_ru,n.body_ru FROM notifications n
    JOIN service_orders o ON o.id::text=n.target_id
    WHERE n.target_type='order' AND n.user_id=o.customer_id
    AND n.title_ru IN ('Условия отмены и переноса','Завтра у вас уборка')
    AND ${active} AND o.scheduled_date >= (now() AT TIME ZONE 'Asia/Almaty')::date
    AND n.body_ru LIKE 'Уборка '||to_char(o.scheduled_date,'DD.MM.YYYY')||' в '||to_char(o.start_time,'HH24:MI')||'. %'
    AND (n.body_ru LIKE '%Отменить или перенести уборку без потери можно до 17:00 % по времени Астаны. С 17:00 для переноса нужна ещё одна уборка, при отмене уборка не вернётся в пакет.'
      OR n.body_ru LIKE '%Срок бесплатной отмены истёк. При отмене уборка не вернётся в пакет. Для переноса нужна ещё одна уборка.')
    ORDER BY n.created_at LIMIT 200`)).rows;
  for (const row of rows) {
    const v=await visitPolicy(db,row.target_id);
    const prefix=`Уборка ${v.day.split('-').reverse().join('.')} в ${v.at_time}. `;
    if (!row.body_ru.startsWith(prefix)) continue;
    const notice=policyNotice(v,row.title_ru==='Завтра у вас уборка');
    await db.query(`UPDATE notifications SET title_ru=$2,title_kk=$3,body_ru=$4,body_kk=$5
      WHERE id=$1 AND body_ru=$6`,[row.id,notice.titleRu,notice.titleKk,notice.bodyRu,notice.bodyKk,row.body_ru]);
  }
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
