const {Client}=require('pg');
(async()=>{
 const db=new Client({connectionString:process.env.DATABASE_URL});
 await db.connect();
 try{
  await db.query('BEGIN READ ONLY');
  const rows=(await db.query(`
    SELECT right(regexp_replace(u.phone,'[^0-9]','','g'),4) AS phone_tail,
      (COALESCE(u.full_name,'') ~* '(test|тест|review|play|demo|демо)') AS appears_test,
      r.status AS schedule_status,r.created_at,r.week_start,u.status AS account_status,
      u.deleted_at IS NOT NULL AS deleted,p.verification_status,
      (SELECT jsonb_agg(x.key) FROM jsonb_object_keys(u.settings) x(key)) AS setting_keys,
      (SELECT count(*)::int FROM order_offers o WHERE o.cleaner_id=u.id) AS offers,
      (SELECT count(*)::int FROM service_orders o WHERE o.cleaner_id=u.id AND o.status NOT IN ('completed','cancelled','canceled')) AS active_orders,
      (SELECT count(*)::int FROM order_team_members m JOIN service_orders o ON o.id=m.order_id
        WHERE m.cleaner_id=u.id AND o.status NOT IN ('completed','cancelled','canceled')) AS team_orders
    FROM cleaner_work_schedule_requests r JOIN app_users u ON u.id=r.cleaner_id
    LEFT JOIN cleaner_profiles p ON p.user_id=u.id
    ORDER BY r.created_at DESC,r.id DESC LIMIT 8
  `)).rows;
  console.log(JSON.stringify(rows));
  await db.query('ROLLBACK');
 }finally{await db.end();}
})().catch(error=>{console.error(error.code??'audit_failed');process.exitCode=1;});
