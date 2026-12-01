const { Database } = require('./dist/infrastructure/db/Database');
const db = new Database(process.env.DATABASE_URL);
const phoneMatches = "encode(sha256(convert_to(regexp_replace(phone,'[^0-9]','','g'),'UTF8')),'hex')=$1";
const args = [process.env.PHONE_LOOKUP_HASH];

db.transaction(async tx => {
  await tx.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
  const { rows: accounts } = await tx.query(`
    SELECT u.role,u.status,u.is_phone_verified,u.created_at,u.last_login_at,u.deleted_at,
      (SELECT count(*) FROM customer_packages WHERE customer_id=u.id) AS packages,
      (SELECT count(*) FROM service_orders WHERE customer_id=u.id OR cleaner_id=u.id) AS orders,
      (SELECT count(*) FROM preorders WHERE customer_id=u.id) AS preorders
    FROM app_users u WHERE ${phoneMatches}`, args);
  const { rows: codes } = await tx.query(`
    SELECT role,count(*) AS requests,count(consumed_at) AS confirmed,
      max(created_at) AS last_request,max(consumed_at) AS last_confirmation
    FROM auth_otp_codes WHERE ${phoneMatches} GROUP BY role`, args);
  return { accounts, codes };
}).then(result => console.log('PHONE_USAGE=' + JSON.stringify(result)))
  .catch(error => { console.error(error.code ?? 'Phone audit failed'); process.exitCode = 1; })
  .finally(() => db.close());
