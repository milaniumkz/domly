'use strict';
const crypto = require('node:crypto');
const {Database} = require('/app/dist/infrastructure/db/Database.js');
const {PaymentGatewayService} = require('/app/dist/modules/integrations.js');
const {readBccPaymentStatus} = require('/app/dist/modules/bccPayments.js');
(async () => {
  const search = process.env.AUDIT_NAME_SHA;
  if (!/^[a-f0-9]{64}$/.test(search)) throw Error('invalid_scope');
  const publicKey = crypto.createPublicKey({key:Buffer.from(process.env.AUDIT_REPORT_KEY,'base64'),format:'der',type:'spki'});
  const db = new Database(process.env.DATABASE_URL);
  try {
    let verifiedPaymentId;
    const report = await db.transaction(async tx => {
      await tx.query('SET TRANSACTION READ ONLY');
      const users = (await tx.query(`SELECT id FROM app_users
        WHERE role='customer' AND deleted_at IS NULL
        AND encode(sha256(convert_to(lower(trim(regexp_replace(full_name,'[[:space:]]+',' ','g'))),'UTF8')),'hex')=$1`, [search])).rows;
      if (users.length !== 1) return {matches:users.length};
      const [user] = users;
      const payments = (await tx.query(`SELECT * FROM payments WHERE customer_id=$1 AND created_at>NOW()-INTERVAL '7 days'
        ORDER BY created_at DESC LIMIT 8`,[user.id])).rows;
      const preorders = (await tx.query(`SELECT pr.status,pr.area,pr.created_at,pr.updated_at,p.numeric_id AS payment_number
        FROM preorders pr LEFT JOIN payments p ON p.id=pr.payment_id WHERE pr.customer_id=$1
        ORDER BY pr.created_at DESC LIMIT 5`,[user.id])).rows;
      const safe = [];
      const newestBcc = payments.find(p=>p.provider==='bcc' && p.external_id);
      for (const p of payments) {
        const events = (await tx.query('SELECT event_type,status,created_at FROM payment_events WHERE payment_id=$1 ORDER BY created_at DESC LIMIT 12',[p.id])).rows;
        const outbox = (await tx.query('SELECT state,failure_code,created_at,finished_at FROM moon_ai_outbox WHERE payment_id=$1 ORDER BY created_at DESC LIMIT 5',[p.id])).rows;
        const callbacks = (await tx.query('SELECT status,resolution,event_time,received_at FROM moon_ai_payment_callbacks WHERE payment_id=$1 ORDER BY received_at DESC LIMIT 8',[p.id])).rows;
        let bank;
        if (p===newestBcc) {
          try {
            const v=await readBccPaymentStatus(new PaymentGatewayService(),p);
            bank={status:v.status,test:v.config.test,code:v.result.RC,action:v.result.ACTION,amount:v.result.AMOUNT??v.result.TRAN_AMOUNT,currency:v.result.CURRENCY};
            if (p.numeric_id === process.env.AUDIT_RECONCILE_NUMBER && Number(p.amount) === 27040 &&
                p.payload?.kind === 'package_purchase' && p.status === 'pending' &&
                v.status === 'paid' && !v.config.test) verifiedPaymentId = p.id;
          } catch (e) {
            bank={error:e.code??e.name};
          }
        }
        safe.push({number:p.numeric_id,provider:p.provider,status:p.status,amount:p.amount,kind:p.payload?.kind,
          created:p.created_at,updated:p.updated_at,paid:p.paid_at,applied:p.applied_at,
          approval:p.approval_source,bccSession:!!p.external_id && p.provider==='bcc',cachedBankStatus:p.payload?.bccBankStatus,
          events,outbox,callbacks,bank});
      }
      return {matches:1,preorders,payments:safe};
    });
    if (process.env.AUDIT_RECONCILE_NUMBER) {
      if (!verifiedPaymentId) throw Error('verified_target_missing');
      const endpoint = new URL('http://127.0.0.1:'+ (process.env.PORT || '8080') + '/api/v1/payments/bcc/return');
      endpoint.searchParams.set('paymentId', verifiedPaymentId);
      const response = await fetch(endpoint, {redirect:'manual', signal:AbortSignal.timeout(25000)});
      const final = (await db.query(`SELECT p.status,p.paid_at,p.applied_at,cp.status AS package_status,
        cp.total_cleanings,cp.available_cleanings FROM payments p
        LEFT JOIN customer_packages cp ON cp.id=p.customer_package_id WHERE p.id=$1`,[verifiedPaymentId])).rows[0];
      report.reconciled = {response:response.status, ...final};
    }
    const key=crypto.randomBytes(32), iv=crypto.randomBytes(12), cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
    const payload=Buffer.concat([cipher.update(JSON.stringify(report)),cipher.final()]);
    const wrapped=crypto.publicEncrypt({key:publicKey,oaepHash:'sha256'},key);
    console.log('CHECKOUT_REPORT='+[wrapped,iv,cipher.getAuthTag(),payload].map(b=>b.toString('base64')).join('.'));
  } finally { await db.close(); }
})().catch(e=>{console.error('Read-only checkout audit stopped:', e.code??e.name); process.exitCode=1;});
