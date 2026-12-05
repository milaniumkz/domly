const {Database}=require('./dist/infrastructure/db/Database');
const db=new Database(process.env.DATABASE_URL);
const reason='Корректировка бонусов по поручению администратора, заказ №86';
(async()=>{
 const result=await db.atomic(async()=>{
  const {rows:[account]}=await db.query(`SELECT u.id,u.bonus_balance FROM app_users u
   JOIN service_orders o ON o.customer_id=u.id AND o.numeric_id=86
   WHERE u.role='customer' AND u.numeric_id=328 AND u.deleted_at IS NULL
     AND encode(sha256(convert_to(regexp_replace(u.phone,'[^0-9]','','g'),'UTF8')),'hex')=$1 FOR UPDATE OF u`,[process.env.CASE_DIGEST]);
  if(!account)throw Error('customer_not_found');
  const {rows:[already]}=await db.query("SELECT balance_after FROM bonus_transactions WHERE user_id=$1 AND type='correction' AND amount=-8000 AND reason_ru=$2",[account.id,reason]);
  if(already)return {alreadyApplied:true,balance:account.bonus_balance};
  if(Number(account.bonus_balance)<8000)return {applied:false,balance:account.bonus_balance,reason:'insufficient_balance'};
  const {rows:[updated]}=await db.query('UPDATE app_users SET bonus_balance=bonus_balance-8000,updated_at=NOW() WHERE id=$1 RETURNING bonus_balance',[account.id]);
  await db.query("INSERT INTO bonus_transactions(user_id,type,amount,balance_after,reason_ru) VALUES($1,'correction',-8000,$2,$3)",[account.id,updated.bonus_balance,reason]);
  await db.query("INSERT INTO audit_logs(action,entity_type,entity_id,payload) VALUES('user.bonus_adjusted','user',$1,$2)",[account.id,{amount:-8000,reasonRu:reason,source:'authorized_operator_request'}]);
  return {applied:true,amount:8000,balance:updated.bonus_balance};
 });
 console.log('BONUS_CORRECTION '+JSON.stringify(result));
})().catch(error=>{console.error(error.code??error.message);process.exitCode=1;}).finally(()=>db.close());
