const crypto = require('node:crypto');
const { Database } = require('./dist/infrastructure/db/Database');
const db = new Database(process.env.DATABASE_URL);
const publicKey = crypto.createPublicKey(Buffer.from(process.env.CUSTOMER_REPORT_KEY, 'base64'));

async function customerHistory(tx) {
  await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
  const { rows: customers } = await tx.query(`
    SELECT id,full_name,created_at,bonus_balance FROM app_users u
    WHERE role='customer' AND (
      encode(sha256(convert_to(regexp_replace(phone,'[^0-9]','','g'),'UTF8')),'hex')=$1 OR EXISTS (
      SELECT 1 FROM regexp_split_to_table(lower(trim(u.full_name)), '[[:space:]]+') AS word1
      CROSS JOIN regexp_split_to_table(lower(trim(u.full_name)), '[[:space:]]+') AS word2
      WHERE encode(sha256(convert_to(word1 || ' ' || word2,'UTF8')),'hex') = $1
    ) OR (EXISTS (
      SELECT 1 FROM regexp_split_to_table(lower(trim(u.full_name)), '[[:space:]]+') AS word
      WHERE encode(sha256(convert_to(word,'UTF8')),'hex')=$1
    ) AND EXISTS (SELECT 1 FROM customer_addresses a WHERE a.user_id=u.id AND (a.area=93 OR a.verified_area=93))))
    `, [process.env.CUSTOMER_NAME_HASH]);
  if (customers.length !== 1) return { matchCount: customers.length };

  const { id, ...customer } = customers[0];
  const { rows: packages } = await tx.query(`
    SELECT cp.id, coalesce(cp.purchase_config->'packageSnapshot'->>'name_ru', c.name_ru) AS name,
           cp.created_at,cp.status,cp.total_cleanings,cp.available_cleanings,cp.purchase_payment_id
    FROM customer_packages cp JOIN catalog_packages c ON c.id=cp.package_id
    WHERE cp.customer_id=$1 ORDER BY cp.created_at`, [id]);
  const { rows: payments } = await tx.query(`
    SELECT p.id,p.numeric_id,p.order_id,p.customer_package_id,p.status,p.amount,p.bonus_amount,
           p.created_at,p.updated_at,p.paid_at,p.provider,p.payload->>'kind' AS kind, p.payload->'quote' AS quote,p.invoice_requested_at,p.approval_source,
           o.state AS dispatch_state,o.failure_code,o.finished_at AS dispatched_at,o.provider_thread_id,
           (SELECT jsonb_agg(jsonb_build_object('status',cb.status,'at',cb.received_at) ORDER BY cb.received_at)
             FROM moon_ai_payment_callbacks cb WHERE cb.payment_id=p.id) AS callbacks
    FROM payments p LEFT JOIN moon_ai_outbox o ON o.payment_id=p.id AND o.kind='invoice' WHERE p.customer_id=$1 ORDER BY p.created_at`, [id]);
  const { rows: bonuses } = await tx.query(`
    SELECT b.type,b.amount,b.balance_after,b.reason_ru,b.created_at,b.payment_id,o.numeric_id AS order_number
    FROM bonus_transactions b LEFT JOIN service_orders o ON o.id=b.order_id
    WHERE b.user_id=$1 ORDER BY b.created_at,b.id`, [id]);
  const { rows: orders } = await tx.query(`
    SELECT o.numeric_id, o.scheduled_date::text, left(o.start_time::text,5) AS start_time, o.status,
           o.customer_package_id,o.base_amount,o.addon_amount,o.total_amount,o.payable_amount,o.bonus_spent,o.area, coalesce(jsonb_agg(jsonb_build_object('name',a.title_ru,'quantity',oa.quantity,
             'unit_price',oa.price,'status',oa.payment_status,'created_at',oa.created_at,'separate',oa.paid_separately)) FILTER (WHERE oa.id IS NOT NULL),'[]') AS addons
    FROM service_orders o LEFT JOIN order_addons oa ON oa.order_id=o.id
    LEFT JOIN catalog_addons a ON a.id=oa.addon_id
    WHERE o.customer_id=$1 GROUP BY o.id ORDER BY o.scheduled_date,o.start_time`, [id]);
  const start='2026-12-01T00:00:00+05:00', end='2026-12-02T00:00:00+05:00';
  const {rows: checkoutAttempts} = await tx.query(`
    SELECT scope,status_code,response->>'code' AS code,response->>'message' AS message,created_at
    FROM api_idempotency WHERE user_id=$1 AND created_at >= $2 AND created_at < $3 ORDER BY created_at`, [id,start,end]);
  const {rows: yesterdayOutbox} = await tx.query(`
    SELECT kind,state,failure_code,created_at,finished_at FROM moon_ai_outbox
    WHERE customer_id=$1 AND created_at >= $2 AND created_at < $3 ORDER BY created_at`, [id,start,end]);
  const {rows: payerRecords} = await tx.query(`
    SELECT numeric_id,provider,status,amount,created_at,invoice_requested_at
    FROM payments WHERE encode(sha256(convert_to(regexp_replace(invoice_phone,'[^0-9]','','g'),'UTF8')),'hex')=$1
      AND (created_at >= $2 AND created_at < $3 OR invoice_requested_at >= $2 AND invoice_requested_at < $3)
    ORDER BY created_at`, [process.env.CUSTOMER_NAME_HASH,start,end]);
  const {rows: yesterdayCallbacks} = await tx.query(`
    SELECT status,resolution,amount,received_at FROM moon_ai_payment_callbacks
    WHERE encode(sha256(convert_to(regexp_replace(phone,'[^0-9]','','g'),'UTF8')),'hex')=$1
      AND received_at >= $2 AND received_at < $3 ORDER BY received_at`, [process.env.CUSTOMER_NAME_HASH,start,end]);
  const periods = (await tx.query('SELECT pp.* FROM customer_package_periods pp JOIN customer_packages cp ON cp.id=pp.customer_package_id WHERE cp.customer_id=$1',[id])).rows;
  return { matchCount: 1, customer, packages, orders, periods, checkoutAttempts };
}

function encrypt(report) {
  const key = crypto.randomBytes(32);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const payload = Buffer.concat([cipher.update(JSON.stringify(report)), cipher.final()]);
  return {
    key: crypto.publicEncrypt({ key: publicKey, oaepHash: 'sha256' }, key).toString('base64'),
    iv: iv.toString('base64'),
    tag: cipher.getAuthTag().toString('base64'),
    payload: payload.toString('base64'),
  };
}

db.transaction(customerHistory).then(report => console.log(JSON.stringify(encrypt(report))))
  .catch(error => { console.error(error.code ?? 'Customer history query failed'); process.exitCode = 1; })
  .finally(() => db.close());
