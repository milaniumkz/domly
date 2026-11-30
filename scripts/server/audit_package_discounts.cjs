const fs = require('node:fs');
const keyFile = '/tmp/domly-package-audit-4d5f818.key';
const { generateKeyPairSync, privateDecrypt, publicEncrypt, constants } = require('node:crypto');
const { Database } = require('./dist/infrastructure/db/Database');
const { packageQuote } = require('./dist/modules/packageQuote');
const db = new Database(process.env.DATABASE_URL);

async function audit() {
  if (!encryptedPhone) {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', {
      modulusLength: 2048,
      privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
      publicKeyEncoding: { type: 'spki', format: 'pem' },
    });
    fs.writeFileSync(keyFile, privateKey, { mode: 0o600, flag: 'wx' });
    console.log('AUDIT_REQUEST_KEY=' + Buffer.from(publicKey).toString('base64'));
    return;
  }
  const key = fs.readFileSync(keyFile);
  fs.unlinkSync(keyFile);
  const phone = privateDecrypt({
    key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256',
  }, Buffer.from(encryptedPhone, 'base64')).toString();
  if (!/^\+7[0-9]{10}$/.test(phone)) throw new Error('Invalid phone');
  const { rows: [user] } = await db.query(
    "SELECT id FROM app_users WHERE phone=$1 AND role='customer' AND deleted_at IS NULL",
    [phone],
  );
  if (!user) return { found: false };
  const { rows } = await db.query(
    'SELECT area FROM customer_addresses WHERE user_id=$1 AND area>0 ORDER BY created_at LIMIT 10',
    [user.id],
  );
  const quotes = [];
  for (const area of new Set(rows.map(row => Number(row.area)))) {
    const quote = await packageQuote(db, {
      packageId: '258ba6c0-9305-5ddd-ae6f-1c525b744a1b', area, customerId: user.id,
    });
    quotes.push([area, quote.tierDiscountPercent, quote.referralDiscountPercent, quote.subtotal, quote.monthlyPrice]);
  }
  return { found: true, quotes };
}

audit().then(result => {
  if (!result) return;
  const report = publicEncrypt({
    key: Buffer.from(reportKey, 'base64'), padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256',
  }, Buffer.from(JSON.stringify(result)));
  console.log('ENCRYPTED_DISCOUNT_AUDIT=' + report.toString('base64'));
}).catch(() => {
  console.error('Could not complete account audit.');
  process.exitCode = 1;
}).finally(() => db.close());
