const {Pool}=require('pg');

const campaignKey='new_year_3000_2027';
const templateName='domly_new_year_3000_stores';
const pool=new Pool({connectionString:process.env.DATABASE_URL});

function required(name){const value=process.env[name];if(!value)throw Error(name+'_missing');return value;}
function sleep(ms){return new Promise(resolve=>setTimeout(resolve,ms));}
async function main(){
 const mode=process.argv[2];
 if(!['inspect','probe','push-inspect','push','send','resend-links'].includes(mode))throw Error('invalid_mode');
 const recipientsSql=`u.role='customer' AND u.is_phone_verified AND u.deleted_at IS NULL
   AND u.status<>'blocked' AND NOT u.store_review_only AND u.phone ~ '^\\+7[0-9]{10}$'`;
 const counts=(await pool.query(`SELECT
   (SELECT COUNT(*)::int FROM app_users u WHERE ${recipientsSql}) AS registered_customers,
   (SELECT COUNT(*)::int FROM app_users u WHERE ${recipientsSql}
      AND COALESCE(u.settings->>'whatsappOptOut','false')='true') AS opted_out,
   (SELECT COUNT(*)::int FROM gift_certificate_campaign_awards a
      JOIN gift_certificate_campaigns c ON c.campaign_key=a.campaign_key
      WHERE a.campaign_key=$1 AND a.amount=3000) AS issued_certificates,
   (SELECT COUNT(*)::int FROM app_users u WHERE ${recipientsSql}
      AND NOT EXISTS(SELECT 1 FROM gift_certificate_campaign_awards a
        WHERE a.campaign_key=$1 AND a.user_id=u.id)) AS missing_certificates,
   (SELECT COALESCE(json_agg(json_build_object('status',state.status,'failure_code',state.failure_code,'count',state.count)),'[]'::json)
      FROM (SELECT status,failure_code,COUNT(*)::int AS count FROM gift_certificate_campaign_deliveries
        WHERE campaign_key=$1 GROUP BY status,failure_code ORDER BY status,failure_code) state) AS delivery_states`,[campaignKey])).rows[0];
 if(mode==='inspect'){
   const e=process.env;
   const base=`https://app.moonai.kz/api/v1/organizations/${required('MOON_AI_ORGANIZATION_ID')}/agents/${required('MOON_AI_AGENT_ID')}`;
   const auth={Authorization:`Bearer ${required('MOON_AI_REST_API_KEY')}`};
   const channel=`${base}/channels/${required('MOON_AI_WABA_CHANNEL_ID')}/whatsapp-templates`;
   const refresh=await fetch(`${channel}/refresh-statuses`,{method:'POST',headers:auth,signal:AbortSignal.timeout(30000)});
   if(!refresh.ok)throw Error('template_refresh_http_'+refresh.status);
   const response=await fetch(channel,{headers:auth,signal:AbortSignal.timeout(30000)});
   if(!response.ok)throw Error('template_lookup_http_'+response.status);
   const data=await response.json();
   const template=(data.templates||[]).find(t=>t.name===templateName&&t.status==='APPROVED');
   if(!template)throw Error('approved_campaign_template_missing');
   console.log('NEW_YEAR_CAMPAIGN_PREFLIGHT='+JSON.stringify({
     template:{id:template.id,name:template.name,status:template.status,language:template.language,components:template.components},
     counts,
   }));
   if(Number(counts.missing_certificates)>0)throw Error('certificate_awards_incomplete');
   return;
 }

 if(mode==='push-inspect'){
   const pushCounts=(await pool.query(`SELECT
     (SELECT COUNT(*)::int FROM gift_certificate_campaign_awards a JOIN app_users u ON u.id=a.user_id
       WHERE a.campaign_key=$1 AND u.deleted_at IS NULL AND u.status<>'blocked' AND u.role='customer' AND NOT u.store_review_only) AS eligible,
     (SELECT COUNT(*)::int FROM notifications n JOIN gift_certificate_campaign_awards a
       ON n.dedupe_key='admin-push:'||a.id::text WHERE a.campaign_key=$1 AND n.target_type='gift_certificate') AS already_notified,
     (SELECT COUNT(*)::int FROM notification_deliveries d JOIN notifications n ON n.id=d.notification_id
       JOIN gift_certificate_campaign_awards a ON n.dedupe_key='admin-push:'||a.id::text
       WHERE a.campaign_key=$1 AND n.target_type='gift_certificate' AND d.delivered_at IS NOT NULL) AS processed,
     (SELECT COUNT(*)::int FROM notification_deliveries d JOIN notifications n ON n.id=d.notification_id
       JOIN gift_certificate_campaign_awards a ON n.dedupe_key='admin-push:'||a.id::text
       WHERE a.campaign_key=$1 AND n.target_type='gift_certificate' AND d.delivered_at IS NULL) AS pending,
     (SELECT COUNT(*)::int FROM notification_deliveries d JOIN notifications n ON n.id=d.notification_id
       JOIN gift_certificate_campaign_awards a ON n.dedupe_key='admin-push:'||a.id::text
       WHERE a.campaign_key=$1 AND n.target_type='gift_certificate' AND d.last_error IS NOT NULL) AS retrying,
     (SELECT COUNT(DISTINCT x.user_id)::int FROM notification_push_acceptances x JOIN notifications n ON n.id=x.notification_id
       JOIN gift_certificate_campaign_awards a ON n.dedupe_key='admin-push:'||a.id::text
       WHERE a.campaign_key=$1 AND n.target_type='gift_certificate') AS fcm_accepted,
     (SELECT COUNT(DISTINCT f.user_id)::int FROM notification_push_attempts f JOIN notifications n ON n.id=f.notification_id
       JOIN gift_certificate_campaign_awards a ON n.dedupe_key='admin-push:'||a.id::text
       WHERE a.campaign_key=$1 AND n.target_type='gift_certificate' AND f.failed) AS push_failed,
     (SELECT COUNT(DISTINCT f.user_id)::int FROM notification_push_attempts f JOIN notifications n ON n.id=f.notification_id
       JOIN gift_certificate_campaign_awards a ON n.dedupe_key='admin-push:'||a.id::text
       WHERE a.campaign_key=$1 AND n.target_type='gift_certificate' AND f.attempted) AS push_attempted,
     (SELECT COUNT(*)::int FROM notification_deliveries d JOIN notifications n ON n.id=d.notification_id
       JOIN gift_certificate_campaign_awards a ON n.dedupe_key='admin-push:'||a.id::text
       LEFT JOIN notification_push_acceptances x ON x.notification_id=n.id AND x.user_id=n.user_id
       LEFT JOIN notification_push_attempts f ON f.notification_id=n.id AND f.user_id=n.user_id
       WHERE a.campaign_key=$1 AND n.target_type='gift_certificate' AND d.delivered_at IS NOT NULL
         AND x.user_id IS NULL AND f.failed IS DISTINCT FROM TRUE) AS push_unconfirmed`,[campaignKey])).rows[0];
   console.log('NEW_YEAR_PUSH_PREFLIGHT='+JSON.stringify(pushCounts));
   return;
 }

 if(mode==='push'){
   const release=required('EXPECTED_RELEASE');
   if(process.env.APP_RELEASE!==release)throw Error('deployed_release_mismatch');
   const result=(await pool.query(`WITH cohort AS (
       SELECT a.id AS award_id,a.user_id FROM gift_certificate_campaign_awards a
       JOIN app_users u ON u.id=a.user_id
       WHERE a.campaign_key=$1 AND a.amount=3000 AND u.deleted_at IS NULL AND u.status<>'blocked'
         AND u.role='customer' AND NOT u.store_review_only
     ), inserted AS (
       INSERT INTO notifications(user_id,title_ru,title_kk,body_ru,body_kk,target_type,target_id,dedupe_key)
       SELECT user_id,'🎁 Вам доступен подарочный сертификат!','🎁 Сізге сыйлық сертификаты қолжетімді!',
         'Новогодний сертификат DomLY на 3 000 ₸ ждёт вас. Откройте раздел «Подарки» в приложении.',
         'DomLY жаңа жылдық 3 000 ₸ сертификаты сізді күтуде. Қолданбадағы «Сыйлықтар» бөлімін ашыңыз.',
         'gift_certificate',award_id::text,'admin-push:'||award_id::text FROM cohort
       ON CONFLICT(user_id,dedupe_key) DO NOTHING RETURNING id,user_id,target_id,dedupe_key
     ), queued AS (
       INSERT INTO notification_deliveries(notification_id,payload)
       SELECT id,jsonb_build_object('userId',user_id,'titleRu','🎁 Вам доступен подарочный сертификат!',
         'titleKk','🎁 Сізге сыйлық сертификаты қолжетімді!',
         'bodyRu','Новогодний сертификат DomLY на 3 000 ₸ ждёт вас. Откройте раздел «Подарки» в приложении.',
         'bodyKk','DomLY жаңа жылдық 3 000 ₸ сертификаты сізді күтуде. Қолданбадағы «Сыйлықтар» бөлімін ашыңыз.',
         'targetType','gift_certificate','targetId',target_id,'dedupeKey',dedupe_key,'promotionSound',true)
       FROM inserted ON CONFLICT(notification_id) DO NOTHING RETURNING notification_id
     ) SELECT (SELECT COUNT(*)::int FROM cohort) AS recipients,
       (SELECT COUNT(*)::int FROM inserted) AS notifications_created,
       (SELECT COUNT(*)::int FROM queued) AS queued`,[campaignKey])).rows[0];
   const final=(await pool.query(`SELECT COUNT(*)::int AS total,
       COUNT(*) FILTER(WHERE d.delivered_at IS NOT NULL)::int AS processed,
       COUNT(*) FILTER(WHERE d.delivered_at IS NULL)::int AS pending,
       COUNT(*) FILTER(WHERE d.delivered_at IS NULL AND d.last_error IS NOT NULL)::int AS retrying
     FROM gift_certificate_campaign_awards a JOIN notifications n ON n.dedupe_key='admin-push:'||a.id::text
     JOIN notification_deliveries d ON d.notification_id=n.id
     WHERE a.campaign_key=$1 AND n.target_type='gift_certificate'`,[campaignKey])).rows[0];
   console.log('NEW_YEAR_PUSH_RESULT='+JSON.stringify({created:result,delivery:final,sound:'promo_f_092',target:'client gifts screen'}));
   return;
 }

 if(mode==='probe'){
   const e=process.env;
   const base=`https://app.moonai.kz/api/v1/organizations/${required('MOON_AI_ORGANIZATION_ID')}/agents/${required('MOON_AI_AGENT_ID')}`;
   const auth={Authorization:`Bearer ${required('MOON_AI_REST_API_KEY')}`};
   const row=(await pool.query(`SELECT provider_thread_id FROM gift_certificate_campaign_deliveries
     WHERE campaign_key=$1 AND status='enqueued' AND provider_thread_id IS NOT NULL ORDER BY updated_at DESC LIMIT 1`,[campaignKey])).rows[0];
   if(!row)throw Error('no_enqueued_thread_to_probe');
   const response=await fetch(`${base}/threads/${encodeURIComponent(row.provider_thread_id)}`,{headers:auth,signal:AbortSignal.timeout(30000)});
   if(!response.ok)throw Error('thread_lookup_http_'+response.status);
   const thread=await response.json();
   const messagesResponse=await fetch(`${base}/threads/${encodeURIComponent(row.provider_thread_id)}/messages`,{headers:auth,signal:AbortSignal.timeout(30000)});
   const messages=messagesResponse.ok?await messagesResponse.json().catch(()=>null):{http_status:messagesResponse.status};
   const pick=(value)=>{
     if(!value||typeof value!=='object')return typeof value==='string'?value:null;
     const out={};
     for(const [key,item] of Object.entries(value)){
       if(/text|body|phone|name|email|contact|recipient|customer|content/i.test(key))continue;
       if(/status|state|deliver|fail|error|sent|read|created|updated|at|timestamp/i.test(key)){
         if(typeof item==='string'||typeof item==='number'||typeof item==='boolean')out[key]=item;
       }else if(Array.isArray(item))out[key]={array_length:item.length,first:item.length?pick(item[0]):null};
       else if(item&&typeof item==='object')out[key]=pick(item);
     }
     return out;
   };
   const firstMessage=Array.isArray(messages?.results)?messages.results[0]:null;
   let messageDetails=null;
   if(typeof firstMessage?.id==='string'&&firstMessage.id.length<200){
     const detailResponse=await fetch(`${base}/messages/${encodeURIComponent(firstMessage.id)}`,{headers:auth,signal:AbortSignal.timeout(30000)});
     const detail=detailResponse.ok?await detailResponse.json().catch(()=>null):null;
     messageDetails={http_status:detailResponse.status,fields:detail&&typeof detail==='object'?Object.keys(detail).filter(k=>!/text|body|phone|name|email|content|contact|recipient|customer/i.test(k)):[],status_fields:pick(detail)};
   }
   console.log('NEW_YEAR_PROVIDER_STATUS_PROBE='+JSON.stringify({thread:pick(thread),messages:{http_status:messagesResponse.status,fields:messages&&typeof messages==='object'?Object.keys(messages):[],first_fields:firstMessage&&typeof firstMessage==='object'?Object.keys(firstMessage).filter(k=>!/text|body|phone|name|email|content|contact|recipient|customer/i.test(k)):[],status_fields:pick(messages)},messageDetails}));
   return;
 }

 const release=required('EXPECTED_RELEASE');
 if(process.env.APP_RELEASE!==release)throw Error('deployed_release_mismatch');
 if(Number(counts.missing_certificates)>0)throw Error('certificate_awards_incomplete');
 const e=process.env;
 const base=`https://app.moonai.kz/api/v1/organizations/${required('MOON_AI_ORGANIZATION_ID')}/agents/${required('MOON_AI_AGENT_ID')}`;
 const auth={Authorization:`Bearer ${required('MOON_AI_REST_API_KEY')}`,'Content-Type':'application/json'};
 const templateResponse=await fetch(`${base}/channels/${required('MOON_AI_WABA_CHANNEL_ID')}/whatsapp-templates`,{headers:auth,signal:AbortSignal.timeout(30000)});
 if(!templateResponse.ok)throw Error('template_lookup_http_'+templateResponse.status);
 const templateData=await templateResponse.json();
 const template=(templateData.templates||[]).find(t=>t.name===templateName&&t.status==='APPROVED');
 if(!template)throw Error('approved_campaign_template_missing');
 const body=(template.components||[]).find(c=>c.type==='BODY')?.text||'';
 if(!/3\s*000\s*₸|3\s*000\s*тенге/i.test(body))throw Error('approved_template_amount_mismatch');
 if(/\{\{\s*\d+\s*\}\}/.test(JSON.stringify(template.components||[])))throw Error('approved_template_has_unmapped_variables');

 if(mode==='resend-links'){
   const release=required('EXPECTED_RELEASE');
   if(process.env.APP_RELEASE!==release)throw Error('deployed_release_mismatch');
   // Re-send only the already persisted WhatsApp link-template cohort. This
   // branch deliberately does not insert, update, or redeem certificate awards.
   const todo=(await pool.query(`SELECT d.user_id,u.phone FROM gift_certificate_campaign_deliveries d
     JOIN app_users u ON u.id=d.user_id
     WHERE d.campaign_key=$1 AND d.status<>'opted_out' AND u.deleted_at IS NULL AND u.status<>'blocked'
       AND u.role='customer' AND NOT u.store_review_only
       AND COALESCE(u.settings->>'whatsappOptOut','false')<>'true'
     ORDER BY d.user_id`,[campaignKey])).rows;
   let enqueued=0,delivered=0,failed=0;
   for(let i=0;i<todo.length;i++){
     const row=todo[i];
     await pool.query(`UPDATE gift_certificate_campaign_deliveries SET status='sending',attempt_count=attempt_count+1,
       failure_code=NULL,updated_at=NOW() WHERE campaign_key=$1 AND user_id=$2 AND status<>'opted_out'`,[campaignKey,row.user_id]);
     try{
       const response=await fetch(`${base}/channels/${e.MOON_AI_WABA_CHANNEL_ID}/whatsapp-chat/initiate`,{
         method:'POST',headers:auth,body:JSON.stringify({phone:row.phone,template_id:String(template.id),variables:{},wait_for_delivery:false}),
         signal:AbortSignal.timeout(45000),
       });
       const result=await response.json().catch(()=>null);
       if(!response.ok||!result?.thread_id||!['enqueued','delivered'].includes(result.delivery_status)){
         const code=!response.ok?`http_${response.status}`:`delivery_${String(result?.delivery_status||'unknown').replace(/[^a-z_]/g,'').slice(0,48)}`;
         await pool.query(`UPDATE gift_certificate_campaign_deliveries SET status='failed',failure_code=$3,updated_at=NOW()
           WHERE campaign_key=$1 AND user_id=$2`,[campaignKey,row.user_id,code]);failed++;
       }else{
         const status=result.delivery_status;
         await pool.query(`UPDATE gift_certificate_campaign_deliveries SET status=$3,provider_thread_id=$4,updated_at=NOW()
           WHERE campaign_key=$1 AND user_id=$2`,[campaignKey,row.user_id,status,String(result.thread_id)]);
         if(status==='delivered')delivered++;else enqueued++;
       }
     }catch(error){
       const code=error?.name==='TimeoutError'?'timeout':'network_error';
       await pool.query(`UPDATE gift_certificate_campaign_deliveries SET status='failed',failure_code=$3,updated_at=NOW()
         WHERE campaign_key=$1 AND user_id=$2`,[campaignKey,row.user_id,code]);failed++;
     }
     if((i+1)%50===0)console.log('WhatsApp link resend progress:',JSON.stringify({processed:i+1,total:todo.length,enqueued,delivered,failed}));
     await sleep(500);
   }
   const final=(await pool.query(`SELECT status,COUNT(*)::int AS count FROM gift_certificate_campaign_deliveries
     WHERE campaign_key=$1 GROUP BY status ORDER BY status`,[campaignKey])).rows;
   console.log('NEW_YEAR_LINK_RESEND='+JSON.stringify({template:templateName,total:todo.length,enqueued,delivered,failed,states:final,certificates_changed:false}));
   return;
 }

 // Idempotently backfill eligible accounts, then persist the exact send cohort.
 await pool.query(`INSERT INTO gift_certificate_campaign_awards(campaign_key,user_id,amount)
   SELECT c.campaign_key,u.id,c.amount FROM gift_certificate_campaigns c JOIN app_users u
     ON ${recipientsSql} AND u.created_at<=c.ends_at
   WHERE c.campaign_key=$1 AND c.active ON CONFLICT(campaign_key,user_id) DO NOTHING`,[campaignKey]);
 await pool.query(`INSERT INTO gift_certificate_campaign_deliveries(campaign_key,user_id,status)
   SELECT $1,u.id,CASE WHEN COALESCE(u.settings->>'whatsappOptOut','false')='true' THEN 'opted_out' ELSE 'queued' END
   FROM app_users u WHERE ${recipientsSql} ON CONFLICT(campaign_key,user_id) DO NOTHING`,[campaignKey]);
 await pool.query(`UPDATE gift_certificate_campaign_deliveries d SET status='opted_out',updated_at=NOW()
   FROM app_users u WHERE d.campaign_key=$1 AND d.user_id=u.id AND d.status='queued'
     AND COALESCE(u.settings->>'whatsappOptOut','false')='true'`,[campaignKey]);
 await pool.query(`UPDATE gift_certificate_campaign_deliveries SET status='failed',failure_code='previous_attempt_interrupted',updated_at=NOW()
   WHERE campaign_key=$1 AND status='sending'`,[campaignKey]);
 // HTTP 4xx/5xx responses were explicitly rejected by the provider, so they
 // are safe to retry after a corrected template request. Never retry timeouts.
 await pool.query(`UPDATE gift_certificate_campaign_deliveries SET status='queued',failure_code=NULL,updated_at=NOW()
   WHERE campaign_key=$1 AND status='failed' AND failure_code ~ '^http_[0-9]{3}$'`,[campaignKey]);

 const todo=(await pool.query(`SELECT d.user_id,u.phone FROM gift_certificate_campaign_deliveries d
   JOIN app_users u ON u.id=d.user_id WHERE d.campaign_key=$1 AND d.status='queued'
   AND COALESCE(u.settings->>'whatsappOptOut','false')<>'true'
   ORDER BY d.user_id`,[campaignKey])).rows;
 let enqueued=0,delivered=0,failed=0;
 for(let i=0;i<todo.length;i++){
   const row=todo[i];
   await pool.query(`UPDATE gift_certificate_campaign_deliveries SET status='sending',attempt_count=attempt_count+1,
     failure_code=NULL,updated_at=NOW() WHERE campaign_key=$1 AND user_id=$2 AND status='queued'`,[campaignKey,row.user_id]);
   try{
     const response=await fetch(`${base}/channels/${e.MOON_AI_WABA_CHANNEL_ID}/whatsapp-chat/initiate`,{
       method:'POST',headers:auth,body:JSON.stringify({phone:row.phone,template_id:String(template.id),variables:{},wait_for_delivery:false}),
       signal:AbortSignal.timeout(45000),
     });
     const result=await response.json().catch(()=>null);
     if(!response.ok||!result?.thread_id||!['enqueued','delivered'].includes(result.delivery_status)){
       const code=!response.ok?`http_${response.status}`:`delivery_${String(result?.delivery_status||'unknown').replace(/[^a-z_]/g,'').slice(0,48)}`;
       await pool.query(`UPDATE gift_certificate_campaign_deliveries SET status='failed',failure_code=$3,updated_at=NOW()
         WHERE campaign_key=$1 AND user_id=$2`,[campaignKey,row.user_id,code]);failed++;
     }else{
       const status=result.delivery_status;
       await pool.query(`UPDATE gift_certificate_campaign_deliveries SET status=$3,provider_thread_id=$4,updated_at=NOW()
         WHERE campaign_key=$1 AND user_id=$2`,[campaignKey,row.user_id,status,String(result.thread_id)]);
       if(status==='delivered')delivered++;else enqueued++;
     }
   }catch(error){
     const code=error?.name==='TimeoutError'?'timeout':'network_error';
     await pool.query(`UPDATE gift_certificate_campaign_deliveries SET status='failed',failure_code=$3,updated_at=NOW()
       WHERE campaign_key=$1 AND user_id=$2`,[campaignKey,row.user_id,code]);failed++;
   }
   if((i+1)%50===0)console.log('WhatsApp campaign progress:',JSON.stringify({processed:i+1,total:todo.length,enqueued,delivered,failed}));
   await sleep(500);
 }
 const final=(await pool.query(`SELECT status,COUNT(*)::int AS count FROM gift_certificate_campaign_deliveries
   WHERE campaign_key=$1 GROUP BY status ORDER BY status`,[campaignKey])).rows;
 console.log('NEW_YEAR_CAMPAIGN_DELIVERY='+JSON.stringify({template:templateName,total:todo.length,enqueued,delivered,failed,states:final}));
}
main().catch(error=>{console.error('New Year certificate campaign failed:',String(error?.message||'unknown').replace(/[^a-zA-Z0-9_ -]/g,''));process.exitCode=1;}).finally(()=>pool.end());
