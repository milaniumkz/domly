const {Client}=require('pg');
(async()=>{
 const db=new Client({connectionString:process.env.DATABASE_URL});await db.connect();
 try{
  await db.query('BEGIN READ ONLY');
  const rows=(await db.query(`
    SELECT encode(sha256(convert_to(u.id::text,'UTF8')),'hex') AS account_key,
      u.role,u.status,
      COALESCE(u.full_name,'') ~* '(review|play|app[[:space:]_-]*store|экспресс)' AS named_store,
      COALESCE(u.full_name,'') ~* '(test|тест|demo|демо)' AS named_test,
      right(regexp_replace(u.phone,'[^0-9]','','g'),4) AS tail,
      (SELECT count(*)::int FROM order_offers o WHERE o.cleaner_id=u.id) AS offers,
      (SELECT count(*)::int FROM service_orders o WHERE o.cleaner_id=u.id) AS orders,
      (SELECT count(*)::int FROM order_team_members m WHERE m.cleaner_id=u.id) AS teams,
      (SELECT count(*)::int FROM cleaner_work_schedule_requests s WHERE s.cleaner_id=u.id) AS schedule_requests
    FROM app_users u
    WHERE u.deleted_at IS NULL AND
      COALESCE(u.full_name,'') ~* '(^|[[:space:]_-])(test|тест|review|play|demo|демо|app[[:space:]_-]*store|экспресс)'
    ORDER BY u.created_at DESC LIMIT 35
  `)).rows;
  console.log(JSON.stringify(rows));
  await db.query('ROLLBACK');
 }finally{await db.end();}
})().catch(error=>{console.error(error.code??'audit_failed');process.exitCode=1;});
