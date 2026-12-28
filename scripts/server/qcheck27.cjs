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
for(const sql of ["select numeric_id,status,to_jsonb(o)->>'started_at' started,to_jsonb(o)->>'start_requested_at' requested from service_orders o where numeric_id=144","select kind,created_at from quality_events where order_id in(select id from service_orders where numeric_id=144)","select to_char(started_at at time zone 'Asia/Almaty','HH24:MI:SS') t,action,http_status,error_code,left(failure_reason,120) reason,left(fields->>'label',70) label from tech_events where user_id in(select cleaner_id from service_orders where numeric_id=144) and started_at>'2026-12-28 08:20Z' and (action like '%quality%' or action like '%status%' or action like '%checklist%' or action='ui.action.started' or http_status>=400) order by started_at desc limit 45","select title_ru,quantity,length(coalesce(a.full_description_ru,a.description_ru)) len from order_addons oa join catalog_addons a on oa.addon_id=a.id where order_id=(select id from service_orders where numeric_id=144) and oa.payment_status='paid'"])result.push((await db.query(sql)).rows);
await db.query("ROLLBACK");let data=Buffer.from(JSON.stringify(result));for(let i=0;i<data.length;i+=180)console.log('QDATA='+c.publicEncrypt(pub,data.subarray(i,i+180)).toString('base64'))
})().catch(e=>console.log('QFAIL',e.message.slice(0,100))).finally(()=>db.end())
