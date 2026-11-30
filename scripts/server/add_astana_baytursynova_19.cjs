const assert = require('node:assert/strict');
const { Database } = require('./dist/infrastructure/db/Database');

async function addAddress(db) {
  const city = 'Астана';
  const street = 'улица Ахмета Байтурсынова';
  const house = '19';
  const id = await db.transaction(async tx => {
    const { rows: existing } = await tx.query(
      `SELECT id FROM connected_houses
       WHERE city ILIKE $1 AND trim(house)=$2
       AND domly_normalize_address(street_ru) LIKE '%байтурсинова%'
       ORDER BY active DESC, id LIMIT 1`,
      [city, house],
    );
    if (existing.length) return existing[0].id;

    // Coordinates verified against the house entry on Yandex Maps.
    const values = [city, street, house, 'Ахмет Байтұрсынұлы көшесі', 51.123973, 71.475830];
    const { rows: [inserted] } = await tx.query(
      `INSERT INTO connected_houses(city, street_ru, house, street_kk, latitude, longitude)
       VALUES($1,$2,$3,$4,$5,$6)
       ON CONFLICT (city,street_ru,house) DO NOTHING RETURNING id`,
      values,
    );
    if (!inserted) {
      const { rows: [concurrent] } = await tx.query(
        'SELECT id FROM connected_houses WHERE city=$1 AND street_ru=$2 AND house=$3',
        values.slice(0, 3),
      );
      return concurrent.id;
    }
    await tx.query(
      "INSERT INTO audit_logs(action,entity_type,entity_id,payload) VALUES('geo.address.add','connected_house',$1,$2::jsonb)",
      [inserted.id, JSON.stringify({ city, street, house, operationId: process.env.ADDRESS_OPERATION_ID })],
    );
    return inserted.id;
  });

  const params = new URLSearchParams({ city, search: 'Байтурсынова 19', limit: '100' });
  const response = await fetch('http://localhost:8080/api/v1/geo/address-suggestions?' + params, {
    signal: AbortSignal.timeout(25000),
  });
  assert.ok(response.ok, `Address search returned HTTP ${response.status}`);
  const { data } = await response.json();
  const match = data?.suggestions?.find(row => row.id === id && row.house === house);
  assert.ok(match, 'House 19 missing from production address suggestions');
  console.log(JSON.stringify({ id, city: match.city, street: match.street, house: match.house }));
}

const db = new Database(process.env.DATABASE_URL);
addAddress(db)
  .catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => db.close());
