const { Pool } = require('pg');
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
(async () => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN READ ONLY');
    await client.query("SET LOCAL statement_timeout='15s'");
    const result = await client.query(`
      WITH recent AS (SELECT id,created_at,audience,is_promotion FROM admin_push_campaigns ORDER BY created_at DESC LIMIT 5)
      SELECT c.created_at,c.audience,c.is_promotion,COUNT(n.id)::int recipients,
        COUNT(a.user_id)::int fcm_accepted,
        COUNT(n.id) FILTER(WHERE n.read_at IS NOT NULL)::int read_in_app,
        COUNT(n.id) FILTER(WHERE a.user_id IS NULL AND f.failed)::int failed,
        COUNT(n.id) FILTER(WHERE a.user_id IS NULL AND f.failed AND NOT f.attempted)::int failed_without_fcm_attempt,
        COUNT(n.id) FILTER(WHERE a.user_id IS NULL AND f.failed AND f.attempted)::int failed_after_fcm_attempt,
        COUNT(n.id) FILTER(WHERE a.user_id IS NULL AND f.failed AND NOT EXISTS
          (SELECT 1 FROM device_tokens dt WHERE dt.user_id=n.user_id AND dt.enabled))::int failed_without_active_token_now,
        COUNT(n.id) FILTER(WHERE d.delivered_at IS NULL)::int pending,
        COUNT(n.id) FILTER(WHERE d.delivered_at IS NOT NULL AND a.user_id IS NULL AND f.failed IS DISTINCT FROM TRUE)::int unconfirmed
      FROM recent c LEFT JOIN notifications n ON n.dedupe_key='admin-push:'||c.id::text
      LEFT JOIN notification_push_attempts f ON f.notification_id=n.id AND f.user_id=n.user_id
      LEFT JOIN notification_push_acceptances a ON a.notification_id=n.id AND a.user_id=n.user_id
      LEFT JOIN notification_deliveries d ON d.notification_id=n.id
      GROUP BY c.id,c.created_at,c.audience,c.is_promotion ORDER BY c.created_at DESC
    `);
    console.log(JSON.stringify(result.rows));
  } finally {
    await client.query('ROLLBACK');
    client.release();
    await pool.end();
  }
})().catch(error => { console.error(error.code || error.name); process.exitCode = 1; });
