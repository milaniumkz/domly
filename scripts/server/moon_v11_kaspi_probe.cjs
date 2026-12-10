const {Pool}=require('pg');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});
(async()=>{
 const windows=(await pool.query(`SELECT p.numeric_id,p.provider,p.status,p.created_at,p.paid_at,p.invoice_requested_at,
   COALESCE((SELECT json_agg(json_build_object('kind',e.event_type,'status',e.status,'time',e.created_at,'providerStatus',e.payload->>'status',
     'reasonCode',CASE WHEN e.payload->>'reasonCode' ~ '^[A-Za-z0-9_-]{1,60}$' THEN e.payload->>'reasonCode' END) ORDER BY e.created_at)
    FROM payment_events e WHERE e.payment_id=p.id),'[]'::json) AS events,
   COALESCE((SELECT json_agg(json_build_object('state',o.state,'failure',o.failure_code,'finishedAt',o.finished_at) ORDER BY o.created_at)
    FROM moon_ai_outbox o WHERE o.payment_id=p.id),'[]'::json) AS outbox,
   COALESCE((SELECT json_agg(json_build_object('status',c.status,'resolution',c.resolution,'time',c.received_at) ORDER BY c.received_at)
    FROM moon_ai_payment_callbacks c WHERE c.payment_id=p.id),'[]'::json) AS callbacks
  FROM payments p JOIN app_users u ON u.id=p.customer_id
  WHERE p.amount=64125 AND p.created_at BETWEEN '2026-12-10T07:09Z' AND '2026-12-10T07:16Z'
    AND lower(trim(u.full_name))='альмира'`)).rows;
 console.log(JSON.stringify({paymentAudit:windows}));
})().catch(e=>{console.error(e.code||e.name);process.exitCode=1;}).finally(()=>pool.end());
