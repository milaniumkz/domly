const {Client}=require('pg');
(async()=>{
const db=new Client({connectionString:process.env.DATABASE_URL});await db.connect();
try{
await db.query('begin read only');
await db.query("set local time zone 'Asia/Almaty'");
const phone="04593b66dea0457bbfc4e06596906e6a";
const who="md5(right(regexp_replace(phone,'[^0-9]','','g'),10))=$1";
const users='select id from app_users where '+who;
const payments='select id from payments where customer_id in ('+users+')';
async function show(table,fields,filter){
const rows=(await db.query('select '+fields+' from '+table+' where '+filter+' order by 1',[phone])).rows;
if(rows.length)console.log('HIST '+table,JSON.stringify(rows.map(Object.values)).replaceAll(/\.\d+\+05/g,'').replaceAll('2026-',''))
}

const buyer='customer_id in ('+users+')'
const orders='select id from service_orders where '+buyer
await show('service_orders','created_at::text,numeric_id,status,cancelled_by=customer_id,(select role from app_users where id=cancelled_by),left(cancellation_reason,90)',buyer)
await show('order_status_history','created_at::text,old_status,new_status,(select role from app_users where id=actor_id),left(comment,90)','order_id in ('+orders+')')
await show('customer_packages','created_at::text,(select name_ru from catalog_packages where id=package_id),period_start::text,period_end::text,available_cleanings,status',buyer)
await show('quality_check_requests','created_at::text,status,document_file_id is not null',buyer)
await show('notifications','created_at::text,title_ru,read_at::text','user_id in ('+users+')')
await show('files','created_at::text,mime_type','owner_id in ('+users+')')
await show('chat_messages','created_at::text,file_id is not null','sender_id in ('+users+')')
await show('audit_logs','created_at::text,action,entity_type','entity_id in (select id::text from service_orders where '+buyer+')')
await show('service_orders','created_at::text,numeric_id,status',buyer)
console.log('HIST done')
}finally{await db.end()}
})().catch(e=>{console.error(e.message);process.exitCode=1});
