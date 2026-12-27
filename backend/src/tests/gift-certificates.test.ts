import test from 'node:test';
import assert from 'node:assert/strict';
import {randomInt, randomUUID} from 'node:crypto';
import {PDFDocument} from 'pdf-lib';
import express from 'express';
import {AddressInfo} from 'node:net';
import {signAccessToken} from '../common/auth';
import {errorHandler} from '../common/api';
import {buildV1Router} from '../http/routes/v1';
import {confirmArea} from '../modules/areaVerification';
import {Database} from '../infrastructure/db/Database';
import {giftInput, giftsEnabled, issueGift, redeemGift, renderGiftCertificate, sendGift} from '../modules/giftCertificates';
import {BonusService, NotificationService, PaymentService} from '../modules/domainServices';

test('gift certificate amount boundaries and the printable template', async () => {
  for (const amount of [1, 1000000]) {
    const gift = giftInput({amount, recipientPhone: '8 700 900 98 76'});
    assert.equal(gift.phone, '+77009009876');
    const pdf = await PDFDocument.load(await renderGiftCertificate(gift.amount,gift.phone));
    assert.equal(pdf.getPageCount(),1);
  }
  for (const amount of [0, 1.1, '100', 1000001]) {
    assert.throws(() => giftInput({amount,recipientPhone:'87009009876'}), {code:'invalid_gift_amount'});
  }
  assert.throws(() => giftInput({amount:1,recipientPhone:'1'}), {code:'invalid_gift_phone'});
});

test('purchase issue, recipient restrictions, push dedupe and balance recovery in PostgreSQL',
  {skip:!process.env.DOMLY_INTEGRATION_DATABASE_URL}, async () => {
  const db = new Database(process.env.DOMLY_INTEGRATION_DATABASE_URL!);
  const users = [randomUUID(),randomUUID(),randomUUID()];
  const phone = '+77' + randomInt(100000000,999999999);
  const payment = randomUUID(), gift = randomUUID(), completedOrder = randomUUID();
  const notifications = new NotificationService(db,{} as any);
  const bonuses = new BonusService(db);
  try {
    assert.equal(await giftsEnabled(db),false);
    for (const [i,id] of users.entries()) await db.query(
      "INSERT INTO app_users(id,phone,role,is_phone_verified) VALUES($1,$2,'customer',TRUE)",
      [id, i===1 ? phone : 'gift-test-'+id]);
    await db.query("INSERT INTO payments(id,customer_id,provider,status,amount) VALUES($1,$2,'kaspi','paid',10000)",[payment,users[0]]);
    await db.query('INSERT INTO gift_certificates(id,payment_id,purchaser_id,recipient_phone,amount) VALUES($1,$2,$3,$4,10000)',[gift,payment,users[0],phone]);
    await assert.rejects(sendGift(db,notifications,users[0],gift),{code:'gift_recipient_unavailable'});
    await issueGift(db,payment);
    await issueGift(db,payment);
    await assert.rejects(redeemGift(db,users[1],gift),{code:'gift_not_found'});
    await assert.rejects(sendGift(db,notifications,users[2],gift),{code:'gift_recipient_unavailable'});
    await Promise.all([sendGift(db,notifications,users[0],gift),sendGift(db,notifications,users[0],gift)]);
    assert.equal((await db.query('SELECT id FROM notifications WHERE user_id=$1 AND target_id=$2',[users[1],gift])).rows.length,1);
    await assert.rejects(redeemGift(db,users[2],gift),{code:'gift_not_found'});
    await assert.rejects(redeemGift(db,users[1],gift),{code:'gift_area_required'});
    const address=(await db.query("INSERT INTO customer_addresses(user_id,city,street,house,area) VALUES($1,'Астана','Тест','1',50) RETURNING id",[users[1]])).rows[0].id;
    await db.query("INSERT INTO service_orders(id,customer_id,address_id,status,area) VALUES($1,$2,$3,'completed',50)",[completedOrder,users[1],address]);
    const redemptions = await Promise.all([redeemGift(db,users[1],gift),redeemGift(db,users[1],gift)]);
    assert.deepEqual(redemptions,[{balance:10000},{balance:10000}]);
    await bonuses.spend(users[1],3000,'Тест',undefined,payment);
    await bonuses.refund(users[1],3000,'Тест',undefined,payment);
    const balance = (await db.query('SELECT bonus_balance,gift_balance FROM app_users WHERE id=$1',[users[1]])).rows[0];
    assert.deepEqual(balance,{bonus_balance:'10000.00',gift_balance:'10000.00'});
  } finally {
    await db.query('DELETE FROM service_orders WHERE id=$1',[completedOrder]);
    await db.query('DELETE FROM gift_certificates WHERE id=$1',[gift]);
    await db.query('DELETE FROM bonus_transactions WHERE user_id=ANY($1::uuid[])',[users]);
    await db.query('DELETE FROM payments WHERE id=$1',[payment]);
    await db.query('DELETE FROM app_users WHERE id=ANY($1::uuid[])',[users]);
    await db.close();
  }
});

test('gift checkout can be switched on and a shareable purchase activates after address approval',
  {skip:!process.env.DOMLY_INTEGRATION_DATABASE_URL}, async () => {
  const db = new Database(process.env.DOMLY_INTEGRATION_DATABASE_URL!);
  const buyer = randomUUID(), recipient = randomUUID(), admin = randomUUID();
  const checkoutTariff = randomUUID(), checkoutPackage = randomUUID(), checkoutZone = randomUUID(), checkoutHouse = randomUUID();
  const phone = '+77' + randomInt(100000000,999999999);
  const notifications = new NotificationService(db,{} as any);
  const payments = new PaymentService(db,new BonusService(db));
  const app = express();
  app.use(express.json(),buildV1Router({db,notifications,payments} as any),errorHandler);
  const server = app.listen(0,'127.0.0.1');
  await new Promise<void>(resolve=>server.once('listening',resolve));
  const address = server.address() as AddressInfo;
  const request = (path:string,user=buyer,body?:object) => fetch('http://127.0.0.1:'+address.port+path,{
    method:body ? 'POST' : 'GET',
    headers:{Authorization:'Bearer '+signAccessToken({id:user,phone:'fixture',role:user===admin?'superadmin':'customer'}),'Content-Type':'application/json'},
    ...(body?{body:JSON.stringify(body)}:{}),
  });
  try {
    for (const id of [buyer,admin]) await db.query(
      "INSERT INTO app_users(id,phone,role,is_phone_verified) VALUES($1,$2,$3,TRUE)",
      [id,'gift-http-'+id,id===admin?'superadmin':'customer']);
    const input = {amount:5000,recipientPhone:phone};
    assert.equal((await request('/gifts',buyer,input)).status,403);
    assert.equal((await request('/admin/settings',admin,{key:'giftCertificatesEnabled',value:true})).status,200);
    const presentation = {minAmount: 100, maxAmount: 10_000, title:'Новогодний подарок'};
    assert.equal((await request('/admin/settings',admin,{key:'giftCertificatesPresentation',value:presentation})).status,200);
    const config = (await (await request('/gifts/config')).json() as any).data;
    assert.equal(config.minAmount,100);
    assert.equal(config.maxAmount,10_000);
    assert.equal(config.title,presentation.title);
    assert.equal((await request('/gifts',buyer,{...input,amount:99,idempotencyKey:'gift-small-'+buyer})).status,400);
    const body = {...input,idempotencyKey:'gift-http-'+buyer};
    const first = (await (await request('/gifts',buyer,body)).json() as any).data;
    const duplicate = (await (await request('/gifts',buyer,body)).json() as any).data;
    assert.deepEqual(first,duplicate);
    const adminList = async (status:string, q = first.id) => {
      const response = await request('/admin/certificates?' + new URLSearchParams({status,q}),admin);
      assert.equal(response.status,200);
      assert.equal(response.headers.get('cache-control'),'no-store');
      return (await response.json() as any).data.items;
    };
    assert.equal((await request('/admin/certificates')).status,403);
    assert.equal((await request('/admin/certificates?status=bogus',admin)).status,400);
    const [unpaid] = await adminList('unpaid');
    assert.equal(unpaid.purchaser_id,buyer);
    assert.equal(unpaid.recipient_phone,phone);
    assert.equal(unpaid.recipient_id,null);
    assert.equal(unpaid.amount,5000);
    assert.equal(unpaid.payment_id,first.payment_id);
    assert.deepEqual(await adminList('paid'),[]);
    await db.query("UPDATE payments SET status='cancelled' WHERE id=$1",[first.payment_id]);
    assert.equal((await adminList('cancelled'))[0].id,first.id);
    await db.query("UPDATE payments SET status='pending' WHERE id=$1",[first.payment_id]);
    assert.equal((await request('/gifts/'+first.id+'/pdf')).status,404);
    assert.equal((await request('/payments/'+first.payment_id+'/confirm',admin,{})).status,200);
    assert.equal((await request('/gifts/'+first.id+'/refresh-payment',buyer,{})).status,200);
    const deliveries = (await db.query(`SELECT kind,state,payload FROM moon_ai_outbox WHERE payment_id=$1`,[first.payment_id])).rows;
    assert.deepEqual(deliveries,[{kind:'gift_certificate',state:'pending',payload:{giftId:first.id}}]);
    const details = (await (await request('/admin/payments/'+first.payment_id+'/details',admin)).json() as any).data;
    assert.equal(details.payment.gift_certificate_id,first.id);
    const history = (await (await request('/admin/payment-history?search='+encodeURIComponent(first.id),admin)).json() as any).data;
    assert.equal(history.items[0].gift_recipient_phone,phone);
    const adminNotifications = (await db.query(`SELECT role FROM notifications
      WHERE target_type='gift_certificate_purchased' AND target_id=$1 AND role IN ('admin','superadmin') ORDER BY role`,[first.id])).rows;
    assert.deepEqual(adminNotifications.map(row=>row.role),['admin','superadmin']);
    assert.equal((await adminList('awaiting_activation'))[0].id,first.id);
    assert.deepEqual(await adminList('unpaid'),[]);
    const pdf = await request('/gifts/'+first.id+'/pdf');
    assert.equal(pdf.headers.get('content-type'),'application/pdf');
    assert.equal((await PDFDocument.load(await pdf.arrayBuffer())).getPageCount(),1);
    const before = (await (await request('/gifts/my')).json() as any).data.sent[0];
    assert.equal(before.registered,false);
    await db.query("INSERT INTO app_users(id,phone,role,is_phone_verified) VALUES($1,$2,'customer',TRUE)",[recipient,phone]);
    const home = (await db.query("INSERT INTO customer_addresses(user_id,city,street,house) VALUES($1,'Астана','Тест','1') RETURNING id",[recipient])).rows[0];
    const pending=async (options={})=>(await (await request('/gifts/checkout-balance',recipient,options)).json() as any).data;
    const beforeArea=await pending();
    assert.equal(beforeArea.pendingAreaAmount,5000);
    assert.equal(beforeArea.pendingAreaCount,1);
    assert.equal(beforeArea.balance,0);
    const campaignKey='qa-'+recipient;
    await db.query("INSERT INTO gift_certificate_campaigns(campaign_key,amount,starts_at,ends_at) VALUES($1,3000,NOW(),NOW()+interval '1 day')",[campaignKey]);
    try {
      await db.query("INSERT INTO gift_certificate_campaign_awards(campaign_key,user_id,amount) VALUES($1,$2,3000)",[campaignKey,recipient]);
      const both=await pending();
      assert.equal(both.pendingAreaAmount,8000);
      assert.equal(both.pendingAreaCount,2);
      assert.equal((await pending({personalOnly:true})).pendingAreaAmount,5000);
    } finally {
      await db.query('DELETE FROM gift_certificate_campaign_awards WHERE campaign_key=$1',[campaignKey]);
      await db.query('DELETE FROM gift_certificate_campaigns WHERE campaign_key=$1',[campaignKey]);
    }
    await db.atomic(async()=>confirmArea(db,recipient,home.id,60));
    const after = (await (await request('/gifts/my',recipient)).json() as any).data;
    assert.equal(after.balance,5000);
    assert.equal((await pending()).pendingAreaAmount,0);
    assert.ok(after.received[0].redeemed_at);
    const formattedPhone = '8 ('+phone.slice(2,5)+') '+phone.slice(5);
    const [activated] = await adminList('activated',formattedPhone);
    assert.equal(activated.id,first.id);
    assert.equal(activated.recipient_id,recipient);
    assert.ok(activated.redeemed_at);
    assert.deepEqual(await adminList('awaiting_activation'),[]);
    const referral = (await db.query('SELECT inviter_id FROM user_referrals WHERE customer_id=$1',[recipient])).rows[0];
    assert.equal(referral.inviter_id,buyer);
    await db.query("INSERT INTO service_zones(id,name_ru,city) VALUES($1,'Сертификат тест','Астана')",[checkoutZone]);
    await db.query("INSERT INTO connected_houses(id,zone_id,city,street_ru,house) VALUES($1,$2,'Астана','Тест','1')",[checkoutHouse,checkoutZone]);
    await db.query(`INSERT INTO catalog_packages(id,name_ru,cleaning_count,months,base_price)
      VALUES($1,'Тест сертификата',1,1,6000)`,[checkoutTariff]);
    await db.query(`INSERT INTO customer_packages(id,customer_id,package_id,address_id,total_cleanings,available_cleanings,status)
      VALUES($1,$2,$3,$4,1,1,'pending_payment')`,[checkoutPackage,recipient,checkoutTariff,home.id]);
    const checkout = {customerId:recipient, amount:6000, provider:'kaspi' as const,
      customerPackageId:checkoutPackage,applyReferralDiscount:false};
    const cash = await payments.createPayment({...checkout,useGiftCertificate:false});
    assert.equal(cash.giftSpent,0);
    assert.equal(cash.payableAmount,6000);
    await assert.rejects(payments.createPayment({...checkout,giftOnly:true}),{code:'gift_balance_changed'});
    const fullyCovered = await payments.createPayment({...checkout,amount:4000,giftOnly:true});
    assert.equal(fullyCovered.payableAmount,0);
    assert.equal((await db.query('SELECT status FROM payments WHERE id=$1',[fullyCovered.payment!.id])).rows[0].status,'paid');
    await new BonusService(db).refund(recipient,4000,'Тест возврата',undefined,fullyCovered.payment!.id);
    const partial = await payments.createPayment({...checkout,useGiftCertificate:true});
    assert.equal(partial.giftSpent,5000);
    assert.equal(partial.payableAmount,1000);
    assert.equal((await db.query('SELECT gift_balance FROM app_users WHERE id=$1',[recipient])).rows[0].gift_balance,'0.00');
    const registeredGift=(await (await request('/gifts',buyer,
      {amount:800,recipientPhone:phone,idempotencyKey:'gift-registered-'+buyer})).json() as any).data;
    assert.equal((await request('/payments/'+registeredGift.payment_id+'/confirm',admin,{})).status,200);
    assert.equal((await db.query("SELECT id FROM notifications WHERE user_id=$1 AND dedupe_key=$2",
      [recipient,'gift-'+registeredGift.id])).rows.length,1);
    assert.equal((await request('/gifts/'+registeredGift.id+'/send',buyer,{})).status,200);
    assert.equal((await db.query('SELECT id FROM notifications WHERE user_id=$1 AND target_id=$2',
      [recipient,registeredGift.id])).rows.length,1);
    assert.equal((await db.query('SELECT id FROM moon_ai_outbox WHERE payment_id=$1',[registeredGift.payment_id])).rows.length,0);
    assert.ok((await db.query('SELECT sent_at FROM gift_certificates WHERE id=$1',[registeredGift.id])).rows[0].sent_at);
    for (let attempt=0;attempt<2;attempt++) {
      const checkoutBalance=await request('/gifts/checkout-balance',recipient,{});
      assert.equal((await checkoutBalance.json() as any).data.balance,800);
    }
    assert.equal((await db.query(`SELECT COUNT(*)::int AS count FROM bonus_transactions
      WHERE payment_id=$1 AND user_id=$2 AND type='accrual'`,[registeredGift.payment_id,recipient])).rows[0].count,1);

    assert.equal((await request('/admin/settings',admin,{key:'giftCertificatesEnabled',value:false})).status,200);
    assert.equal((await request('/gifts',buyer,input)).status,403);
    assert.equal((await request('/gifts/'+first.id+'/pdf',recipient)).status,200);
  } finally {
    await db.query("DELETE FROM app_settings WHERE key IN ('giftCertificatesEnabled','giftCertificatesPresentation')");
    await db.query('DELETE FROM user_referrals WHERE customer_id=$1',[recipient]);
    await db.query('DELETE FROM moon_ai_outbox WHERE customer_id=$1',[buyer]);
    await db.query('DELETE FROM chat_participants WHERE user_id=$1',[buyer]);
    await db.query("DELETE FROM chats WHERE customer_id=$1 AND type='assistant'",[buyer]);
    await db.query('DELETE FROM gift_certificates WHERE purchaser_id=$1',[buyer]);
    await db.query('DELETE FROM bonus_transactions WHERE user_id=$1',[recipient]);
    await db.query('DELETE FROM payments WHERE customer_id=ANY($1::uuid[])',[[buyer,recipient]]);
    await db.query('DELETE FROM customer_packages WHERE id=$1',[checkoutPackage]);
    await db.query('DELETE FROM catalog_packages WHERE id=$1',[checkoutTariff]);
    await db.query('DELETE FROM connected_houses WHERE id=$1',[checkoutHouse]);
    await db.query('DELETE FROM service_zones WHERE id=$1',[checkoutZone]);
    try {
      await db.query('DELETE FROM audit_logs WHERE actor_id=$1',[admin]);
      await db.query('DELETE FROM app_users WHERE id=ANY($1::uuid[])',[[buyer,recipient,admin]]);
    } finally {
      await new Promise<void>(resolve=>server.close(()=>resolve()));
      await db.close();
    }
  }
});
