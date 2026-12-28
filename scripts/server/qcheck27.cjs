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
result.push((await db.query("select array(select k from jsonb_object_keys(w.state) k) keys,w.state->>'kaspiPosCreateState' creation,w.state->>'invoiceStatus' invoice,w.state->'previousLink'->>'kaspiPosBankState' old, length(w.state->>'kaspiPhone') phone_len,p.payload->'adminCancellation'->>'kind' cancellation from payments p join kaspi_web_operations w on w.payment_id=p.id where p.numeric_id=326")).rows);result.push((await db.query("select left(regexp_replace(action,'[0-9a-f-]{30,}','ID','g'),95) a,platform,app_version,http_status,error_code,count(*) from tech_events where started_at>'2026-12-28 17:56+05' and (user_id in(select cleaner_id from service_orders where numeric_id=168) or user_id in(select customer_id from service_orders where numeric_id=168) or user_role in ('admin','superadmin')) and (http_status>=400 or action ~* 'kaspi|photo-report|checklist|payments/.*/(reject|confirm)') group by 1,2,3,4,5 order by max(started_at) desc limit 22")).rows);
await db.query("ROLLBACK");let data=Buffer.from(JSON.stringify(result));for(let i=0;i<data.length;i+=180)console.log('QDATA='+c.publicEncrypt(pub,data.subarray(i,i+180)).toString('base64'))
})().catch(e=>console.log('QFAIL',e.message.slice(0,100))).finally(()=>db.end())
