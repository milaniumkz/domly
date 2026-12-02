const { Database } = require('./dist/infrastructure/db/Database');
const db = new Database(process.env.DATABASE_URL);
db.query(`SELECT u.status,u.deleted_at,p.verification_status,
 (SELECT count(*) FROM cleaner_working_days d WHERE d.cleaner_id=u.id AND d.work_date>=CURRENT_DATE) AS future_shifts,
 (SELECT count(*) FROM cleaner_order_workloads w WHERE w.cleaner_id=u.id AND w.status='completed') AS completed_orders,
 (SELECT count(*) FROM cleaner_order_workloads w WHERE w.cleaner_id=u.id AND w.status NOT IN ('completed','cancelled')) AS active_orders
 FROM app_users u LEFT JOIN cleaner_profiles p ON p.user_id=u.id
 WHERE u.role='cleaner' AND EXISTS (SELECT 1 FROM regexp_split_to_table(lower(trim(u.full_name)), '[[:space:]]+') word
 WHERE encode(sha256(convert_to(word,'UTF8')),'hex')=$1)`,[process.env.CLEANER_NAME_HASH])
 .then(result=>console.log('CLEANER_CALENDAR=' + JSON.stringify(result.rows)))
 .catch(error=>{console.error(error.code??error.message);process.exitCode=1;}).finally(()=>db.close());
