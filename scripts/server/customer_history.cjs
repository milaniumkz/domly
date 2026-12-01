const crypto = require('node:crypto');
const { Database } = require('./dist/infrastructure/db/Database');
const db = new Database(process.env.DATABASE_URL);
const publicKey = crypto.createPublicKey(Buffer.from(process.env.CUSTOMER_REPORT_KEY, 'base64'));

async function customerHistory(tx) {
  await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
  const { rows: customers } = await tx.query(`
    SELECT id,full_name,created_at,bonus_balance FROM app_users u
    WHERE role='customer' AND EXISTS (
      SELECT 1 FROM regexp_split_to_table(lower(trim(u.full_name)), '[[:space:]]+') AS word1
      CROSS JOIN regexp_split_to_table(lower(trim(u.full_name)), '[[:space:]]+') AS word2
      WHERE encode(sha256(convert_to(word1 || ' ' || word2,'UTF8')),'hex') = $1
    )`, [process.env.CUSTOMER_NAME_HASH]);
  if (customers.length !== 1) return { matchCount: customers.length };

  const { id, ...customer } = customers[0];
  const { rows: packages } = await tx.query(`
    SELECT cp.id, coalesce(cp.purchase_config->'packageSnapshot'->>'name_ru', c.name_ru) AS name,
           cp.created_at,cp.status,cp.total_cleanings,cp.available_cleanings,cp.purchase_payment_id
    FROM customer_packages cp JOIN catalog_packages c ON c.id=cp.package_id
    WHERE cp.customer_id=$1 ORDER BY cp.created_at`, [id]);
  const { rows: payments } = await tx.query(`
    SELECT p.id,p.numeric_id,p.order_id,p.customer_package_id,p.status,p.amount,p.bonus_amount,
           p.created_at,p.updated_at,p.paid_at,p.provider,p.payload->>'kind' AS kind, p.payload->'quote' AS quote
    FROM payments p WHERE p.customer_id=$1 ORDER BY p.created_at`, [id]);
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
  return { matchCount: 1, customer, packages, payments, bonuses, orders };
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
