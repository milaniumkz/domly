const {Pool}=require('pg');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});
(async()=>{
 const report=(await pool.query(`SELECT p.numeric_id,p.status,p.paid_at,
  (SELECT json_agg(json_build_object('status',c.status,'time',c.received_at)) FROM moon_ai_payment_callbacks c WHERE c.payment_id=p.id) callbacks,
  (SELECT json_agg(json_build_object('http',e.http_status,'code',e.error_code,'time',e.started_at)) FROM tech_events e
   WHERE e.started_at>=p.created_at AND e.source='server' AND e.action LIKE '%kaspi-status%') requests_after_retry
 FROM payments p WHERE p.numeric_id=211 AND p.amount=64125`)).rows;
 console.log(JSON.stringify({invoice211Audit:report}));
})().catch(e=>{console.error(e.code||e.name);process.exitCode=1;}).finally(()=>pool.end());
