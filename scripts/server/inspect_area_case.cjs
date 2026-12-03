const {Client}=require('pg');
(async()=>{
 const db=new Client({connectionString:process.env.DATABASE_URL});await db.connect();
 try{
  await db.query('BEGIN READ ONLY');
  const rows=(await db.query(`
    SELECT u.role,u.status,u.store_review_only,
     EXISTS(SELECT 1 FROM service_orders o WHERE o.customer_id=u.id AND NOT o.manual_dispatch) AS has_live_capacity_hold,
     EXISTS(SELECT 1 FROM order_offers o WHERE o.cleaner_id=u.id) AS has_offers,
     EXISTS(SELECT 1 FROM service_orders o WHERE o.customer_id=u.id OR o.cleaner_id=u.id) AS has_orders,
     (SELECT jsonb_agg(jsonb_build_object('status',o.status,'created_at',o.created_at,'assigned',o.cleaner_id IS NOT NULL)) FROM service_orders o WHERE o.customer_id=u.id) AS order_states,
     EXISTS(SELECT 1 FROM order_team_members m WHERE m.cleaner_id=u.id) AS has_team_assignments,
     EXISTS(SELECT 1 FROM payments p WHERE p.customer_id=u.id) AS has_payments,
     (SELECT jsonb_agg(jsonb_build_object('status',p.status,'provider',p.provider,'created_at',p.created_at)) FROM payments p WHERE p.customer_id=u.id) AS payment_states,
     EXISTS(SELECT 1 FROM notifications n JOIN cleaner_work_schedule_requests r ON r.id::text=n.target_id
       WHERE r.cleaner_id=u.id AND n.target_type='work_schedule' AND n.role IN ('admin','superadmin') AND n.read_at IS NULL) AS has_pending_admin_notification
    FROM app_users u
    WHERE encode(sha256(convert_to(u.id::text,'UTF8')),'hex')=ANY($1::text[])
    ORDER BY u.role`,[[process.env.CASE_DIGEST,'9019a380205e54ca7c0d37a737dfe80826404382b1eef8dc5fe2fe7fd2c6fb70']])).rows;
  console.log(JSON.stringify({store_review_isolation:rows}));
  if(rows.length!==2||rows.some(row=>row.status!=='approved'||!row.store_review_only||row.has_offers||row.has_live_capacity_hold||(row.role==='cleaner'&&row.has_orders)||row.has_team_assignments||row.has_pending_admin_notification))process.exitCode=1;
  await db.query('ROLLBACK');
 }finally{await db.end();}
})().catch(error=>{console.error(error.code??'audit_failed');process.exitCode=1;});
