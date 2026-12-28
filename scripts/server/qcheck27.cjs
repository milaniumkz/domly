const {Database}=require('./dist/infrastructure/db/Database'),{NotificationService}=require('./dist/modules/domainServices'),{FcmService}=require('./dist/modules/integrations');
const db=new Database(process.env.DATABASE_URL),ns=new NotificationService(db,new FcmService());
(async()=>{
const r=await db.transaction(async tx=>{
 await tx.query("SELECT pg_advisory_xact_lock(hashtextextended('domly:booking-create-reschedule',0))");
 const orders=(await tx.query("SELECT * FROM service_orders WHERE numeric_id=144 AND scheduled_date='2026-12-28' AND scheduled_date=(now() at time zone 'Asia/Almaty')::date AND start_time='11:00' AND end_time='15:43' AND cleaner_id is not null AND customer_id is not null AND payable_amount=0 FOR UPDATE")).rows;
 if(orders.length!==1)throw Error('guard');
 const o=orders[0];
 if(o.status!=='assigned'||o.started_at||o.cleaning_start_rejected||o.cleaning_start_confirmed)return console.log('RESULT',o.status,'skipped');
 const input={userId:o.customer_id,titleRu:'Подтвердите начало уборки',bodyRu:'Заказ №144. Подтвердите начало уборки.',targetType:'order',targetId:o.id,dedupeKey:'support-start-'+o.id};
 const saved=await ns.persist(input,tx);
 if(!saved.created)throw Error('duplicate');
 await tx.query("UPDATE service_orders SET status='start_pending',start_requires_customer_confirmation=true,cleaning_start_confirmed=false,cleaning_start_rejected=false,updated_at=now() WHERE id=$1",[o.id]);
 await tx.query("INSERT INTO order_status_history(order_id,old_status,new_status,comment) VALUES($1,'assigned','start_pending','По запросу администрации отправлено подтверждение клиенту при сбое кнопки клинера')",[o.id]);
 return {input,saved};
});
if(r){console.log('RESULT start_pending persisted');await ns.deliver(r.saved.notification,r.input,{throwOnError:true});console.log('RESULT delivery processed')}
})().catch(e=>{console.log('RESULT failed',e.code||e.name);process.exitCode=1}).finally(()=>db.close())
