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
for(const sql of ["select to_char(started_at at time zone 'Asia/Almaty','HH24:MI:SS') t, action, left(md5(client_session_id),6) sid,platform,left(fields->>'label',60) label,http_status,duration_ms from tech_events where started_at > now()-interval '60 min' and (action='client.error' or action in ('GET /api/v1/me','GET /api/v1/addresses','POST /api/v1/auth/refresh') and (http_status!=200 or duration_ms>5000 or started_at between '2026-12-28 08:13:50Z' and '2026-12-28 08:17:30Z')) order by started_at desc limit 55","select min(started_at),max(started_at),max(duration_ms) longest,count(*) from tech_events where started_at > '2026-12-28 08:16Z' and action in ('GET /api/v1/me','GET /api/v1/addresses')","select started_at,action,http_status,duration_ms from tech_events where started_at between '2026-12-28 08:14Z' and '2026-12-28 08:16:10Z' and source='server' order by started_at limit 28"])result.push((await db.query(sql)).rows);
await db.query("ROLLBACK");let data=Buffer.from(JSON.stringify(result));for(let i=0;i<data.length;i+=180)console.log('QDATA='+c.publicEncrypt(pub,data.subarray(i,i+180)).toString('base64'))
})().catch(e=>console.log('QFAIL',e.message.slice(0,100))).finally(()=>db.end())
