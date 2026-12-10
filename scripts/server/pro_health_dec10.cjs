const {Pool}=require('pg');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});
(async()=>{
 const rows=(await pool.query(`SELECT started_at,http_status,error_code,CASE WHEN action LIKE '%kaspi-status%' THEN 'kaspi' ELSE 'chat' END AS endpoint
   FROM tech_events
   WHERE started_at>NOW()-INTERVAL '45 minutes'
     AND source='server' AND (action LIKE '%kaspi-status%' OR action LIKE '%moon-ai/messages%')
   ORDER BY started_at`)).rows;
 console.log(JSON.stringify({callbackCodes:rows}));
})().catch(e=>{console.error(e.code||e.name);process.exitCode=1;}).finally(()=>pool.end());
