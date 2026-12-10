const { Pool } = require('pg');
const { Database } = require('/app/dist/infrastructure/db/Database.js');
const { queueMoonInvoice } = require('/app/dist/modules/moonAi.js');
const db=new Database(process.env.DATABASE_URL);
const { setTimeout: pause } = require('node:timers/promises');
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const marker = 'moonai-v11-live-test-20261210-after-cutover';
const phoneDigest = '5ffab48e3e5f2935c3e84a50fe61dde6412d3be882c059d57cee08b25411001e';
const endpoint = 'https://app.moonai.kz/api/v1/channels/api/messages';

async function reserveTestPayment() {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [marker]);
    const previous = (await client.query("SELECT id,numeric_id FROM payments WHERE payload->>'integrationProbe'=$1", [marker])).rows[0];
    if (previous) {
      await client.query('COMMIT');
      return { payment: previous };
    }
    const users = (await client.query(`
      SELECT id,regexp_replace(phone,'[^0-9]','','g') AS phone FROM app_users
      WHERE role='customer' AND deleted_at IS NULL AND NOT store_review_only
        AND encode(sha256(convert_to(regexp_replace(phone,'[^0-9]','','g'),'UTF8')),'hex')=$1
    `, [phoneDigest])).rows;
    if (users.length !== 1) throw Error('Expected exactly one matching customer account.');
    const user = users[0];
    const pending = (await client.query(`
      SELECT numeric_id FROM payments WHERE provider='kaspi' AND amount=40
        AND regexp_replace(invoice_phone,'[^0-9]','','g')=$1
        AND status IN ('pending','invoice_requested')
        AND NOT ((numeric_id=205 AND COALESCE(payload->>'integrationProbe','')='moonai-v11-kaspi-probe-20261209')
         OR (numeric_id=206 AND COALESCE(payload->>'integrationProbe','')='moonai-v11-kaspi-probe-20261210-cancel')
         OR (numeric_id=209 AND COALESCE(payload->>'integrationProbe','')='moonai-v11-kaspi-probe-20261210-cancel-after-webhook'))
      LIMIT 1
    `, [user.phone])).rows[0];
    if (pending) {
      await client.query('COMMIT');
      console.log(JSON.stringify({blockedByOpenInvoice:pending.numeric_id}));
      return {};
    }
    const prior=(await client.query(`SELECT id FROM payments
      WHERE numeric_id=209 AND payload->>'integrationProbe'='moonai-v11-kaspi-probe-20261210-cancel-after-webhook'
       AND customer_id=$1 AND provider='kaspi' AND amount=40`,[user.id])).rows[0];
    if(!prior)throw Error('Prior test invoice identity did not match');
    const payment = (await client.query(`
      INSERT INTO payments(customer_id,provider,status,amount,invoice_phone,invoice_requested_at,payload)
      VALUES($1,'kaspi','invoice_requested',40,$2,NOW(),jsonb_build_object('integrationProbe',$3::text,'retryOfPaymentId',$4::text))
      RETURNING *
    `, [user.id, '+'+user.phone, marker, prior.id])).rows[0];
    await client.query('COMMIT');
    return { payment, phone: user.phone };
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

async function main() {
  if(process.env.MOON_AI_CHANNEL_URL!==endpoint)throw Error('Expected active channel 1.1');
  const prices = (await pool.query(`
    SELECT name_ru,price_per_m2,base_price,cleaning_count,months FROM catalog_packages
    WHERE active ORDER BY name_ru
  `)).rows;
  console.log(JSON.stringify({prices}));
  const {payment,phone} = await reserveTestPayment();
  if (!payment) return;
  console.log(JSON.stringify({testPayment:payment.numeric_id,amount:40}));
  if(phone)await queueMoonInvoice(db,payment,'Контрольный счёт DomLY после перехода на 1.1');
  for (let attempt=0;attempt<8;attempt++) {
    const result = (await pool.query(`
      SELECT p.status,p.paid_at,(SELECT state FROM moon_ai_outbox WHERE payment_id=p.id AND kind='invoice') dispatch_state,COALESCE((
        SELECT json_agg(c.status ORDER BY c.received_at) FROM moon_ai_payment_callbacks c
        WHERE c.payment_id=p.id AND c.resolution='matched'
      ),'[]'::json) AS callbacks
      FROM payments p WHERE p.id=$1
    `,[payment.id])).rows[0];
    if (result.callbacks.length || attempt===7) {
      console.log(JSON.stringify({testPayment:payment.numeric_id,...result}));
      if (result.callbacks.length) return;
    }
    if (attempt<7) await pause(5000);
  }
}

main().catch(error=>{console.error(error.code || 'Kaspi probe did not complete.');process.exitCode=1;}).finally(()=>Promise.all([pool.end(),db.close()]));
