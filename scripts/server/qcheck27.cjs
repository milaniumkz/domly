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
(async()=>{await db.connect();await db.query("BEGIN READ ONLY");await db.query("set local statement_timeout='9s'");
let result=[];
for(const sql of [
"select numeric_id,start_time,end_time,status,payable_amount,cleaner_id is not null assigned,updated_at,to_jsonb(o)->>'started_at' started,to_jsonb(o)->>'start_requested_at' requested from o",
"select o.numeric_id,t.status,t.started_at,t.accepted_at from order_team_members t join o on t.order_id=o.id",
"select kind,created_at from quality_events where order_id in(select id from o) order by created_at desc limit 15",
"select to_char(started_at at time zone 'Asia/Almaty','HH24:MI:SS') t,platform,action,result,http_status,error_code,left(user_message,150) msg,fields->>'screen' screen,fields->>'label' label from tech_events where user_id in(select id from u) and started_at>now()-interval '110 minutes' and (source='client' or result='failure' or action like 'POST %') and action not like '%telemetry%' order by started_at desc limit 45",
"select status,amount from payments where order_id in(select id from o)"
]){let rows=await db.query("with o as (select s.* from service_orders s join customer_addresses a on a.id=s.address_id where s.scheduled_date='2026-12-28' and lower(replace(a.house,' ','')) in ('75а','75a','75/а','75/а.') and a.street ilike '%банбай%'),u as(select cleaner_id id from o union select cleaner_id from order_team_members where order_id in(select id from o)) "+sql);result.push(rows.rows)}
await db.query("ROLLBACK");let data=Buffer.from(JSON.stringify(result));for(let i=0;i<data.length;i+=180)console.log('QDATA='+c.publicEncrypt(pub,data.subarray(i,i+180)).toString('base64'))
})().catch(e=>console.log('QFAIL',e.message.slice(0,100))).finally(()=>db.end())
