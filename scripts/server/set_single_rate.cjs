const { Database } = require('./dist/infrastructure/db/Database');

async function setSingleRate(db, operationId) {
  return db.transaction(async tx => {
    const id = '258ba6c0-9305-5ddd-ae6f-1c525b744a1b';
    const { rows: [previous] } = await tx.query(
      'SELECT * FROM catalog_packages WHERE id=$1 FOR UPDATE', [id],
    );
    if (!previous?.active || previous.features?.legacyId !== 'single' ||
        Number(previous.cleaning_count) !== 1 || Number(previous.months) !== 1 ||
        Number(previous.base_price) !== 0) {
      const { rows: candidates } = await tx.query(
        "SELECT id, name_ru, active, cleaning_count, months, base_price, price_per_m2, features->>'legacyId' AS legacy_id FROM catalog_packages WHERE id=$1 OR cleaning_count=1 OR features->>'legacyId'='single' ORDER BY active DESC, name_ru", [id],
      );
      throw new Error('Unexpected single-cleaning catalog state: ' + JSON.stringify(candidates));
    }

    const pricePerM2 = 95;
    if (Number(previous.price_per_m2) === pricePerM2) {
      return { id, pricePerM2, alreadyApplied: true };
    }

    const { rows: [current] } = await tx.query(
      'UPDATE catalog_packages SET price_per_m2=$2, updated_at=NOW() WHERE id=$1 RETURNING *',
      [id, pricePerM2],
    );
    if (Number(current.price_per_m2) !== pricePerM2) {
      throw new Error('Single-cleaning rate did not update');
    }
    await tx.query(
      "INSERT INTO audit_logs(action,entity_type,entity_id,payload) VALUES('catalog.single.rate.authorized','catalog_package',$1,$2::jsonb)",
      [id, JSON.stringify({ previous, current, operationId })],
    );
    return { id, pricePerM2, applied: true };
  });
}

const db = new Database(process.env.DATABASE_URL);
setSingleRate(db, process.env.RATE_OPERATION_ID)
  .then(result => console.log(JSON.stringify(result)))
  .catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  })
  .finally(() => db.close());
