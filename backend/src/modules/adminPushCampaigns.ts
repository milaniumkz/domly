import {randomUUID} from 'node:crypto';
import {Router} from 'express';
import {auth} from '../common/auth';
import {ApiError,asyncHandler,ok} from '../common/api';
import {Database} from '../infrastructure/db/Database';

type Draft={audience:string;title:string;body:string;isPromotion:boolean};
function draft(input:any):Draft {
 const audience=String(input?.audience??'');
 if(typeof input?.title!=='string'||typeof input?.body!=='string')throw new ApiError(400,'notification_text_required','Заполните заголовок и текст уведомления.');
 const title=input.title.trim(),body=input.body.trim();
 if(!['customer','cleaner','all'].includes(audience))throw new ApiError(400,'invalid_audience','Выберите получателей: клиенты, уборщицы или все пользователи.');
 if(!title||!body)throw new ApiError(400,'notification_text_required','Заполните заголовок и текст уведомления.');
 if(title.length>120||body.length>1500||/[\r\n]/.test(title)||Buffer.byteLength(JSON.stringify({title,body}),'utf8')>3000)throw new ApiError(400,'notification_text_too_long','Заголовок или текст слишком длинный для пуш-уведомления. Сократите сообщение.');
 if(input.isPromotion!==undefined && typeof input.isPromotion!=='boolean')
  throw new ApiError(400,'invalid_promotion_flag','Выберите, относится ли рассылка к акции.');
 return {audience,title,body,isPromotion:input.isPromotion===true};
}
const audienceSql="u.deleted_at IS NULL AND NOT u.store_review_only AND ($1::text='all' OR u.role::text=$1)";
const campaignMetrics=`
  SELECT COUNT(*)::int AS stored,
    COUNT(*) FILTER(WHERE d.delivered_at IS NOT NULL)::int AS processed,
    COUNT(*) FILTER(WHERE d.delivered_at IS NULL)::int AS pending,
    COUNT(*) FILTER(WHERE d.delivered_at IS NULL AND d.last_error IS NOT NULL)::int AS retrying,
    COUNT(*) FILTER(WHERE n.read_at IS NOT NULL)::int AS read_count,
    COUNT(*) FILTER(WHERE n.read_at IS NULL)::int AS unread_count,
    COUNT(*) FILTER(WHERE a.user_id IS NOT NULL)::int AS push_accepted,
    COUNT(*) FILTER(WHERE a.user_id IS NOT NULL OR f.attempted)::int AS push_sent,
    COUNT(*) FILTER(WHERE a.user_id IS NULL AND f.failed)::int AS push_failed,
    COUNT(*) FILTER(WHERE d.delivered_at IS NOT NULL AND a.user_id IS NULL AND f.failed IS DISTINCT FROM TRUE)::int AS push_unconfirmed
  FROM notifications n
  LEFT JOIN notification_deliveries d ON d.notification_id=n.id
  LEFT JOIN notification_push_acceptances a ON a.notification_id=n.id AND a.user_id=n.user_id
  LEFT JOIN notification_push_attempts f ON f.notification_id=n.id AND f.user_id=n.user_id
  WHERE n.dedupe_key='admin-push:'||c.id::text`;
const campaignSelect=`SELECT c.*, COALESCE(NULLIF(u.full_name,''),'Администратор') AS created_by_name, s.*
  FROM admin_push_campaigns c LEFT JOIN app_users u ON u.id=c.created_by
  CROSS JOIN LATERAL (${campaignMetrics}) s`;
async function campaign(db:Database,id:string){return (await db.query(campaignSelect+' WHERE c.id=$1',[id])).rows[0];}

export async function previewPushCampaign(db:Database,input:any){
 const value=draft(input);
 const recipients=Number((await db.query(`SELECT COUNT(*)::int n FROM app_users u WHERE ${audienceSql}`,[value.audience])).rows[0].n);
 return {...value,recipients};
}
export async function createPushCampaign(db:Database,actorId:string,input:any){
 const raw=input?.scheduledAt;
 const scheduledAt=raw==null?null:new Date(raw);
 if(scheduledAt && (typeof raw!=='string'||!/(Z|[+-]\d{2}:\d{2})$/.test(raw)||!Number.isFinite(scheduledAt.getTime())))throw new ApiError(400,'schedule_invalid','Проверьте дату и время.');
 const value=draft(input),key=String(input?.requestKey??'').trim();
 if(!key||key.length>160)throw new ApiError(400,'invalid_request_key','Обновите форму рассылки.');
 if(!Number.isInteger(input?.expectedRecipients)||input.expectedRecipients<1)throw new ApiError(400,'invalid_recipient_count','Сначала проверьте количество получателей.');
 return db.atomic(async()=>{
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['admin-push:'+actorId+':'+key]);
  const previous=(await db.query('SELECT * FROM admin_push_campaigns WHERE created_by=$1 AND request_key=$2 FOR UPDATE',[actorId,key])).rows[0];
  if(previous){
   if((previous.scheduled_at?.getTime()??null)!==(scheduledAt?.getTime()??null)||previous.audience!==value.audience||previous.title!==value.title||previous.body!==value.body||previous.is_promotion!==value.isPromotion)throw new ApiError(409,'broadcast_request_changed','Эта отправка уже сохранена с другим текстом. Проверьте историю рассылок.');
   return {...await campaign(db,previous.id),replayed:true};
  }
  if(scheduledAt && scheduledAt.getTime()<=Date.now())throw new ApiError(400,'schedule_past','Выберите время в будущем.');
  const id=randomUUID();
  await db.query('INSERT INTO admin_push_campaigns(id,created_by,request_key,audience,title,body,is_promotion,scheduled_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[id,actorId,key,value.audience,value.title,value.body,value.isPromotion,scheduledAt]);
  const count=scheduledAt ? (await db.query(`INSERT INTO admin_push_schedule_users(campaign_id,user_id)
   SELECT $2,u.id FROM app_users u WHERE ${audienceSql}`,[value.audience,id])).rowCount : await dispatch(db,id,value,false);
  if(!count)throw new ApiError(400,'empty_audience','В выбранной группе нет пользователей.');
  if(count!==input.expectedRecipients)throw new ApiError(409,'audience_changed','Количество получателей изменилось. Проверьте рассылку ещё раз.');
  await db.query('UPDATE admin_push_campaigns SET recipient_count=$2 WHERE id=$1',[id,count]);
  await db.query("INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,payload) VALUES($1,'notification.broadcast_created','push_campaign',$2,$3::jsonb)",[actorId,id,JSON.stringify({audience:value.audience,recipients:count,scheduledAt,isPromotion:value.isPromotion})]);
  return {...await campaign(db,id),replayed:false};
 });
}
export function adminPushCampaignRouter(db:Database){
 const router=Router();
 router.get('/admin/push-campaigns',auth(['admin','superadmin']),asyncHandler(async(req,res)=>{
  const limit=Math.min(100,Math.max(1,Math.floor(Number(req.query.limit)||20))),offset=Math.max(0,Math.min(1000000,Math.floor(Number(req.query.offset)||0)));
  res.set('Cache-Control','no-store');
  // Installed admin clients may still send scope=all. This journal is only for broadcasts.
  const sql=campaignSelect+' ORDER BY c.created_at DESC,c.id DESC LIMIT $1 OFFSET $2';
  ok(res,(await db.query(sql,[limit,offset])).rows);
 }));
 router.post('/admin/push-campaigns/preview',auth(['admin','superadmin']),asyncHandler(async(req,res)=>{ok(res,await previewPushCampaign(db,req.body));}));
 router.post('/admin/push-campaigns',auth(['admin','superadmin']),asyncHandler(async(req,res)=>{
  const result=await createPushCampaign(db,req.user!.id,req.body);ok(res,result,result.replayed?200:201);
 }));
 return router;
}

async function dispatch(db:Database,id:string,value:Draft,scheduled:boolean){
  const dedupe='admin-push:'+id;
  // Persist the whole cohort and its delivery work in one transaction; no push before commit.
  const count=Number((await db.query(`WITH recipients AS (
    SELECT u.id FROM app_users u WHERE ${audienceSql}
    AND (NOT $7::boolean OR EXISTS(SELECT 1 FROM admin_push_schedule_users su WHERE su.campaign_id=$4::text::uuid AND su.user_id=u.id))
   ), saved AS (
    INSERT INTO notifications(user_id,title_ru,body_ru,title_kk,body_kk,target_type,target_id,dedupe_key)
    SELECT id,$2,$3,$2,$3,'info',$4,$5 FROM recipients
    ON CONFLICT(user_id,dedupe_key) DO NOTHING RETURNING id,user_id
   ), queued AS (
    INSERT INTO notification_deliveries(notification_id,payload)
    SELECT id,jsonb_build_object('userId',user_id,'titleRu',$2::text,'bodyRu',$3::text,'titleKk',$2::text,'bodyKk',$3::text,'targetType','info','targetId',$4::text,'dedupeKey',$5::text,'promotionSound',$6::boolean)
    FROM saved ON CONFLICT(notification_id) DO NOTHING RETURNING notification_id
   ) SELECT COUNT(*)::int n FROM queued`,[value.audience,value.title,value.body,id,dedupe,value.isPromotion,scheduled])).rows[0].n);

  return count;
}

export async function releaseDueCampaign(db:Database){
 return db.atomic(async()=>{
  const row=(await db.query(`SELECT * FROM admin_push_campaigns WHERE scheduled_at<=NOW() AND released_at IS NULL
    ORDER BY scheduled_at,id LIMIT 1 FOR UPDATE SKIP LOCKED`)).rows[0];
  if(!row)return;
  const count=await dispatch(db,row.id,{audience:row.audience,title:row.title,body:row.body,isPromotion:row.is_promotion},true);
  await db.query('UPDATE admin_push_campaigns SET released_at=NOW(), recipient_count=$2 WHERE id=$1',[row.id,count]);
  await db.query('DELETE FROM admin_push_schedule_users WHERE campaign_id=$1',[row.id]);
 });
}
