const {Client}=require('pg');
(async()=>{
 const db=new Client({connectionString:process.env.DATABASE_URL});await db.connect();
 try{
 await db.query('BEGIN READ ONLY');
 await db.query("SET LOCAL TIME ZONE 'Asia/Almaty'");
 const rows=await db.query(`select p.numeric_id,p.status,p.created_at::text,p.updated_at::text,p.paid_at is not null paid,p.applied_at is not null applied,
 (select json_agg(array[event_type,status::text,created_at::text] order by created_at) from payment_events where payment_id=p.id) events,
 (select json_agg(array[action,coalesce((select role::text from app_users where id=l.actor_id),'system')]) from audit_logs l where entity_id=p.id::text) actions,
 (select json_agg(array[m.status,resolution,event_time::text,received_at::text, left(m.payload->>'reason',80)]) from moon_ai_payment_callbacks m where payment_id=p.id or p.id=any(candidate_ids)) callbacks,
 (select json_agg(array[b.numeric_id::text,b.status::text,b.amount::text]) from payments b where b.customer_id=p.customer_id and b.created_at>p.created_at) later
 from payments p join app_users u on u.id=p.customer_id where p.amount=8800 and p.provider='kaspi' and p.created_at>now()-interval '5 days' and u.full_name ilike '%Никит%' order by p.created_at desc limit 6`);
 console.log('INVOICE_RESULT='+JSON.stringify(rows.rows));
 }finally{await db.end()}
})().catch(e=>{console.error(e.code);process.exitCode=1});
