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
const k=require('./dist/modules/kaspiWeb').kaspiWeb(db);
const cfg=(await db.query('select audience from kaspi_web_config')).rows[0];
result.push({audience:cfg.audience,active:await k.active(c.randomUUID()),ready:await k.ready(),moon:require('./dist/common/env').env.moonAiEnabled});
const rules=await require('./dist/modules/quality').qualityConfig(db);result.push({counts:['1','2','3','4','5','client1','client2','client3','client4','client5'].map(key=>rules[key].split(String.fromCharCode(10)).length),recommend:rules.recommend});
await db.query("ROLLBACK");let data=Buffer.from(JSON.stringify(result));for(let i=0;i<data.length;i+=180)console.log('QDATA='+c.publicEncrypt(pub,data.subarray(i,i+180)).toString('base64'))
})().catch(e=>console.log('QFAIL',e.message.slice(0,100))).finally(()=>db.end())
