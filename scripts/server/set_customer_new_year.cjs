const assert = require('node:assert/strict');
const { Database } = require('./dist/infrastructure/db/Database');

async function configure(db) {
  const requested = process.env.NEW_YEAR_THEME_ENABLED;
  assert.ok(requested === 'true' || requested === 'false', 'Expected true or false');
  const enabled = requested === 'true';
  const endpoint = 'http://localhost:8080/api/v1/app/seasonal-theme';

  async function readTheme() {
    const response = await fetch(endpoint, { signal: AbortSignal.timeout(10000) });
    assert.ok(response.ok, `Seasonal theme endpoint returned ${response.status}`);
    return (await response.json()).data.enabled;
  }

  await readTheme();
  await db.transaction(async tx => {
    const result = await tx.query(
      `INSERT INTO app_settings(key,value) VALUES('customerNewYearTheme',$1::jsonb)
       ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value, updated_at=NOW()
       WHERE app_settings.value IS DISTINCT FROM EXCLUDED.value`,
      [JSON.stringify(enabled)],
    );
    if (result.rowCount) {
      await tx.query(
        "INSERT INTO audit_logs(action,entity_type,entity_id,payload) VALUES('settings.customer_new_year','settings','customerNewYearTheme',$1::jsonb)",
        [JSON.stringify({ enabled })],
      );
    }
  });
  assert.equal(await readTheme(), enabled, 'Server returned a different theme state');
  console.log(JSON.stringify({ enabled }));
}

const db = new Database(process.env.DATABASE_URL);
configure(db).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
}).finally(() => db.close());
