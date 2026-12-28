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
for(const sql of ["select action,http_status,result,error_code,count(*),max(duration_ms),max(started_at) from tech_events where started_at>now()-interval '1 hour' and (action like '%/me' or action like '%/addresses' or action like '%refresh%' or http_status>=500) group by 1,2,3,4 order by count(*) desc limit 25","select started_at,action,result,http_status,error_code,left(failure_reason,110),platform,app_version,left(md5(client_session_id),7) sid from tech_events where started_at>now()-interval '35 min' and (action like '%/me' or action like '%/addresses' or action like '%refresh%' or http_status>=500 or source!='server' and (action like '%error%' or action like '%fail%')) and result!='success' order by started_at desc limit 50","select date_trunc('minute',started_at),count(*),count(*) filter(where action like '%/me'),count(*) filter(where action like '%/addresses'),count(*) filter(where http_status>=500) errors from tech_events where started_at>now()-interval '20 min' group by 1 order by 1 desc"])result.push((await db.query(sql)).rows);
await db.query("ROLLBACK");let data=Buffer.from(JSON.stringify(result));for(let i=0;i<data.length;i+=180)console.log('QDATA='+c.publicEncrypt(pub,data.subarray(i,i+180)).toString('base64'))
})().catch(e=>console.log('QFAIL',e.message.slice(0,100))).finally(()=>db.end())
