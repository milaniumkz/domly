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
for(const sql of ["select audience,changed_at,pilot_id is not null pilot from kaspi_web_config","select p.numeric_id,p.created_at,p.provider,p.status,p.amount,p.payload->>'kind' kind,p.applied_at is not null applied,p.external_id is not null ext,o.state->>'provider' channel,o.state->>'kaspiPosCreateState' step,o.state ? 'kaspiPosOperationId' linked,exists(select from moon_ai_outbox m where m.payment_id=p.id and kind='invoice') moon from payments p left join kaspi_web_operations o on o.payment_id=p.id where p.created_at>now()-interval '35 min' or o.payment_id is not null order by p.created_at desc limit 16","select started_at,action,http_status,error_code,left(failure_reason,100) reason,platform from tech_events where started_at>now()-interval '35 min' and (action like '%kaspi%' or action like '%/purchase%' or action like '%/pay' or http_status>=500) order by started_at desc limit 32","select p.numeric_id, length(p.invoice_phone) digits, p.customer_id=c.pilot_id pilot, p.invoice_requested_at, p.payload?'moonAi' moon, o.state->>'kaspiPosBankState' bank from payments p cross join kaspi_web_config c left join kaspi_web_operations o on p.id=o.payment_id where p.customer_id=c.pilot_id order by p.created_at desc limit 5"])result.push((await db.query(sql)).rows);
await db.query("ROLLBACK");let data=Buffer.from(JSON.stringify(result));for(let i=0;i<data.length;i+=180)console.log('QDATA='+c.publicEncrypt(pub,data.subarray(i,i+180)).toString('base64'))
})().catch(e=>console.log('QFAIL',e.message.slice(0,100))).finally(()=>db.end())
