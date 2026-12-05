const {Client}=require('pg');
(async()=>{
 const db=new Client({connectionString:process.env.DATABASE_URL});
 await db.connect();
 try {
  await db.query('BEGIN READ ONLY');
  const {rows:[result]}=await db.query(`SELECT o.numeric_id, o.status,
   o.scheduled_date::text AS day,o.start_time::text AS start_time,o.end_time::text AS end_time,
   EXISTS(SELECT 1 FROM audit_logs al WHERE al.entity_id=o.id::text AND al.action='order.dispatch_changed'
     AND al.payload @> '{"gapException":true,"date":"2026-12-06","time":"14:30","source":"authorized_operator_request"}') AS approved,
   domly_cleaner_gap_allowed(o.cleaner_id,o.scheduled_date,o.start_time,o.end_time,o.estimated_duration_minutes,o.id) AS gap_allowed,
   domly_cleaner_slot_allowed(o.cleaner_id,o.scheduled_date,o.start_time,o.end_time,o.estimated_duration_minutes,
     domly_order_cleaner_area(o.id,o.cleaner_id),o.id) AS slot_allowed,
   (SELECT jsonb_agg(jsonb_build_array(w.start_time,cleaning_end_at(w.scheduled_date,w.start_time,w.end_time,w.estimated_duration_minutes)))
    FROM cleaner_order_workloads w WHERE w.cleaner_id=o.cleaner_id AND w.id<>o.id AND w.scheduled_date=o.scheduled_date
    AND w.status NOT IN ('cancelled','canceled','draft')) AS adjacent
   FROM service_orders o JOIN app_users u ON u.id=o.customer_id WHERE o.numeric_id=86
   AND encode(sha256(convert_to(regexp_replace(u.phone,'[^0-9]','','g'),'UTF8')),'hex')=$1`,[process.env.CASE_DIGEST]);
  console.log('TRAVEL_EXCEPTION '+JSON.stringify(result??null));
  await db.query('ROLLBACK');
 } finally {await db.end();}
})().catch(error=>{console.error(error.code??'audit_failed');process.exitCode=1;});
