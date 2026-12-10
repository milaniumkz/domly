const {Pool}=require('pg');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});
(async()=>{
 const c=await pool.connect();
 try{
  await c.query('BEGIN READ ONLY');
  await c.query("SET LOCAL statement_timeout='12s'");
  const rows=(await c.query(`
   SELECT u.status,p.verification_status,u.is_phone_verified,u.last_login_at,
     (SELECT COUNT(*)::int FROM device_tokens d WHERE d.user_id=u.id AND d.enabled) active_devices,
     (SELECT MAX(e.started_at) FROM tech_events e WHERE e.user_id=u.id AND e.source='server') last_api,
     (SELECT COALESCE(json_agg(q),'[]'::json) FROM (
      SELECT e.started_at,e.http_status,
       CASE WHEN e.action ~ '^(GET|POST|PATCH) /[a-zA-Z_:/-]{1,100}$' THEN e.action END AS route,
       CASE WHEN e.error_code ~ '^[a-z0-9_]{1,60}$' THEN e.error_code END AS code,
       e.platform
      FROM tech_events e WHERE e.user_id=u.id AND e.source='server'
       AND e.started_at>NOW()-INTERVAL '2 days' ORDER BY e.started_at DESC LIMIT 15
     ) q) recent,
     (SELECT json_agg(q) FROM (
      SELECT e.started_at,e.app_version,e.fields->>'label' AS error_class
      FROM tech_events e WHERE e.user_id=u.id AND e.source='client' AND e.action='client.error'
       AND e.started_at>NOW()-INTERVAL '2 days'
       AND COALESCE(e.fields->>'label','') ~ '^[A-Za-z][A-Za-z0-9_]{0,60}$'
      ORDER BY e.started_at DESC LIMIT 10
     ) q) client_errors,
     (SELECT COUNT(*)::int FROM service_orders o WHERE o.scheduled_date=(NOW() AT TIME ZONE 'Asia/Almaty')::date AND domly_order_has_cleaner(o.id,u.id) AND o.status NOT IN ('cancelled','completed')) today_orders
   FROM app_users u LEFT JOIN cleaner_profiles p ON p.user_id=u.id
   WHERE u.role='cleaner' AND u.deleted_at IS NULL AND lower(u.full_name) LIKE '%татьян%'
  `)).rows;
  console.log(JSON.stringify({matches:rows.length,profiles:rows.length===1?rows:[]}));
 }finally{await c.query('ROLLBACK');c.release();await pool.end();}
})().catch(error=>{console.error(error.code || error.name);process.exitCode=1;});
