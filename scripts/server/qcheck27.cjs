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
result.push((await db.query("select o.numeric_id,o.status,o.start_time,o.end_time,o.area,a.area as address_area,left(a.street,19) street,left(u.full_name,11) cleaner,o.total_amount,o.bonus_spent,o.addon_amount,cp.available_cleanings,cp.total_cleanings,cp.status package,(select json_agg(p.status) from payments p where p.order_id=o.id) payments,(select json_agg(m.status) from order_team_members m where m.order_id=o.id) team from service_orders o left join customer_addresses a on a.id=o.address_id left join app_users u on u.id=o.cleaner_id left join customer_packages cp on cp.id=o.customer_package_id where o.scheduled_date='2026-12-21' and (o.area=89 or a.area=89 or o.end_time='15:07')")).rows);
await db.query("ROLLBACK");let data=Buffer.from(JSON.stringify(result));for(let i=0;i<data.length;i+=180)console.log('QDATA='+c.publicEncrypt(pub,data.subarray(i,i+180)).toString('base64'))
})().catch(e=>console.log('QFAIL',e.message.slice(0,100))).finally(()=>db.end())
