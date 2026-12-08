import {randomUUID} from 'node:crypto';
import {Router} from 'express';
import {auth} from '../common/auth';
import {ApiError,asyncHandler,ok} from '../common/api';
import {Database} from '../infrastructure/db/Database';

type Draft={audience:string;title:string;body:string};
function draft(input:any):Draft {
 const audience=String(input?.audience??'');
 if(typeof input?.title!=='string'||typeof input?.body!=='string')throw new ApiError(400,'notification_text_required','Заполните заголовок и текст уведомления.');
 const title=input.title.trim(),body=input.body.trim();
 if(!['customer','cleaner','all'].includes(audience))throw new ApiError(400,'invalid_audience','Выберите получателей: клиенты, уборщицы или все пользователи.');
 if(!title||!body)throw new ApiError(400,'notification_text_required','Заполните заголовок и текст уведомления.');
 if(title.length>120||body.length>1500||/[\r\n]/.test(title)||Buffer.byteLength(JSON.stringify({title,body}),'utf8')>3000)throw new ApiError(400,'notification_text_too_long','Заголовок или текст слишком длинный для пуш-уведомления. Сократите сообщение.');
 return {audience,title,body};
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

const pushHistory=`
  WITH page AS (
    SELECT id, created_at, TRUE AS is_campaign FROM admin_push_campaigns
    UNION ALL
    SELECT id, created_at, FALSE FROM notifications
    WHERE dedupe_key IS NULL OR NOT starts_with(dedupe_key,'admin-push:')
    ORDER BY created_at DESC,id DESC LIMIT $1 OFFSET $2
  )
  SELECT p.id,p.created_at,COALESCE(c.title,n.title_ru) AS title,
    COALESCE(c.body,n.body_ru) AS body,COALESCE(c.audience,n.role::text,'personal') AS audience,
    COALESCE(NULLIF(u.full_name,''),'Администратор') AS created_by_name,p.is_campaign,
    CASE WHEN p.is_campaign THEN c.recipient_count WHEN n.user_id IS NOT NULL THEN 1 END AS recipient_count,
    CASE WHEN p.is_campaign THEN s.read_count WHEN n.user_id IS NULL THEN reads.count
      WHEN n.read_at IS NULL THEN 0 ELSE 1 END AS read_count,
    CASE WHEN p.is_campaign THEN s.unread_count WHEN n.user_id IS NOT NULL
      THEN CASE WHEN n.read_at IS NULL THEN 1 ELSE 0 END END AS unread_count,
    CASE WHEN p.is_campaign THEN s.push_accepted ELSE accepted.count END AS push_accepted,
    CASE WHEN p.is_campaign THEN s.push_sent ELSE accepted.count+failed.attempted END AS push_sent,
    CASE WHEN p.is_campaign THEN s.push_failed ELSE failed.count END AS push_failed,
    CASE WHEN p.is_campaign THEN s.push_unconfirmed
      WHEN accepted.count=0 AND failed.count=0 THEN 1 ELSE 0 END AS push_unconfirmed,
    CASE WHEN p.is_campaign THEN s.pending WHEN d.notification_id IS NOT NULL AND d.delivered_at IS NULL THEN 1 ELSE 0 END AS pending,
    CASE WHEN p.is_campaign THEN s.retrying WHEN d.delivered_at IS NULL AND d.last_error IS NOT NULL THEN 1 ELSE 0 END AS retrying
  FROM page p
  LEFT JOIN admin_push_campaigns c ON p.is_campaign AND c.id=p.id
  LEFT JOIN app_users u ON u.id=c.created_by
  LEFT JOIN notifications n ON NOT p.is_campaign AND n.id=p.id
  LEFT JOIN notification_deliveries d ON d.notification_id=n.id
  LEFT JOIN LATERAL (${campaignMetrics}) s ON p.is_campaign
  CROSS JOIN LATERAL (SELECT COUNT(*)::int AS count FROM notification_reads WHERE notification_id=n.id) reads
  CROSS JOIN LATERAL (SELECT COUNT(*)::int AS count FROM notification_push_acceptances WHERE notification_id=n.id) accepted
  CROSS JOIN LATERAL (
    SELECT COUNT(*) FILTER(WHERE f.failed)::int AS count,COUNT(*) FILTER(WHERE f.attempted)::int AS attempted
    FROM notification_push_attempts f
    WHERE f.notification_id=n.id AND NOT EXISTS (
      SELECT 1 FROM notification_push_acceptances a WHERE a.notification_id=f.notification_id AND a.user_id=f.user_id
    )
  ) failed
  ORDER BY p.created_at DESC,p.id DESC`;
export async function previewPushCampaign(db:Database,input:any){
 const value=draft(input);
 const recipients=Number((await db.query(`SELECT COUNT(*)::int n FROM app_users u WHERE ${audienceSql}`,[value.audience])).rows[0].n);
 return {...value,recipients};
}
export async function createPushCampaign(db:Database,actorId:string,input:any){
 const value=draft(input),key=String(input?.requestKey??'').trim();
 if(!key||key.length>160)throw new ApiError(400,'invalid_request_key','Обновите форму рассылки.');
 if(!Number.isInteger(input?.expectedRecipients)||input.expectedRecipients<1)throw new ApiError(400,'invalid_recipient_count','Сначала проверьте количество получателей.');
 return db.atomic(async()=>{
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['admin-push:'+actorId+':'+key]);
  const previous=(await db.query('SELECT * FROM admin_push_campaigns WHERE created_by=$1 AND request_key=$2 FOR UPDATE',[actorId,key])).rows[0];
  if(previous){
   if(previous.audience!==value.audience||previous.title!==value.title||previous.body!==value.body)throw new ApiError(409,'broadcast_request_changed','Эта отправка уже сохранена с другим текстом. Проверьте историю рассылок.');
   return {...await campaign(db,previous.id),replayed:true};
  }
  const id=randomUUID(),dedupe='admin-push:'+id;
  await db.query('INSERT INTO admin_push_campaigns(id,created_by,request_key,audience,title,body) VALUES($1,$2,$3,$4,$5,$6)',[id,actorId,key,value.audience,value.title,value.body]);
  // Persist the whole cohort and its delivery work in one transaction; no push before commit.
  const count=Number((await db.query(`WITH recipients AS (
    SELECT u.id FROM app_users u WHERE ${audienceSql}
   ), saved AS (
    INSERT INTO notifications(user_id,title_ru,body_ru,title_kk,body_kk,target_type,target_id,dedupe_key)
    SELECT id,$2,$3,$2,$3,'info',$4,$5 FROM recipients
    ON CONFLICT(user_id,dedupe_key) DO NOTHING RETURNING id,user_id
   ), queued AS (
    INSERT INTO notification_deliveries(notification_id,payload)
    SELECT id,jsonb_build_object('userId',user_id,'titleRu',$2::text,'bodyRu',$3::text,'titleKk',$2::text,'bodyKk',$3::text,'targetType','info','targetId',$4::text,'dedupeKey',$5::text)
    FROM saved ON CONFLICT(notification_id) DO NOTHING RETURNING notification_id
   ) SELECT COUNT(*)::int n FROM queued`,[value.audience,value.title,value.body,id,dedupe])).rows[0].n);
  if(!count)throw new ApiError(400,'empty_audience','В выбранной группе нет пользователей.');
  if(count!==input.expectedRecipients)throw new ApiError(409,'audience_changed','Количество получателей изменилось. Проверьте рассылку ещё раз.');
  await db.query('UPDATE admin_push_campaigns SET recipient_count=$2 WHERE id=$1',[id,count]);
  await db.query("INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,payload) VALUES($1,'notification.broadcast_created','push_campaign',$2,$3::jsonb)",[actorId,id,JSON.stringify({audience:value.audience,recipients:count})]);
  return {...await campaign(db,id),replayed:false};
 });
}
export function adminPushCampaignRouter(db:Database){
 const router=Router();
 router.get('/admin/push-campaigns',auth(['admin','superadmin']),asyncHandler(async(req,res)=>{
  const limit=Math.min(100,Math.max(1,Math.floor(Number(req.query.limit)||20))),offset=Math.max(0,Math.min(1000000,Math.floor(Number(req.query.offset)||0)));
  res.set('Cache-Control','no-store');
  const sql=req.query.scope==='all'?pushHistory:campaignSelect+' ORDER BY c.created_at DESC,c.id DESC LIMIT $1 OFFSET $2';
  ok(res,(await db.query(sql,[limit,offset])).rows);
 }));
 router.post('/admin/push-campaigns/preview',auth(['admin','superadmin']),asyncHandler(async(req,res)=>{ok(res,await previewPushCampaign(db,req.body));}));
 router.post('/admin/push-campaigns',auth(['admin','superadmin']),asyncHandler(async(req,res)=>{
  const result=await createPushCampaign(db,req.user!.id,req.body);ok(res,result,result.replayed?200:201);
 }));
 return router;
}
