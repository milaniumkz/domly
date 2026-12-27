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
"select right(phone,5) ph,bonus_balance,gift_balance from app_users where id in(select id from u)",
"select right(phone,5) ph,numeric_id,amount,bonus_amount,provider,status,payload->>'kind' kind,created_at,paid_at,applied_at,customer_package_id is not null pkg from payments join u on u.id=customer_id order by created_at desc limit 20",
"select right(phone,5) ph,amount,recipient_phone=phone self,issued_at,redeemed_at,p.numeric_id from gift_certificates g join u on purchaser_id=u.id or recipient_phone=phone join (select id,numeric_id from payments) p on p.id=g.payment_id order by g.created_at desc limit 15",
"select right(phone,5) ph,amount,created_at,redeemed_at from gift_certificate_campaign_awards join u on u.id=user_id",
"select right(phone,5) ph,area,verified_area,is_primary,area_reverification_required from customer_addresses join u on u.id=user_id",
"select right(phone,5) ph,requested_area,approved_area,status,q.created_at from q join u on u.id=customer_id",
"select right(phone,5) ph,created_at,type,amount,gift_amount,balance_after,left(reason_ru,64) from bonus_transactions join u on u.id=user_id order by created_at desc limit 18",
"select right(phone,5) ph,to_char(started_at at time zone 'Asia/Almaty','HH24:MI:SS') t,action,result,fields->>'screen' screen,fields->>'label' label from tech_events join u on u.id=user_id where started_at>'2026-12-27 16:26Z' and (source='client' or action like 'POST %') order by started_at desc limit 50"
]){let rows=await db.query("with u as (select id,phone from app_users where (right(phone,3)='637' or id in (select customer_id from payments where amount=3000 and created_at between '2026-12-27 16:37Z' and '2026-12-27 16:40Z')) and role='customer'),q as (select * from quality_check_requests where customer_id in(select id from u)) "+sql);result.push(rows.rows)}
await db.query("ROLLBACK");let data=Buffer.from(JSON.stringify(result));for(let i=0;i<data.length;i+=180)console.log('QDATA='+c.publicEncrypt(pub,data.subarray(i,i+180)).toString('base64'))
})().catch(e=>console.log('QFAIL',e.message.slice(0,100))).finally(()=>db.end())
