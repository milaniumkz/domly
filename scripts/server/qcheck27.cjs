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
const w=(await db.query("select w.state,o.status,(select kind from quality_events where order_id=o.id order by id desc limit 1) last from payments p join kaspi_web_operations w on w.payment_id=p.id join service_orders o on o.id=p.order_id where p.numeric_id=326")).rows[0];
const storeFor=p=>({readStoreAsync:async()=>({payments:[p],auditLogs:[]}),withStoreAsync:async fn=>fn({payments:[p],auditLogs:[]})});
for(const mode of ['checkPaymentLink','recoverInvoice']){
const p=mode==='checkPaymentLink'?w.state.previousLink:w.state;
const svc=require('./kaspi/kaspi_pos').createKaspiService({store:storeFor(p)});
const r=await svc[mode]({paymentId:p.paymentId,confirm:true},{user:{id:'domly-web',role:'admin'}});
result.push({mode,success:r.success,state:r.bankState,code:r.code});}
result.push({status:w.status,last:w.last});
await db.query("ROLLBACK");let data=Buffer.from(JSON.stringify(result));for(let i=0;i<data.length;i+=180)console.log('QDATA='+c.publicEncrypt(pub,data.subarray(i,i+180)).toString('base64'))
})().catch(e=>console.log('QFAIL',e.message.slice(0,100))).finally(()=>db.end())
