import { Database } from '../infrastructure/db/Database';

export async function recoverBccPayments(db: Database, processPayment: (payment: any) => Promise<void>) {
  // Claim a bounded batch before contacting the bank. Retry failures later and
  // let other instances and future batches move on to newer checkouts.
  const { rows } = await db.query(`
    WITH candidates AS (
      SELECT p.id FROM payments p
      JOIN app_users u ON u.id=p.customer_id
      WHERE p.provider='bcc' AND NOT u.store_review_only
        AND ((p.status='paid' AND p.applied_at IS NULL)
          OR (p.status='pending' AND p.external_id IS NOT NULL
            AND p.payload->>'bccTestMode'='false'
            AND p.payload->'providerPayload'->>'ORDER' IS NOT NULL
            AND COALESCE((p.payload->>'bccSessionOpenedAt')::timestamptz,p.updated_at)
              <= NOW()-INTERVAL '2 minutes'))
        AND COALESCE((p.payload->>'bccRecoveryCheckedAt')::timestamptz,'-infinity')
          <= NOW()-INTERVAL '2 minutes'
      ORDER BY (p.status='paid') DESC,
        (p.payload->>'bccRecoveryCheckedAt')::timestamptz NULLS FIRST, p.created_at,p.id
      LIMIT 12 FOR UPDATE OF p SKIP LOCKED
    )
    UPDATE payments p SET payload=p.payload || jsonb_build_object('bccRecoveryCheckedAt',NOW())
    FROM candidates WHERE p.id=candidates.id RETURNING p.*
  `);
  const errors: Record<string, number> = {};
  for (const payment of rows) {
    try {
      await processPayment(payment);
    } catch (error: any) {
      const code = typeof error?.code === 'string' && /^[a-z0-9_]{1,60}$/i.test(error.code)
        ? error.code : 'bcc_recovery_failed';
      errors[code] = (errors[code] ?? 0) + 1;
    }
  }
  return {checked: rows.length, errors};
}
