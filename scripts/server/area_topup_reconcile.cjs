const {Database}=require('/app/dist/infrastructure/db/Database.js');
const {createAreaTopups,notifyAreaTopups}=require('/app/dist/modules/areaTopups.js');
const {NotificationService}=require('/app/dist/modules/domainServices.js');
const {FcmService}=require('/app/dist/modules/integrations.js');

async function main(){
  const db=new Database(process.env.DATABASE_URL);
  try {
    const result=await db.transaction(async tx=>{
      const {rows:[reference]}=await tx.query(`
        SELECT p.customer_id,cp.address_id
        FROM payments p JOIN customer_packages cp ON cp.id=p.customer_package_id AND cp.purchase_payment_id=p.id
        WHERE p.numeric_id=$1 AND p.status='paid' AND p.amount=7200
          AND cp.purchase_config->>'area'='60'`,[222]);
      if(!reference) throw Error('original_purchase_mismatch');
      const {rows:[check]}=await tx.query(`
        SELECT id FROM quality_check_requests
        WHERE customer_id=$1 AND address_id=$2 AND status='approved' AND approved_area=70
        ORDER BY updated_at DESC LIMIT 1 FOR UPDATE`,[reference.customer_id,reference.address_id]);
      if(!check) throw Error('approved_review_missing');
      await tx.query('SELECT id FROM app_users WHERE id=$1 FOR UPDATE',[reference.customer_id]);
      const {rows:[address]}=await tx.query(`
        SELECT * FROM customer_addresses WHERE id=$1 AND user_id=$2 AND verified_area=70 FOR UPDATE`,
        [reference.address_id,reference.customer_id]);
      if(!address) throw Error('verified_area_changed');
      const topups=await createAreaTopups(tx,reference.customer_id,address,70,check.id,222);
      if(topups.length===1) {
        await tx.query('UPDATE quality_check_requests SET recalculation_amount=$2,updated_at=NOW() WHERE id=$1',[check.id,topups[0].amount]);
        await tx.query(`INSERT INTO audit_logs(action,entity_type,entity_id,payload)
          SELECT 'area.topup_reconciled','payment',p.id::text,jsonb_build_object('originalPaymentNumber',222,'amount',p.amount)
          FROM payments p WHERE p.id=$1 AND NOT EXISTS
            (SELECT 1 FROM audit_logs a WHERE a.action='area.topup_reconciled' AND a.entity_id=p.id::text)`,[topups[0].id]);
      }
      return {userId:reference.customer_id,topups};
    });
    await notifyAreaTopups(new NotificationService(db,new FcmService()),result.userId,70,result.topups);
    const {rows}=await db.query(`SELECT p.numeric_id,p.amount,p.status,
      EXISTS(SELECT 1 FROM notifications WHERE dedupe_key='area-topup:'||p.id::text) AS notified
      FROM payments p WHERE p.id=ANY($1::uuid[])`,[result.topups.map(p=>p.id)]);
    console.log('AREA_TOPUP='+JSON.stringify(rows));
  } finally {await db.close();}
}
main().catch(error=>{console.error(error.code??error.message);process.exitCode=1;});
