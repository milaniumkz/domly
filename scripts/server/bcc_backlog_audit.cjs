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
  console.log('BCC_BACKLOG='+JSON.stringify({stats,checked:Math.min(rows.length,500),truncated:rows.length>500,outcomes}));
 } finally {await db.close();}
})().catch(e=>{console.error('Backlog audit failed:',e.code??e.name);process.exitCode=1;});
