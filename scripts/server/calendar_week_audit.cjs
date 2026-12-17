const {Database}=require('/app/dist/infrastructure/db/Database.js');
(async()=>{
 const db=new Database(process.env.DATABASE_URL);
 try{
  const reference=(await db.query(`SELECT p.*, cp.address_id,
    cp.purchase_config->>'area' AS area_at_purchase,
    cp.purchase_config#>>'{addressSnapshot,area}' AS entered_at_purchase,
    cp.purchase_config#>>'{addressSnapshot,verified_area}' AS verified_at_purchase,
    cp.purchase_config->>'monthlyPrice' AS monthly_price,
    a.area::text AS current_area,a.verified_area::text AS verified_area
    FROM payments p LEFT JOIN customer_packages cp ON cp.id=p.customer_package_id
    LEFT JOIN customer_addresses a ON a.id=cp.address_id WHERE p.numeric_id=222`)).rows[0];
  if(!reference){console.log('AREA_AUDIT='+JSON.stringify({found:false}));return;}
  const checks=(await db.query(`SELECT status,requested_area,approved_area,created_at,updated_at,
    address_id=$2 AS same_address,customer_package_id=$3 AS same_package,recalculation_amount
    FROM quality_check_requests WHERE customer_id=$1 ORDER BY created_at DESC LIMIT 12`,
    [reference.customer_id,reference.address_id,reference.customer_package_id])).rows;
  const payments=(await db.query(`SELECT numeric_id,status,amount,provider,created_at,paid_at,
    payload->>'kind' AS kind,customer_package_id=$2 AS same_package,
    payload->>'actualArea' AS recalculated_area FROM payments WHERE customer_id=$1
    ORDER BY created_at DESC LIMIT 15`,[reference.customer_id,reference.customer_package_id])).rows;
  const orders=(await db.query(`SELECT numeric_id,status,area,scheduled_date,estimated_duration_minutes
    FROM service_orders WHERE customer_package_id=$1 ORDER BY scheduled_date DESC LIMIT 5`,[reference.customer_package_id])).rows;
  const nameMatches=(await db.query(`SELECT full_name ILIKE '%жулдызай%' OR full_name ILIKE '%жұлдызай%' AS matches
    FROM app_users WHERE id=$1`,[reference.customer_id])).rows[0]?.matches;
  const {area_at_purchase,entered_at_purchase,verified_at_purchase,monthly_price,current_area,verified_area}=reference;
  console.log('AREA_AUDIT='+JSON.stringify({found:true,nameMatches,area_at_purchase,entered_at_purchase,verified_at_purchase,
    monthly_price,current_area,verified_area,checks,payments,orders}));
 }finally{await db.close();}
})().catch(e=>{console.error(e.code??e.name);process.exitCode=1;});
