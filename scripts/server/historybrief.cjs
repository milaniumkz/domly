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
await show('app_users','created_at::text,role,status,last_login_at::text,bonus_balance',who)
await show('auth_otp_codes','created_at::text,consumed_at::text',who)
for(const [t,f] of Object.entries({refresh_sessions:'revoked_at::text',customer_addresses:'updated_at::text,city,house,area,verified_area,is_primary',gift_certificate_campaign_awards:'amount,redeemed_at::text',notifications:'target_type,read_at::text',bonus_transactions:'type,amount,balance_after,reason_ru',device_tokens:'updated_at::text'}))await show(t,'created_at::text,'+f,'user_id in ('+users+')')
for(const [t,f] of Object.entries({payments:'numeric_id,status,provider,amount,bonus_amount,paid_at::text,updated_at::text',customer_packages:'status,total_cleanings,available_cleanings',service_orders:'numeric_id,status,scheduled_date,start_time,area,total_amount,updated_at::text',quality_check_requests:'requested_area,approved_area,status,updated_at::text',moon_ai_outbox:'kind,state,failure_code',service_address_requests:'status'}))await show(t,'created_at::text,'+f,'customer_id in ('+users+')')
await show('gift_certificates','created_at::text,amount,issued_at::text,redeemed_at::text,purchaser_id in ('+users+')','purchaser_id in ('+users+') or recipient_id in ('+users+') or '+who.replace('phone','recipient_phone'))
await show('payment_events','created_at::text,event_type,status','payment_id in ('+payments+')')
await show('audit_logs','created_at::text,action,entity_type','actor_id in ('+users+') or entity_id in (select id::text from app_users where '+who+') or entity_id in (select id::text from payments where customer_id in ('+users+'))')
console.log('HIST done')
}finally{await db.end()}
})().catch(e=>{console.error(e.message);process.exitCode=1});
