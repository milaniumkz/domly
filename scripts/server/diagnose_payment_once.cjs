// Owner-authorized read-only diagnosis. Selector is encrypted outside this script.
const {Pool}=require('pg');
(async()=>{
 const selector=JSON.parse(process.env.PAYMENT_DIAG_SELECTOR_ONCE||'null');
 if(!selector||!/^\+7\d{10}$/.test(selector.phone)||!/^\d{4}-\d{2}-\d{2}$/.test(selector.day))throw Error('invalid_selector');
 const db=new Pool({connectionString:process.env.DATABASE_URL});const c=await db.connect();
 try{
  await c.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');await c.query("SET LOCAL statement_timeout='15s'");
  const users=(await c.query("SELECT id FROM app_users WHERE role='customer' AND regexp_replace(phone,'[^0-9]','','g')=regexp_replace($1,'[^0-9]','','g')",[selector.phone])).rows;
  const report={checkedAt:new Date().toISOString(),matchedAccounts:users.length};
  if(users.length===1){
   const user=users[0].id;
   report.payments=(await c.query(`SELECT p.id,p.numeric_id,p.provider,p.status,p.amount,p.bonus_amount,p.created_at,p.updated_at,p.paid_at,p.approved_at,p.applied_at,p.approval_source,p.invoice_requested_at,
    (p.external_id IS NOT NULL) AS has_external_id,p.customer_package_id,p.order_id,
    ARRAY(SELECT jsonb_object_keys(p.payload)) AS payload_keys,
    cp.status AS package_status,cp.purchase_payment_id,cp.total_cleanings,cp.available_cleanings
    FROM payments p LEFT JOIN customer_packages cp ON cp.id=p.customer_package_id
    WHERE p.customer_id=$1 AND p.created_at>=($2::date-1)::timestamp AT TIME ZONE 'Asia/Almaty'
    ORDER BY p.created_at DESC LIMIT 20`,[user,selector.day])).rows;
   const ids=report.payments.map(p=>p.id);
   report.events=(await c.query(`SELECT payment_id,provider,event_type,status,created_at FROM payment_events WHERE payment_id=ANY($1::uuid[]) ORDER BY created_at`,[ids])).rows;
   report.packages=(await c.query(`SELECT id,status,total_cleanings,available_cleanings,purchase_payment_id,created_at,updated_at FROM customer_packages WHERE customer_id=$1 ORDER BY created_at DESC LIMIT 10`,[user])).rows;
   report.callbacks=(await c.query(`SELECT payment_id,status,resolution,amount,event_time,received_at FROM moon_ai_payment_callbacks
    WHERE (payment_id=ANY($1::uuid[]) OR regexp_replace(phone,'[^0-9]','','g')=regexp_replace($2,'[^0-9]','','g'))
    AND received_at>=($3::date-1)::timestamp AT TIME ZONE 'Asia/Almaty' ORDER BY received_at DESC LIMIT 30`,[ids,selector.phone,selector.day])).rows;
   report.delivery=(await c.query(`SELECT payment_id,kind,state,failure_code,created_at,started_at,finished_at FROM moon_ai_outbox WHERE payment_id=ANY($1::uuid[]) ORDER BY created_at`,[ids])).rows;
  }
  await c.query('ROLLBACK');
  const crypto=require('crypto'),key=crypto.randomBytes(32),iv=crypto.randomBytes(12);
  const cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
  const ciphertext=Buffer.concat([cipher.update(JSON.stringify(report),'utf8'),cipher.final()]);
  const wrapped=crypto.publicEncrypt({key:Buffer.from(process.env.REPORT_PUBLIC_KEY_B64,'base64'),oaepHash:'sha256',padding:crypto.constants.RSA_PKCS1_OAEP_PADDING},key);
  console.log(JSON.stringify({alg:'RSA-OAEP-SHA256+A256GCM',key:wrapped.toString('base64'),iv:iv.toString('base64'),tag:cipher.getAuthTag().toString('base64'),ciphertext:ciphertext.toString('base64')}));
 }finally{c.release();await db.end();}
})().catch(e=>{console.error('READ_ONLY_PAYMENT_DIAGNOSIS_FAILED',e.code||e.name);process.exitCode=1;});
