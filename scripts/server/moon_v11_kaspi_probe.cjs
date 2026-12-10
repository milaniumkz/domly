const {Pool}=require('pg');
const {setTimeout:pause}=require('node:timers/promises');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});
const endpoint='https://app.moonai.kz/api/v1/channels/api/messages';
(async()=>{
 if(process.env.MOON_AI_CHANNEL_URL!==endpoint)throw Error('Expected active channel 1.1');
 const row=(await pool.query(`
  UPDATE moon_ai_outbox o SET payload=o.payload||jsonb_build_object('testDirectDispatchAt',NOW())
  FROM payments p WHERE o.payment_id=p.id AND p.numeric_id=212 AND p.amount=40
    AND p.payload->>'integrationProbe'='moonai-v11-live-test-20261210-after-cutover'
    AND o.kind='invoice' AND o.state='cancelled' AND o.failure_code='outside_service_zone'
    AND NOT o.payload ? 'testDirectDispatchAt'
  RETURNING o.id,o.payload->>'text' AS text,p.numeric_id`)).rows[0];
 if(!row?.text)throw Error('No matching unsent standalone test invoice');
 const source=(process.env.MOON_AI_SOURCE||'domly')+'_invoice';
 let response;
 try{
   response=await fetch(endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
    headers:{'X-API-Key':process.env.MOON_AI_CHANNEL_API_KEY,'Content-Type':'application/json'},
    body:JSON.stringify({thread_id:row.id,source,from_type:'user',message_type:'text',data:{text:row.text}})});
 }catch{console.log(JSON.stringify({testPayment:row.numeric_id,delivery:'unknown_no_retry'}));return;}
 const result=await response.json().catch(()=>null);
 const accepted=response.ok && result?.accepted===true && result.external_thread_id===row.id;
 if(accepted)await pool.query("UPDATE moon_ai_outbox SET state='sent',provider_thread_id=$2,finished_at=NOW(),failure_code=NULL WHERE id=$1",[row.id,result.thread_id??null]);
 console.log(JSON.stringify({testPayment:row.numeric_id,channelHttp:response.status,accepted}));
 for(let i=0;i<6;i++){
  const state=(await pool.query(`SELECT p.status,(SELECT json_agg(c.status) FROM moon_ai_payment_callbacks c WHERE c.payment_id=p.id) callbacks
   FROM payments p WHERE p.numeric_id=212`)).rows[0];
  if(state.callbacks || i===5){console.log(JSON.stringify({testPayment:row.numeric_id,...state}));break;}
  await pause(4000);
 }
})().catch(e=>{console.error(e.code||e.message);process.exitCode=1;}).finally(()=>pool.end());
