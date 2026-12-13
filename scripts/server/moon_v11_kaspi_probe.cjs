const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

async function main() {
  const result = await pool.query(`
    SELECT p.numeric_id,p.status,p.paid_at,p.updated_at,
      COALESCE((SELECT json_agg(json_build_object('status',c.status,'received_at',c.received_at) ORDER BY c.received_at)
        FROM moon_ai_payment_callbacks c WHERE c.payment_id=p.id AND c.resolution='matched'),'[]'::json) AS matched,
      COALESCE((SELECT json_agg(json_build_object('status',c.status,'resolution',c.resolution,'received_at',c.received_at,
              'payment_id_matches',c.payload->>'paymentId'=p.id::text,'reason',c.payload->>'reviewReason') ORDER BY c.received_at)
        FROM moon_ai_payment_callbacks c WHERE c.phone=regexp_replace(p.invoice_phone,'[^0-9]','','g') AND c.amount=p.amount
          AND c.received_at>=p.created_at AND c.status='cancelled'
          AND c.payment_id IS DISTINCT FROM p.id),'[]'::json) AS unmatched_cancellation
    FROM payments p WHERE numeric_id=223 AND payload->>'integrationProbe'='moonai-v11-live-test-20261213-one'
  `);
  if(result.rows.length!==1) throw Error('Test payment was not found');
  console.log('KASPI_STATUS_223 '+JSON.stringify(result.rows[0]));
}

main().catch(error=>{console.error(error.code || 'Read-only check failed.');process.exitCode=1;}).finally(()=>pool.end());
