const {Pool}=require('pg');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});
(async()=>{
 const c=await pool.connect();
 try{
  await c.query('BEGIN READ ONLY');
  await c.query("SET LOCAL statement_timeout='12s'");
  const recent=(await c.query(`
   SELECT COUNT(*)::int total,
    COUNT(*) FILTER(WHERE http_status BETWEEN 200 AND 299)::int ok,
    COUNT(*) FILTER(WHERE http_status>=500)::int server_errors,
    COUNT(*) FILTER(WHERE http_status BETWEEN 400 AND 499)::int client_errors,
    ROUND(percentile_cont(0.95) WITHIN GROUP (ORDER BY duration_ms))::int p95_ms
   FROM tech_events WHERE started_at>NOW()-INTERVAL '1 hour' AND source='server'
   AND (user_role='cleaner' OR action ~ '/cleaner/')`)).rows[0];
  const issues=(await c.query(`
   SELECT CASE WHEN http_status>=500 THEN 'server' ELSE 'client' END AS kind,http_status,
    CASE WHEN error_code ~ '^[a-z0-9_]{1,60}$' THEN error_code ELSE NULL END AS code,
    COUNT(*)::int count,MAX(started_at) last_seen
   FROM tech_events WHERE started_at>NOW()-INTERVAL '1 hour' AND source='server'
    AND (user_role='cleaner' OR action ~ '/cleaner/') AND http_status>=400
   GROUP BY 1,2,3 ORDER BY count DESC LIMIT 12`)).rows;
  const auth=(await c.query(`
   SELECT http_status,COUNT(*)::int count FROM tech_events
   WHERE started_at>NOW()-INTERVAL '1 hour' AND source='server' AND action ~ '/auth/(otp|request-otp|verify-otp|refresh)'
   GROUP BY http_status ORDER BY count DESC LIMIT 15`)).rows;
  console.log(JSON.stringify({recent,issues,auth}));
 }finally{await c.query('ROLLBACK');c.release();await pool.end();}
})().catch(error=>{console.error(error.code || error.name);process.exitCode=1;});
