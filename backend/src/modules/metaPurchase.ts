import {createHash} from 'node:crypto';
import {Database} from '../infrastructure/db/Database';

const {META_MODE:mode, META_DATASET_ID:dataset, META_ACCESS_TOKEN:token,
  META_GRAPH_VERSION:version, META_TEST_CODE:test} = process.env;
export const metaEnabled = Boolean(token && /^\d+$/.test(dataset || '') &&
  /^v\d+\.\d+$/.test(version || '') && ((mode==='test' && test) || (mode==='live' && !test)));

export async function attachPurchase(db:Database, customer:string, body:any) {
  const {paymentId,extinfo:x,consent}=body || {};
  if(!metaEnabled || consent!==true || !Array.isArray(x) || x.length!==16 ||
    !x.every(s=>typeof s==='string' && s.length<=80) ||
    !['a2','i2'].includes(x[0]) || x[1]!=='com.domly.customer' || !x[4] ||
    !/^[0-9a-f-]{36}$/i.test(paymentId)) return;
  await db.query(`INSERT INTO meta_purchase_outbox(payment_id,mode,extinfo)
    SELECT id,$3,$4::jsonb FROM payments WHERE id=$1 AND customer_id=$2
    AND created_at>now()-interval '15 minutes' AND amount>0 AND provider IN ('bcc','kaspi')
    ON CONFLICT DO NOTHING`,[paymentId,customer,mode,JSON.stringify(x)]);
}

const hash=(s:string)=>createHash('sha256').update(s).digest('hex');
export async function processMeta(db:Database) {
  if(!metaEnabled) return;
  await db.query("DELETE FROM meta_purchase_outbox WHERE created_at<now()-interval '7 days'");
  for(let i=0;i<20;i++){
    const p=(await db.query<any>(`WITH candidate AS (
      SELECT o.payment_id,p.paid_at,p.amount,p.customer_id,u.phone
      FROM meta_purchase_outbox o JOIN payments p ON p.id=o.payment_id
      JOIN app_users u ON u.id=p.customer_id
      WHERE o.mode=$1 AND o.next_try<=now() AND p.status='paid' AND p.applied_at IS NOT NULL
      AND p.paid_at BETWEEN now()-interval '6 days' AND now() AND p.amount>0
      AND u.deleted_at IS NULL AND NOT u.store_review_only AND u.status<>'blocked'
      ORDER BY o.next_try LIMIT 1 FOR UPDATE OF o SKIP LOCKED)
      UPDATE meta_purchase_outbox o SET attempts=attempts+1,next_try=now()+interval '2 minutes'
      FROM candidate c WHERE c.payment_id=o.payment_id RETURNING c.*,o.extinfo,o.attempts`,[mode])).rows[0];
    if(!p) return;
    const phone=String(p.phone||'').replace(/\D/g,'');
    const event={event_name:'Purchase',event_id:'domly:purchase:'+p.payment_id,
      event_time:Math.floor(new Date(p.paid_at).getTime()/1000),action_source:'app',
      app_data:{extinfo:p.extinfo,advertiser_tracking_enabled:1,application_tracking_enabled:1},
      user_data:{external_id:[hash(p.customer_id)],...(phone?{ph:[hash(phone)]}:{})},
      custom_data:{currency:'KZT',value:Number(p.amount)}};
    let result='network',retry=true;
    try {
      const response=await fetch(`https://graph.facebook.com/${version}/${dataset}/events`,{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(8000),
        headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},
        body:JSON.stringify({data:[event],test_event_code:test||undefined})});
      const json:any=await response.json().catch(()=>null);
      result=response.ok && json?.events_received===1?'accepted':'http_'+response.status;
      retry=response.status===429 || response.status>=500 || json?.error?.is_transient===true;
    } catch { /* Don't log request data or credentials. */ }
    const delay=retry && p.attempts<8 ? 60*2**p.attempts : null;
    await db.query(`UPDATE meta_purchase_outbox SET result=$2,
      next_try=now()+$3::int*interval '1 second',
      extinfo=CASE WHEN $3::int IS NULL THEN NULL ELSE extinfo END
      WHERE payment_id=$1 AND attempts=$4 AND next_try IS NOT NULL`,[p.payment_id,result,delay,p.attempts]);
    if(result!=='accepted') break;
  }
}
