const {Database}=require('/app/dist/infrastructure/db/Database.js');
const {BonusService}=require('/app/dist/modules/domainServices.js');
const {resumeHomePurchase}=require('/app/dist/modules/homePurchase.js');
const {queueMoonInvoice,moonV11ChannelUrl}=require('/app/dist/modules/moonAi.js');
const {env}=require('/app/dist/common/env.js');
const {setTimeout:wait}=require('node:timers/promises');
const db=new Database(env.databaseUrl);

async function main(){
 if(!env.moonAiEnabled || env.moonAiChannelUrl===moonV11ChannelUrl)throw Error('Live MoonAI 1.0 is required');
 const previous=(await db.query(`SELECT p.* FROM payments p JOIN app_users u ON u.id=p.customer_id
   WHERE p.numeric_id=207 AND p.amount=64125 AND p.provider='kaspi' AND p.status='rejected'
    AND p.paid_at IS NULL AND lower(trim(u.full_name))='альмира'
    AND p.customer_package_id IS NOT NULL AND NOT u.store_review_only`)).rows[0];
 if(!previous?.invoice_phone)throw Error('Original payment did not match');
 const result=await resumeHomePurchase(db,previous.customer_id,previous.id);
 if(result.payload?.retryOfPaymentId!==previous.id || result.provider!=='kaspi' || Number(result.amount)!==64125) {
   throw Error('Existing checkout or price requires review; no invoice sent');
 }
 const payment=await db.atomic(async()=>{
   const locked=(await db.query('SELECT * FROM payments WHERE id=$1 FOR UPDATE',[result.id])).rows[0];
   if(!['pending','invoice_requested'].includes(locked.status))throw Error('Retry was already processed');
   if(locked.invoice_phone && locked.invoice_phone!==previous.invoice_phone)throw Error('The invoice phone changed');
   const updated=(await db.query("UPDATE payments SET invoice_phone=$2 WHERE id=$1 RETURNING *",[locked.id,previous.invoice_phone])).rows[0];
   await queueMoonInvoice(db,updated,'Оплата квартального пакета DomLY');
   await db.query(`INSERT INTO audit_logs(action,entity_type,entity_id,payload)
      VALUES('payment.kaspi_retry_requested','payment',$1,$2)`,[locked.id,{previousPayment:207,channel:'moonai_1_0'}]);
   return updated;
 });
 console.log(JSON.stringify({retryPayment:payment.numeric_id,amount:payment.amount,channel:'1.0',queued:true}));
 for(let attempt=0;attempt<13;attempt++){
   const seen=(await db.query(`SELECT p.status, m.state AS dispatch_state,m.failure_code,
    (SELECT json_agg(c.status ORDER BY c.received_at) FROM moon_ai_payment_callbacks c WHERE c.payment_id=p.id AND c.resolution='matched') callbacks
    FROM payments p LEFT JOIN moon_ai_outbox m ON m.payment_id=p.id AND m.kind='invoice'
    WHERE p.id=$1`,[payment.id])).rows[0];
   if(seen.callbacks?.length || ['failed','uncertain'].includes(seen.dispatch_state) || attempt===12){
     console.log(JSON.stringify({retryPayment:payment.numeric_id,...seen}));
     return;
   }
   await wait(4000);
 }
}
main().catch(e=>{console.error(e.code||e.message);process.exitCode=1;}).finally(()=>db.close());
