const {Client}=require('pg');
const {randomBytes,createCipheriv,publicEncrypt,constants}=require('node:crypto');
const publicKey="-----BEGIN PUBLIC KEY-----\nMIIBojANBgkqhkiG9w0BAQEFAAOCAY8AMIIBigKCAYEA3y2xuTochmxdiRXTGeWk\njVGJM88Ve/vfzEvetpg96oEk5xezP0CDpttLF+LysD5rdjIa9MtGfc5DHtEKZb2j\ntpC5BuUUksTcOl+zQdkME572k9kEWEBUkLzIai9kv5nyysKM9JqG95bHEHbDracl\nRiRLMpSF7xKwvm5L1Wqed4XSh3Di/LUHw7UBeG59ymtnMGS4h1liALQZ1W7unOSQ\n6Yf6iz+7WwM+1/weThOXkGYNOG35w7V0wt+Gy34w9scNVSAXLskk2GxtltHPQrs/\n+oQmLNL9hc4EPotG/mla5mjULrsNrVn3q+MB9UXQroooJxuyUigCn5vspeB8Vrcv\nqiHKMOF5Q5p2RvRh076oBzPm2lBRUNEHderw0B0ahKq9b8M3Y57+7Y0NBGRe0+l4\n+zXu7aqPR4r1t5lLySlEAKCbK5wv4UhrcVUDTp/JIxIBuH0Gn7PVUNZyYn3Z4NJd\nok74PVqxDOtNbZmX/GwW55Ra9Dx4Vux6MDMxbbs7vYY1AgMBAAE=\n-----END PUBLIC KEY-----\n";
(async()=>{
 const db=new Client({connectionString:process.env.DATABASE_URL});await db.connect();
 try{
  await db.query('BEGIN READ ONLY');
  const {rows:summary}=await db.query("SELECT resolution,status,COUNT(*)::int AS count,MIN(received_at) AS first,MAX(received_at) AS last FROM moon_ai_payment_callbacks GROUP BY 1,2 ORDER BY 1,2");
  const {rows:audit}=await db.query("SELECT payload->>'resolution' AS resolution,payload->>'status' AS status,COUNT(*)::int AS count,COUNT(*) FILTER(WHERE payload->>'duplicate'='true')::int AS repeats FROM audit_logs WHERE action='payment.webhook.moon_ai_kaspi' GROUP BY 1,2 ORDER BY 1,2");
  const {rows:notifications}=await db.query(`SELECT COUNT(*)::int AS count,MIN(created_at) AS first,MAX(created_at) AS last,
   COUNT(*) FILTER(WHERE body_ru LIKE 'Подходящий%')::int AS missing,
   COUNT(*) FILTER(WHERE body_ru LIKE 'Номер%')::int AS ambiguous FROM notifications WHERE title_ru='Платёж MooonAI: нужна ручная проверка'`);
  const {rows:cases}=await db.query(`
    SELECT c.id::text AS callback, c.resolution,c.status,c.amount,c.phone,c.event_time,c.received_at,c.payload->>'paymentId' AS provided_id,
      (SELECT jsonb_agg(jsonb_build_object('at',n.created_at,'role',n.role,'title',n.title_ru) ORDER BY n.created_at)
       FROM notifications n WHERE n.dedupe_key IN ('admin-event-admin-moon-match:'||c.id,'admin-event-superadmin-moon-match:'||c.id)) AS notices,
      (SELECT jsonb_agg(x) FROM (
        SELECT p.numeric_id,p.provider,p.status,p.amount,p.created_at,p.invoice_requested_at,p.paid_at,p.applied_at,p.approval_source,
          p.id::text=c.payload->>'paymentId' AS id_match,p.id=ANY(c.candidate_ids) AS candidate,
          regexp_replace(COALESCE(p.invoice_phone,''),'[^0-9]','','g')=c.phone AS invoice_phone_match,
          regexp_replace(COALESCE(u.phone,''),'[^0-9]','','g')=c.phone AS account_phone_match,
          right(regexp_replace(COALESCE(p.invoice_phone,''),'[^0-9]','','g'),4) AS invoice_tail,
          o.numeric_id AS order_number,p.payload->>'kind' AS kind,
          (SELECT jsonb_agg(jsonb_build_object('type',pe.event_type,'status',pe.status,'at',pe.created_at) ORDER BY pe.created_at) FROM payment_events pe WHERE pe.payment_id=p.id) AS events,
          (SELECT jsonb_agg(jsonb_build_object('state',m.state,'created',m.created_at,'finished',m.finished_at,'failure',m.failure_code) ORDER BY m.created_at) FROM moon_ai_outbox m WHERE m.payment_id=p.id AND m.kind='invoice') AS outbox
        FROM payments p LEFT JOIN app_users u ON u.id=p.customer_id LEFT JOIN service_orders o ON o.id=p.order_id
        WHERE p.id=ANY(c.candidate_ids) OR p.id::text=c.payload->>'paymentId' OR
        (p.created_at BETWEEN c.event_time-INTERVAL '10 days' AND c.event_time+INTERVAL '5 days'
        AND (regexp_replace(COALESCE(p.invoice_phone,''),'[^0-9]','','g')=c.phone OR regexp_replace(COALESCE(u.phone,''),'[^0-9]','','g')=c.phone))
        ORDER BY abs(EXTRACT(EPOCH FROM(COALESCE(p.invoice_requested_at,p.created_at)-c.event_time))) LIMIT 25) x) AS related,
      (SELECT jsonb_agg(x) FROM (
        SELECT m.resolution,m.status,m.amount,m.event_time,m.received_at,p.numeric_id
        FROM moon_ai_payment_callbacks m LEFT JOIN payments p ON p.id=m.payment_id WHERE m.id<>c.id AND m.phone=c.phone
         AND m.event_time BETWEEN c.event_time-INTERVAL '3 days' AND c.event_time+INTERVAL '3 days'
        ORDER BY m.event_time LIMIT 30) x) AS other_callbacks
    FROM moon_ai_payment_callbacks c WHERE c.resolution<>'matched' ORDER BY c.received_at DESC`);
  const {rows:crossChecks}=await db.query(`
    SELECT p.numeric_id, p.status, p.provider, p.amount, p.approval_source, p.applied_at,p.paid_at,cp.status AS package_status,
      (SELECT array_agg(o.numeric_id ORDER BY o.numeric_id) FROM service_orders o WHERE o.customer_package_id=cp.id) AS orders,
      (SELECT jsonb_agg(jsonb_build_object('action',al.action,'at',al.created_at,'source',COALESCE(al.payload->>'source',al.payload->>'actorKind'),'resolution',al.payload->>'resolution','status',al.payload->>'status') ORDER BY al.created_at) FROM audit_logs al WHERE al.entity_type='payment' AND al.entity_id=p.id::text) AS audit,
      (SELECT jsonb_agg(jsonb_build_object('status',cb.status,'resolution',cb.resolution,'at',cb.event_time) ORDER BY cb.event_time)
       FROM moon_ai_payment_callbacks cb WHERE cb.payment_id=p.id OR cb.payload->>'paymentId'=p.id::text) AS callbacks
    FROM payments p LEFT JOIN customer_packages cp ON cp.id=p.customer_package_id
    WHERE p.numeric_id IN (58,98,127,128,129,190,192) ORDER BY p.numeric_id`);
  const {rows:legacy}=await db.query(`SELECT created_at,entity_id,payload->>'status' AS status,payload->>'resolution' AS resolution
    FROM audit_logs WHERE action='payment.webhook.moon_ai_kaspi'
    AND (payload->>'resolution'='ambiguous' OR payload->>'resolution' IS NULL) ORDER BY created_at`);
  const {rows:delivery}=await db.query(`SELECT COUNT(*)::int AS notices,COUNT(d.delivered_at)::int AS processed,
   COUNT(*) FILTER (WHERE d.last_error IS NOT NULL)::int AS errors 
   FROM notifications n LEFT JOIN notification_deliveries d ON d.notification_id=n.id
   WHERE n.title_ru='Платёж MooonAI: нужна ручная проверка'`);
  const key=randomBytes(32),iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',key,iv);
  const encrypted=Buffer.concat([cipher.update(JSON.stringify({summary,audit,notifications,cases,crossChecks,legacy,delivery})),cipher.final()]);
  const wrapped=publicEncrypt({key:publicKey,padding:constants.RSA_PKCS1_OAEP_PADDING,oaepHash:'sha256'},key);
  const chunks=[wrapped,iv,cipher.getAuthTag(),encrypted].map(b=>b.toString('base64')).join('.').match(/.{1,5000}/g);
  for(const chunk of chunks)console.log('MOON_AUDIT '+chunk);
  await db.query('ROLLBACK');
 }finally{await db.end();}
})().catch(e=>{console.error(e.code??'audit_failed');process.exitCode=1;});
