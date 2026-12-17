const {Database}=require('/app/dist/infrastructure/db/Database.js');
const {acceptMoonPaymentStatus}=require('/app/dist/modules/moonAi.js');
async function main(){
 const db=new Database(process.env.DATABASE_URL);
 try {
  const result=await db.atomic(async()=>{
    const {rows}=await db.query(`
      SELECT p.id AS payment_id,p.numeric_id,c.id,c.fingerprint,c.payload,c.amount,c.phone,c.event_time
      FROM payments p JOIN moon_ai_payment_callbacks c ON c.id::text=p.payload->'moonAiReview'->>'callbackId'
      JOIN moon_ai_outbox o ON o.payment_id=p.id AND o.kind='invoice' AND o.state='sent'
      WHERE (p.numeric_id,p.amount) IN ((247,10640),(248,14740)) AND p.status='invoice_requested'
        AND p.paid_at IS NULL AND c.amount=p.amount AND c.phone=regexp_replace(p.invoice_phone,'[^0-9]','','g')
        AND c.status='invoice_sent' AND c.resolution='not_found' AND c.payload->>'reviewReason'='outside_invoice_window'
        AND c.payload->>'paymentId'=p.id::text AND c.event_time=date_trunc('minute',p.invoice_requested_at)
        AND c.received_at BETWEEN o.started_at AND o.started_at+INTERVAL '2 minutes'
      ORDER BY p.numeric_id`);
    const verified=[];
    for(const row of rows){
      const updated=await acceptMoonPaymentStatus(db,{
        key:row.payment_id,status:'invoice_requested',amount:Number(row.amount),phone:row.phone,externalId:null,
        eventId:'moon:'+row.fingerprint,eventTime:row.event_time.toISOString(),
        payload:{phone:row.phone,amount:Number(row.amount),status:'invoice_sent',dateTime:row.event_time.toISOString(),paymentId:row.payment_id},
      });
      if(updated.status!=='invoice_requested'||updated.paid_at) continue;
      await db.query(`UPDATE moon_ai_payment_callbacks SET resolution='matched',payment_id=$2,
        candidate_ids=ARRAY[$2::uuid],payload=payload-'reviewReason' WHERE id=$1`,[row.id,row.payment_id]);
      await db.query(`UPDATE payments SET payload=payload-'moonAiReview'
        WHERE id=$1 AND payload->'moonAiReview'->>'callbackId'=$2`,[row.payment_id,row.id]);
      verified.push({number:row.numeric_id,status:updated.status});
    }
    return verified;
  });
  console.log('KASPI_REVIEW_CLEARED='+JSON.stringify(result));
 } finally{await db.close();}
}
main().catch(e=>{console.error(e.code??e.message);process.exitCode=1;});
