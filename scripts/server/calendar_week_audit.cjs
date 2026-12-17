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
  const selectedWeek = (await db.query(`SELECT wd.work_date::text AS date, LEFT(wd.start_time::text,5) AS start,
    LEFT(wd.end_time::text,5) AS end FROM cleaner_working_days wd
    JOIN cleaner_work_schedule_requests r ON r.id=wd.request_id AND r.status='approved'
    WHERE encode(sha256(convert_to(wd.cleaner_id::text,'UTF8')),'hex')=$1
      AND wd.work_date BETWEEN '2026-12-14' AND '2026-12-20' ORDER BY wd.work_date`,['befd4701fe14d361b36aadb4e396bb43696316dab055c136fe03d9caefe9270d'])).rows;
  console.log('WEEK_AUDIT='+JSON.stringify({rows,saves,selectedWeek}));
 }finally{await db.close();}
})().catch(e=>{console.error(e.code??e.name);process.exitCode=1;});
