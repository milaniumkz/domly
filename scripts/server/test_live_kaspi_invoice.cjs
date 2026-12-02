const { Database } = require('./dist/infrastructure/db/Database');
const { env } = require('./dist/common/env');
const db = new Database(process.env.DATABASE_URL);

async function run() {
  const endpoint = new URL(env.moonAiChannelUrl);
  if (!env.moonAiChannelApiKey) throw new Error('Missing MooonAI channel configuration');
  const { rows: [dispatch] } = await db.query(`
    UPDATE moon_ai_outbox o SET payload=o.payload || '{"liveDiagnosticDispatched":true}'
    FROM payments p WHERE p.id=o.payment_id AND p.numeric_id=182 AND p.amount=40
      AND p.payload->>'kind'='live_invoice_diagnostic' AND p.status='invoice_requested'
      AND o.kind='invoice' AND o.state='cancelled' AND o.failure_code='outside_service_zone'
      AND NOT (o.payload ? 'liveDiagnosticDispatched')
      AND encode(sha256(convert_to(regexp_replace(p.invoice_phone,'[^0-9]','','g'),'UTF8')),'hex')=$1
    RETURNING o.id,o.payment_id,o.payload->>'text' AS text`, [process.env.INVOICE_PHONE_HASH]);
  if (!dispatch) throw new Error('Diagnostic already attempted or not eligible');
  const response = await fetch(endpoint, {
    method: 'POST',
    headers: {'X-API-Key':env.moonAiChannelApiKey,'Content-Type':'application/json'},
    body: JSON.stringify({thread_id:dispatch.id,source:env.moonAiSource+'_invoice',from_type:'user',
      message_type:'text',data:{text:dispatch.text}}),
    signal: AbortSignal.timeout(15000),
  });
  const reply = await response.json().catch(() => null);
  console.log('MOON_DIAGNOSTIC=' + JSON.stringify({http:response.status,accepted:reply?.accepted===true,threadMatches:reply?.external_thread_id===dispatch.id}));
  if (!response.ok || reply?.accepted!==true || reply.external_thread_id!==dispatch.id) return;
  await db.query("UPDATE moon_ai_outbox SET state='sent',failure_code=NULL,provider_thread_id=$2,finished_at=NOW() WHERE id=$1",[dispatch.id,reply.thread_id??null]);
  for (let i=0;i<25;i++) {
    const { rows: [callback] } = await db.query(
      'SELECT status,received_at FROM moon_ai_payment_callbacks WHERE payment_id=$1 ORDER BY received_at DESC LIMIT 1',
      [dispatch.payment_id]);
    if (callback || i===24) {
      console.log('KASPI_RESULT=' + JSON.stringify(callback ?? {status:'awaiting_callback'}));
      return;
    }
    await new Promise(resolve=>setTimeout(resolve,2500));
  }
}
run().catch(error=>{console.error(error.code??error.message);process.exitCode=1;}).finally(()=>db.close());
