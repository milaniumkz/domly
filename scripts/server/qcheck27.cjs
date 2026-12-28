const c=require('crypto'),db=new(require('pg').Client)({connectionString:process.env.DATABASE_URL});
const pub=`
-----BEGIN PUBLIC KEY-----
MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAtFZnpuUtTCeiGuACgDdP
8h5zA0MdJCXeZ0yIQGKt5LKe510bMPDkzaIi1/uGmyS2GHyyD5OKnPqRAyiHIK6M
nVGIJFXSVt+sZj0cRi5bD6g7ZlByJt9lYfOfXEGTEyGM/Kxv2hroWq82rtcrNrfJ
wuY7oZTdRdRlY47VhPtsidyrCSc1IjTSnId0KOcXe53dW6RH37oR096ZOZ+vdUPl
gRO1wWZtTVTBz6c4oKjLAO/WnqheHlI49nO+hzksYRWBUWEX1z6HvsnDoHZ/Vo8a
pblJ4EPqBkUtZYSWsh+QtVQZwlU7I6D9ri+SsGsPWEIsnudsSyw48qrVNY5JSIWt
vQIDAQAB
-----END PUBLIC KEY-----
`.trim();
(async()=>{await db.connect();await db.query("BEGIN");await db.query("set local statement_timeout='9s'");
let result=[];
const {PaymentService,BonusService,NotificationService}=require('./dist/modules/domainServices');
const {refreshPackageUsage}=require('./dist/modules/packageUsage');
db.atomic=async fn=>fn();db.transaction=async fn=>fn(db);
const o=(await db.query("select * from service_orders where numeric_id=128 and scheduled_date='2026-12-21' and start_time='10:00' and end_time='15:07' and area=89 and total_amount=17500 and bonus_spent=17500 and status='in_progress'")).rows[0];
if(!o)throw Error('order changed');
await db.query("select id from app_users where id=$1 for update",[o.customer_id]);
await refreshPackageUsage(db,o.customer_package_id);
const pay=(await db.query("select amount,status,provider,bonus_amount from payments where order_id=$1 for update",[o.id])).rows;
if(pay.length!==1||pay[0].status!=='paid'||Number(pay[0].amount)!==0){result.push(pay);throw Error('payment guard '+JSON.stringify(pay));}
const reason='Отмена по запросу администрации DomLY';
const changed=await db.query("update service_orders set status='cancelled',cancellation_reason=$2,updated_at=now() where id=$1 and status='in_progress' and date_trunc('milliseconds',updated_at)=$3 and bonus_spent=17500 returning status",[o.id,reason,o.updated_at]);
if(changed.rowCount!==1)throw Error('order changed during cancellation');
await db.query("insert into order_status_history(order_id,old_status,new_status,comment) values($1,'in_progress','cancelled',$2)",[o.id,reason]);
await db.query("update customer_packages set available_cleanings=available_cleanings+1,updated_at=now() where id=$1",[o.customer_package_id]);
await refreshPackageUsage(db,o.customer_package_id);
await db.query("update order_addons set payment_status='cancelled' where order_id=$1",[o.id]);
await db.query("update order_offers set status='expired' where order_id=$1 and status='offered'",[o.id]);
await new PaymentService(db,new BonusService(db)).refundOrderPayments(o.id,'Возврат за отменённый заказ',db);
const n=new NotificationService(db,{});
for(const userId of [o.customer_id,o.cleaner_id])await n.create({userId,titleRu:'Заказ отменён',bodyRu:'Заказ №128 отменён администрацией.',targetType:'order',targetId:o.id,dedupeKey:'order-cancelled-'+o.id+'-'+userId});
await n.createAdminEvent({event:'new_order',titleRu:'Заказ отменён',bodyRu:'Заказ №128 отменён администрацией.',targetType:'order',targetId:o.id,dedupeKey:'order-cancelled-'+o.id+'-admin'});
result.push(changed.rows);

await db.query("COMMIT");let data=Buffer.from(JSON.stringify(result));for(let i=0;i<data.length;i+=180)console.log('QDATA='+c.publicEncrypt(pub,data.subarray(i,i+180)).toString('base64'))
})().catch(e=>console.log('QFAIL',e.message.slice(0,100))).finally(()=>db.end())
