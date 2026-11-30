// Owner-authorized catalogue change: one-time cleaning, 120 KZT/m2, 2026-11-30.
// Only this catalogue row and its audit entry are changed.
const {Database}=require('./dist/infrastructure/db/Database');
const db=new Database(process.env.DATABASE_URL);
(async()=>{
 const result=await db.atomic(async()=>{
  const id='258ba6c0-9305-5ddd-ae6f-1c525b744a1b';
  const row=(await db.query('SELECT * FROM catalog_packages WHERE id=$1 FOR UPDATE',[id])).rows[0];
  if(!row||row.name_ru!=='Разовый пакет'||!row.active||Number(row.cleaning_count)!==1||Number(row.months)!==1||Number(row.base_price)!==0||row.features?.isQuarterly===true)throw Error('Expected single-cleaning tariff missing or changed');
  const previous=Number(row.price_per_m2);
  if(previous===120)return {alreadyApplied:true,name:row.name_ru,pricePerM2:120};
  if(previous!==95)throw Error('Single-cleaning rate changed since inspection');
  const updated=(await db.query('UPDATE catalog_packages SET price_per_m2=120,updated_at=NOW() WHERE id=$1 RETURNING name_ru,price_per_m2',[id])).rows[0];
  await db.query("INSERT INTO audit_logs(action,entity_type,entity_id,payload) VALUES('catalog.single.rate.authorized','catalog_package',$1,$2::jsonb)",[id,JSON.stringify({previousPricePerM2:previous,pricePerM2:120,operationId:process.env.GITHUB_RUN_ID,reason:'Owner explicitly requested 120 KZT/m2 for one-time cleaning on 2026-11-30'})]);
  return {applied:true,name:updated.name_ru,previousPricePerM2:previous,pricePerM2:Number(updated.price_per_m2)};
 });
 console.log(JSON.stringify(result));
})().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>db.close());
