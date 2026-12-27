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
"select right(u.phone,7) phone,left(a.id::text,6) id,area,verified_area,is_primary,a.created_at,a.updated_at from customer_addresses a join u on a.user_id=u.id",
"select left(id::text,6) id,left(address_id::text,6) addr,left(customer_package_id::text,6) pkg,requested_area,approved_area,status,left(document_file_id::text,6) doc,admin_id is not null admin,recalculation_amount,created_at,updated_at from q order by created_at",
"select created_at,action,left(entity_id,6) id,dense_rank() over(order by actor_id) actor,payload->'fields' f from audit_logs where entity_id in (select id::text from q union select id::text from customer_addresses where user_id in(select id from u) union select id::text from u) order by created_at desc limit 40",
"select created_at,result->>'qualityCheckId' id,result->>'status' status from bot_area_events where customer_id in(select id from u)",
"select to_char(started_at at time zone 'Asia/Almaty','HH24:MI:SS') t,action,result,fields->>'screen' screen,fields->>'label' label from tech_events where user_id in(select id from u) and started_at between '2026-12-27 10:39:30Z' and '2026-12-27 10:43:25Z' and (action not like 'GET%' or action like '%quality%') order by started_at limit 100",
"select f.created_at,f.size_bytes,f.mime_type from files f where id in(select document_file_id from q)",
"select a.created_at,old_total,new_total from area_package_adjustments a join customer_packages p on p.id=a.customer_package_id where p.customer_id in(select id from u)"
]){let rows=await db.query("with u as (select id,phone from app_users where right(phone,4)='6831' and role='customer'),q as (select * from quality_check_requests where customer_id in(select id from u)) "+sql);result.push(rows.rows)}
await db.query("ROLLBACK");let data=Buffer.from(JSON.stringify(result));for(let i=0;i<data.length;i+=180)console.log('QDATA='+c.publicEncrypt(pub,data.subarray(i,i+180)).toString('base64'))
})().catch(e=>console.log('QFAIL',e.message.slice(0,100))).finally(()=>db.end())
