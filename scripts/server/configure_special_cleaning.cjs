const assert = require('node:assert/strict');
const { Database } = require('./dist/infrastructure/db/Database');

const db = new Database(process.env.DATABASE_URL);
const action = process.env.SPECIAL_CLEANING_ACTION;

async function configure(tx) {
  if (action === 'prepare-special-cleaning') {
    const { rows } = await tx.query(
      "SELECT id,active FROM catalog_packages WHERE features->>'systemKey'='general_cleaning' OR lower(name_ru)='генеральная уборка' FOR UPDATE",
    );
    assert.ok(rows.length < 2, 'Multiple general cleaning packages');
    if (rows.length === 1) {
      assert.equal(rows[0].active, false, 'Existing general cleaning is already active');
      return rows[0];
    }
    const features = {
      systemKey: 'general_cleaning',
      isSpecial: true,
      isQuarterly: false,
      sortOrder: 6,
      pricingType: 'per_m2',
      frequency: 'Разовая уборка',
      requiresConsent: true,
      allowAddons: false,
      shortInfo: 'Разовая генеральная уборка. Стоимость рассчитывается по площади квартиры.',
      importantInfo: 'Выберите дату с послезавтра и время начала: 09:00, 10:00, 11:00 или 12:00. После бронирования исполнитель свяжется с вами, чтобы уточнить детали.',
    };
    const { rows: [draft] } = await tx.query(
      `INSERT INTO catalog_packages(name_ru,name_kk,cleaning_count,months,base_price,price_per_m2,active,features)
       VALUES('Генеральная уборка','Бас тазалау',1,1,0,0,FALSE,$1::jsonb) RETURNING id,active`,
      [JSON.stringify(features)],
    );
    await audit(tx, draft.id);
    return draft;
  }

  assert.equal(action, 'prepare-renovation');
  const { rows: [migration] } = await tx.query(
    "SELECT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name='service_orders' AND column_name='manual_dispatch') AS ready",
  );
  assert.equal(migration.ready, true, 'Deploy manual dispatch before preparing renovation');
  const { rows: [current] } = await tx.query(
    "SELECT * FROM catalog_packages WHERE id=$1 AND features->>'systemKey'='post_renovation' FOR UPDATE",
    ['c72a5389-c683-4037-9a39-2688de30f41f'],
  );
  assert.ok(current && Number(current.price_per_m2) > 0 && Number(current.base_price) === 0
    && Number(current.cleaning_count) === 1 && Number(current.months) === 1, 'Unexpected renovation tariff');
  const features = {
    ...current.features,
    sortOrder: 7,
    shortInfo: 'Разовая уборка после ремонта. Стоимость рассчитывается по площади квартиры.',
    importantInfo: 'Уборка выполняется за один выезд. Дата доступна с послезавтра, начало в 09:00, 10:00, 11:00 или 12:00. После бронирования исполнитель свяжется с вами, чтобы уточнить детали. В тариф входят работы из списка. Дополнительные услуги к этому тарифу недоступны.',
  };
  const { rows: [saved] } = await tx.query(
    'UPDATE catalog_packages SET active=FALSE,features=$2::jsonb,updated_at=NOW() WHERE id=$1 RETURNING id,active,price_per_m2',
    [current.id, JSON.stringify(features)],
  );
  await audit(tx, saved.id, { active: current.active, features: current.features });
  return saved;
}

async function audit(tx, id, previous = null) {
  await tx.query(
    "INSERT INTO audit_logs(action,entity_type,entity_id,payload) VALUES('catalog.special_cleaning.setup','catalog_package',$1,$2::jsonb)",
    [id, JSON.stringify({ action, previous })],
  );
}

db.transaction(configure).then(result => console.log(JSON.stringify(result)))
  .catch(error => {console.error(error.message);process.exitCode=1;}).finally(() => db.close());
