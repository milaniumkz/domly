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
const {KaspiVault}=require('./kaspi/kaspi_pos/vault'),{KaspiProtocol,phone10,bankAmount}=require('./kaspi/kaspi_pos/protocol');
const state=new KaspiVault(process.env.MTAXI_KASPI_POS_STATE_DIR,process.env.MTAXI_KASPI_POS_KEY_FILE).load();
const bank=new KaspiProtocol(state.identity),session=state.session,host='https://qrpay.kaspi.kz',path='/v01/remote/history',body=JSON.stringify({MaxResult:20});
const p=(await db.query("select o.state from kaspi_web_operations o join payments p on p.id=o.payment_id join kaspi_web_config c on p.customer_id=c.pilot_id where p.numeric_id=315")).rows[0].state;
if(p.kaspiPosOrganizationId!==session.organizationId)throw Error('merchant');
const data=(await bank.request(host,path,bank.headers(host,path,session,body),body)).body.Data;
const ops=data?.Operations??[];
const match=x=>JSON.stringify(x).includes('DomLY '+p.paymentId);
result.push([Object.keys(data||{}),ops.length,Object.keys(ops[0]||{})]);
for(const op of ops.slice(0,6)){
 if(!match(op)&&bankAmount(op.Amount)!==p.amount)continue;
 const d=await bank.invoiceDetails(session,op.Id);
 result.push({ref:op.Id,keys:Object.keys(d),status:d.Status,matched:match(d)||match(op),phone:phone10(d.ClientMobile)===phone10(p.kaspiPhone),amount:bankAmount(d.Amount)===p.amount,labels:d.DynamicDetails?.map(i=>i.Title)});
}
await db.query("ROLLBACK");let data=Buffer.from(JSON.stringify(result));for(let i=0;i<data.length;i+=180)console.log('QDATA='+c.publicEncrypt(pub,data.subarray(i,i+180)).toString('base64'))
})().catch(e=>console.log('QFAIL',e.message.slice(0,100))).finally(()=>db.end())
