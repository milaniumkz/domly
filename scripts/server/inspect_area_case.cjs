const {Client}=require('pg');
(async()=>{
 const db=new Client({connectionString:process.env.DATABASE_URL});
 await db.connect();
 try{
  await db.query('BEGIN READ ONLY');
  const rows=(await db.query(`
    SELECT encode(sha256(convert_to(q.id::text,'UTF8')),'hex') AS case_key,q.status,q.requested_area,q.created_at,
      q.updated_at,a.area_invalidated_at,f.created_at AS attached_at,a.service_status,
      f.owner_id=q.customer_id AS attached_owned,
      f.created_at<a.area_invalidated_at AS stale_attachment,
      (SELECT count(*)::int FROM customer_addresses x WHERE x.user_id=q.customer_id) AS addresses,
      (SELECT count(*)::int FROM files n WHERE n.owner_id=q.customer_id AND n.created_at>=a.area_invalidated_at AND n.size_bytes>0) AS newer_uploads,
      (SELECT count(*)::int FROM files n LEFT JOIN tech_files tf ON tf.file_id=n.id WHERE n.owner_id=q.customer_id
        AND n.created_at>=a.area_invalidated_at AND n.size_bytes>0
        AND (tf.document_type='technical_plan' OR n.object_key LIKE 'area_confirmations/%' OR n.object_key LIKE 'quality_checks/%')
        AND NOT EXISTS(SELECT 1 FROM quality_check_requests x WHERE x.document_file_id=n.id)) AS ready_plans
    FROM quality_check_requests q LEFT JOIN customer_addresses a ON a.id=q.address_id
    LEFT JOIN files f ON f.id=q.document_file_id
    WHERE q.status IN ('pending','scheduled')
    ORDER BY q.created_at DESC,q.id DESC LIMIT 4
  `)).rows;
  console.log(JSON.stringify(rows));await db.query('ROLLBACK');
 }finally{await db.end();}
})().catch(error=>{console.error(error.code??'audit_failed');process.exitCode=1;});
