const {Pool}=require('pg');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});
(async()=>{
 const rows=(await pool.query(`SELECT started_at,http_status,error_code
   FROM tech_events
   WHERE started_at BETWEEN '2026-12-09T15:20Z' AND '2026-12-09T15:32Z'
     AND source='server' AND action LIKE '%kaspi-status%'
   ORDER BY started_at`)).rows;
 console.log(JSON.stringify({kaspiCallbackCodes:rows}));
})().catch(e=>{console.error(e.code||e.name);process.exitCode=1;}).finally(()=>pool.end());
