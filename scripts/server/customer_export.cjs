const {Pool}=require('pg');
const pool=new Pool({connectionString:process.env.DATABASE_URL});
(async()=>{
  const c=await pool.connect();
  try {
    await c.query('BEGIN READ ONLY');
    await c.query("SET LOCAL statement_timeout='12s'");
    const result=await c.query(`
      SELECT NULLIF(BTRIM(u.full_name),'') AS full_name,
             cp.emergency_contact_phone,cp.emergency_contact_relation
      FROM app_users u
      LEFT JOIN cleaner_profiles cp ON cp.user_id=u.id
      WHERE u.role='cleaner' AND u.deleted_at IS NULL
        AND (u.full_name ILIKE '%гул%' OR u.full_name ILIKE '%gul%')
      ORDER BY u.full_name NULLS LAST,u.numeric_id
      LIMIT 100
    `);
    process.stdout.write(JSON.stringify(result.rows));
  } finally {
    await c.query('ROLLBACK');
    c.release();
    await pool.end();
  }
})().catch(error=>{console.error(error.code||error.name);process.exitCode=1;});
