const {Database}=require('/app/dist/infrastructure/db/Database.js');
async function main(){
 const db=new Database(process.env.DATABASE_URL);
 try {
  const result=await db.transaction(async tx=>{
   const {rows:[p]}=await tx.query(`
     SELECT p.id,p.status,p.amount,p.external_id,p.invoice_requested_at,p.payload,p.customer_id
     FROM payments p JOIN payments original ON original.id::text=p.payload->>'originalPaymentId'
     WHERE p.numeric_id=240 AND original.numeric_id=222 AND original.customer_id=p.customer_id
       AND p.payload->>'kind'='area_recalculation' AND p.amount=1200 FOR UPDATE OF p`);
   if(!p) throw Error('topup_mismatch');
   if(p.status==='cancelled' && p.payload.waivedByAdmin===true) return {status:p.status,amountDue:0};
   if(p.status!=='pending'||p.external_id||p.invoice_requested_at||p.payload.providerPayload||p.payload.paymentHtml)
     throw Error('topup_already_in_payment_flow:'+p.status);
   await tx.query(`UPDATE payments SET status='cancelled',
     payload=payload||'{"waivedByAdmin":true}'::jsonb,updated_at=NOW() WHERE id=$1`,[p.id]);
   await tx.query(`UPDATE quality_check_requests SET recalculation_amount=0,updated_at=NOW()
     WHERE id::text=$1 AND customer_id=$2 AND recalculation_amount=1200`,[p.payload.qualityCheckId,p.customer_id]);
   await tx.query(`DELETE FROM notifications WHERE user_id=$1 AND dedupe_key=$2 AND target_id=$3`,
     [p.customer_id,'area-topup:'+p.id,p.id]);
   await tx.query(`INSERT INTO audit_logs(action,entity_type,entity_id,payload)
     VALUES('area.topup_waived','payment',$1,jsonb_build_object('amount',1200,'originalPaymentNumber',222))`,[p.id]);
   return {status:'cancelled',amountDue:0};
  });
  console.log('AREA_TOPUP_WAIVER='+JSON.stringify(result));
 } finally {await db.close();}
}
main().catch(error=>{console.error(error.code??error.message);process.exitCode=1;});
