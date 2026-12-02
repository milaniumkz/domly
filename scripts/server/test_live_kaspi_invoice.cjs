const { Database } = require('./dist/infrastructure/db/Database');
const { queueMoonInvoice, moonAiReady } = require('./dist/modules/moonAi');
const db = new Database(process.env.DATABASE_URL);

async function run() {
  if (!moonAiReady()) throw new Error('Kaspi integration is disabled');
  const lookup = process.env.INVOICE_PHONE_HASH;
  const payment = await db.transaction(async tx => {
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['live-kaspi-40:' + lookup]);
    const { rows: [existing] } = await tx.query(`
      SELECT * FROM payments WHERE provider='kaspi' AND amount=40
      AND status IN ('pending','invoice_requested')
      AND encode(sha256(convert_to(regexp_replace(invoice_phone,'[^0-9]','','g'),'UTF8')),'hex')=$1
      ORDER BY created_at DESC LIMIT 1`, [lookup]);
    if (existing) return existing;
    const { rows: [customer] } = await tx.query(`
      SELECT id,phone FROM app_users WHERE role='customer' AND deleted_at IS NULL AND status NOT IN ('blocked','rejected')
      AND encode(sha256(convert_to(regexp_replace(phone,'[^0-9]','','g'),'UTF8')),'hex')=$1`, [lookup]);
    if (!customer) throw new Error('No active DomLY customer for this number');
    const { rows: [created] } = await tx.query(`
      INSERT INTO payments(customer_id,provider,status,amount,invoice_phone,payload)
      VALUES($1,'kaspi','pending',40,$2,'{"kind":"live_invoice_diagnostic"}') RETURNING *`, [customer.id, customer.phone]);
    return created;
  });

  const queued = await db.query("SELECT state FROM moon_ai_outbox WHERE payment_id=$1 AND kind='invoice'", [payment.id]);
  if (!queued.rows.length) await queueMoonInvoice(db, payment, 'Проверочный счёт DomLY на 40 тенге');
  for (let attempt = 0; attempt < 22; attempt++) {
    const { rows: [state] } = await db.query(`
      SELECT p.numeric_id,p.amount,p.status,o.state,o.failure_code,
        (SELECT cb.status FROM moon_ai_payment_callbacks cb WHERE cb.payment_id=p.id ORDER BY cb.received_at DESC LIMIT 1) AS callback
      FROM payments p LEFT JOIN moon_ai_outbox o ON o.payment_id=p.id AND o.kind='invoice' WHERE p.id=$1`, [payment.id]);
    if (state.callback || ['failed','uncertain','cancelled'].includes(state.state) || attempt === 21) {
      console.log('KASPI_TEST=' + JSON.stringify(state));
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 2500));
  }
}
run().catch(error => { console.error(error.code ?? error.message); process.exitCode=1; }).finally(() => db.close());
