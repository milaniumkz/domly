const admin = require('firebase-admin');
const { Agent } = require('node:https');
const { Database } = require('./dist/infrastructure/db/Database');
const { env } = require('./dist/common/env');
const { buildFcmMessage } = require('./dist/modules/integrations');
const db = new Database(process.env.DATABASE_URL);

async function inspect() {
  const accountMatch = `u.deleted_at IS NULL AND (
    encode(sha256(convert_to(regexp_replace(u.phone,'[^0-9]','','g'),'UTF8')),'hex')=$1
    OR lower(u.full_name) LIKE '%амантай%алимжан%')`;
  const digest = 'ce761416e1c8ce2955867a24c70216751cce5b21b007826ce4c4b84ca672beca';
  const accounts = await db.query(`
    SELECT u.role,u.status,
      COUNT(t.id) FILTER (WHERE t.platform='ios' AND t.enabled)::int AS ios_active,
      COUNT(t.id) FILTER (WHERE t.platform='ios' AND NOT t.enabled)::int AS ios_disabled,
      COUNT(t.id) FILTER (WHERE t.platform='android' AND t.enabled)::int AS android_active,
      COUNT(t.id) FILTER (WHERE t.platform='web' AND t.enabled)::int AS web_active,
      MAX(t.updated_at) FILTER (WHERE t.platform='ios' AND t.enabled) AS ios_last_registration,
      (SELECT COUNT(*)::int FROM notifications n
        WHERE (n.user_id=u.id OR (n.user_id IS NULL AND n.role=u.role))
        AND n.created_at>NOW()-INTERVAL '7 days') AS inbox_last_7d,
      (SELECT MAX(n.created_at) FROM notifications n
        WHERE n.user_id=u.id OR (n.user_id IS NULL AND n.role=u.role)) AS latest_inbox,
      (SELECT MAX(d.delivered_at) FROM notifications n JOIN notification_deliveries d ON d.notification_id=n.id
        WHERE n.user_id=u.id OR (n.user_id IS NULL AND n.role=u.role)) AS last_processed_delivery,
      MIN(t.created_at) FILTER (WHERE t.platform='ios') AS first_ios_registration
    FROM app_users u LEFT JOIN device_tokens t ON t.user_id=u.id
    WHERE ${accountMatch} GROUP BY u.id ORDER BY u.role`,[digest]);
  console.log(JSON.stringify({affectedAccount:accounts.rows}));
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
  const target = await db.query(`SELECT t.token FROM app_users u
    JOIN device_tokens t ON t.user_id=u.id AND t.enabled AND t.platform='ios'
    WHERE ${accountMatch}`,[digest]);
  if (target.rows.length) {
    const msg = buildFcmMessage(target.rows.map(row => row.token), 'DomLY', 'Push validation', {}, 3);
    console.log(JSON.stringify({modernApnsPayload: msg.apns?.headers?.['apns-push-type'] === 'alert',
      includesBadge: msg.apns?.payload?.aps?.badge === 3}));
    const response = await messaging.sendEachForMulticast(msg, true);
    console.log(JSON.stringify({affectedIosValidation:response.responses.map(row=>row.error?.code??'accepted')}));
  }
  agent.destroy();
}
inspect().catch(error => {
  console.error(error.code ?? 'inspection_failed');
  process.exitCode = 1;
}).finally(() => db.close());
