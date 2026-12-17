const {Database}=require('/app/dist/infrastructure/db/Database.js');
async function main(){
 const db=new Database(process.env.DATABASE_URL);
 try {
  const {rows}=await db.query(`
   SELECT p.numeric_id,p.amount,p.status payment_status,p.invoice_requested_at,
     c.status event_status,c.event_time,c.received_at,c.resolution,c.payload->>'reviewReason' reason,
     EXTRACT(EPOCH FROM (c.event_time-p.invoice_requested_at))::int event_delta_seconds,
     o.state delivery_state,o.started_at delivery_at,(c.payload->>'paymentId'=p.id::text) exact_id
   FROM payments p
   LEFT JOIN moon_ai_payment_callbacks c ON c.payment_id=p.id OR c.payload->>'paymentId'=p.id::text
   LEFT JOIN moon_ai_outbox o ON o.payment_id=p.id AND o.kind='invoice'
   WHERE p.amount IN (10640,14740) AND p.provider='kaspi'
     AND p.created_at BETWEEN '2026-12-17T16:26:00Z' AND '2026-12-17T16:32:00Z'
   ORDER BY p.numeric_id,c.received_at`);
  console.log('KASPI_REVIEW='+JSON.stringify(rows));
 } finally{await db.close();}
}
main().catch(e=>{console.error(e.code??e.message);process.exitCode=1;});
