const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const marker = 'moonai-v11-kaspi-probe-20261209';

const {createHmac}=require('node:crypto');
const {env}=require('/app/dist/common/env.js');
const {verifyMoonChatWebhook,moonV11ChannelUrl}=require('/app/dist/modules/moonAi.js');
async function probe() {
  if(!/^mk_[A-Za-z0-9_-]+$/.test(channelKey))throw Error('Staged key missing');
  const raw=Buffer.from('{"event_type":"test"}');
  const headers={'x-moonai-signature':'sha256='+createHmac('sha256',channelKey).update(raw).digest('hex')};
  const live=await fetch('http://127.0.0.1:8080/api/v1/integrations/moon-ai/messages',{
    method:'POST',headers:{...headers,'Content-Type':'application/json'},body:raw,signal:AbortSignal.timeout(8000)});
  const liveCode=(await live.json()).code;
  // These assignments affect only this short-lived inspection process.
  env.moonAiChannelUrl=moonV11ChannelUrl;
  env.moonAiChannelApiKey=channelKey;
  verifyMoonChatWebhook(headers,raw);
  let changedBodyRejected=false;
  try {verifyMoonChatWebhook(headers,Buffer.from('{"event_type":"test","changed":true}'));} catch (e) {changedBodyRejected=e.code==='invalid_moon_signature';}
  if(!changedBodyRejected)throw Error('Changed body was accepted');
  const paymentValidator={};
  for(const status of ['invoice_sent','paid','cancelled']){
    // The missing phone deliberately stops validation before any DB write.
    const response=await fetch('http://127.0.0.1:8080/api/v1/payments/moon-ai/kaspi-status',{
      method:'POST',headers:{'X-MoonAI-Token':env.moonAiWebhookToken,'Content-Type':'application/json'},
      body:JSON.stringify({status,amount:40,dateTime:new Date().toISOString()}),signal:AbortSignal.timeout(8000)});
    paymentValidator[status]=(await response.json()).code;
  }
  console.log(JSON.stringify({liveHttp:live.status,liveCode,stagedSignatureVerified:true,changedBodyRejected,paymentValidator}));
}

async function main() {
  await probe();
  const report = await pool.query(`
    SELECT p.numeric_id,p.status,p.paid_at,p.applied_at,p.created_at,
      COALESCE((SELECT json_agg(json_build_object('status',c.status,'resolution',c.resolution,'samePayment',c.payment_id=p.id,'time',c.received_at) ORDER BY c.received_at)
       FROM moon_ai_payment_callbacks c WHERE c.phone=regexp_replace(p.invoice_phone,'[^0-9]','','g') AND c.amount=p.amount
       AND c.received_at>=p.created_at), '[]'::json) callbacks,
      COALESCE((SELECT json_agg(json_build_object('status',e.status,'type',e.event_type,'time',e.created_at))
       FROM payment_events e WHERE e.payment_id=p.id), '[]'::json) events,
      (SELECT MAX(c.received_at) FROM moon_ai_payment_callbacks c WHERE c.received_at>=p.created_at AND c.resolution='matched') last_other_matched
    FROM payments p WHERE p.payload->>'integrationProbe'=$1
  `,[marker]);
  console.log(JSON.stringify(report.rows));
}
main().catch(error=>{console.error(error.code || 'Kaspi probe inspection failed.');process.exitCode=1;}).finally(()=>pool.end());
