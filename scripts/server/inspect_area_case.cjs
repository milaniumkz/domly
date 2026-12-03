const {Client}=require('pg');
(async()=>{
const db=new Client({connectionString:process.env.DATABASE_URL});
await db.connect();
try {
 await db.query('BEGIN READ ONLY');
 const rows=(await db.query(`
 SELECT q.status, q.document_file_id IS NOT NULL AS attached,
        a.area_invalidated_at IS NOT NULL AS changed_address,
        a.area_reverification_required, a.service_status,
        f.owner_id=q.customer_id AS owned,
        f.created_at<a.area_invalidated_at AS stale_attachment,
        (SELECT count(*)::int FROM customer_addresses x WHERE x.user_id=u.id) addresses,
        (SELECT count(*)::int FROM files n LEFT JOIN tech_files tf ON n.id=tf.file_id
          WHERE n.owner_id=u.id AND (tf.document_type='technical_plan' OR n.object_key LIKE 'area_confirmations/%' OR n.object_key LIKE 'quality_checks/%')
            AND n.created_at>=a.area_invalidated_at AND n.size_bytes>0
            AND NOT EXISTS (SELECT FROM quality_check_requests x WHERE x.document_file_id=n.id)) AS fresh_unattached_plans,
        (SELECT count(*)::int FROM files n WHERE n.owner_id=u.id AND n.created_at>=a.area_invalidated_at AND n.size_bytes>0) AS fresh_uploads
 FROM app_users u JOIN quality_check_requests q ON q.customer_id=u.id
 LEFT JOIN customer_addresses a ON a.id=q.address_id
 LEFT JOIN files f ON f.id=q.document_file_id
 WHERE encode(sha256(convert_to(regexp_replace(u.phone,'[^0-9]','','g'),'UTF8')),'hex')=$1 AND u.role='customer'
   AND q.status IN ('pending','scheduled','approved') ORDER BY q.updated_at DESC LIMIT 10
 `,[process.env.CASE_DIGEST])).rows;
 console.log(JSON.stringify(rows));
 await db.query('ROLLBACK');
} finally {await db.end();}
})().catch(error=>{console.error(error.code??'audit_failed');process.exitCode=1;});
