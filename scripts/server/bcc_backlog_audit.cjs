'use strict';
const {Database} = require('/app/dist/infrastructure/db/Database.js');
const {PaymentGatewayService} = require('/app/dist/modules/integrations.js');
const {readBccPaymentStatus} = require('/app/dist/modules/bccPayments.js');
(async () => {
 const db = new Database(process.env.DATABASE_URL);
 try {
  const stats = (await db.query(`SELECT status,COUNT(*)::int AS count,
    COUNT(*) FILTER (WHERE applied_at IS NULL AND status='paid')::int AS unapplied,
    COUNT(*) FILTER (WHERE status IN ('pending','cancelled','rejected') AND external_id IS NOT NULL)::int AS sessions
    FROM payments WHERE provider='bcc' GROUP BY status ORDER BY status`)).rows;
  const rows=(await db.query(`SELECT * FROM payments WHERE provider='bcc'
    AND external_id IS NOT NULL AND payload->'providerPayload'->>'ORDER' IS NOT NULL
    AND status IN ('pending','cancelled','rejected')
    ORDER BY updated_at DESC LIMIT 501`)).rows;
  const outcomes={paidPending:0,paidCancelled:0,paidRejected:0,unpaid:0,test:0,errors:{}};
  const gateway=new PaymentGatewayService();
  for (const p of rows.slice(0,500)) {
    try {
      const result=await readBccPaymentStatus(gateway,p);
      if(result.config.test) outcomes.test++;
      else if(result.status==='paid') {
        if (p.status==='pending') outcomes.paidPending++;
        else if (p.status==='cancelled') outcomes.paidCancelled++;
        else outcomes.paidRejected++;
      } else outcomes.unpaid++;
    } catch (e) {
      const code=typeof e.code==='string'&&/^[a-z0-9_]{1,60}$/i.test(e.code)?e.code:'lookup_failed';
      outcomes.errors[code]=(outcomes.errors[code]??0)+1;
    }
  }
  const callback = (await db.query(`SELECT COUNT(*)::int AS verified_total,
    COUNT(*) FILTER (WHERE payload->>'source' IS DISTINCT FROM 'scheduled_recovery')::int AS verified_webhooks,
    MAX(created_at) AS last_verified FROM payment_events WHERE provider='bcc' AND event_type='verified_status'`)).rows[0];
  const returnFailures = (await db.query(`SELECT COUNT(*)::int AS count FROM audit_logs
    WHERE action='payment.bcc.return_check_failed' AND created_at>NOW()-INTERVAL '7 days'`)).rows[0].count;
  const httpDelivery = (await db.query(`SELECT action,http_status,error_code, COUNT(*)::int AS count
    FROM tech_events WHERE action IN ('POST /api/v1/payments/bcc/webhook','POST /api/v1/payments/bcc/return','GET /api/v1/payments/bcc/return')
      AND started_at>NOW()-INTERVAL '7 days'
    GROUP BY action,http_status,error_code ORDER BY action,http_status,error_code`)).rows;
  const callbackAuthConfigured = !!(process.env.BCC_NOTIFY_USER && process.env.BCC_NOTIFY_PASSWORD);
  const recoveryDeployed = require('node:fs').existsSync('/app/dist/modules/bccRecovery.js');
  console.log('BCC_BACKLOG='+JSON.stringify({stats,checked:Math.min(rows.length,500),truncated:rows.length>500,outcomes,callback,returnFailures,httpDelivery,callbackAuthConfigured,recoveryDeployed}));
 } finally {await db.close();}
})().catch(e=>{console.error('Backlog audit failed:',e.code??e.name);process.exitCode=1;});
