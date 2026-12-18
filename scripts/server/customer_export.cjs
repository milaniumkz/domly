const {Pool}=require('pg');
const pool=new Pool({connectionString:process.env.DATABASE_URL});
(async()=>{
  const c=await pool.connect();
  try {
    await c.query('BEGIN READ ONLY');
    await c.query("SET LOCAL statement_timeout='12s'");
    const result=await c.query(`
      SELECT NULLIF(BTRIM(full_name),'') AS full_name,phone
      FROM app_users
      WHERE role='cleaner' AND deleted_at IS NULL
        AND (full_name ILIKE '%гул%' OR full_name ILIKE '%gul%')
      ORDER BY full_name NULLS LAST,numeric_id
      LIMIT 100
    `);
    process.stdout.write(JSON.stringify(result.rows));
  } finally {
    await c.query('ROLLBACK');
    c.release();
    await pool.end();
  }
})().catch(error=>{console.error(error.code||error.name);process.exitCode=1;});
