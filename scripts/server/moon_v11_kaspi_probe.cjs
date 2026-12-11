const { Pool } = require('pg');
const { randomUUID } = require('node:crypto');
const { setTimeout: pause } = require('node:timers/promises');
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
const marker = 'moonai-v11-live-test-20261211-cancel';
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
         OR (numeric_id=209 AND COALESCE(payload->>'integrationProbe','')='moonai-v11-kaspi-probe-20261210-cancel-after-webhook')
         OR (numeric_id=212 AND COALESCE(payload->>'integrationProbe','')='moonai-v11-live-test-20261210-after-cutover')
         OR (numeric_id=213 AND COALESCE(payload->>'integrationProbe','')='moonai-v11-live-test-20261210-after-provider-fix')
         OR (numeric_id=214 AND COALESCE(payload->>'integrationProbe','')='moonai-v11-live-test-20261210-status-recheck'))
      LIMIT 1
    `, [user.phone])).rows[0];
    if (pending) {
      await client.query('COMMIT');
      console.log(JSON.stringify({blockedByOpenInvoice:pending.numeric_id}));
      return {};
    }
    const prior=(await client.query(`SELECT id FROM payments
      WHERE numeric_id=214 AND payload->>'integrationProbe'='moonai-v11-live-test-20261210-status-recheck'
       AND customer_id=$1 AND provider='kaspi' AND amount=40`,[user.id])).rows[0];
    if(!prior)throw Error('Prior test invoice identity did not match');
    const payment = (await client.query(`
      INSERT INTO payments(customer_id,provider,status,amount,invoice_phone,invoice_requested_at,payload)
      VALUES($1,'kaspi','invoice_requested',40,$2,NOW(),jsonb_build_object('integrationProbe',$3::text,'retryOfPaymentId',$4::text))
      RETURNING id,numeric_id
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
  if(process.env.MOON_AI_CHANNEL_URL!==endpoint) throw Error('Active MoonAI channel is not 1.1');
  const channelKey=process.env.MOON_AI_CHANNEL_API_KEY;
  const prices = (await pool.query(`
    SELECT name_ru,price_per_m2,base_price,cleaning_count,months FROM catalog_packages
    WHERE active ORDER BY name_ru
  `)).rows;
  console.log(JSON.stringify({prices}));
  const {payment,phone} = await reserveTestPayment();
  if (!payment) return;
  console.log(JSON.stringify({testPayment:payment.numeric_id,amount:40}));
  if (phone) {
    const threadId = randomUUID();
    const source = (process.env.MOON_AI_SOURCE || 'domly')+'_invoice';
    const text = `Запрос счета Kaspi от приложения DomLY. phone_number=${phone}; payment_sum=40 KZT; описание: Контрольный счёт DomLY 1.1 после исправления статусов. Используй подключённую функцию create_order. Не меняй номер или сумму. Не создавай повторный счёт в этом служебном треде. Результат и статус оплаты отправляй в DomLY через настроенный Custom API: phone, amount, status, dateTime, paymentId=${payment.id}. Сохрани paymentId именно этого счёта и передавай его при каждом изменении статуса; не подставляй ID другого счёта. Сообщи клиенту фактический результат.`;
    try {
      const response = await fetch(endpoint,{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(15000),
        headers:{'X-API-Key':channelKey,'Content-Type':'application/json'},
        body:JSON.stringify({thread_id:threadId,source,from_type:'user',message_type:'text',data:{text}}),
      });
      const data = await response.json().catch(()=>null);
      console.log(JSON.stringify({channelHttp:response.status,accepted:response.ok&&data?.accepted===true&&data.external_thread_id===threadId}));
    } catch {
      console.log(JSON.stringify({channelDispatch:'unknown_no_retry'}));
    }
  }
  for (let attempt=0;attempt<8;attempt++) {
    const result = (await pool.query(`
      SELECT p.status,p.paid_at,COALESCE((
        SELECT json_agg(c.status ORDER BY c.received_at) FROM moon_ai_payment_callbacks c
        WHERE c.payment_id=p.id AND c.resolution='matched'
      ),'[]'::json) AS callbacks,
        (SELECT json_agg(json_build_object('http',e.http_status,'code',e.error_code,'time',e.started_at) ORDER BY e.started_at)
         FROM tech_events e WHERE e.started_at>=p.created_at AND e.source='server' AND e.action LIKE '%kaspi-status%') webhook_requests
      FROM payments p WHERE p.id=$1
    `,[payment.id])).rows[0];
    if (result.callbacks.length || attempt===7) {
      console.log(JSON.stringify({testPayment:payment.numeric_id,...result}));
      if (result.callbacks.length) return;
    }
    if (attempt<7) await pause(5000);
  }
}

main().catch(error=>{console.error(error.code || 'Kaspi probe did not complete.');process.exitCode=1;}).finally(()=>pool.end());
