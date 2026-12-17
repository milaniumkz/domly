const {Database}=require('/app/dist/infrastructure/db/Database.js');
(async()=>{
 const db=new Database(process.env.DATABASE_URL);
 try{
  const rows=(await db.query(`SELECT started_at,http_status,error_code,result,duration_ms
    FROM tech_events WHERE action='POST /api/v1/admin/calendar/cleaners/:id/week'
    AND started_at>NOW()-INTERVAL '48 hours' ORDER BY started_at DESC LIMIT 35`)).rows;
  const saves=(await db.query(`SELECT created_at,payload->>'week' AS week
    FROM audit_logs WHERE action='work_schedule.admin_week_edited'
    AND created_at>NOW()-INTERVAL '48 hours' ORDER BY created_at DESC LIMIT 10`)).rows;
  console.log('WEEK_AUDIT='+JSON.stringify({rows,saves}));
 }finally{await db.close();}
})().catch(e=>{console.error(e.code??e.name);process.exitCode=1;});
