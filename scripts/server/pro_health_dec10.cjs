const {Pool}=require('pg');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});
(async()=>{
 const rows=(await pool.query(`
 SELECT p.numeric_id,p.amount,p.status,cp.status AS package_status,p.created_at,
  COALESCE(o.state,'none') AS dispatch,o.failure_code,
  (SELECT MAX(c.status) FROM moon_ai_payment_callbacks c WHERE c.payment_id=p.id AND c.resolution='matched') last_recorded_status,
  (SELECT COUNT(*)::int FROM payments newer WHERE newer.created_at>p.created_at
       AND newer.customer_package_id=p.customer_package_id AND newer.status IN ('pending','invoice_requested','paid')) newer_open_or_paid
 FROM payments p LEFT JOIN customer_packages cp ON cp.id=p.customer_package_id
 LEFT JOIN moon_ai_outbox o ON o.payment_id=p.id AND o.kind='invoice'
 WHERE p.provider='kaspi' AND p.paid_at IS NULL AND p.created_at>=NOW()-INTERVAL '36 hours'
 AND (p.status='rejected' OR o.state IN ('failed','uncertain'))
 AND NOT p.payload ? 'integrationProbe'
 ORDER BY p.created_at DESC LIMIT 30
 `)).rows;
 console.log(JSON.stringify({invoiceAudit:rows}));
})().catch(e=>{console.error(e.code||e.name);process.exitCode=1;}).finally(()=>pool.end());
