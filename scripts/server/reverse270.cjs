const {Client}=require('pg');
(async()=>{
 const db=new Client({connectionString:process.env.DATABASE_URL});await db.connect();
 try{
 await db.query('begin');
 const key='reverse-special-promo-270';
 const {rows}=await db.query(`select u.id,p.id pid,b.id bid from payments p join app_users u on u.id=p.customer_id
 join customer_packages cp on cp.id=p.customer_package_id join catalog_packages c on c.id=cp.package_id
 join bonus_transactions b on b.payment_id=p.id and b.user_id=u.id
 where p.numeric_id=270 and p.amount=62400 and p.status='paid' and u.role='customer'
 and md5(right(regexp_replace(u.phone,'[^0-9]','','g'),10))=$1 and c.name_ru='Генеральная уборка'
 and b.type='accrual' and b.amount=31200 and b.reason_ru='Бонус по акции: 50% кэшбэк'
 and coalesce(b.gift_amount,0)=0 for update of u,p,b`,["04593b66dea0457bbfc4e06596906e6a"]);
 if(rows.length!==1)throw Error('mismatch');
 const {id,pid,bid}=rows[0];
 if((await db.query('select 1 from bonus_transactions where dedupe_key=$1',[key])).rowCount)throw Error('already corrected');
 const bal=(await db.query('update app_users set bonus_balance=bonus_balance-31200,updated_at=now() where id=$1 and bonus_balance-gift_balance>=31200 returning bonus_balance',[id])).rows[0];
 if(!bal)throw Error('insufficient regular balance');
 await db.query(`insert into bonus_transactions(user_id,payment_id,type,amount,balance_after,reason_ru,dedupe_key)
 values($1,$2,'correction',-31200,$3,'Отмена ошибочного кэшбэка за генеральную уборку №270',$4)`,[id,pid,bal.bonus_balance,key]);
 await db.query("insert into audit_logs(action,entity_type,entity_id,payload) values('bonus.special_cashback_reversed','payment',$1,$2)",[pid,{amount:31200,original:bid,key}]);
 await db.query('commit');
 console.log('CORRECTED',bal.bonus_balance);
 }catch(e){await db.query('rollback');throw e}finally{await db.end()}
})().catch(e=>{console.error(e.code||e.message);process.exitCode=1});
