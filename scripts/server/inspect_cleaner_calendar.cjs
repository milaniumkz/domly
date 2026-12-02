const { Database } = require('./dist/infrastructure/db/Database');
const db = new Database(process.env.DATABASE_URL);
db.query(`SELECT EXISTS (SELECT 1 FROM regexp_split_to_table(lower(trim(u.full_name)), '[[:space:]]+') word
 WHERE encode(sha256(convert_to(left(replace(word,'ндж','нж'),4),'UTF8')),'hex')=$1) AS exact_match,
 u.status,u.deleted_at,p.verification_status,
 (SELECT count(*) FROM cleaner_working_days d WHERE d.cleaner_id=u.id AND d.work_date>=CURRENT_DATE) AS future_shifts,
 (SELECT count(*) FROM cleaner_order_workloads w WHERE w.cleaner_id=u.id AND w.status='completed') AS completed_orders,
 (SELECT count(*) FROM cleaner_order_workloads w WHERE w.cleaner_id=u.id AND w.status NOT IN ('completed','cancelled')) AS active_orders
 FROM app_users u LEFT JOIN cleaner_profiles p ON p.user_id=u.id
 WHERE u.role='cleaner' AND (u.deleted_at>NOW()-INTERVAL '36 hours' OR EXISTS (
 SELECT 1 FROM regexp_split_to_table(lower(trim(u.full_name)), '[[:space:]]+') word
 WHERE encode(sha256(convert_to(left(replace(word,'ндж','нж'),4),'UTF8')),'hex')=$1)) ORDER BY u.deleted_at DESC`,[process.env.CLEANER_NAME_HASH])
  .then(async result=>{
   console.log('CLEANER_CALENDAR=' + JSON.stringify(result.rows));
   const {rows} = await db.query(`SELECT o.numeric_id,o.status,o.manual_dispatch,o.start_time,o.end_time,
      o.cleaner_id IS NOT NULL AS has_cleaner,c.name_ru AS tariff,
      (SELECT count(*) FROM cleaner_order_workloads w JOIN app_users u ON u.id=w.cleaner_id WHERE w.id=o.id AND u.deleted_at IS NULL) AS visible_assignments
      FROM service_orders o LEFT JOIN catalog_packages c ON c.id=o.package_id
      WHERE o.scheduled_date='2026-12-03' AND o.status NOT IN ('draft','cancelled','canceled') ORDER BY o.start_time`);
   console.log('CALENDAR_DAY=' + JSON.stringify(rows));
 })
 .catch(error=>{console.error(error.code??error.message);process.exitCode=1;}).finally(()=>db.close());
