import {Router} from 'express';
import {randomUUID} from 'node:crypto';
import {Database} from '../infrastructure/db/Database';
import {auth} from '../common/auth';
import {ApiError,asyncHandler,ok} from '../common/api';
import {eventSignature} from './collector';
import {safeText,problem} from './core';
import {NotificationService} from '../modules/domainServices';
export function telemetryRouter(db:Database,notifications?:NotificationService){
 const router=Router();
 router.post('/telemetry/cleaner-order-events',auth(['cleaner']),asyncHandler(async(req,res)=>{
  const events=req.body.events;
  if(!Array.isArray(events)||events.length>20)throw new ApiError(400,'invalid_events','Допускается до 20 событий.');
  const cleanerId=req.user!.id;
  if(req.body.actorId!==cleanerId)throw new ApiError(403,'actor_mismatch','Сменился аккаунт уборщицы.');
  const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);
  const actions=['push_received','push_opened','network_lost','network_restored','accepted'];
  const accepted:string[]=[];
  for(const event of events){
   if(!event||!uuid(event.id)||!actions.includes(event.action))continue;
   const time=typeof event.time==='string'?Date.parse(event.time):NaN;
   if(!Number.isFinite(time)||Math.abs(Date.now()-time)>30*86400000)continue;
   const push=event.action==='push_received'||event.action==='push_opened';
   if(push&&!uuid(event.notificationId))continue;
   const orderId=uuid(event.orderId)?event.orderId:null;
   if(event.action==='accepted'&&!orderId)continue;
   await db.atomic(async()=>{
    const row=(await db.query<{id:string;entity_id:string;entity_type:string}>(`WITH visible AS (
     SELECT n.target_id AS id FROM notifications n WHERE $5::boolean AND n.id=$6::uuid AND n.user_id=$2::uuid
       AND n.target_type IN ('order_offer','order') AND n.target_id IS NOT NULL
     UNION ALL
     SELECT o.id::text FROM service_orders o WHERE NOT $5::boolean AND o.id=$4::uuid AND
       (o.cleaner_id=$2::uuid OR EXISTS(SELECT 1 FROM order_team_members m WHERE m.order_id=o.id AND m.cleaner_id=$2::uuid)
         OR EXISTS(SELECT 1 FROM order_offers f WHERE f.order_id=o.id AND f.cleaner_id=$2::uuid AND f.status='accepted')
         OR ($8::boolean AND EXISTS(SELECT 1 FROM notifications n WHERE n.target_id=o.id::text AND n.user_id=$2::uuid AND n.target_type='order_offer')))
    )
    INSERT INTO audit_logs(id,actor_id,action,entity_type,entity_id,payload)
    SELECT $1::uuid,$2::uuid,$3,CASE WHEN v.id IS NULL THEN 'cleaner' ELSE 'order' END,COALESCE(v.id,$2::uuid::text),$7
     FROM (SELECT 1) seed LEFT JOIN visible v ON TRUE
     WHERE (v.id IS NOT NULL OR $8::boolean)
       AND EXISTS(SELECT 1 FROM app_users WHERE id=$2::uuid AND NOT store_review_only)
     ON CONFLICT(id) DO NOTHING RETURNING id,entity_id,entity_type`,
     [event.id,cleanerId,`order.device_${event.action}`,orderId,push,push?event.notificationId:null,
      {deviceTime:new Date(time).toISOString(),notificationId:push?event.notificationId:null,offerNotificationId:uuid(event.offerNotificationId)?event.offerNotificationId:null,source:'cleaner_app'},
      event.action==='network_lost'||event.action==='network_restored'])).rows[0];
    if(!row)return;
    if(event.action==='network_lost'&&row.entity_type==='order'&&uuid(event.offerNotificationId)&&notifications){
     const context=(await db.query(`SELECT o.numeric_id,u.full_name
       FROM service_orders o JOIN notifications n ON n.target_id=o.id::text
       JOIN app_users u ON u.id=n.user_id
       LEFT JOIN notification_deliveries d ON d.notification_id=n.id
       WHERE o.id=$1 AND u.id=$2 AND n.id=$3 AND n.target_type='order_offer'
       AND $4::timestamptz>=n.created_at
       AND $4::timestamptz<COALESCE((d.payload->>'offerExpiresAt')::timestamptz,n.created_at+INTERVAL '2 minutes')
       AND NOT EXISTS(SELECT 1 FROM order_status_history h WHERE h.order_id=o.id AND h.new_status='assigned'
         AND h.created_at BETWEEN n.created_at AND $4::timestamptz)
       AND NOT EXISTS(SELECT 1 FROM order_team_members m WHERE m.order_id=o.id AND m.cleaner_id=u.id
         AND m.accepted_at BETWEEN n.created_at AND $4::timestamptz)`,
       [row.entity_id,cleanerId,event.offerNotificationId,new Date(time)])).rows[0];
     if(context)await notifications.createAdminEvent({
      event:'new_order',titleRu:`Пропала связь по заказу №${context.numeric_id}`,
      bodyRu:`${context.full_name}: DomLY Pro зафиксировал потерю сети, пока предложение ожидало ответа.`,
      targetType:'order',targetId:row.entity_id,dedupeKey:`cleaner-network-lost-${event.offerNotificationId}`,
     });
    }
    accepted.push(row.id);
   });
  }
  ok(res,{accepted});
 }));
 router.post('/telemetry/client-events',auth(),asyncHandler(async(req,res)=>{
  const events=req.body.events;
  if(!Array.isArray(events)||events.length>20)throw new ApiError(400,'invalid_events','Допускается до 20 событий.');
  const recent=(await db.query("SELECT COUNT(*)::int AS n FROM tech_events WHERE source='client' AND user_id=$1 AND started_at>NOW()-INTERVAL '1 minute'",[req.user!.id])).rows[0].n;
  if(recent>=120)throw new ApiError(429,'telemetry_limited','Превышен лимит событий устройства.');
  const account=(await db.query('SELECT full_name FROM app_users WHERE id=$1',[req.user!.id])).rows[0];
  for(const event of events){
   if(event.actorId&&event.actorId!==req.user!.id)continue;
   if(!['screen.open','ui.action.started','ui.action.completed','ui.action.failed','client.error','location.report'].includes(event.action))continue;
   const validId=(v:any)=>typeof v==='string'&&/^[a-zA-Z0-9_-]{8,80}$/.test(v)?v:null;
   let gps=null;
   if(event.action==='location.report'&&event.gps?.consent===true){const g=event.gps,t=Date.parse(g.timestamp);if(Number.isFinite(g.latitude)&&Math.abs(g.latitude)<=90&&Number.isFinite(g.longitude)&&Math.abs(g.longitude)<=180&&Number.isFinite(g.accuracy)&&g.accuracy>=0&&g.accuracy<=100000&&Number.isFinite(t)&&Math.abs(Date.now()-t)<86400000)gps={latitude:g.latitude,longitude:g.longitude,accuracy:g.accuracy,timestamp:new Date(t).toISOString(),source:'Сообщено устройством после разрешения',consent:true};}
   const fields={screen:safeText(event.screen,100),label:safeText(event.label,100),deviceTime:safeText(event.time,50),evidence:'Сообщено клиентом; не подтверждает выполнение серверной операции.'};
   const row=(await db.query(`INSERT INTO tech_events(id,request_id,user_id,user_name,user_role,client_session_id,operation_id,source,action,result,finished_at,platform,app_version,device,ip,gps,fields)
    VALUES($1,$2,$3,$4,$5,$6,$7,'client',$8,'reported',NOW(),$9,$10,$11,$12,$13,$14) RETURNING *`,[randomUUID(),req.techRequestId??randomUUID(),req.user!.id,account?.full_name??null,req.user!.role,validId(event.session),validId(event.operation),event.action,safeText(req.header('x-domly-platform'),50)||null,safeText(req.header('x-domly-version'),100)||null,safeText(req.header('user-agent'),160),req.ip??null,gps,fields])).rows[0];
   await db.query('UPDATE tech_events SET signature=$2 WHERE id=$1',[row.id,eventSignature(row)]);
   if(event.action==='client.error'){const known=['TypeError','StateError','FlutterError','RangeError','FormatException','NoSuchMethodError','AssertionError','UnsupportedError'];const code=known.includes(event.label)?event.label:'ClientError';await problem(db,{fingerprint:'client-error:'+code,code:'client_'+code,kind:'error',title:'Ошибка приложения, сообщённая устройством: '+code,eventId:row.id,recommendation:'Откройте экран и хронологию пользователя. Класс исключения сообщён устройством; исходный текст, ввод пользователя и секреты не собираются. Сопоставьте с серверными запросами и версией приложения.'});}
  }ok(res,{accepted:true});
 }));return router;
}
