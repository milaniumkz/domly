const {Client}=require('pg');
const assert=require('node:assert/strict');

(async()=>{
  const db=new Client({connectionString:process.env.DATABASE_URL});
  await db.connect();
  try {
    await db.query('BEGIN');
    const customers=(await db.query(`
      SELECT u.id FROM app_users u
      WHERE u.role='customer' AND u.deleted_at IS NULL
        AND encode(sha256(convert_to(regexp_replace(u.phone,'[^0-9]','','g'),'UTF8')),'hex')=$1
    `,[process.env.CASE_DIGEST])).rows;
    assert.equal(customers.length,1,'Expected exactly one customer');
    const customer=customers[0].id;
    const addresses=(await db.query('SELECT id FROM customer_addresses WHERE user_id=$1',[customer])).rows;
    assert.equal(addresses.length,1,'The upload cannot be unambiguously attributed to an address');
    const address=addresses[0].id;
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`quality-check:${customer}:${address}`]);
    const current=(await db.query(`
      SELECT id,area_invalidated_at::text AS changed_at FROM customer_addresses
      WHERE id=$1 AND user_id=$2 AND service_status='active' AND area_invalidated_at IS NOT NULL
        AND (SELECT count(*) FROM customer_addresses WHERE user_id=$2)=1 FOR UPDATE
    `,[address,customer])).rows;
    assert.equal(current.length,1,'The address is no longer eligible');
    const changedAt=current[0].changed_at;
    const checks=(await db.query(`
      SELECT q.id,q.document_file_id,(f.owner_id=q.customer_id AND f.created_at<$3::timestamptz) AS stale
      FROM quality_check_requests q JOIN files f ON f.id=q.document_file_id
      WHERE q.address_id=$1 AND q.customer_id=$2 AND q.status IN ('pending','scheduled')
      FOR UPDATE OF q
    `,[address,customer,changedAt])).rows;
    assert.equal(checks.length,1,'Expected exactly one open review with an attached document');
    assert.equal(checks[0].stale,true,'The attached document is no longer stale');
    const uploads=(await db.query(`
      SELECT n.id, ((n.mime_type LIKE 'image/%' OR n.mime_type='application/pdf')
        AND (tf.document_type='technical_plan' OR n.object_key LIKE 'area_confirmations/%' OR n.object_key LIKE 'quality_checks/%')
        AND NOT EXISTS (SELECT 1 FROM quality_check_requests x WHERE x.document_file_id=n.id)) AS eligible
      FROM files n LEFT JOIN tech_files tf ON n.id=tf.file_id
      WHERE n.owner_id=$1 AND n.created_at >= $2::timestamptz AND n.size_bytes>0
      FOR UPDATE OF n
    `,[customer,changedAt])).rows;
    assert.equal(uploads.length,1,'Expected exactly one upload since the address changed');
    assert.equal(uploads[0].eligible,true,'The upload is no longer an eligible technical plan');
    const updated=await db.query(`
      UPDATE quality_check_requests SET document_file_id=$2,updated_at=NOW()
      WHERE id=$1 AND document_file_id=$3 AND status IN ('pending','scheduled')
      RETURNING status
    `,[checks[0].id,uploads[0].id,checks[0].document_file_id]);
    assert.equal(updated.rowCount,1,'The review changed while the document was being linked');
    await db.query(`
      INSERT INTO audit_logs(action,entity_type,entity_id,payload)
      VALUES('quality_check.plan_relinked','quality_check',$1,$2)
    `,[checks[0].id,{previousFileId:checks[0].document_file_id,newFileId:uploads[0].id,source:'production_case_recovery'}]);
    await db.query('COMMIT');
    console.log(JSON.stringify({updated:updated.rowCount,status:updated.rows[0].status,currentDocument:true}));
  } catch(error) {
    await db.query('ROLLBACK');
    throw error;
  } finally {
    await db.end();
  }
})().catch(error=>{
  console.error(error.code??'case_repair_failed', error.code==='ERR_ASSERTION'?error.message:'');
  process.exitCode=1;
});
