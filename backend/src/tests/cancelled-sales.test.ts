import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import express from 'express';
import {AddressInfo} from 'node:net';
import {Database} from '../infrastructure/db/Database';
import {configureAuthDatabase,signAccessToken} from '../common/auth';
import {errorHandler} from '../common/api';
import {buildV1Router,buildV1Runtime} from '../http/routes/v1';
import {checkUnpaidOrders} from '../modules/unpaidOrders';
import {BonusService,NotificationService} from '../modules/domainServices';
import {env} from '../common/env';
import {expireKaspiInvoices, expireBccSessions} from '../modules/kaspiCancellation';
import {PaymentGatewayService} from '../modules/integrations';

test('Kaspi cancellation: atomic business effects, paid base protection and complete admin records',{skip:!process.env.DOMLY_INTEGRATION_DATABASE_URL},async t=>{
 const db=new Database(process.env.DOMLY_INTEGRATION_DATABASE_URL!);configureAuthDatabase(db);
 const user=randomUUID(),admin=randomUUID(),cleaner=randomUUID(),zone=randomUUID(),house=randomUUID(),address=randomUUID(),catalog=randomUUID(),addon=randomUUID();
 const previous={enabled:env.moonAiEnabled,hook:env.moonAiWebhookToken};env.moonAiEnabled=false;env.moonAiWebhookToken='fixture-cancel-hook';
 const notices:any[]=[];const bonus=new BonusService(db);
 const app=express();app.use(express.json(),buildV1Router({db,bonuses:bonus,notifications:{create:async(v:any)=>{notices.push(v);},createAdminEvent:async(v:any)=>{notices.push(v);return [];}}} as any),errorHandler);
 const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 const token=(role:'customer'|'superadmin')=>signAccessToken({id:role==='customer'?user:admin,role,phone:'fixture'});
 const payer='+77009998877';
 async function pkg(status='pending_payment',bot=false){const id=randomUUID();await db.query(`INSERT INTO customer_packages(id,customer_id,package_id,address_id,total_cleanings,available_cleanings,status,purchase_config)
  VALUES($1,$2,$3,$4,4,4,$5,$6)`,[id,user,catalog,address,status,{...(bot?{createdBy:'bot'}:{}),addressSnapshot:{city:'Астана',street:'Историческая',house:'43',apartment:'103',area:67},packageSnapshot:{name_ru:'Квартальный тест'},addons:[{title:'Окно',quantity:2,total:100}]}]);return id;}
 async function payment(cp:string|null,order:string|null,amount=1000,status='invoice_requested',payload:any={},bonusAmount=0){const id=randomUUID();await db.query(`INSERT INTO payments(id,customer_id,customer_package_id,order_id,provider,status,amount,bonus_amount,invoice_phone,invoice_requested_at,payload,paid_at,applied_at)
  VALUES($1,$2,$3,$4,'kaspi',$5::payment_status,$6,$7,$8,NOW()-INTERVAL '1 minute',$9,CASE WHEN $5::payment_status='paid' THEN NOW() END,CASE WHEN $5::payment_status='paid' THEN NOW() END)`,[id,user,cp,order,status,amount,bonusAmount,payer,payload]);return id;}
 async function order(cp:string|null,status='assigned'){const id=randomUUID();await db.query(`INSERT INTO service_orders(id,customer_id,customer_package_id,package_id,address_id,cleaner_id,scheduled_date,start_time,end_time,estimated_duration_minutes,status,addon_amount,total_amount,payable_amount)
  VALUES($1,$2,$3,$4,$5,$6,CURRENT_DATE+1,'10:00','12:00',120,$7,50,50,50)`,[id,user,cp,catalog,address,cleaner,status]);return id;}
 async function callback(id:string,status='cancel',hook='fixture-cancel-hook',time=new Date().toISOString()){
  const p=(await db.query('SELECT amount FROM payments WHERE id=$1',[id])).rows[0];
  const r=await fetch(base+'/payments/moon-ai/kaspi-status',{method:'POST',headers:{'Content-Type':'application/json','X-MoonAI-Token':hook},body:JSON.stringify({paymentId:id,phone:payer,amount:Number(p.amount),status,dateTime:time})});return{status:r.status,body:await r.json() as any};
 }
 async function list(query='',role:'customer'|'superadmin'='superadmin'){
  const r=await fetch(base+'/admin/cancelled-sales'+query,{headers:{Authorization:'Bearer '+token(role)}});return{status:r.status,body:await r.json() as any};}
 let botPayment='';
 try{
  for(const [id,role] of [[user,'customer'],[admin,'superadmin'],[cleaner,'cleaner']])await db.query("INSERT INTO app_users(id,phone,role,status,full_name,bonus_balance) VALUES($1,$2,$3,'approved',$4,500)",[id,'fixture-'+id,role,role==='customer'?'Отмена тестовый клиент':'Fixture']);
  await db.query("INSERT INTO service_zones(id,name_ru,city) VALUES($1,'Fixture',$2)",[zone,'fixture-'+user]);
  await db.query("INSERT INTO connected_houses(id,city,street_ru,house,zone_id) VALUES($1,$2,'Fixture','1',$3)",[house,'fixture-'+user,zone]);
  await db.query("INSERT INTO customer_addresses(id,user_id,city,street,house,apartment,area,verified_area) VALUES($1,$2,$3,'Fixture','1','103',67,67)",[address,user,'fixture-'+user]);
  await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,months,base_price) VALUES($1,'Изменённое название',4,3,1000)",[catalog]);
  await db.query("INSERT INTO catalog_addons(id,title_ru,price,duration_minutes) VALUES($1,'Окно',50,20)",[addon]);
  await t.test('two hours until warning, two from delivery, one admin alert per visit, preserve paid cleaning',async()=>{
    const end=new Error('fixture rollback');
    await assert.rejects(db.atomic(async()=>{
      const at=(minute:number)=>new Date(Date.parse('2031-05-01T10:00:00Z')+minute*60000);
      const cp=await pkg(), held=await order(cp,'pending_payment');
      const inv=await payment(cp,null);
      const active=await pkg('active'), extra=await order(active),paid=await order(null,'pending_payment');
      await payment(active,null,2000,'paid');
      await payment(null,extra,50);
      await db.query("INSERT INTO order_addons(order_id,addon_id,price,duration_minutes,payment_status) VALUES($1,$2,50,20,'pending'),($1,$2,50,20,'paid')",[extra,addon]);
      await db.query("UPDATE service_orders SET scheduled_date='2031-05-02',created_at=$2,payable_amount=CASE WHEN id=$3 THEN 0 ELSE 50 END WHERE id=ANY($1::uuid[])",[[held,extra,paid],at(-120),held]);
      const notify=new NotificationService(db,{} as any);
      const alerts:any[]=[];
      const run=(m:number)=>checkUnpaidOrders(db,{create:notify.create.bind(notify),createAdminEvent:async v=>{alerts.push(v);return [];}},at(m));
      const read=async(id:string)=>(await db.query("SELECT * FROM service_orders WHERE id=$1",[id])).rows[0];
      await run(-1);
      assert.equal(alerts.length,0);
      assert.equal((await read(held)).unpaid_warning_id,null);
      await run(0);await run(1);
      assert.equal(alerts.length,3);
      const ids=await Promise.all([held,extra,paid].map(async id=>(await read(id)).unpaid_warning_id));
      assert.equal(new Set(ids).size,3);
      assert.ok(ids.every(Boolean));
      await run(121);
      assert.equal((await read(held)).status,'pending_payment','waiting for notification delivery');
      await db.query('UPDATE notification_deliveries SET delivered_at=$2 WHERE notification_id=ANY($1::uuid[])',[ids,at(3)]);
      await db.query("UPDATE service_orders SET status='assigned',payable_amount=0 WHERE id=$1",[paid]);
      await run(122);
      assert.equal((await read(held)).status,'pending_payment');
      await run(123);await run(124);
      assert.equal((await read(held)).status,'cancelled');
      assert.equal((await db.query('SELECT status FROM payments WHERE id=$1',[inv])).rows[0].status,'cancelled');
      assert.equal((await read(paid)).status,'assigned');
      assert.equal((await read(extra)).status,'assigned');
      assert.equal(Number((await read(extra)).payable_amount),0);
      assert.deepEqual((await db.query('SELECT payment_status FROM order_addons WHERE order_id=$1',[extra])).rows.map(r=>r.payment_status).sort(),['cancelled','paid']);
      throw end;
    }),err=>err===end);
  });
  await t.test('forged callback cannot cancel payment or purchase',async()=>{
   const cp=await pkg(),p=await payment(cp,null);assert.equal((await callback(p,'cancel','wrong')).status,401);assert.equal((await db.query('SELECT status FROM customer_packages WHERE id=$1',[cp])).rows[0].status,'pending_payment');
  });
  await t.test('bot-created unpaid package and its bookings cancel; reserved bonuses refund once',async()=>{
   const cp=await pkg('pending_payment',true),o=await order(cp),p=await payment(cp,null,70,'invoice_requested',{createdBy:'bot'},30);botPayment=p;
   await bonus.spend(user,30,'fixture',undefined,p);const before=Number((await db.query('SELECT bonus_balance FROM app_users WHERE id=$1',[user])).rows[0].bonus_balance);
   await db.query("INSERT INTO order_offers(order_id,cleaner_id,status,expires_at) VALUES($1,$2,'offered',NOW()+INTERVAL '1 hour')",[o,cleaner]);
   const time=new Date().toISOString();const replies=await Promise.all([callback(p,'cancel','fixture-cancel-hook',time),callback(p,'cancelled','fixture-cancel-hook',time)]);assert.ok(replies.every(r=>r.status===200),JSON.stringify(replies));
   assert.equal((await db.query('SELECT status FROM customer_packages WHERE id=$1',[cp])).rows[0].status,'cancelled');assert.equal((await db.query('SELECT status FROM service_orders WHERE id=$1',[o])).rows[0].status,'cancelled');assert.equal((await db.query('SELECT status FROM order_offers WHERE order_id=$1',[o])).rows[0].status,'expired');
   assert.equal(Number((await db.query('SELECT bonus_balance FROM app_users WHERE id=$1',[user])).rows[0].bonus_balance),before+30);assert.equal((await db.query("SELECT COUNT(*)::int n FROM bonus_transactions WHERE payment_id=$1 AND type='refund'",[p])).rows[0].n,1);
   const effects=(await db.query("SELECT payload->'kaspiCancellation' e FROM payments WHERE id=$1",[p])).rows[0].e;assert.equal(effects.scope,'package');assert.deepEqual(effects.cancelledOrderIds,[o]);
  });
  await t.test('unpaid standalone cleaning cancels, while already started cleaning is protected',async()=>{
   const o=await order(null),p=await payment(null,o);assert.equal((await callback(p)).status,200);assert.equal((await db.query('SELECT status FROM service_orders WHERE id=$1',[o])).rows[0].status,'cancelled');
   const active=await order(null,'in_progress'),bill=await payment(null,active);assert.equal((await callback(bill)).status,200);assert.equal((await db.query('SELECT status FROM service_orders WHERE id=$1',[active])).rows[0].status,'in_progress');assert.equal((await db.query("SELECT payload#>>'{kaspiCancellation,requiresReview}' x FROM payments WHERE id=$1",[bill])).rows[0].x,'true');
  });
  await t.test('cancelled add-on invoice preserves paid cleaning, paid extras and package quota',async()=>{
   const cp=await pkg('active');await payment(cp,null,1000,'paid');const o=await order(cp,'in_progress'),p=await payment(null,o,50,'invoice_requested',{kind:'addon_request_payment'});
   await db.query('UPDATE service_orders SET base_amount=2000,total_amount=2050 WHERE id=$1',[o]);
   const ids=[randomUUID(),randomUUID(),randomUUID(),randomUUID()];
   for(let i=0;i<4;i++)await db.query(`INSERT INTO order_addons(id,order_id,addon_id,price,quantity,duration_minutes,payment_status,paid_separately,requires_customer_approval)
    VALUES($1,$2,$3,$4,1,$5,$6,$7,$8)`,[ids[i],o,addon,i===0?50:10,i===0?20:0,i===1?'paid':i===2?'draft':'pending',i===2,i===3]);
   assert.equal((await callback(p)).status,200);const row=(await db.query('SELECT * FROM service_orders WHERE id=$1',[o])).rows[0];assert.equal(row.status,'in_progress');assert.equal(row.estimated_duration_minutes,100);assert.equal(Number(row.payable_amount),0);assert.equal(Number(row.total_amount),2010);
   const states=(await db.query('SELECT id,payment_status FROM order_addons WHERE order_id=$1',[o])).rows;for(let i=0;i<4;i++)assert.equal(states.find(r=>r.id===ids[i]).payment_status,['cancelled','paid','draft','pending'][i]);
   assert.equal((await db.query('SELECT status,available_cleanings FROM customer_packages WHERE id=$1',[cp])).rows[0].status,'active');
  });
  await t.test('a late old-invoice cancellation preserves a newer payment attempt',async()=>{
   const cp=await pkg(),p=await payment(cp,null);await payment(cp,null,1100);assert.equal((await callback(p)).status,200);assert.equal((await db.query('SELECT status FROM customer_packages WHERE id=$1',[cp])).rows[0].status,'pending_payment');assert.equal((await db.query("SELECT payload#>>'{kaspiCancellation,retainedReason}' x FROM payments WHERE id=$1",[p])).rows[0].x,'other_payment_exists');
  });
  await t.test('payment cancellation and purchase cancellation roll back together on failure',async()=>{
   const cp=await pkg(),p=await payment(cp,null),query=db.query.bind(db);let fail=true;
   (db as any).query=async(sql:string,values:any[])=>{if(fail&&sql.includes("UPDATE customer_packages SET status='cancelled'")){fail=false;throw Error('fixture failure');}return query(sql,values);};
   try{assert.equal((await callback(p)).status,500);}finally{db.query=query;}
   assert.equal((await db.query('SELECT status FROM payments WHERE id=$1',[p])).rows[0].status,'invoice_requested');assert.equal((await db.query('SELECT status FROM customer_packages WHERE id=$1',[cp])).rows[0].status,'pending_payment');assert.equal((await callback(p)).status,200);
  });
  await t.test('admin rejection closes the unpaid package and related order',async()=>{
   const cp=await pkg(),o=await order(cp,'pending_payment'),p=await payment(cp,null);
   const result=await fetch(base+'/payments/'+p+'/reject',{method:'POST',headers:{Authorization:'Bearer '+token('superadmin'),'Content-Type':'application/json'},body:JSON.stringify({note:'Администратор отклонил запрос'})});
   assert.equal(result.status,200);
   assert.equal(((await result.json()) as any).data.status,'cancelled');
   assert.equal((await db.query('SELECT status FROM customer_packages WHERE id=$1',[cp])).rows[0].status,'cancelled');
   const row=(await db.query('SELECT status,cancelled_by FROM service_orders WHERE id=$1',[o])).rows[0];
   assert.equal(row.status,'cancelled');assert.equal(row.cancelled_by,admin);
  });
  await t.test('paid payment is not cancelled by a delayed cancel event',async()=>{
   const p=await payment(null,null,1000,'paid');assert.equal((await callback(p)).status,200);assert.equal((await db.query('SELECT status FROM payments WHERE id=$1',[p])).rows[0].status,'paid');
  });
  await t.test('unpaid invoices expire by provider and only abandoned BCC sessions notify',async()=>{
   const sent:any[]=[];
   const notifications={create:async(input:any)=>{sent.push(input);return null;}};
   const now=new Date();
   const oldKaspi=await payment(await pkg(),null);
   const recentKaspi=await payment(await pkg(),null);
   const paidKaspi=await payment(null,null,1000,'paid');
   await db.query("UPDATE payments SET invoice_requested_at=NOW()-INTERVAL '36 hours 1 minute' WHERE id=ANY($1::uuid[])",[[oldKaspi,paidKaspi]]);
   await expireKaspiInvoices(db,notifications,now);
   await expireKaspiInvoices(db,notifications,now);
   const status=async(id:string)=>(await db.query('SELECT status FROM payments WHERE id=$1',[id])).rows[0].status;
   assert.equal(await status(oldKaspi),'cancelled');
   assert.equal(await status(recentKaspi),'invoice_requested');
   assert.equal(await status(paidKaspi),'paid');
   assert.equal(sent.filter(n=>n.targetId===oldKaspi).length,1);
   const oldBcc=await payment(await pkg(),null,1000,'pending');
   const bankPaid=await payment(await pkg(),null,1000,'pending');
   const oldTime=new Date(now.getTime()-121*60000).toISOString();
   await db.query(`UPDATE payments SET provider='bcc',external_id=id::text,payload=jsonb_build_object(
     'bccSessionOpenedAt',$2::text,'providerPayload',jsonb_build_object('ORDER',id::text))
     WHERE id=ANY($1::uuid[])`,[[oldBcc,bankPaid],oldTime]);
   const previousBcc={mode:env.bccMode,notify:env.bccNotifyUrl};
   env.bccMode='test';env.bccNotifyUrl='https://example.test/bcc';
   const lookup=(async (_gateway:any,p:any)=>({status:p.id===bankPaid?'paid':'pending'})) as any;
   try {
    await expireBccSessions(db,notifications,new PaymentGatewayService(),now,lookup);
    assert.equal(await status(oldBcc),'cancelled');
    assert.equal(await status(bankPaid),'pending');
    assert.equal(sent.filter(n=>n.targetId===oldBcc).length,0,'newer checkout suppresses the abandoned payment notification');
   } finally {
    env.bccMode=previousBcc.mode;env.bccNotifyUrl=previousBcc.notify;
   }
  });
  await t.test('BCC recovery applies a bank-confirmed purchase without a return or webhook',async()=>{
   const fundedPackage=await pkg(), retryPackage=await pkg();
   const settled=await payment(fundedPackage,null,1000,'pending');
   const retry=await payment(retryPackage,null,1000,'pending');
   const previous={bccMode:env.bccMode,bccNotifyUrl:env.bccNotifyUrl,bccMerchantId:env.bccMerchantId,
     bccTerminalId:env.bccTerminalId,bccPrivateKey:env.bccPrivateKey};
   const live={bccMode:'live',bccMerchantId:'test-merchant',bccTerminalId:'99900001',
     bccPrivateKey:'1234567890abcdef1234567890abcdef',bccNotifyUrl:'https://example.test/bcc'};
   Object.assign(env,live);
   const oldTime=new Date(Date.now()-180000).toISOString();
   await db.query(`UPDATE payments SET provider='bcc',external_id=id::text,payload=jsonb_build_object(
     'kind','package_purchase','bccTestMode',FALSE,'bccSessionOpenedAt',$2::text,
     'providerPayload',jsonb_build_object('ORDER',id::text,'TERMINAL',$3::text))
     WHERE id=ANY($1::uuid[])`,[[settled,retry],oldTime,live.bccTerminalId]);
   const checks:string[]=[];
   const app=buildV1Runtime({db,bonuses:bonus,paymentGateway:new PaymentGatewayService(),
     notifications:{create:async(v:any)=>{notices.push(v);},createAdminEvent:async()=>[]}} as any,
   async(fields)=>{
     const order=String(fields.ORDER); checks.push(order);
     return {ORDER:order,TERMINAL:live.bccTerminalId,RC:'00',ACTION:'0',
       AMOUNT:order===settled?'1000.00':'999.00',CURRENCY:'398'};
   });
   try {
    const first=await app.recoverOnlinePayments();
    assert.equal(first.errors.bcc_amount_mismatch,1);
    await app.recoverOnlinePayments();
    assert.deepEqual(checks.sort(),[settled,retry].sort());
    const state=(await db.query(`SELECT p.status,p.applied_at,cp.status AS package_status
      FROM payments p JOIN customer_packages cp ON cp.id=p.customer_package_id WHERE p.id=$1`,[settled])).rows[0];
    assert.equal(state.status,'paid');
    assert.ok(state.applied_at);
    assert.equal(state.package_status,'active');
    assert.equal((await db.query('SELECT status FROM payments WHERE id=$1',[retry])).rows[0].status,'pending');
    const evidence=(await db.query(`SELECT status,payload->>'source' AS source FROM payment_events
      WHERE payment_id=$1 AND event_type='verified_status'`,[settled])).rows;
    assert.deepEqual(evidence,[{status:'paid',source:'scheduled_recovery'}]);
   } finally { Object.assign(env,previous); }
  });
  await t.test('admin-only list contains bot origin, original tariff/address, all amounts and related orders',async()=>{
   assert.equal((await list('', 'customer')).status,403);assert.equal((await fetch(base+'/admin/cancelled-sales')).status,401);
   const response=await list('?search='+encodeURIComponent('Отмена тестовый'));assert.equal(response.status,200);const rows=response.body.data.items;assert.ok(response.body.data.total>=5);const bot=rows.find((r:any)=>r.id===botPayment);assert.ok(bot);assert.equal(bot.created_by,'bot');assert.equal(bot.package_name,'Квартальный тест');assert.equal(bot.address.apartment,'103');assert.equal(Number(bot.address.area),67);assert.equal(Number(bot.amount),70);assert.equal(Number(bot.bonus_amount),30);assert.ok(bot.customer_phone);assert.equal(bot.invoice_phone,payer);assert.equal(bot.package_orders.length,1);assert.equal(bot.payments.length,1);
   assert.equal((await list('?limit=bad')).status,400);assert.equal((await list('?dateFrom=bad')).status,400);assert.equal((await list('?kind=payment&limit=1&offset=1')).body.data.items.length,1);
  });
  assert.equal((await db.query("SELECT COUNT(*)::int n FROM moon_ai_outbox WHERE customer_id=$1 AND kind IN ('message','abandoned_checkout')",[user])).rows[0].n,0,'cancellation never queues a new WhatsApp message');
 }finally{
  await new Promise<void>(r=>server.close(()=>r()));
  await db.query('DELETE FROM audit_logs WHERE entity_id IN(SELECT id::text FROM payments WHERE customer_id=$1)',[user]);
  await db.query('DELETE FROM moon_ai_payment_callbacks WHERE phone=$1',[payer.slice(1)]);await db.query('DELETE FROM payment_events WHERE payment_id IN(SELECT id FROM payments WHERE customer_id=$1)',[user]);await db.query('DELETE FROM bonus_transactions WHERE user_id=$1',[user]);await db.query('DELETE FROM order_offers WHERE order_id IN(SELECT id FROM service_orders WHERE customer_id=$1)',[user]);await db.query('DELETE FROM order_status_history WHERE order_id IN(SELECT id FROM service_orders WHERE customer_id=$1)',[user]);await db.query('DELETE FROM order_addons WHERE order_id IN(SELECT id FROM service_orders WHERE customer_id=$1)',[user]);await db.query('DELETE FROM payments WHERE customer_id=$1',[user]);await db.query('DELETE FROM service_orders WHERE customer_id=$1',[user]);await db.query('DELETE FROM customer_packages WHERE customer_id=$1',[user]);await db.query('DELETE FROM customer_addresses WHERE id=$1',[address]);await db.query('DELETE FROM connected_houses WHERE id=$1',[house]);await db.query('DELETE FROM service_zones WHERE id=$1',[zone]);await db.query('DELETE FROM catalog_addons WHERE id=$1',[addon]);await db.query('DELETE FROM catalog_packages WHERE id=$1',[catalog]);await db.query('DELETE FROM app_users WHERE id=ANY($1::uuid[])',[[user,admin,cleaner]]);Object.assign(env,{moonAiEnabled:previous.enabled,moonAiWebhookToken:previous.hook});await db.close();
 }
});
