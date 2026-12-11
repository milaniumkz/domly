const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const marker = 'moonai-v11-live-test-20261211-cancel';

async function main() {
  const report = await pool.query(`
    SELECT p.numeric_id,p.status,p.paid_at,p.applied_at,p.created_at,
      COALESCE((SELECT json_agg(json_build_object('status',c.status,'resolution',c.resolution,'samePayment',c.payment_id=p.id,'time',c.received_at,'eventTime',c.event_time,'reason',c.payload->>'reviewReason','hasPaymentId',c.payload ? 'paymentId','paymentIdMatches',c.payload->>'paymentId'=p.id::text,'reportedPaymentNumber',(SELECT s.numeric_id FROM payments s WHERE s.id::text=c.payload->>'paymentId')) ORDER BY c.received_at)
       FROM moon_ai_payment_callbacks c WHERE c.phone=regexp_replace(p.invoice_phone,'[^0-9]','','g') AND c.amount=p.amount
       AND c.received_at>=p.created_at), '[]'::json) callbacks,
      COALESCE((SELECT json_agg(json_build_object('status',e.status,'type',e.event_type,'time',e.created_at))
       FROM payment_events e WHERE e.payment_id=p.id), '[]'::json) events,
      (SELECT MAX(c.received_at) FROM moon_ai_payment_callbacks c WHERE c.received_at>=p.created_at AND c.resolution='matched') last_other_matched,
      COALESCE((SELECT json_agg(json_build_object('http',t.http_status,'code',t.error_code,'time',t.started_at) ORDER BY t.started_at)
       FROM tech_events t WHERE t.started_at>=p.created_at AND t.source='server' AND t.action LIKE '%kaspi-status%'), '[]'::json) requests_in_window,
      COALESCE((SELECT json_agg(json_build_object('shape',l.payload,'time',l.created_at) ORDER BY l.created_at)
       FROM audit_logs l WHERE l.created_at>=p.created_at AND l.action='payment.webhook.moon_ai_invalid_status'), '[]'::json) rejected_shapes
    FROM payments p WHERE p.payload->>'integrationProbe'=$1
  `,[marker]);
  console.log(JSON.stringify(report.rows));
}
main().catch(error=>{console.error(error.code || 'Kaspi probe inspection failed.');process.exitCode=1;}).finally(()=>pool.end());
