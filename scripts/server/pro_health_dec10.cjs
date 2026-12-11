const {Pool}=require('pg');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});
(async()=>{
 const rows=(await pool.query(`
 WITH completed AS (
  SELECT o.numeric_id,o.cleaner_id,o.scheduled_date,COALESCE((o.completed_at AT TIME ZONE 'Asia/Almaty')::date,o.scheduled_date) AS done_day,
   COALESCE(NULLIF(o.area,0),a.verified_area,a.area,0) AS area
  FROM service_orders o LEFT JOIN customer_addresses a ON a.id=o.address_id
  WHERE o.status='completed' AND o.cleaner_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM order_team_members m WHERE m.order_id=o.id)
  UNION ALL
  SELECT o.numeric_id,m.cleaner_id,o.scheduled_date,COALESCE((m.completed_at AT TIME ZONE 'Asia/Almaty')::date,o.scheduled_date),m.allocated_area
  FROM order_team_members m JOIN service_orders o ON o.id=m.order_id
  WHERE m.status='completed' AND m.cleaner_id IS NOT NULL AND o.status NOT IN ('cancelled','canceled','draft')
 ), totals AS (
  SELECT cleaner_id,COUNT(*)::int orders,COUNT(DISTINCT done_day)::int worked_days,ROUND(SUM(area),2) AS area
  FROM completed WHERE done_day BETWEEN DATE '2026-11-01' AND DATE '2026-12-10' GROUP BY cleaner_id
 ), target AS (
  SELECT t.* FROM totals t JOIN app_users u ON u.id=t.cleaner_id
  WHERE t.area BETWEEN 637.80 AND 638.00 OR (t.orders=7 AND t.worked_days BETWEEN 5 AND 6)
 )
 SELECT t.orders,t.worked_days,t.area,
  (SELECT json_agg(json_build_object('order',p.numeric_id,'scheduled',p.scheduled_date,'completed',p.done_day) ORDER BY p.done_day,p.numeric_id)
   FROM completed p WHERE p.cleaner_id=t.cleaner_id AND p.done_day BETWEEN DATE '2026-11-01' AND DATE '2026-12-11') AS entries,
  (SELECT json_agg(DISTINCT d.work_date ORDER BY d.work_date) FROM cleaner_working_days d WHERE d.cleaner_id=t.cleaner_id
   AND d.work_date BETWEEN DATE '2026-11-01' AND DATE '2026-12-11') AS shift_days
 FROM target t ORDER BY abs(t.area-637.90) LIMIT 8
 `)).rows; console.log(JSON.stringify({workloadAudit:rows}));
})().catch(e=>{console.error(e.code||e.name);process.exitCode=1;}).finally(()=>pool.end());
