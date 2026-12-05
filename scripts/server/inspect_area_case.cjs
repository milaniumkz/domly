const {Client}=require('pg');
const {randomBytes,publicEncrypt,createCipheriv,constants}=require('node:crypto');
const publicKey="-----BEGIN PUBLIC KEY-----\nMIIBojANBgkqhkiG9w0BAQEFAAOCAY8AMIIBigKCAYEArWcT7AhUB46zp2k0ZvgW\nuBUXzULrO9jNGVQkQP4blpCZDGmrUEyDpyxy3vbsgUB//35sEiu66AkK7xOLhG3l\npFFdSD1BF8gGZDLW13W0TzjcOEvV2Dm9EyXx2q6cHQfRTr6Y31nAg57cMlQMal38\nDbG5XAutmVpxS04CUYPQCJHfNZNhK2QRxAfcFvqkhmJ6hMCm33GDIfgIvpN6bsUJ\nNL+/Y8Fa8Uw6snf+eUvk5ONadKAx2N4EKwbdMOQgFnEkQhI5Gi+IE7RYZN3Lwcag\n+FVZRQKw0UwF4buGY60qis1tF1XBFgo0162F24QLPTvZ8juPF5aF/FSegI7cJQTL\nJzvIX98h4QHhawZ3NsaGLt99K3AbPxXcqVLO9ue8BsHTqe+PEAlJ+nboH5vHZUqE\nsVvfppXH9N8VVjBL+RYB6iyzqdx3ElL/ZxayUPOANPWVMXFGmxElvIrg8ZLjtJil\nrxfpQYOl1zRVjjgRQnwnDKvEEY7Iw/RtI4ebDc91x3mFAgMBAAE=\n-----END PUBLIC KEY-----\n";
(async()=>{
 const db=new Client({connectionString:process.env.DATABASE_URL});
 await db.connect();
 try {
  await db.query('BEGIN READ ONLY');
  const report=(await db.query(`
    SELECT u.numeric_id,u.bonus_balance,u.status,
      (SELECT jsonb_agg(x) FROM (
        SELECT o.numeric_id,o.status,o.scheduled_date,o.completed_at,o.total_amount,o.payable_amount,o.base_amount,o.addon_amount,
        (SELECT p.numeric_id FROM payments p WHERE p.id=cp.purchase_payment_id) AS package_payment,
        k.name_ru AS package,
        (SELECT jsonb_agg(jsonb_build_object('title',a.title_ru,'status',oa.payment_status,'price',oa.price,'qty',oa.quantity)) FROM order_addons oa JOIN catalog_addons a ON a.id=oa.addon_id WHERE oa.order_id=o.id) addons,
        (SELECT jsonb_agg(jsonb_build_object('status',h.new_status,'at',h.created_at) ORDER BY h.created_at) FROM order_status_history h WHERE h.order_id=o.id) history
        FROM service_orders o LEFT JOIN customer_packages cp ON cp.id=o.customer_package_id LEFT JOIN catalog_packages k ON k.id=o.package_id
        WHERE o.customer_id=u.id ORDER BY o.created_at DESC LIMIT 12) x) AS orders,
      (SELECT jsonb_agg(x) FROM (
        SELECT p.numeric_id,p.provider,p.status,p.amount,p.bonus_amount,p.created_at,p.paid_at,p.applied_at,p.invoice_requested_at,p.external_id IS NOT NULL AS external_reference,
        o.numeric_id AS order_number,k.name_ru AS package,p.payload->>'kind' AS kind,
        (SELECT jsonb_agg(jsonb_build_object('type',e.event_type,'status',e.status,'at',e.created_at) ORDER BY e.created_at) FROM payment_events e WHERE e.payment_id=p.id) AS events
        FROM payments p LEFT JOIN service_orders o ON o.id=p.order_id LEFT JOIN customer_packages cp ON cp.id=p.customer_package_id LEFT JOIN catalog_packages k ON k.id=cp.package_id
        WHERE p.customer_id=u.id OR o.customer_id=u.id OR cp.customer_id=u.id ORDER BY p.created_at DESC LIMIT 15) x) AS payments,
      (SELECT jsonb_agg(x) FROM (
        SELECT b.type,b.amount,b.balance_after,b.reason_ru,b.created_at,o.numeric_id AS order_number,p.numeric_id AS payment_number
        FROM bonus_transactions b LEFT JOIN service_orders o ON o.id=b.order_id LEFT JOIN payments p ON p.id=b.payment_id
        WHERE b.user_id=u.id ORDER BY b.created_at DESC LIMIT 20) x) AS bonuses
    FROM app_users u WHERE u.role='customer'
      AND encode(sha256(convert_to(regexp_replace(u.phone,'[^0-9]','','g'),'UTF8')),'hex')=$1`,[process.env.CASE_DIGEST])).rows;
  const key=randomBytes(32),iv=randomBytes(12), cipher=createCipheriv('aes-256-gcm',key,iv);
  const body=Buffer.concat([cipher.update(JSON.stringify(report)),cipher.final()]);
  const wrapped=publicEncrypt({key:publicKey,padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},key);
  console.log('PAYMENT_AUDIT '+[wrapped,iv,cipher.getAuthTag(),body].map(x=>x.toString('base64')).join('.'));
  await db.query('ROLLBACK');
 } finally {await db.end();}
})().catch(error=>{console.error(error.code??'audit_failed');process.exitCode=1;});
