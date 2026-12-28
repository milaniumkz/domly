const {test}=require('node:test');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
const {readFileSync}=require('node:fs');
const {PGlite}=require('@electric-sql/pglite');
const {kaspiWeb}=require('../dist/modules/kaspiWeb');
const {AsyncLocalStorage}=require('node:async_hooks');
test('Cashier, owned payments, link, invoice, retries and bank checks',async t=>{
 const pg=new PGlite();
 t.after(()=>pg.close());
 const tx=new AsyncLocalStorage();
 const db={query:(...args)=>(tx.getStore()||pg).query(...args),atomic:fn=>pg.transaction(c=>tx.run(c,fn))};
 await pg.exec(`CREATE TYPE payment_provider AS ENUM('kaspi','bcc','manual');
 CREATE TABLE payments(id uuid primary key,numeric_id bigserial,created_at timestamptz default now(),external_id text,paid_at timestamptz,customer_id uuid,status text,amount numeric,provider payment_provider,invoice_phone text,invoice_requested_at timestamptz,updated_at timestamptz,applied_at timestamptz,payload jsonb default '{}');
 CREATE TABLE moon_ai_outbox(payment_id uuid,kind text);
 CREATE TABLE app_users(id uuid,store_review_only boolean,role text,phone text,is_phone_verified boolean,deleted_at timestamptz);`+readFileSync('sql/schema.sql','utf8').split('-- Separate channel.').pop().split('\n').slice(1).join('\n'));
 const owner=randomUUID(),admin=randomUUID();
 const add=async()=>{const id=randomUUID();await pg.query("insert into payments(id,customer_id,status,amount,provider) values($1,$2,'pending',500,'kaspi')",[id,owner]);return id};
 const phone='77019990001';
 let qrStatus="Processed",state={},links=0,invoices=0,amount=500,fail=false;
 const bank={
 init:async phone=>({phone}),sendPhone:async()=>{},verify:async()=>({tokenSN:'test',secretB64:'test',organizationIin:'111',organizationId:'1'}),
 check:async()=>true,
 createPaymentLink:async(_,p)=>{assert.equal(p.amount,500);links++;return {operationId:String(41+links),paymentUrl:'https://pay.kaspi.kz/pay/example'}},
 testLinkStatus:async()=>({QrOperationId:41+links,Amount:amount,Status:qrStatus}),
 createInvoice:async(_,p)=>{invoices++;if(fail)throw Error();assert.equal(p.kaspiPhone,phone);return {operationId:String(200+invoices)}},
 invoiceDetails:async()=>({Id:200+invoices,Amount:500,ClientMobile:phone,Status:'Processed'})
 };
 const options={env:{MTAXI_KASPI_POS_ENABLED:'true',DOMLY_KASPI_WEB:'true'},vault:{load:()=>structuredClone(state),save:v=>state=structuredClone(v)},protocolFactory:()=>bank};
 const web=kaspiWeb(db,options);
 assert.equal(await web.ready(),false);
 const {challengeId}=await web.admin('startLogin',{phone},'admin');
 await assert.rejects(web.admin('verifyLogin',{challengeId,otp:'1234'},'other'));
 await web.admin('verifyLogin',{challengeId,otp:'1234'},'admin');
 await web.admin('checkConnection',{},admin);
 assert.equal(await web.active(owner),false);
 await pg.query("INSERT INTO app_users(id,role,phone,is_phone_verified) VALUES($1,'customer',$2,true)",[owner,phone]);
 await web.admin('configure',{audience:'pilot',phone},admin);
 assert.equal(await web.active(owner),true);
 assert.equal(await web.active(randomUUID()),false);
 await web.admin('configure',{audience:'off'},admin);
 assert.equal(await web.active(owner),false);
 await web.admin('configure',{audience:'web'},admin);
 assert.equal(await web.ready(),true);
 const manual=async()=>{
   const id=await add();
   await pg.query("UPDATE payments SET provider='manual',payload=jsonb_build_object('kind','package_purchase') WHERE id=$1",[id]);
   return id;
 };
 for(const changed of ["status='cancelled'","status='paid'","external_id='linked'","invoice_requested_at=now()","payload='{}'"]){
   const blocked=await manual();
   await pg.query('UPDATE payments SET '+changed+' WHERE id=$1',[blocked]);
   await assert.rejects(web.prepare(blocked,owner,'link'),{code:'kaspi_conflict'});
 }
 const id=await manual();
 await assert.rejects(web.prepare(id,randomUUID(),'link'));
 await web.prepare(id,owner,'link');
 await assert.rejects(web.operate(id,randomUUID()));
 await assert.rejects(web.prepare(id,owner,'remote',phone),{code:'kaspi_conflict'});
 const results=await Promise.all([web.operate(id,owner),web.operate(id,owner)]);
 assert.equal(links,1);assert.equal(results[0].paymentUrl,results[1].paymentUrl);
 amount=501;await assert.rejects(web.operate(id,owner,true));amount=500;
 assert.equal((await web.operate(id,owner,true)).bankState,'paid');
 await assert.rejects(web.prepare(id,owner,'remote',phone),{code:'kaspi_paid'});
 const remote=await manual();
 await web.prepare(remote,owner,'link');
 await web.operate(remote,owner);
 qrStatus='Wait';
 await web.prepare(remote,owner,'link');
 assert.equal(links,2);
 qrStatus='Unconfirmed';
 await assert.rejects(web.prepare(remote,owner,'remote',phone),{code:'kaspi_status_unknown'});
 qrStatus='Wait';
 await web.prepare(remote,owner,'remote',phone);
 assert.equal(invoices,0);
 await web.operate(remote,owner);await web.operate(remote,owner);
 assert.equal(invoices,1);
 assert.equal((await web.operate(remote,owner,true)).bankState,'paid');
 qrStatus='Processed';
 const alerts=[];
 await web.reconcileSwitched(async id=>alerts.push(id));
 await web.reconcileSwitched(async id=>alerts.push(id));
 assert.deepEqual(alerts,[remote]);
 const race=await manual();
 await web.prepare(race,owner,'link');
 await web.operate(race,owner);
 qrStatus='Wait';
 await web.prepare(race,owner,'remote',phone);
 qrStatus='Processed';
 await assert.rejects(web.operate(race,owner),{code:'kaspi_paid'});
 assert.equal(invoices,1);
 const lost=await add(); fail=true;await web.prepare(lost,owner,'remote',phone);
 await assert.rejects(web.operate(lost,owner));
 await assert.rejects(kaspiWeb(db,options).operate(lost,owner));assert.equal(invoices,2);
 const old=await add(); await pg.query("insert into moon_ai_outbox values($1,'invoice')",[old]);
 await assert.rejects(web.prepare(old,owner,'link'));
 assert.equal((await pg.query("select provider from payments where id=$1",[old])).rows[0].provider,'kaspi');
});
