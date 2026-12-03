const admin = require('firebase-admin');
const { Agent } = require('node:https');
const { Database } = require('./dist/infrastructure/db/Database');
const { env } = require('./dist/common/env');
const { buildFcmMessage } = require('./dist/modules/integrations');
const db = new Database(process.env.DATABASE_URL);

async function inspect() {
  const counts = await db.query(`SELECT platform, enabled, count(*)::int AS count,
    count(*) FILTER (WHERE updated_at>NOW()-INTERVAL '14 days')::int AS recent
    FROM device_tokens GROUP BY platform, enabled ORDER BY platform, enabled`);
  const deliveries = await db.query(`SELECT count(*) FILTER (WHERE delivered_at IS NOT NULL)::int AS processed,
    count(*) FILTER (WHERE delivered_at IS NULL AND last_error IS NOT NULL)::int AS failed,
    count(*) FILTER (WHERE delivered_at IS NULL AND last_error IS NULL)::int AS pending
    FROM notification_deliveries WHERE created_at>NOW()-INTERVAL '7 days'`);
  console.log(JSON.stringify({ tokens: counts.rows, deliveries: deliveries.rows[0],
    firebaseConfigured: Boolean(env.fcmProjectId && env.fcmClientEmail && env.fcmPrivateKey),
    firebaseProjectMatches: env.fcmProjectId === 'domly-d0f91' }));
  if (!env.fcmProjectId || !env.fcmClientEmail || !env.fcmPrivateKey) return;
  const agent = new Agent({family: 4, keepAlive: true});
  admin.initializeApp({credential: admin.credential.cert({
    projectId: env.fcmProjectId, clientEmail: env.fcmClientEmail,
    privateKey: env.fcmPrivateKey,
  }, agent), httpAgent: agent});
  const messaging = admin.messaging();
  messaging.enableLegacyHttpTransport();
  for (const platform of ['ios']) {
    const { rows } = await db.query(`SELECT token FROM device_tokens
      WHERE platform=$1 AND enabled ORDER BY updated_at DESC LIMIT 500`, [platform]);
    if (!rows.length) continue;
    const message = buildFcmMessage(rows.map(row => row.token), 'DomLY', 'Push validation', {});
    try {
      const result = await messaging.sendEachForMulticast(message, true);
      const statuses = {};
      for (const response of result.responses) {
        const code = response.error?.code ?? 'accepted';
        statuses[code] = (statuses[code] ?? 0) + 1;
      }
      const badge = await messaging.sendEachForMulticast({
        tokens: rows.map(row => row.token),
        apns: {headers: {'apns-push-type': 'alert', 'apns-priority': '10'}, payload: {aps: {badge: 0}}},
      }, true);
      console.log(JSON.stringify({ platform, validation: statuses, badgeAccepted: badge.successCount }));
    } catch (error) {
      console.log(JSON.stringify({ platform, validationError: error.code ?? 'unknown' }));
    }
  }
  agent.destroy();
}
inspect().catch(error => {
  console.error(error.code ?? 'inspection_failed');
  process.exitCode = 1;
}).finally(() => db.close());
