const {Database}=require('/app/dist/infrastructure/db/Database.js');
const fingerprint='709da1b656836be26662f8b09678b70d48397fb3d074c1c9ff2bc39e673c255c';
async function main(){
 const db=new Database(process.env.DATABASE_URL);
 try {
  const accounts=(await db.query(`
     SELECT id,role,is_phone_verified,status,gift_balance,store_review_only
     FROM app_users WHERE deleted_at IS NULL AND encode(sha256(convert_to(right(regexp_replace(phone,'[^0-9]','','g'),10),'UTF8')),'hex')=$1
   `,[fingerprint])).rows;
  const customer=accounts.find(row=>row.role==='customer');
  const gifts=(await db.query(`
    SELECT g.amount,p.numeric_id,p.status,g.issued_at IS NOT NULL AS issued,g.redeemed_at IS NOT NULL AS activated,
      g.sent_at IS NOT NULL AS sent,g.share_enabled
    FROM gift_certificates g JOIN payments p ON p.id=g.payment_id
    WHERE encode(sha256(convert_to(right(regexp_replace(g.recipient_phone,'[^0-9]','','g'),10),'UTF8')),'hex')=$1
    ORDER BY g.created_at DESC LIMIT 12`,[fingerprint])).rows;
  const verifiedAddress=customer && (await db.query('SELECT 1 FROM customer_addresses WHERE user_id=$1 AND verified_area>0 LIMIT 1',[customer.id])).rows.length>0;
  const latestPurchases=customer && (await db.query(`
    SELECT p.numeric_id,p.status,p.amount,p.provider,p.payload->>'kind' AS kind,p.created_at,
      COALESCE((SELECT SUM(-b.gift_amount) FROM bonus_transactions b WHERE b.related_payment_id=p.id AND b.type='spend'),0) AS gift_spent
    FROM payments p WHERE p.customer_id=$1 ORDER BY p.created_at DESC LIMIT 8`,[customer.id])).rows;
  console.log('GIFT_ELIGIBILITY='+JSON.stringify({accounts:accounts.map(({id,...a})=>a),gifts,verifiedAddress,latestPurchases}));
 } finally {await db.close();}
}
main().catch(e=>{console.error(e.code??e.message);process.exitCode=1;});
