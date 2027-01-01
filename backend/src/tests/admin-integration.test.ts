import './schema-deploy-gate-integration';
import {morningVisits,visitPolicy,refreshUpcomingPolicyNotices} from '../modules/visitCutoff';
import {earliestSpecialCleaningDate,fullSpecialCleaningDates} from '../modules/bookingValidation';
import {dispatchWeek} from '../modules/adminDispatch';
import {freezePackage} from '../modules/packageFreeze';
import {refreshPackageUsage,processPackageUsageForPackage,validatePackagePeriod} from '../modules/packageUsage';
import {packageConsentVersion} from '../modules/packageTerms';
import {rejectAreaDocument} from '../modules/areaRejection';
import {updateOrderAddons} from '../modules/orderAddons';
import {packageQuote} from '../modules/packageQuote';
import {workingScheduleWeeks,workWeekDates,readWorkingSchedule} from '../modules/workingSchedule';
import {readFileSync} from 'node:fs';
import {defaultRequiredTasks} from '../modules/checklists';
import sharp from 'sharp';
import {env} from '../common/env';
import {httpsMediaUrl} from '../modules/mediaLinks';
import {Readable} from 'node:stream';
import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,createHash} from 'node:crypto';
import express from 'express';
import {AddressInfo} from 'node:net';
import {Database} from '../infrastructure/db/Database';
import {buildV1Router} from '../http/routes/v1';
import {errorHandler} from '../common/api';
import {signAccessToken,signRefreshToken,verifyAccessToken} from '../common/auth';
import {NotificationService,SchedulingService,PaymentService,BonusService,hashToken} from '../modules/domainServices';
import {verifyCleaner} from '../modules/cleanerVerification';
import {PaymentGatewayService} from '../modules/integrations';

test('admin operations against real PostgreSQL', {skip:!process.env.DOMLY_INTEGRATION_DATABASE_URL},async t=>{
  const db=new Database(process.env.DOMLY_INTEGRATION_DATABASE_URL!);
  // Legacy fixtures intentionally omit geographic enrollment; coverage has dedicated enabled tests.
  await db.query("INSERT INTO app_settings(key,value) VALUES('enforceServiceZones','false') ON CONFLICT(key) DO UPDATE SET value='false'");
  const admin=randomUUID(),cleaner=randomUUID(),customer=randomUUID(),file=randomUUID();
  const catalogIds: Record<string,string> = {};
  const housePrefix='admin-address-'+randomUUID();
  let failPush=false;
  const notifications=new NotificationService(db,{send:async()=>{if(failPush)throw Error('Provider offline');return {sent:0};}} as any);
  const app=express();
  app.use(express.json(),buildV1Router({db,notifications,paymentGateway:new PaymentGatewayService(),payments:{createPayment:(input:any)=>new PaymentService(db,new BonusService(db)).createPayment(input),refundOrderPayments:async(id:string,reason:string,tx:any,options:any)=>options?.preservePaid?new PaymentService(db,new BonusService(db)).refundOrderPayments(id,reason,tx,options):[],markPaid:(id:string,actor:string)=>new PaymentService(db,new BonusService(db)).markPaid(id,actor)},scheduling:new SchedulingService(db),addressSearch:{externalSuggestions:async()=>[]},storage:{uploadBuffer:async(key:string)=>env.minioPublicUrl.replace(/\/$/,'')+'/'+key,client:{getObject:async()=>Readable.from([Buffer.from('test image')])}}} as any),errorHandler);
  const server=app.listen(0,'127.0.0.1');
  await new Promise<void>(resolve=>server.once('listening',resolve));
  const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  async function request(path:string,method='GET',body?:object,asCustomer=false) {
    const token=signAccessToken({id:asCustomer?customer:admin,role:asCustomer?'customer':'superadmin',phone:'fixture'});
    const res=await fetch(base+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
    return {status:res.status,json:await res.json() as any};
  }
  async function approvedFixtureShift(worker:string,date:string,start='08:00',end='18:00') {
    const r=(await db.query("INSERT INTO cleaner_work_schedule_requests(cleaner_id,week_start,days,status) VALUES($1,date_trunc('week',$2::date)::date,'[]','approved') RETURNING id",[worker,date])).rows[0];
    await db.query("INSERT INTO cleaner_working_days(cleaner_id,work_date,start_time,end_time,request_id) VALUES($1,$2,$3,$4,$5) ON CONFLICT(cleaner_id,work_date) DO UPDATE SET start_time=EXCLUDED.start_time,end_time=EXCLUDED.end_time,request_id=EXCLUDED.request_id",[worker,date,start,end,r.id]);
  }
  try {
    for(const [id,role] of [[admin,'superadmin'],[cleaner,'cleaner'],[customer,'customer']])await db.query("INSERT INTO app_users(id,phone,role,status,full_name) VALUES($1,$2,$3,'pending','Тестовая анкета')",[id,'admin-test-'+id,role]);
    await db.query('INSERT INTO cleaner_profiles(user_id) VALUES($1)',[cleaner]);
    for(const date of ['2039-02-03','2039-02-04','2039-04-02','2039-04-03']){
      const schedule=(await db.query("INSERT INTO cleaner_work_schedule_requests(cleaner_id,week_start,days,status) VALUES($1,date_trunc('week',$2::date)::date,'[]','approved') RETURNING id",[cleaner,date])).rows[0];
      await db.query("INSERT INTO cleaner_working_days(cleaner_id,work_date,start_time,end_time,request_id) VALUES($1,$2,'08:00','18:00',$3)",[cleaner,date,schedule.id]);
    }

    await db.query("INSERT INTO files(id,owner_id,bucket,object_key,public_url) VALUES($1,$2,'test',$3,'https://example.com/document')",[file,cleaner,file]);
    await db.query("INSERT INTO cleaner_documents(cleaner_id,type,file_id) VALUES($1,'selfieUrl',$2)",[cleaner,file]);
    await t.test('store review profiles cannot receive live orders or appear in the calendar',async()=>{
      const reviewCleaner=randomUUID(),reviewCustomer=randomUUID(),order=randomUUID(),day='2048-05-04';
      try{
        for(const [id,role] of [[reviewCleaner,'cleaner'],[reviewCustomer,'customer']]){
          await db.query("INSERT INTO app_users(id,phone,role,status,store_review_only) VALUES($1,$2,$3,'approved',TRUE)",[id,'store-review-'+id,role]);
        }
        await db.query("INSERT INTO cleaner_profiles(user_id,verification_status) VALUES($1,'approved')",[reviewCleaner]);
        await approvedFixtureShift(reviewCleaner,day);
        await db.query("INSERT INTO service_orders(id,customer_id,scheduled_date,start_time,end_time,area,status) VALUES($1,$2,$3,'10:00','11:00',60,'draft')",[order,customer,day]);
        const calendar=await request('/admin/calendar?from='+day+'&to='+day);
        assert.equal(calendar.status,200);
        for(const key of ['cleaners','approvedWeeks','workingDays','assignments']){
          assert.ok(Array.isArray(calendar.json.data[key]));
          assert.ok(!calendar.json.data[key].some((row:any)=>(row.cleaner_id??row.id)===reviewCleaner));
        }
        const slot=await db.query("SELECT domly_cleaner_slot_allowed($1,$2,'10:00','11:00',60,60) AS allowed",[reviewCleaner,day]);
        assert.equal(slot.rows[0].allowed,false);
        await assert.rejects(db.query('UPDATE service_orders SET cleaner_id=$1 WHERE id=$2',[reviewCleaner,order]),{code:'PZ007'});
        await assert.rejects(db.query("INSERT INTO order_offers(order_id,cleaner_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '1 hour')",[order,reviewCleaner]),{code:'PZ007'});
        await assert.rejects(db.query('INSERT INTO order_team_members(order_id,cleaner_id,slot_number,allocated_area) VALUES($1,$2,0,60)',[order,reviewCleaner]),{code:'PZ007'});
        await assert.rejects(db.query('UPDATE service_orders SET customer_id=$1 WHERE id=$2',[reviewCustomer,order]),{code:'PZ007'});
      }finally{
        await db.query('DELETE FROM service_orders WHERE id=$1',[order]);
        await db.query('DELETE FROM app_users WHERE id=ANY($1::uuid[])',[[reviewCleaner,reviewCustomer]]);
      }
    });

    await t.test('prior reviewer bookings and payments are excluded from live reports',async()=>{
      const reviewer=randomUUID(),order=randomUUID(),payment=randomUUID(),day='2048-05-08';
      try{
        await db.query("INSERT INTO app_users(id,phone,role,status) VALUES($1,$2,'customer','approved')",[reviewer,'store-history-'+reviewer]);
        await db.query("INSERT INTO service_orders(id,customer_id,scheduled_date,start_time,end_time,status) VALUES($1,$2,$3,'10:00','11:00','pending_payment')",[order,reviewer,day]);
        await db.query("INSERT INTO payments(id,order_id,customer_id,provider,status,amount,paid_at) VALUES($1,$2,$3,'bcc','paid',1200,$4::date)",[payment,order,reviewer,day]);
        await db.query('UPDATE app_users SET store_review_only=TRUE WHERE id=$1',[reviewer]);
        await assert.rejects(db.query("INSERT INTO order_offers(order_id,cleaner_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '1 hour')",[order,cleaner]),{code:'PZ007'});
        const calendar=await request('/admin/calendar?from='+day+'&to='+day);
        assert.equal(calendar.status,200);
        assert.ok(!calendar.json.data.orders.some((row:any)=>row.id===order));
        for(const path of ['/admin/orders','/admin/payments','/payments']){
          const list=await request(path);
          assert.equal(list.status,200);
          assert.ok(!list.json.data.some((row:any)=>[order,payment].includes(row.id)));
        }
        const history=await request('/admin/payment-history?search='+payment);
        assert.equal(history.status,200);
        assert.deepEqual(history.json.data.items,[]);
        const finance=await request('/admin/finance?metric=gross&from='+day+'&to='+day);
        assert.equal(finance.status,200);
        assert.deepEqual(finance.json.data.items,[]);
      }finally{
        await db.query('DELETE FROM payments WHERE id=$1',[payment]);
        await db.query('DELETE FROM service_orders WHERE id=$1',[order]);
        await db.query('DELETE FROM app_users WHERE id=$1',[reviewer]);
      }
    });

    await t.test('dispatch preview, exceptions, conflicts, notifications and weekly shifts preserve data',async()=>{
      const workers=[randomUUID(),randomUUID()],orders=[randomUUID(),randomUUID(),randomUUID()];
      try{
        for(const w of workers){
          await db.query("INSERT INTO app_users(id,phone,full_name,role,status) VALUES($1,$2,'Диспетчерский тест','cleaner','approved')",[w,'dispatch-'+w]);
          await db.query("INSERT INTO cleaner_profiles(user_id,verification_status) VALUES($1,'approved')",[w]);
          for(const date of ['2048-06-01','2048-06-02'])await approvedFixtureShift(w,date,'10:00','18:00');
        }
        for(const [i,id] of orders.entries())await db.query("INSERT INTO service_orders(id,customer_id,cleaner_id,scheduled_date,start_time,end_time,estimated_duration_minutes,area,status) VALUES($1,$2,$3,'2048-06-01',$4,$5,60,100,'assigned')",[id,customer,workers[i===2?1:0],i===1?'14:00':'10:00',i===1?'15:00':'11:00']);
        const path='/admin/calendar/orders/'+orders[0]+'/dispatch';
        const body={date:'2048-06-02',time:'10:30',fromCleanerId:workers[0],toCleanerId:workers[1]};
        assert.equal((await request(path,'POST',{...body,preview:true},true)).status,403);
        const preview=await request(path,'POST',{...body,preview:true});assert.equal(preview.status,200);assert.deepEqual(preview.json.data.warnings,[]);
        assert.equal((await db.query('SELECT scheduled_date::text AS day FROM service_orders WHERE id=$1',[orders[0]])).rows[0].day,'2048-06-01');
        const moved=await request(path,'POST',{...body,expectedUpdatedAt:preview.json.data.revision});assert.equal(moved.status,200,JSON.stringify(moved.json));
        assert.equal((await request(path,'POST',{...body,expectedUpdatedAt:preview.json.data.revision})).status,409);
        const overlap=await request('/admin/calendar/orders/'+orders[1]+'/dispatch','POST',body);assert.equal(overlap.status,409);assert.equal(overlap.json.code,'dispatch_warning');
        const exception={...body,date:'2048-06-03',time:'10:00',fromCleanerId:workers[1]};
        const warning=await request(path,'POST',{...exception,preview:true});assert.ok(warning.json.data.warnings.length);
        assert.equal((await request(path,'POST',exception)).status,409);
        assert.equal((await request(path,'POST',{...exception,override:true,reason:'По согласованию с уборщицей'})).status,200);
        const otherPath='/admin/calendar/orders/'+orders[1]+'/dispatch';
        const concurrent={...body,date:exception.date,time:exception.time,override:true,reason:'Подтверждено администратором'};
        const approved=await request(otherPath,'POST',concurrent);
        assert.equal(approved.status,200,JSON.stringify(approved.json));
        const state=(await db.query(`SELECT domly_admin_schedule_exception_applies($1,$2,'10:00','11:00',60,$3) AS exact,
          domly_admin_schedule_exception_applies($1,$2,'10:00','12:00',120,$3) AS extended`,[workers[1],exception.date,orders[1]])).rows[0];
        assert.deepEqual(state,{exact:true,extended:false});
        const retained=await request('/orders/'+orders[1]+'/reschedule','POST',{date:exception.date,time:exception.time},true);
        assert.equal(retained.status,200,JSON.stringify(retained.json));
        const unapprovedTime=await request('/orders/'+orders[1]+'/reschedule','POST',{date:exception.date,time:'10:30'},true);
        assert.equal(unapprovedTime.status,409,JSON.stringify(unapprovedTime.json));
        await request(otherPath,'POST',{date:'2048-06-01',time:'14:00',fromCleanerId:workers[1],toCleanerId:workers[0]});

        const shiftPath='/admin/calendar/cleaners/'+workers[0]+'/shift';
        const shift={date:'2048-06-01',working:false,startTime:'10:00',endTime:'18:00'};
        const check=await request(shiftPath,'POST',{...shift,preview:true});assert.equal(check.status,200);assert.ok(check.json.data.warnings.length);
        assert.equal((await request(shiftPath,'POST',{...shift,expectedRevision:check.json.data.revision})).status,409);
        const save=await request(shiftPath,'POST',{...shift,expectedRevision:check.json.data.revision,override:true,reason:'Уборщица взяла выходной'});assert.equal(save.status,200,JSON.stringify(save.json));
        assert.equal((await db.query("SELECT count(*)::int AS n FROM cleaner_working_days WHERE cleaner_id=$1 AND work_date='2048-06-01'",[workers[0]])).rows[0].n,0);
        assert.equal((await db.query("SELECT count(*)::int AS n FROM cleaner_working_days WHERE cleaner_id=$1 AND work_date='2048-06-02'",[workers[0]])).rows[0].n,1);
        assert.equal((await db.query('SELECT count(*)::int AS n FROM service_orders WHERE id=ANY($1::uuid[])',[orders])).rows[0].n,3);
        assert.equal((await request(shiftPath,'POST',{...shift,expectedRevision:check.json.data.revision,override:true,reason:'Повторное сохранение'})).status,409);
        assert.equal((await db.query("SELECT count(*)::int AS n FROM audit_logs WHERE actor_id=$1 AND action='order.dispatch_changed' AND entity_id=$2",[admin,orders[0]])).rows[0].n,2);
        assert.ok((await db.query("SELECT count(*)::int AS n FROM notifications WHERE user_id=$1 AND target_id=$2",[customer,orders[0]])).rows[0].n>=2);
        assert.equal((await request('/admin/dashboard/reviewed-accounts','POST',{ids:[workers[0]]},true)).status,403);
        assert.equal((await request('/admin/dashboard/reviewed-accounts','POST',{ids:[workers[0]]})).status,200);
        assert.ok((await request('/admin/dashboard/reviewed-accounts')).json.data.ids.includes(workers[0]));
        assert.equal((await db.query("SELECT count(*)::int AS n FROM app_settings WHERE key LIKE 'adminReviewedAccounts:%'")).rows[0].n,0);

      }finally{
        await db.query('DELETE FROM service_orders WHERE id=ANY($1::uuid[])',[orders]);
        await db.query('DELETE FROM app_users WHERE id=ANY($1::uuid[])',[workers]);
      }
    });
    await t.test('reference editor saves a full week atomically, keeps orders and requires reasons for reviews',async()=>{
      const worker=randomUUID(),order=randomUUID();
      const date=new Date('2049-06-01T12:00:00Z');date.setUTCDate(date.getUTCDate()-(date.getUTCDay()+6)%7);
      const week=date.toISOString().slice(0,10),dates=workWeekDates(week),days=dates.map(date=>({date,working:true,startTime:'10:00',endTime:'18:00'}));
      try{
        await db.query("INSERT INTO app_users(id,phone,full_name,role,status) VALUES($1,$2,'Неделя тест','cleaner','approved')",[worker,'week-'+worker]);
        await db.query("INSERT INTO cleaner_profiles(user_id,verification_status) VALUES($1,'approved')",[worker]);
        const original=(await db.query("INSERT INTO cleaner_work_schedule_requests(cleaner_id,week_start,days,status) VALUES($1,$2,$3::jsonb,'approved') RETURNING id",[worker,week,JSON.stringify(days)])).rows[0];
        for(const d of dates)await db.query("INSERT INTO cleaner_working_days(cleaner_id,work_date,start_time,end_time,request_id) VALUES($1,$2,'10:00','18:00',$3)",[worker,d,original.id]);
        await db.query("INSERT INTO service_orders(id,customer_id,cleaner_id,scheduled_date,start_time,end_time,estimated_duration_minutes,area,status) VALUES($1,$2,$3,$4,'12:00','14:00',120,60,'assigned')",[order,customer,worker,dates[1]]);
        const path='/admin/calendar/cleaners/'+worker+'/week';
        const changed=days.map((d,i)=>({...d,working:i!==1,startTime:'10:30'}));
        assert.equal((await request(path,'POST',{days:changed,preview:true},true)).status,403);
        assert.equal((await request(path,'POST',{days:changed.slice(1),preview:true})).status,400);
        const check=await request(path,'POST',{days:changed,preview:true});assert.equal(check.status,200);assert.equal(check.json.data.warnings.length,1);
        assert.equal((await db.query('SELECT count(*)::int AS n FROM cleaner_working_days WHERE cleaner_id=$1',[worker])).rows[0].n,7);
        const body={days:changed,expectedRevision:check.json.data.revision};
        assert.equal((await request(path,'POST',body)).status,409);
        const saveBody={...body,override:true,reason:'Согласован выходной, заказ будет передан',idempotencyKey:randomUUID()};
        const save=await request(path,'POST',saveBody);assert.equal(save.status,200,JSON.stringify(save.json));
        const replay=await request(path,'POST',saveBody);
        assert.equal(replay.status,200);assert.deepEqual(replay.json,save.json);
        const saved=(await db.query('SELECT work_date::text AS day,start_time::text,request_id FROM cleaner_working_days WHERE cleaner_id=$1 ORDER BY work_date',[worker])).rows;
        assert.equal(saved.length,6);assert.ok(saved.every(r=>r.day!==dates[1]&&r.start_time==='10:30:00'));assert.equal(new Set(saved.map(r=>r.request_id)).size,1);
        assert.equal((await db.query('SELECT cleaner_id FROM service_orders WHERE id=$1',[order])).rows[0].cleaner_id,worker);
        assert.equal((await db.query("SELECT count(*)::int AS n FROM notifications WHERE user_id=$1 AND title_ru='График изменён администратором'",[worker])).rows[0].n,1);
        assert.equal((await request(path,'POST',{...body,override:true,reason:'Повторное сохранение'})).status,409);
        const again=await request(path,'POST',{days,preview:true});
        await assert.rejects(dispatchWeek(db,{create:async()=>{throw Error('notification insert failed');}} as any,admin,worker,{days,expectedRevision:again.json.data.revision}),/notification insert failed/);
        assert.equal((await db.query('SELECT count(*)::int AS n FROM cleaner_working_days WHERE cleaner_id=$1',[worker])).rows[0].n,6);
        assert.equal((await db.query("SELECT count(*)::int AS n FROM cleaner_work_schedule_requests WHERE cleaner_id=$1 AND status='approved'",[worker])).rows[0].n,1);
        await db.query("UPDATE cleaner_work_schedule_requests SET status='superseded' WHERE cleaner_id=$1 AND status='approved'",[worker]);
        const pending=(await db.query("INSERT INTO cleaner_work_schedule_requests(cleaner_id,week_start,days,status) VALUES($1,$2,$3::jsonb,'pending') RETURNING id",[worker,week,JSON.stringify(changed)])).rows[0];
        const reviewPath='/admin/calendar/work-schedules/'+pending.id+'/review';
        const preview=await request(reviewPath,'POST',{preview:true});assert.equal(preview.status,200);assert.equal(preview.json.data.warnings.length,1);
        assert.equal((await request(reviewPath,'POST',{expectedRevision:preview.json.data.revision})).status,409);
        assert.equal((await request(reviewPath,'POST',{expectedRevision:preview.json.data.revision,override:true,reason:'Уборка согласована отдельно'})).status,200);
        assert.equal((await request(reviewPath,'POST',{preview:true})).status,409);
        assert.equal((await db.query('SELECT count(*)::int AS n FROM service_orders WHERE id=$1',[order])).rows[0].n,1);
      }finally{await db.query('DELETE FROM service_orders WHERE id=$1',[order]);await db.query('DELETE FROM app_users WHERE id=$1',[worker]);}
    });
    await t.test('apartments in one building keep independent selection, packages and area documents',async()=>{
      const addresses:string[]=[],packages=[randomUUID(),randomUUID()],pkg=randomUUID(),plan=randomUUID();
      try {
        for(const [apartment,area] of [['103',67],['104',89]] as const){
          const created=await request('/addresses','POST',{city:'Астана',street:'Тестовая',house:'43',apartment,area},true);
          assert.equal(created.status,201);addresses.push(created.json.data.id);
        }
        const firstAddress=addresses[0],secondAddress=addresses[1];
        assert.equal((await request('/addresses','POST',{city:'Астана',street:'тестовая',house:'43',apartment:'103',area:67},true)).status,409);
        await db.query('UPDATE customer_addresses SET verified_area=67 WHERE id=$1',[firstAddress]);
        let listed=await request('/addresses','GET',undefined,true);
        assert.equal(listed.json.data[0].id,secondAddress);
        assert.equal(listed.json.data.filter((a:any)=>a.is_primary).length,1);
        assert.equal(listed.json.data.find((a:any)=>a.id===secondAddress).verified_area,null);
        const foreign=randomUUID();
        assert.equal((await request(`/addresses/${foreign}/select`,'POST',{},true)).status,404);
        const outsider=signAccessToken({id:cleaner,role:'customer',phone:'fixture'});
        const denied=await fetch(base+`/addresses/${firstAddress}/select`,{method:'POST',headers:{Authorization:'Bearer '+outsider,'Content-Type':'application/json'},body:'{}'});
        assert.equal(denied.status,404);
        const switches=await Promise.all(addresses.map(id=>request(`/addresses/${id}/select`,'POST',{},true)));
        assert.ok(switches.every(r=>r.status===200));
        assert.equal((await request('/addresses','GET',undefined,true)).json.data.filter((a:any)=>a.is_primary).length,1);
        assert.equal((await request(`/addresses/${firstAddress}/select`,'POST',{},true)).status,200);
        listed=await request('/addresses','GET',undefined,true);
        assert.equal(listed.json.data[0].id,firstAddress);
        assert.equal(listed.json.data.find((a:any)=>a.id===secondAddress).apartment,'104');
        await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,base_price) VALUES($1,'Квартиры',4,100)",[pkg]);
        for(const [i,id] of packages.entries())await db.query("INSERT INTO customer_packages(id,customer_id,package_id,address_id,total_cleanings,available_cleanings,status) VALUES($1,$2,$3,$4,4,$5,'pending_payment')",[id,customer,pkg,addresses[i],i+1]);
        const wallets=await request('/packages/my','GET',undefined,true);
        assert.equal(wallets.status,200);
        for(const [i,id] of packages.entries()){
          const wallet=wallets.json.data.find((p:any)=>p.id===id);
          assert.equal(wallet.address_id,addresses[i]);assert.equal(wallet.available_cleanings,i+1);
        }
        for(const id of packages)await db.query("INSERT INTO payments(customer_id,customer_package_id,provider,status,amount) VALUES($1,$2,'manual','pending',100)",[customer,id]);
        const purchases=await request('/orders','GET',undefined,true);
        assert.equal(purchases.status,200);
        for(const [i,id] of packages.entries())assert.equal(purchases.json.data.find((o:any)=>o.customer_package_id===id).address_id,addresses[i]);
        // The selected apartment must not redirect another apartment's plan submission.
        assert.equal((await request('/quality-checks/from-file','POST',{actualArea:89,addressId:secondAddress},true)).status,400);
        await db.query("INSERT INTO files(id,owner_id,bucket,object_key,public_url,mime_type,size_bytes) VALUES($1,$2,'test',$3,'https://example.com/plan','image/jpeg',20)",[plan,customer,plan]);
        const check=await request('/quality-checks/from-file','POST',{actualArea:89,addressId:secondAddress,fileId:plan},true);
        assert.equal(check.status,201);
        const row=check.json.data.request ?? check.json.data;
        assert.equal(row.address_id,secondAddress);
        listed=await request('/addresses','GET',undefined,true);
        assert.equal(listed.json.data[0].id,firstAddress);
        assert.equal(listed.json.data.find((a:any)=>a.id===firstAddress).verified_area,'67.00');
        assert.equal(listed.json.data.find((a:any)=>a.id===secondAddress).verified_area,null);
        assert.equal(listed.json.data.find((a:any)=>a.id===secondAddress).area_proof_submitted,true);
      } finally {
        const checks=(await db.query('SELECT id FROM quality_check_requests WHERE address_id=ANY($1::uuid[])',[addresses])).rows.map(r=>r.id);
        await db.query('DELETE FROM notification_deliveries WHERE notification_id IN (SELECT id FROM notifications WHERE target_id=ANY($1::text[]))',[checks]);
        await db.query('DELETE FROM notifications WHERE target_id=ANY($1::text[])',[checks]);
        await db.query('DELETE FROM quality_check_requests WHERE address_id=ANY($1::uuid[])',[addresses]);
        await db.query('DELETE FROM payments WHERE customer_package_id=ANY($1::uuid[])',[packages]);
        await db.query('DELETE FROM customer_packages WHERE id=ANY($1::uuid[])',[packages]);
        await db.query('DELETE FROM catalog_packages WHERE id=$1',[pkg]);
        await db.query('DELETE FROM customer_addresses WHERE id=ANY($1::uuid[])',[addresses]);
        await db.query('DELETE FROM files WHERE id=$1',[plan]);
      }
    });
    await t.test('admin push campaigns isolate audiences, require review and enqueue once under concurrent retries',async()=>{
      const users=[randomUUID(),randomUUID(),randomUUID(),randomUUID()],prefix='push-test-'+randomUUID();
      const text={title:'Заголовок рассылки',body:'Текст отдельно от заголовка.'};
      try{
        for(const [i,id] of users.entries())await db.query("INSERT INTO app_users(id,phone,role,status,deleted_at) VALUES($1,$2,$3,$4,$5)",[id,'push-'+id,i===1?'cleaner':'customer',i===3?'blocked':'approved',i===2?new Date():null]);
        const before=Number((await db.query('SELECT COUNT(*)::int n FROM notifications')).rows[0].n);
        assert.equal((await request('/admin/push-campaigns','GET',undefined,true)).status,403);
        const cleanerAttempt=await fetch(base+'/admin/push-campaigns',{method:'POST',headers:{Authorization:'Bearer '+signAccessToken({id:cleaner,role:'cleaner',phone:'fixture'}),'Content-Type':'application/json'},body:JSON.stringify({...text,audience:'all',requestKey:prefix,expectedRecipients:1})});
        assert.equal(cleanerAttempt.status,403);
        assert.equal((await request('/admin/push-campaigns/preview','POST',{...text,audience:'customer'},true)).status,403);
        assert.equal((await request('/admin/push-campaigns','POST',{...text,audience:'customer',requestKey:prefix,expectedRecipients:1},true)).status,403);
        for(const audience of ['', 'admin', 'arbitrary'])assert.equal((await request('/admin/push-campaigns/preview','POST',{...text,audience})).status,400);
        for(const invalid of [{title:'',body:'x'},{title:'x',body:''},{title:'x\ny',body:'z'},{title:'x',body:'я'.repeat(1500)},{title:{value:'x'},body:'z'}])assert.equal((await request('/admin/push-campaigns/preview','POST',{...invalid,audience:'customer'})).status,400);
        const preview=await request('/admin/push-campaigns/preview','POST',{...text,audience:'customer'});
        assert.equal(preview.status,200);
        const expected=Number((await db.query("SELECT COUNT(*)::int n FROM app_users WHERE role='customer' AND deleted_at IS NULL")).rows[0].n);
        assert.equal(preview.json.data.recipients,expected);
        assert.equal(Number((await db.query('SELECT COUNT(*)::int n FROM notifications')).rows[0].n),before);
        const body={...text,audience:'customer',requestKey:prefix+'-customer',expectedRecipients:expected};
        const replies=await Promise.all([request('/admin/push-campaigns','POST',body),request('/admin/push-campaigns','POST',body)]);
        for(const reply of replies)assert.ok([200,201].includes(reply.status),JSON.stringify(reply.json));
        const campaign=replies[0].json.data;
        assert.equal(campaign.id,replies[1].json.data.id);assert.equal(campaign.recipient_count,expected);
        const rows=(await db.query("SELECT n.*,u.role FROM notifications n JOIN app_users u ON u.id=n.user_id WHERE n.dedupe_key=$1",['admin-push:'+campaign.id])).rows;
        assert.equal(campaign.is_promotion,false);
        assert.equal((await request('/admin/push-campaigns','POST',{...body,isPromotion:true})).status,409);
        assert.equal(rows.length,expected);assert.ok(rows.every(r=>r.role==='customer'&&r.title_ru===text.title&&r.body_ru===text.body&&r.target_type==='info'));
        assert.ok(rows.some(r=>r.user_id===users[3]));assert.ok(!rows.some(r=>r.user_id===users[2]));
        assert.equal(Number((await db.query('SELECT COUNT(*)::int n FROM notification_deliveries WHERE notification_id=ANY($1::uuid[])',[rows.map(r=>r.id)])).rows[0].n),expected);
        assert.equal((await request('/admin/push-campaigns','POST',{...body,body:'Другой текст'})).status,409);
        const totalBefore=Number((await db.query('SELECT COUNT(*)::int n FROM notifications')).rows[0].n);
        assert.equal((await request('/admin/push-campaigns','POST',{...body,requestKey:prefix+'-stale',expectedRecipients:expected+1})).status,409);
        assert.equal(Number((await db.query('SELECT COUNT(*)::int n FROM notifications')).rows[0].n),totalBefore);
        assert.equal(Number((await db.query('SELECT COUNT(*)::int n FROM admin_push_campaigns WHERE request_key=$1',[prefix+'-stale'])).rows[0].n),0);
        for(const audience of ['cleaner','all']){
          const checked=await request('/admin/push-campaigns/preview','POST',{...text,audience});
          const sent=await request('/admin/push-campaigns','POST',{...text,audience,requestKey:prefix+'-'+audience,expectedRecipients:checked.json.data.recipients,isPromotion:audience==='all'});
          assert.equal(sent.status,201,JSON.stringify(sent.json));
          assert.equal(sent.json.data.is_promotion,audience==='all');
          const queuedPromo=(await db.query(`SELECT d.payload->'promotionSound' AS flag
            FROM notification_deliveries d JOIN notifications n ON n.id=d.notification_id
            WHERE n.dedupe_key=$1 LIMIT 1`,['admin-push:'+sent.json.data.id])).rows[0];
          assert.equal(queuedPromo.flag,audience==='all');
          const targets=(await db.query("SELECT u.role,u.deleted_at FROM notifications n JOIN app_users u ON u.id=n.user_id WHERE n.dedupe_key=$1",['admin-push:'+sent.json.data.id])).rows;
          assert.ok(targets.every(r=>!r.deleted_at));
          if(audience==='cleaner')assert.ok(targets.every(r=>r.role==='cleaner'));
          else assert.ok(targets.some(r=>r.role==='superadmin'));
        }
        await db.query('UPDATE notification_deliveries SET delivered_at=NOW() WHERE notification_id=$1',[rows[0].id]);
        const history=await request('/admin/push-campaigns?limit=100');assert.equal(history.status,200);
        const result=history.json.data.find((r:any)=>r.id===campaign.id);
        assert.equal(result.processed,1);assert.equal(result.pending,expected-1);assert.equal(result.title,text.title);assert.equal(result.body,text.body);
        assert.equal(result.push_accepted,0);
        assert.equal(result.push_unconfirmed,1);
        await db.query('UPDATE notifications SET read_at=NOW() WHERE id=$1',[rows[0].id]);
        await db.query('INSERT INTO notification_push_acceptances(notification_id,user_id) VALUES($1,$2)',[rows[0].id,rows[0].user_id]);
        await db.query('INSERT INTO notification_push_attempts(notification_id,user_id,attempted,failed) VALUES($1,$2,TRUE,TRUE)',[rows[1].id,rows[1].user_id]);
        const personal=(await db.query(`INSERT INTO notifications(user_id,title_ru,body_ru)
          VALUES($1,'Системный пуш','Текст') RETURNING id`,[users[3]])).rows[0];
        const all=await request('/admin/push-campaigns?scope=all&limit=100');
        assert.equal(all.status,200,JSON.stringify(all.json));
        const summary=all.json.data.find((row:any)=>row.id===campaign.id);
        assert.equal(summary.read_count,1);
        assert.equal(summary.unread_count,expected-1);
        assert.equal(summary.push_accepted,1);
        assert.equal(summary.push_sent,2);
        assert.equal(summary.push_failed,1);
        assert.equal(summary.push_unconfirmed,0);
        assert.ok(!all.json.data.some((row:any)=>row.id===rows[0].id));
        assert.ok(!all.json.data.some((row:any)=>row.id===personal.id));
        const inbox=await request('/admin/notifications?limit=100');
        assert.equal(inbox.status,200);
        assert.ok(inbox.json.data.some((row:any)=>row.id===personal.id));
        assert.ok(!inbox.json.data.some((row:any)=>row.id===rows[0].id));
        await db.query('DELETE FROM notifications WHERE id=$1',[personal.id]);
        const {releaseDueCampaign}=await import('../modules/adminPushCampaigns');
        const later={...body,requestKey:prefix+'-later',scheduledAt:new Date(Date.now()+3600000).toISOString()};
        const scheduled=await request('/admin/push-campaigns','POST',later);
        assert.equal(scheduled.status,201,JSON.stringify(scheduled.json));
        const sid=scheduled.json.data.id;
        assert.equal((await request('/admin/push-campaigns','POST',later)).status,200);
        await releaseDueCampaign(db);
        const stored=async()=>Number((await db.query('SELECT COUNT(*) n FROM notifications WHERE dedupe_key=$1',['admin-push:'+sid])).rows[0].n);
        assert.equal(await stored(),0);
        await db.query('UPDATE admin_push_campaigns SET scheduled_at=NOW() WHERE id=$1',[sid]);
        await Promise.all([releaseDueCampaign(db),releaseDueCampaign(db)]);
        assert.equal(await stored(),expected);
        assert.equal(Number((await db.query("SELECT COUNT(*)::int n FROM audit_logs WHERE action='notification.broadcast_created' AND entity_id=$1 AND actor_id=$2",[campaign.id,admin])).rows[0].n),1);
      }finally{
        await db.query("DELETE FROM notifications n USING admin_push_campaigns c WHERE n.dedupe_key='admin-push:'||c.id::text AND c.created_by=$1 AND c.request_key LIKE $2",[admin,prefix+'%']);
        await db.query('DELETE FROM admin_push_campaigns WHERE created_by=$1 AND request_key LIKE $2',[admin,prefix+'%']);
        await db.query('DELETE FROM app_users WHERE id=ANY($1::uuid[])',[users]);
      }
    });
    await t.test('server supplies editable 10am drafts without saving or approving a shift',async()=>{
      const before=Number((await db.query('SELECT COUNT(*)::int n FROM cleaner_work_schedule_requests WHERE cleaner_id=$1',[cleaner])).rows[0].n);
      const data=await readWorkingSchedule(db,cleaner);
      const drafts=data.requests.filter((r:any)=>r.is_default);
      assert.equal(drafts.length,2);
      for(const draft of drafts)for(const day of draft.days){assert.equal(day.startTime,'10:00');assert.equal(day.working,false);}
      assert.equal(Number((await db.query('SELECT COUNT(*)::int n FROM cleaner_work_schedule_requests WHERE cleaner_id=$1',[cleaner])).rows[0].n),before);
    });
    await t.test('calendar transfers and swaps are atomic, respect schedules and preserve team colleagues',async()=>{
      const workers=[randomUUID(),randomUUID(),randomUUID(),randomUUID()],orders=[randomUUID(),randomUUID(),randomUUID()];
      const day='2039-06-15';
      try{
        for(const id of workers){
          await db.query("INSERT INTO app_users(id,phone,role,status,full_name) VALUES($1,$2,'cleaner','approved','Календарь тест')",[id,'calendar-'+id]);
          await db.query("INSERT INTO cleaner_profiles(user_id,verification_status) VALUES($1,'approved')",[id]);
        }
        for(const id of workers.slice(0,3))await approvedFixtureShift(id,day,'10:00','18:00');
        for(const [i,id] of orders.slice(0,2).entries())await db.query("INSERT INTO service_orders(id,customer_id,cleaner_id,scheduled_date,start_time,end_time,estimated_duration_minutes,area,status) VALUES($1,$2,$3,$4,'10:00','11:00',60,100,'assigned')",[id,customer,workers[i],day]);
        const candidates=await request('/admin/calendar/orders/'+orders[0]+'/transfer-candidates?fromCleanerId='+workers[0]);
        assert.equal(candidates.status,200);
        assert.deepEqual(candidates.json.data.map((c:any)=>c.id),[workers[2]]);
        const move={orderId:orders[0],fromCleanerId:workers[0],toCleanerId:workers[2]};
        assert.equal((await request('/admin/calendar/transfer','POST',move,true)).status,403);
        assert.equal((await request('/admin/calendar/transfer','POST',move)).status,200);
        assert.equal((await db.query('SELECT cleaner_id FROM service_orders WHERE id=$1',[orders[0]])).rows[0].cleaner_id,workers[2]);
        assert.equal((await request('/admin/calendar/transfer','POST',move)).status,409);
        const countBefore=(await db.query("SELECT count(*)::int n FROM notifications WHERE target_id=$1",[orders[0]])).rows[0].n;
        const swap=await request('/admin/calendar/swap','POST',{moves:[{orderId:orders[0],fromCleanerId:workers[2],toCleanerId:workers[1]},{orderId:orders[1],fromCleanerId:workers[1],toCleanerId:workers[2]}]});
        assert.equal(swap.status,200,JSON.stringify(swap.json));
        assert.equal((await db.query('SELECT cleaner_id FROM service_orders WHERE id=$1',[orders[0]])).rows[0].cleaner_id,workers[1]);
        assert.equal((await db.query('SELECT cleaner_id FROM service_orders WHERE id=$1',[orders[1]])).rows[0].cleaner_id,workers[2]);
        assert.equal((await db.query("SELECT count(*)::int n FROM notifications WHERE target_id=$1",[orders[0]])).rows[0].n,countBefore+4);
        const denied=await request('/admin/calendar/transfer','POST',{orderId:orders[0],fromCleanerId:workers[1],toCleanerId:workers[3]});
        assert.equal(denied.status,409);
        assert.equal((await db.query('SELECT cleaner_id FROM service_orders WHERE id=$1',[orders[0]])).rows[0].cleaner_id,workers[1]);
        // A third appointment makes the final swap exceed daily capacity; neither side may move.
        await db.query("INSERT INTO service_orders(id,customer_id,cleaner_id,scheduled_date,start_time,end_time,estimated_duration_minutes,area,status) VALUES($1,$2,$3,$4,'15:00','16:00',60,150,'assigned')",[orders[2],customer,workers[1],day]);
        await db.query('UPDATE service_orders SET area=80 WHERE id=$1',[orders[0]]);
        const failed=await request('/admin/calendar/swap','POST',{moves:[{orderId:orders[0],fromCleanerId:workers[1],toCleanerId:workers[2]},{orderId:orders[1],fromCleanerId:workers[2],toCleanerId:workers[1]}]});
        assert.equal(failed.status,409);
        assert.equal((await db.query('SELECT cleaner_id FROM service_orders WHERE id=$1',[orders[0]])).rows[0].cleaner_id,workers[1]);
        assert.equal((await db.query('SELECT cleaner_id FROM service_orders WHERE id=$1',[orders[1]])).rows[0].cleaner_id,workers[2]);
        const exceptional=await request('/admin/calendar/swap','POST',{override:true,reason:'Согласовано с обеими уборщицами',moves:[{orderId:orders[0],fromCleanerId:workers[1],toCleanerId:workers[2]},{orderId:orders[1],fromCleanerId:workers[2],toCleanerId:workers[1]}]});
        assert.equal(exceptional.status,200,JSON.stringify(exceptional.json));
        const restored=await request('/admin/calendar/swap','POST',{moves:[{orderId:orders[0],fromCleanerId:workers[2],toCleanerId:workers[1]},{orderId:orders[1],fromCleanerId:workers[1],toCleanerId:workers[2]}]});
        assert.equal(restored.status,200,JSON.stringify(restored.json));
        await db.query('DELETE FROM service_orders WHERE id=$1',[orders[2]]);
        await db.query("UPDATE service_orders SET area=400,required_cleaners=2,status='assigned' WHERE id=$1",[orders[0]]);
        await db.query("INSERT INTO order_team_members(order_id,cleaner_id,slot_number,allocated_area,status) VALUES($1,$2,0,200,'accepted'),($1,$3,1,200,'accepted')",[orders[0],workers[1],workers[0]]);
        await db.query('DELETE FROM service_orders WHERE id=$1',[orders[1]]);
        const team=await request('/admin/calendar/transfer','POST',{orderId:orders[0],fromCleanerId:workers[1],toCleanerId:workers[2]});
        assert.equal(team.status,200,JSON.stringify(team.json));
        const members=(await db.query('SELECT cleaner_id FROM order_team_members WHERE order_id=$1 ORDER BY slot_number',[orders[0]])).rows;
        assert.deepEqual(members.map(m=>m.cleaner_id),[workers[2],workers[0]]);
        assert.equal((await db.query('SELECT required_cleaners FROM service_orders WHERE id=$1',[orders[0]])).rows[0].required_cleaners,2);
      }finally{
        await db.query('DELETE FROM service_orders WHERE id=ANY($1::uuid[])',[orders]);
        await db.query('DELETE FROM app_users WHERE id=ANY($1::uuid[])',[workers]);
      }
    });
    await t.test('renovation seed copies the single rate once and preserves renamed administrator tariffs',async()=>{
      await db.transaction(async tx=>{
        await tx.query('CREATE TEMP TABLE catalog_packages (LIKE public.catalog_packages INCLUDING ALL) ON COMMIT DROP');
        await tx.query(`INSERT INTO catalog_packages(name_ru,cleaning_count,months,base_price,price_per_m2,features) VALUES('Разовый пакет',1,1,0,95,'{"items":["Пол"]}')`);
        const migration=readFileSync('sql/schema.sql','utf8').split('-- One new, administrator-editable tariff.')[1];
        assert.ok(migration);
        const sql='-- One new, administrator-editable tariff.'+migration;
        await tx.query(sql);
        const special=(await tx.query("SELECT * FROM catalog_packages WHERE features->>'systemKey'='post_renovation'")).rows[0];
        assert.equal(Number(special.price_per_m2),95);assert.deepEqual(special.features.items,['Пол']);
        assert.equal(special.features.requiresConsent,true);
        await tx.query(`UPDATE catalog_packages SET name_ru='Новое название',price_per_m2=777,features=features||'{"importantInfo":"Настройки администратора"}'::jsonb WHERE id=$1`,[special.id]);
        await tx.query(sql);
        const rows=(await tx.query('SELECT * FROM catalog_packages')).rows;
        assert.equal(rows.length,2);
        const saved=rows.find((r:any)=>r.id===special.id)!;
        assert.equal(saved.name_ru,'Новое название');assert.equal(Number(saved.price_per_m2),777);
        assert.equal(saved.features.importantInfo,'Настройки администратора');
        assert.equal(rows.some((r:any)=>r.name_ru.includes('Генеральная')),false);
      });
    });
    await t.test('admin rejects unpaid payments with a valid enum status, idempotent audit and protected settled payments',async()=>{
      const ids:string[]=[];
      try{
        for(const status of ['draft','pending','invoice_requested','paid','refunded','cancelled']){
          const id=randomUUID();ids.push(id);
          await db.query('INSERT INTO payments(id,customer_id,provider,status,amount) VALUES($1,$2,\'manual\',$3,100)',[id,customer,status]);
          const denied=await request('/payments/'+id+'/reject','POST',{},true);
          assert.equal(denied.status,403);
          const first=await request('/payments/'+id+'/reject','POST',{note:'Проверка отклонения'});
          if(['paid','refunded','cancelled'].includes(status)){
            assert.equal(first.status,409);assert.equal(first.json.code,'payment_already_processed');
            assert.equal((await db.query('SELECT status FROM payments WHERE id=$1',[id])).rows[0].status,status);
          }else{
            assert.equal(first.status,200,JSON.stringify(first.json));assert.equal(first.json.data.status,'cancelled');
            const history=await request('/admin/payment-history?tab=cancelled&search='+id);
            assert.equal(history.status,200);assert.equal(history.json.data.items.length,1);
            assert.equal(history.json.data.items[0].status,'cancelled');assert.equal(history.json.data.counts.waiting,0);
            assert.equal(first.json.data.payload.note,'Проверка отклонения');
            const retry=await request('/payments/'+id+'/reject','POST',{});
            assert.equal(retry.status,200);assert.equal(retry.json.data.status,'cancelled');
            assert.equal((await db.query("SELECT COUNT(*)::int n FROM audit_logs WHERE entity_id=$1 AND action='payment.rejected'",[id])).rows[0].n,1);
          }
        }
        assert.equal((await request('/payments/'+randomUUID()+'/reject','POST',{})).status,404);
        const id=randomUUID();ids.push(id);const fail='reject_fail_'+id.replaceAll('-','');
        await db.query("INSERT INTO payments(id,customer_id,provider,status,amount) VALUES($1,$2,'manual','pending',100)",[id,customer]);
        await db.query(`CREATE FUNCTION ${fail}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.entity_id='${id}' AND NEW.action='payment.rejected' THEN RAISE EXCEPTION 'reject audit unavailable'; END IF; RETURN NEW; END $$`);
        await db.query(`CREATE TRIGGER ${fail} BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION ${fail}()`);
        try{
          assert.equal((await request('/payments/'+id+'/reject','POST',{})).status,500);
          assert.equal((await db.query('SELECT status FROM payments WHERE id=$1',[id])).rows[0].status,'pending');
        }finally{await db.query(`DROP TRIGGER IF EXISTS ${fail} ON audit_logs`);await db.query(`DROP FUNCTION IF EXISTS ${fail}()`);}
      }finally{
        await db.query('DELETE FROM audit_logs WHERE entity_id=ANY($1::text[])',[ids]);
        await db.query('DELETE FROM payments WHERE id=ANY($1::uuid[])',[ids]);
      }
    });
    await t.test('special tariff is configurable and purchase requires consent to the current terms',async()=>{
      let pkg='';const address=randomUUID();
      const features={isSpecial:true,requiresConsent:true,importantInfo:'Работы после ремонта. Условия тестового тарифа.',items:['Пол','Пыль'],sortOrder:6,pricingType:'per_m2'};
      try {
        const saved=await request('/admin/catalog/packages','POST',{nameRu:'Renovation fixture '+randomUUID(),cleaningCount:1,months:1,basePrice:0,pricePerM2:95,features});
        assert.equal(saved.status,201,JSON.stringify(saved.json));pkg=saved.json.data.id;
        await db.query("INSERT INTO customer_addresses(id,user_id,city,street,house,apartment,area,verified_area) VALUES($1,$2,'Астана','Тест','1','103',67.5,67.5)",[address,customer]);
        // An older admin app must not erase unknown consent fields while editing price.
        const legacyEdit=await request('/admin/catalog/packages/'+pkg,'PATCH',{pricePerM2:95,features:{items:['Пол','Пыль'],sortOrder:6}});
        assert.equal(legacyEdit.status,200);assert.equal(legacyEdit.json.data.features.requiresConsent,true);
        assert.equal(legacyEdit.json.data.features.importantInfo,features.importantInfo);
        const listing=await request('/catalog/packages');
        const item=listing.json.data.find((p:any)=>p.id===pkg);
        assert.equal(item.features.importantInfo,features.importantInfo);
        assert.equal(item.consentVersion,packageConsentVersion(item));
        const input={packageId:pkg,addressId:address,provider:'manual'};
        const denied=await request('/packages/purchase','POST',input,true);
        assert.equal(denied.status,409);assert.equal(denied.json.code,'package_terms_required');
        assert.equal((await db.query('SELECT COUNT(*)::int n FROM customer_packages WHERE package_id=$1',[pkg])).rows[0].n,0);
        const quote=await request('/packages/quote','POST',{packageId:pkg,area:67.5},true);
        assert.equal(quote.json.data.monthlyPrice,6413);
        const bought=await request('/packages/purchase','POST',{...input,acceptedTermsVersion:item.consentVersion},true);
        assert.equal(bought.status,200,JSON.stringify(bought.json));
        assert.equal(Number(bought.json.data.payment.amount),6413);
        const config=bought.json.data.customerPackage.purchase_config;
        assert.equal(config.termsAcceptance.version,item.consentVersion);
        assert.equal(config.termsAcceptance.importantInfo,features.importantInfo);
        assert.equal(config.cleaningCount,1);
        const updated=await request('/admin/catalog/packages/'+pkg,'PATCH',{basePrice:15000,pricePerM2:0,features:{...features,importantInfo:'Новые условия',pricingType:'fixed'}});
        assert.equal(updated.status,200,JSON.stringify(updated.json));
        const old=await request('/packages/purchase','POST',{...input,acceptedTermsVersion:item.consentVersion},true);
        assert.equal(old.status,409);assert.equal(old.json.code,'package_terms_required');
        const fresh=(await request('/catalog/packages')).json.data.find((p:any)=>p.id===pkg);
        assert.notEqual(fresh.consentVersion,item.consentVersion);
        const second=await request('/packages/purchase','POST',{...input,acceptedTermsVersion:fresh.consentVersion},true);
        assert.equal(second.status,200,JSON.stringify(second.json));assert.equal(Number(second.json.data.payment.amount),15000);
        const original=(await db.query('SELECT purchase_config FROM customer_packages WHERE id=$1',[bought.json.data.customerPackage.id])).rows[0].purchase_config;
        assert.equal(original.termsAcceptance.importantInfo,features.importantInfo);
        for(const patch of [{pricePerM2:-1},{cleaningCount:2},{features:{...features,importantInfo:''}}]) {
          assert.equal((await request('/admin/catalog/packages/'+pkg,'PATCH',patch)).status,400);
        }
        assert.equal((await request('/admin/catalog/packages/'+pkg,'PATCH',{active:false})).status,200);
        assert.equal((await request('/catalog/packages')).json.data.some((p:any)=>p.id===pkg),false);
      }finally {
        const ids=(await db.query('SELECT id FROM payments WHERE customer_package_id IN (SELECT id FROM customer_packages WHERE package_id=$1)',[pkg||null])).rows.map((r:any)=>r.id);
        if(ids.length){
          await db.query('DELETE FROM notification_deliveries WHERE notification_id IN (SELECT id FROM notifications WHERE target_id=ANY($1::text[]))',[ids]);
          await db.query('DELETE FROM notifications WHERE target_id=ANY($1::text[])',[ids]);
          await db.query('DELETE FROM payments WHERE id=ANY($1::uuid[])',[ids]);
        }
        await db.query('DELETE FROM customer_packages WHERE package_id=$1',[pkg||null]);
        await db.query('DELETE FROM customer_addresses WHERE id=$1',[address]);
        if(pkg)await db.query('DELETE FROM catalog_packages WHERE id=$1',[pkg]);
      }
    });
    await t.test('today cannot be booked or selected; tomorrow and current-order extras stay available',async()=>{
      const pkg=randomUUID(),purchase=randomUUID(),active=randomUUID(),addon=randomUUID();
      const key='tomorrow-'+randomUUID();
      const today=new Date(Date.now()+5*3600000).toISOString().slice(0,10);
      const tomorrow=new Date(Date.now()+29*3600000).toISOString().slice(0,10);
      try {
        await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,base_price) VALUES($1,'Tomorrow fixture',4,100)",[pkg]);
        await db.query("INSERT INTO customer_packages(id,customer_id,package_id,total_cleanings,available_cleanings,status) VALUES($1,$2,$3,4,4,'active')",[purchase,customer,pkg]);
        const slots=await request('/scheduling/available-slots?date='+today,'GET',undefined,true);
        assert.equal(slots.status,200);assert.deepEqual(slots.json.data,[]);
        const blocked=await request('/orders','POST',{customerPackageId:purchase,date:today,startTime:'18:00',idempotencyKey:'blocked-'+key},true);
        assert.equal(blocked.status,400);assert.equal(blocked.json.code,'booking_from_tomorrow');
        assert.equal((await db.query('SELECT available_cleanings FROM customer_packages WHERE id=$1',[purchase])).rows[0].available_cleanings,4);
        const booked=await request('/orders','POST',{customerPackageId:purchase,date:tomorrow,startTime:'18:00',idempotencyKey:key},true);
        assert.equal(booked.status,201,JSON.stringify(booked.json));
        const id=booked.json.data.order.id;
        const moved=await request('/orders/'+id+'/reschedule','POST',{date:today,startTime:'18:00'},true);
        assert.equal(moved.status,400);assert.equal(moved.json.code,'booking_from_tomorrow');
        assert.equal((await db.query('SELECT scheduled_date::text AS service_day FROM service_orders WHERE id=$1',[id])).rows[0].service_day,tomorrow);
        await db.query("INSERT INTO service_orders(id,customer_id,customer_package_id,scheduled_date,start_time,end_time,estimated_duration_minutes,status) VALUES($1,$2,$3,$4,'08:00','10:00',120,'in_progress')",[active,customer,purchase,today]);
        await db.query("INSERT INTO catalog_addons(id,title_ru,price,duration_minutes) VALUES($1,'Today extras fixture',0,10)",[addon]);
        const extras=await request('/orders/'+active+'/addons','POST',{addonsDetailed:[{id:addon,quantity:1}]},true);
        assert.equal(extras.status,200,JSON.stringify(extras.json));
        assert.equal((await db.query('SELECT COUNT(*)::int n FROM order_addons WHERE order_id=$1',[active])).rows[0].n,1);
      }finally {
        await db.query('DELETE FROM notifications WHERE target_id IN (SELECT id::text FROM service_orders WHERE customer_package_id=$1)',[purchase]);
        await db.query('DELETE FROM api_idempotency WHERE user_id=$1 AND key=ANY($2::text[])',[customer,[key,'blocked-'+key]]);
        await db.query('DELETE FROM service_orders WHERE customer_package_id=$1',[purchase]);
        await db.query('DELETE FROM customer_packages WHERE id=$1',[purchase]);
        await db.query('DELETE FROM catalog_packages WHERE id=$1',[pkg]);
        await db.query('DELETE FROM catalog_addons WHERE id=$1',[addon]);
      }
    });
    await t.test('addon editor persists every field and independent false options on reopen',async()=>{
      const title='persist-'+randomUUID();let id='';
      try {
        const saved=await request('/admin/catalog/addons','POST',{titleRu:title,pricingType:'per_m2',price:25.75,durationMinutes:15,supportsQuantity:true,paidSeparately:true,active:true,sortOrder:8,features:['Пол','Пыль'],descriptionRu:'Кратко',hintRu:'Подсказка',fullDescriptionRu:'Подробно'});
        assert.equal(saved.status,201,JSON.stringify(saved.json));id=saved.json.data.id;
        const updated=await request('/admin/catalog/addons/'+id,'PATCH',{titleRu:title+' edited',price:0,durationMinutes:0,supportsQuantity:false,paidSeparately:false,active:false,sortOrder:0,features:[],descriptionRu:'',hintRu:'',fullDescriptionRu:''});
        assert.equal(updated.status,200,JSON.stringify(updated.json));
        const row=(await request('/admin/addons?limit=200')).json.data.find((r:any)=>r.id===id);
        assert.equal(row.supports_quantity,false);assert.equal(row.paid_separately,false);assert.equal(row.active,false);assert.equal(row.pricing_type,'per_m2');
        assert.equal(Number(row.price),0);assert.equal(row.duration_minutes,0);assert.equal(row.sort_order,0);assert.deepEqual(row.features,[]);
        for(const key of ['description_ru','hint_ru','full_description_ru'])assert.equal(row[key],'');
        await request('/admin/catalog/addons/'+id,'PATCH',{price:12.5});
        const kept=(await db.query('SELECT * FROM catalog_addons WHERE id=$1',[id])).rows[0];assert.equal(kept.supports_quantity,false);assert.equal(kept.pricing_type,'per_m2');assert.equal(Number(kept.price),12.5);
        assert.equal((await request('/admin/catalog/addons/'+id,'PATCH',{supportsQuantity:'false'})).status,400);
        assert.equal((await request('/admin/catalog/addons/'+id,'PATCH',{features:'invalid'})).status,400);
        const enabled=await request('/admin/catalog/addons/'+id,'PATCH',{supportsQuantity:true,features:['Включено']});assert.equal(enabled.json.data.supports_quantity,true);assert.deepEqual(enabled.json.data.features,['Включено']);
      } finally {if(id)await db.query('DELETE FROM catalog_addons WHERE id=$1',[id]);}
    });
    await t.test('paid package listing keeps old and newly purchased wallets and credits separate',async()=>{
      const pkg=randomUUID(),old=randomUUID(),fresh=randomUUID(),address=randomUUID();
      try{
        await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,base_price) VALUES($1,'Balance fixture',4,100)",[pkg]);
        await db.query("INSERT INTO customer_addresses(id,user_id,city,street,house,area) VALUES($1,$2,'Астана','Тестовая','10',67)",[address,customer]);
        await db.query("INSERT INTO customer_packages(id,customer_id,package_id,address_id,total_cleanings,available_cleanings,status) VALUES($1,$3,$4,$5,24,20,'active'),($2,$3,$4,$5,4,4,'active')",[old,fresh,customer,pkg,address]);
        const result=await request('/packages/my','GET',undefined,true);
        assert.equal(result.status,200);
        const wallets=result.json.data.filter((row:any)=>[old,fresh].includes(row.id));
        assert.equal(wallets.length,2);assert.equal(wallets.reduce((sum:number,row:any)=>sum+Number(row.available_cleanings),0),24);
        assert.ok(wallets.every((row:any)=>row.street==='Тестовая'&&Number(row.address_area)===67));
        assert.equal(Number(wallets.find((row:any)=>row.id===old).available_cleanings),20);
      }finally{
        await db.query('DELETE FROM customer_packages WHERE id=ANY($1::uuid[])',[[old,fresh]]);
        await db.query('DELETE FROM catalog_packages WHERE id=$1',[pkg]);
        await db.query('DELETE FROM customer_addresses WHERE id=$1',[address]);
      }
    });
    await t.test('quarterly calendar still allows booking after four completed visits in the first month',async()=>{
      const pkg=randomUUID(),purchase=randomUUID();
      const visits:string[]=[];
      const requestKeys=Array.from({length:9},()=>randomUUID());
      try{
        await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,months,base_price) VALUES($1,'Quarterly calendar fixture',4,3,100)",[pkg]);
        await db.query(`INSERT INTO customer_packages(id,customer_id,package_id,total_cleanings,available_cleanings,months,status,period_start,period_end)
          VALUES($1,$2,$3,12,12,3,'active',NOW()-INTERVAL '14 days',NOW()-INTERVAL '14 days'+INTERVAL '3 months')`,[purchase,customer,pkg]);
        await db.query("INSERT INTO payments(customer_id,customer_package_id,provider,status,amount,paid_at) VALUES($1,$2,'manual','paid',1200,NOW()-INTERVAL '14 days')",[customer,purchase]);
        const usage=await refreshPackageUsage(db,purchase);
        await db.query(`INSERT INTO service_orders(customer_id,customer_package_id,usage_period_id,scheduled_date,start_time,end_time,estimated_duration_minutes,status)
          SELECT $1,$2,$3,(NOW() AT TIME ZONE 'Asia/Almaty')::date-offset_days,'10:00','12:00',120,'completed'
          FROM generate_series(1,4) AS offset_days`,[customer,purchase,usage.periods[0].id]);
        await db.query('UPDATE customer_packages SET available_cleanings=8 WHERE id=$1',[purchase]);
        const authHeader='Bearer '+signAccessToken({id:customer,role:'customer',phone:'fixture'});
        for(const [suffix,viewMonths] of [['',1],['?balance=full',3]] as const){
          const legacy=await fetch(base+'/packages/my'+suffix,{headers:{Authorization:authHeader,'User-Agent':'Dart/3.12 (dart:io)'}});
          assert.equal(legacy.status,200);
          const row=((await legacy.json()) as any).data.find((item:any)=>item.id===purchase);
          assert.equal(row.months,viewMonths);
          assert.equal(row.billing_months,3);
          assert.equal(row.total_cleanings,12);
          assert.equal(row.available_cleanings,8);
          assert.equal(row.completed_visits,4);
          assert.equal(row.scheduled_visits,0);
          if(!suffix){
            // The installed legacy calendar divides the total by months and
            // subtracts total minus available as its selected-visit count.
            const legacyRemaining=Math.ceil(row.total_cleanings/row.months)-(row.total_cleanings-row.available_cleanings);
            assert.equal(legacyRemaining,8);
          }
        }
        for(const [index,key] of requestKeys.entries()){
          const date=new Date(Date.now()+((index+2)*24+5)*3600000).toISOString().slice(0,10);
          const booked=await request('/orders','POST',{customerPackageId:purchase,date,startTime:'10:00',idempotencyKey:key},true);
          if(booked.status===201)visits.push(booked.json.data.order.id);
          if(index<8)assert.equal(booked.status,201,JSON.stringify(booked.json));
          else{
            assert.equal(booked.status,400,JSON.stringify(booked.json));
            assert.ok(['package_cleanings_used','no_cleanings_left'].includes(booked.json.code));
          }
        }
        const stored=(await db.query('SELECT months,available_cleanings FROM customer_packages WHERE id=$1',[purchase])).rows[0];
        assert.equal(stored.months,3);
        assert.equal(stored.available_cleanings,0);
      }finally{
        await db.query('DELETE FROM notification_deliveries WHERE notification_id IN (SELECT id FROM notifications WHERE target_id=ANY($1::text[]))',[visits]);
        await db.query('DELETE FROM notifications WHERE target_id=ANY($1::text[])',[visits]);
        await db.query('DELETE FROM order_offers WHERE order_id=ANY($1::uuid[])',[visits]);
        await db.query('DELETE FROM service_orders WHERE customer_package_id=$1',[purchase]);
        await db.query('DELETE FROM api_idempotency WHERE user_id=$1 AND key=ANY($2::text[])',[customer,requestKeys]);
        await db.query('DELETE FROM payments WHERE customer_package_id=$1',[purchase]);
        await db.query('DELETE FROM customer_packages WHERE id=$1',[purchase]);
        await db.query('DELETE FROM catalog_packages WHERE id=$1',[pkg]);
      }
    });
    await t.test('finance totals and drill-downs share the Astana reporting period',async()=>{
      const customerId=randomUUID(),pkg=randomUUID(),wallet=randomUUID(),addon=randomUUID(),order=randomUUID();
      const cash=randomUUID(),bonus=randomUUID(),refund=randomUUID(),pending=randomUUID();
      const period='?from=2026-09-10&to=2026-09-10';
      try {
        await db.query("INSERT INTO app_users(id,phone,role,full_name,created_at) VALUES($1,$2,'customer','Finance fixture','2026-09-09 19:00Z')",[customerId,'finance-'+customerId]);
        await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,base_price) VALUES($1,'Finance package',4,900)",[pkg]);
        await db.query("INSERT INTO customer_packages(id,customer_id,package_id,total_cleanings,available_cleanings,status) VALUES($1,$2,$3,4,4,'active')",[wallet,customerId,pkg]);
        await db.query("INSERT INTO catalog_addons(id,title_ru,price,duration_minutes) VALUES($1,'Finance extras',80,1)",[addon]);
        await db.query("INSERT INTO service_orders(id,customer_id,customer_package_id,addon_amount,status) VALUES($1,$2,$3,160,'completed')",[order,customerId,wallet]);
        await db.query(`INSERT INTO payments(id,customer_id,customer_package_id,order_id,provider,status,amount,bonus_amount,payload,paid_at,updated_at)
          VALUES ($1,$5,$6,NULL,'kaspi','paid',900,100,$8,'2026-09-09 19:00Z','2026-09-09 19:00Z'),
          ($2,$5,NULL,$7,'bonus','paid',0,160,'{}','2026-09-10 18:00Z','2026-09-10 18:00Z'),
          ($3,$5,NULL,$7,'bcc','refunded',100,0,'{"refundAmount":35,"kind":"addon_request_payment"}','2026-09-09 18:59Z','2026-09-10 19:00Z'),
          ($4,$5,NULL,$7,'kaspi','invoice_requested',70,0,'{}',NULL,'2026-09-10 18:00Z')`,[
          cash,bonus,refund,pending,customerId,wallet,order,
          {kind:'package_purchase',quote:{subtotal:1000,packageDiscountAmount:0,addons:[{title:'Bundle extra',quantity:1,total:200}]}},
        ]);
        await db.query("INSERT INTO payment_events(payment_id,provider,event_type,status,created_at) VALUES($1,'bcc','refund_requested','refunded','2026-09-10 18:59Z')",[refund]);
        await db.query(`INSERT INTO order_addons(order_id,addon_id,quantity,price,payment_status,settled_payment_id,created_at)
          VALUES($1,$2,2,80,'paid',$3,'2026-09-10 17:00Z'),
          ($1,$2,4,80,'cancelled',NULL,'2026-09-10 17:00Z')`,[order,addon,bonus]);
        const result=await request('/admin/finance'+period);
        assert.equal(result.status,200,JSON.stringify(result.json));
        const data=result.json.data;
        for (const [key,value] of Object.entries({net:865,gross:900,package_cash:720,addon_cash:180,packages:1,addons:2,bonus_addons:2,bonus_spent:180,new_customers:1,refunds:35})) {
          assert.equal(Number(data.metrics[key]),value,key);
          const details=await request('/admin/finance'+period+'&metric='+key);
          assert.equal(details.status,200,JSON.stringify(details.json));
          assert.equal(details.json.data.items.reduce((sum:number,row:any)=>sum+Number(row.value),0),value,key);
        }
        assert.deepEqual(data.series,[{day:'2026-09-10',value:900,through:'2026-09-10'}]);
        const day=await request('/admin/finance'+period+'&metric=gross&day=2026-09-10&through=2026-09-10');
        assert.equal(day.status,200,JSON.stringify(day.json));
        assert.deepEqual(day.json.data.items.map((item:any)=>item.id),[cash]);
        assert.equal((await request('/admin/finance'+period,'GET',undefined,true)).status,403);
        assert.equal((await request('/admin/finance?from=2026-02-30')).status,400);
        assert.equal((await request('/admin/finance?from=2026-09-11&to=2026-09-10')).status,400);
        assert.equal((await request('/admin/finance?metric=not_a_metric')).status,400);
      } finally {
        await db.query('DELETE FROM payment_events WHERE payment_id=$1',[refund]);
        await db.query('DELETE FROM order_addons WHERE order_id=$1',[order]);
        await db.query('DELETE FROM payments WHERE id=ANY($1::uuid[])',[[cash,bonus,refund,pending]]);
        await db.query('DELETE FROM service_orders WHERE id=$1',[order]);
        await db.query('DELETE FROM customer_packages WHERE id=$1',[wallet]);
        await db.query('DELETE FROM catalog_addons WHERE id=$1',[addon]);
        await db.query('DELETE FROM catalog_packages WHERE id=$1',[pkg]);
        await db.query('DELETE FROM app_users WHERE id=$1',[customerId]);
      }
    });
    await t.test('customer info receives the configured tier descriptions and thresholds',async()=>{
      const response=await request('/me','GET',undefined,true);
      assert.equal(response.status,200);
      const rules=response.json.data.customer_tier_rules;
      assert.ok(Array.isArray(rules)&&rules.length>=4);
      assert.ok(rules.every((r:any)=>r.labelRu&&Number.isFinite(r.minMonthlySpent)&&Number.isFinite(r.discountPercent)));
      assert.ok(rules.some((r:any)=>r.minMonthlySpent===100000));
    });
    await t.test('duration migration updates future cleaning and preserves history and addon minutes',async()=>{
      const rollback=new Error('rollback duration fixture');
      const id=randomUUID(),large=randomUUID(),done=randomUUID(),started=randomUUID(),addon=randomUUID();
      await assert.rejects(()=>db.transaction(async tx=>{
        await tx.query("DELETE FROM app_settings WHERE key='futureCleaningDurationRecalculatedV1'");
        await tx.query("INSERT INTO service_orders(id,customer_id,scheduled_date,start_time,end_time,estimated_duration_minutes,area,status) VALUES($1,$5,CURRENT_DATE+2,'10:00','13:50',230,67,'assigned'),($2,$5,CURRENT_DATE+2,'10:00','16:24',384,220,'waiting_cleaner'),($3,$5,CURRENT_DATE+2,'10:00','13:20',200,67,'completed'),($4,$5,CURRENT_DATE+2,'10:00','13:20',200,67,'in_progress')",[id,large,done,started,customer]);
        await tx.query("INSERT INTO catalog_addons(id,title_ru,price,duration_minutes) VALUES($1,'Duration fixture',100,15)",[addon]);
        await tx.query("INSERT INTO order_addons(order_id,addon_id,quantity,duration_minutes,payment_status) VALUES($1,$2,2,30,'paid')",[id,addon]);
        const schema=readFileSync('sql/schema.sql','utf8');
        const migration=schema.slice(schema.indexOf('-- Recalculate future, unstarted appointments once'));
        await tx.query(migration);
        const row=(await tx.query('SELECT * FROM service_orders WHERE id=$1',[id])).rows[0];
        assert.equal(row.estimated_duration_minutes,137);assert.equal(row.start_time,'10:00:00');assert.equal(row.end_time,'12:17:00');
        assert.equal((await tx.query('SELECT estimated_duration_minutes FROM service_orders WHERE id=$1',[large])).rows[0].estimated_duration_minutes,352);
        for(const unchanged of [done,started])assert.equal((await tx.query('SELECT estimated_duration_minutes FROM service_orders WHERE id=$1',[unchanged])).rows[0].estimated_duration_minutes,200);
        await tx.query(migration);
        assert.equal((await tx.query("SELECT COUNT(*)::int AS n FROM audit_logs WHERE entity_id=$1 AND action='cleaning.duration_recalculated'",[id])).rows[0].n,1);
        throw rollback;
      }),error=>error===rollback);
    });
    await t.test('visit correction removes repeated prepaid minutes and permits overnight finishes',async()=>{
      const rollback=new Error('rollback visit correction');
      const corrected=randomUUID(),night=randomUUID();
      await assert.rejects(()=>db.transaction(async tx=>{
        await tx.query("DELETE FROM app_settings WHERE key='futureCleaningDurationRecalculatedV2'");
        await tx.query("INSERT INTO service_orders(id,customer_id,scheduled_date,start_time,end_time,estimated_duration_minutes,area,status) VALUES($1,$3,CURRENT_DATE+2,'18:00','21:42',222,88.7,'assigned'),($2,$3,CURRENT_DATE+3,'18:00','21:00',180,250,'waiting_cleaner')",[corrected,night,customer]);
        const schema=readFileSync('sql/schema.sql','utf8');
        const migration=schema.slice(schema.indexOf('-- Correct future estimates to the services actually attached'));
        await tx.query(migration);
        const rows=(await tx.query('SELECT id,estimated_duration_minutes,end_time FROM service_orders WHERE id=ANY($1::uuid[])',[[corrected,night]])).rows;
        assert.equal(rows.find((r:any)=>r.id===corrected).estimated_duration_minutes,142);
        assert.equal(rows.find((r:any)=>r.id===corrected).end_time,'20:22:00');
        assert.equal(rows.find((r:any)=>r.id===night).estimated_duration_minutes,400);
        assert.equal(rows.find((r:any)=>r.id===night).end_time,'00:40:00');
        await tx.query(migration);
        assert.equal((await tx.query("SELECT COUNT(*)::int AS n FROM audit_logs WHERE entity_id=$1 AND action='cleaning.duration_recalculated'",[corrected])).rows[0].n,1);
        throw rollback;
      }),error=>error===rollback);
    });
    await t.test('work schedule approval gates offers by start time and suspends revised weeks',async()=>{
      const worker=randomUUID(),order=randomUUID();
      const service=new SchedulingService(db),week=workingScheduleWeeks().nextWeekStart;
      const date=workWeekDates(week)[3];
      const days=workWeekDates(week).map(date=>({date,working:true,startTime:'12:00',endTime:'20:00'}));
      async function send(path:string,body?:object){
        const response=await fetch(base+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+signAccessToken({id:worker,role:'cleaner',phone:'work-test'}),'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
        return {status:response.status,json:await response.json() as any};
      }
      try{
        await db.query("INSERT INTO app_users(id,phone,role,status) VALUES($1,$2,'cleaner','approved')",[worker,'work-'+worker]);
        await db.query("INSERT INTO cleaner_profiles(user_id,verification_status) VALUES($1,'approved')",[worker]);
        await db.query("INSERT INTO service_orders(id,customer_id,scheduled_date,start_time,end_time,status) VALUES($1,$2,$3,'13:00','21:00','waiting_cleaner')",[order,customer,date]);
        assert.equal(await service.offerNextCleaner(order),null);
        assert.equal((await send('/cleaner/work-schedule',{weekStart:'2030-01-01',days})).status,400);
        const submitted=await send('/cleaner/work-schedule',{weekStart:week,days,clientRequestId:'work-1'});
        assert.equal(submitted.status,201);const id=submitted.json.data.id;
        assert.equal((await send('/cleaner/work-schedule',{weekStart:week,days,clientRequestId:'work-1'})).json.data.id,id);
        const duplicates=await Promise.all(['work-other-1','work-other-2'].map(clientRequestId=>send('/cleaner/work-schedule',{weekStart:week,days:[...days].reverse(),clientRequestId})));
        assert.ok(duplicates.every(result=>result.json.data.id===id));
        assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM cleaner_work_schedule_requests WHERE cleaner_id=$1',[worker])).rows[0].n,1);
        assert.equal((await db.query("SELECT COUNT(*)::int AS n FROM notifications WHERE target_type='work_schedule' AND target_id=$1",[id])).rows[0].n,2);
        assert.equal(await service.offerNextCleaner(order),null);
        assert.equal((await send('/admin/work-schedules/'+id+'/review',{decision:'approved'})).status,403);
        assert.equal((await request('/admin/work-schedules/'+id+'/review','POST',{decision:'approved'})).status,200);
        const own=await send('/cleaner/work-schedule');assert.equal(own.status,200);assert.equal(own.json.data.approved.length,7);
        assert.ok((await request('/admin/notifications')).json.data.some((n:any)=>n.target_type==='work_schedule'&&n.target_id===id));
        const approvedReplay=await send('/cleaner/work-schedule',{weekStart:week,days,clientRequestId:'work-approved-retry'});
        assert.equal(approvedReplay.json.data.id,id);assert.equal(approvedReplay.json.data.status,'approved');
        const offer=await service.offerNextCleaner(order) as any;assert.equal(offer.cleaner_id,worker);
        assert.equal((await service.availableCleaners(date,'11:00','12:00',undefined,db,true)).some((c:any)=>c.id===worker),false);
        assert.equal((await service.availableCleaners(date,'20:01','21:00',undefined,db,true)).some((c:any)=>c.id===worker),false);
        assert.equal((await service.availableCleaners(date,'18:00','21:00',undefined,db,true)).some((c:any)=>c.id===worker),true);
        const revision=await send('/cleaner/work-schedule',{weekStart:week,days:days.map(day=>({...day,startTime:'13:00'})),clientRequestId:'work-2'});
        assert.deepEqual(await service.cleanerOffers(worker),[]);
        await assert.rejects(()=>service.acceptOffer(order,worker),(error:any)=>error.code==='cleaner_capacity_exceeded');
        assert.equal((await request('/admin/work-schedules/'+id+'/review','POST',{decision:'approved'})).status,409);
        await request('/admin/work-schedules/'+revision.json.data.id+'/review','POST',{decision:'approved'});
        const renewed=await service.offerNextCleaner(order) as any;await service.acceptOfferById(renewed.id,worker);
        const off=await send('/cleaner/work-schedule',{weekStart:week,days:days.map(day=>({date:day.date,working:false})),clientRequestId:'work-3'});
        await request('/admin/work-schedules/'+off.json.data.id+'/review','POST',{decision:'approved'});
        assert.equal((await db.query('SELECT status FROM service_orders WHERE id=$1',[order])).rows[0].status,'assigned');
      }finally{
        await db.query("DELETE FROM notifications WHERE target_type='work_schedule' AND target_id IN (SELECT id::text FROM cleaner_work_schedule_requests WHERE cleaner_id=$1)",[worker]);
        await db.query("DELETE FROM audit_logs WHERE actor_id=$1 OR (entity_type='work_schedule' AND entity_id IN(SELECT id::text FROM cleaner_work_schedule_requests WHERE cleaner_id=$1))",[worker]);
        await db.query('DELETE FROM order_status_history WHERE order_id=$1',[order]);
        await db.query('DELETE FROM service_orders WHERE id=$1',[order]);
        await db.query('DELETE FROM app_users WHERE id=$1',[worker]);
      }
    });
    await t.test('specialist selections create admin requests without charging or blocking cleaning',async()=>{
      const pkg=randomUUID(),address=randomUUID(),purchase=randomUUID(),special=randomUUID(),ordinary=randomUUID();
      const key='specialist-'+purchase;
      try{
        await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,base_price) VALUES($1,'Specialist fixture',4,100)",[pkg]);
        await db.query("INSERT INTO customer_addresses(id,user_id,city,street,house,area) VALUES($1,$2,'Астана','Тестовая','1',100)",[address,customer]);
        await db.query("INSERT INTO catalog_addons(id,title_ru,price,duration_minutes,paid_separately) VALUES($1,'Химчистка дивана',50000,90,TRUE),($2,'Духовка',3000,25,FALSE)",[special,ordinary]);
        await db.query("INSERT INTO customer_packages(id,customer_id,package_id,address_id,total_cleanings,available_cleanings,status) VALUES($1,$2,$3,$4,4,4,'active')",[purchase,customer,pkg,address]);
        const quote=await packageQuote(db,{packageId:pkg,area:100,addonsDetailed:[{id:special,quantity:2},{id:ordinary,quantity:2}]});
        assert.equal(quote.addonsBillableTotal,6000);
        assert.equal(quote.addonsSeparatePaymentTotal,100000);
        assert.equal(quote.monthlyPrice,6400);
        assert.equal(quote.addons.find(a=>a.id===special)!.durationMinutes,0);
        const body={customerPackageId:purchase,date:'2039-04-02',startTime:'18:00',addonsDetailed:[{id:special,quantity:2,price:1,separate:false}],idempotencyKey:key};
        const booked=await request('/orders','POST',body,true);
        assert.equal(booked.status,201,JSON.stringify(booked.json));
        const order=booked.json.data.order;
        assert.equal(Number(order.payable_amount),0);assert.equal(Number(order.addon_amount),0);
        assert.notEqual(order.status,'pending_payment');assert.equal(order.estimated_duration_minutes,160);
        const addons=(await db.query('SELECT * FROM order_addons WHERE order_id=$1',[order.id])).rows;
        assert.equal(addons[0].paid_separately,true);assert.equal(addons[0].payment_status,'draft');assert.equal(Number(addons[0].quantity),2);
        assert.equal((await request('/orders/'+order.id+'/pay','POST',{provider:'kaspi'},true)).status,409);
        assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM payments WHERE order_id=$1',[order.id])).rows[0].n,0);
        const notices=(await db.query("SELECT * FROM notifications WHERE target_id=$1 AND title_ru='Допуслуги с оплатой по факту'",[order.id])).rows;
        assert.equal(notices.length,2);assert.deepEqual(notices.map((n:any)=>n.role).sort(),['admin','superadmin']);
        assert.ok(notices.every((n:any)=>n.body_ru.includes('Химчистка дивана × 2')&&n.body_ru.includes('счёт не выставлен')));
        assert.equal((await request('/orders','POST',body,true)).status,201);
        assert.equal((await db.query("SELECT COUNT(*)::int AS n FROM notifications WHERE target_id=$1 AND title_ru='Допуслуги с оплатой по факту'",[order.id])).rows[0].n,2);
        const preview=await request('/scheduling/available-slots?date=2039-04-03&addressId='+address+'&addonIds='+special,'GET',undefined,true);
        assert.ok(preview.json.data.every((r:any)=>r.durationMinutes===160));
        const changed=await request('/orders/'+order.id+'/addons','POST',{addonsDetailed:[{id:special,quantity:3},{id:ordinary,quantity:2}]},true);
        assert.equal(changed.status,200,JSON.stringify(changed.json));assert.equal(changed.json.data.payableAmount,6000);
        assert.equal(changed.json.data.order.estimated_duration_minutes,210);
        const onlySpecial=await request('/orders/'+order.id+'/addons','POST',{addonsDetailed:[{id:special,quantity:3}]},true);
        assert.equal(onlySpecial.status,200);assert.equal(onlySpecial.json.data.payableAmount,0);assert.equal(onlySpecial.json.data.order.estimated_duration_minutes,160);
      }finally{
        await db.query('DELETE FROM notifications WHERE target_id IN (SELECT id::text FROM service_orders WHERE customer_package_id=$1)',[purchase]);
        await db.query('DELETE FROM api_idempotency WHERE user_id=$1 AND key=$2',[customer,key]);
        await db.query('DELETE FROM notifications WHERE target_id IN (SELECT id::text FROM payments WHERE order_id IN (SELECT id FROM service_orders WHERE customer_package_id=$1))',[purchase]);
        await db.query('DELETE FROM moon_ai_outbox WHERE payment_id IN (SELECT id FROM payments WHERE order_id IN (SELECT id FROM service_orders WHERE customer_package_id=$1))',[purchase]);
        await db.query('DELETE FROM payments WHERE order_id IN (SELECT id FROM service_orders WHERE customer_package_id=$1)',[purchase]);
        await db.query('DELETE FROM service_orders WHERE customer_package_id=$1',[purchase]);
        await db.query('DELETE FROM customer_packages WHERE id=$1',[purchase]);
        await db.query('DELETE FROM catalog_packages WHERE id=$1',[pkg]);
        await db.query('DELETE FROM catalog_addons WHERE id=ANY($1::uuid[])',[[special,ordinary]]);
        await db.query('DELETE FROM customer_addresses WHERE id=$1',[address]);
      }
    });
    await t.test('admin uploads a video file and publishes it to cleaner training',async()=>{
      let fileId:string|undefined;
      const id='training-'+randomUUID();
      const originalApiUrl=env.publicApiUrl;env.publicApiUrl=env.publicApiUrl.replace(/^http:/,'https:');
      try{
        const form=new FormData();form.append('file',new Blob([Buffer.from([0,0,0,24,...Buffer.from('ftypisom'),0,0,0,0])],{type:'video/mp4'}),'lesson.mp4');
        const res=await fetch(base+'/admin/videos/upload',{method:'POST',headers:{Authorization:'Bearer '+signAccessToken({id:admin,role:'superadmin',phone:'fixture'})},body:form});
        const result=await res.json() as any;assert.equal(res.status,201,JSON.stringify(result));fileId=result.data.id;assert.equal(result.data.mime_type,'video/mp4');
        const saved=await request('/admin/videos','POST',{id,title:'Lesson',videoUrl:result.data.public_url,audienceType:'cleaner',isActive:true});assert.equal(saved.status,200,JSON.stringify(saved.json));
        const list=await request('/training/videos?audience=cleaner');assert.ok(list.json.data.some((v:any)=>v.id===id));
        const bad=new FormData();bad.append('file',new Blob(['not a video'],{type:'video/mp4'}),'lesson.mp4');
        assert.equal((await fetch(base+'/admin/videos/upload',{method:'POST',headers:{Authorization:'Bearer '+signAccessToken({id:admin,role:'superadmin',phone:'fixture'})},body:bad})).status,400);
      }finally{env.publicApiUrl=originalApiUrl;await db.query('DELETE FROM training_videos WHERE id=$1',[id]);if(fileId)await db.query('DELETE FROM files WHERE id=$1',[fileId]);}
    });
    await t.test('photo changes await separate moderation and always notify both admin roles',async()=>{
      const photo=randomUUID(),next=randomUUID(),requestIds:string[]=[];
      const settings=(await db.query("SELECT value FROM app_settings WHERE key='adminNotificationRules'")).rows[0];
      const before=(await db.query('SELECT verification_status FROM cleaner_profiles WHERE user_id=$1',[cleaner])).rows[0];
      const send=async(url:string)=>{const res=await fetch(base+'/cleaner/profile-photo',{method:'POST',headers:{Authorization:'Bearer '+signAccessToken({id:cleaner,role:'cleaner',phone:'fixture'}),'Content-Type':'application/json'},body:JSON.stringify({url})});return {status:res.status,json:await res.json() as any};};
      try{
        await db.query("INSERT INTO app_settings(key,value) VALUES('adminNotificationRules',$1) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value",[{enabled:false}]);
        for(const id of [photo,next])await db.query("INSERT INTO files(id,owner_id,bucket,object_key,mime_type,public_url) VALUES($1,$2,$3,$4,'image/jpeg',$5)",[id,cleaner,env.minioBucket,id+'.jpg',env.minioPublicUrl.replace(/\/$/,'')+'/'+id+'.jpg']);
        const url=env.minioPublicUrl.replace(/\/$/,'')+'/'+photo+'.jpg';
        const sent=await send(url);assert.equal(sent.status,201,JSON.stringify(sent.json));requestIds.push(sent.json.data.id);
        assert.equal(sent.json.data.status,'pending');
        assert.equal((await send(url)).json.data.id,sent.json.data.id);
        assert.equal(Number((await db.query("SELECT COUNT(*) FROM notifications WHERE target_id=$1 AND target_type='profile_photo'",[sent.json.data.id])).rows[0].count),2);
        assert.equal((await db.query('SELECT verification_status FROM cleaner_profiles WHERE user_id=$1',[cleaner])).rows[0].verification_status,before.verification_status);
        const queue=await request('/admin/cleaner-photos');assert.ok(queue.json.data.some((p:any)=>p.id===sent.json.data.id));
        assert.equal((await request('/admin/cleaner-photos/'+sent.json.data.id+'/review','POST',{status:'approved'})).status,200);
        const updated=await send(env.minioPublicUrl.replace(/\/$/,'')+'/'+next+'.jpg');requestIds.push(updated.json.data.id);
        assert.equal((await db.query('SELECT status FROM cleaner_documents WHERE id=$1',[sent.json.data.id])).rows[0].status,'approved');
        assert.equal((await request('/admin/cleaner-photos/'+updated.json.data.id+'/review','POST',{status:'rejected'})).status,200);
        assert.equal((await request('/admin/cleaner-photos/'+updated.json.data.id+'/review','POST',{status:'approved'})).status,409);
        const outsider=await fetch(base+'/cleaner/profile-photo',{method:'POST',headers:{Authorization:'Bearer '+signAccessToken({id:customer,role:'customer',phone:'fixture'}),'Content-Type':'application/json'},body:JSON.stringify({url})});assert.equal(outsider.status,403);
      }finally{
        if(settings)await db.query("UPDATE app_settings SET value=$1 WHERE key='adminNotificationRules'",[settings.value]);else await db.query("DELETE FROM app_settings WHERE key='adminNotificationRules'");
        await db.query('DELETE FROM notifications WHERE target_id=ANY($1::text[])',[requestIds]);
        await db.query("DELETE FROM notifications WHERE user_id=$1 AND dedupe_key LIKE 'profile-photo-reviewed-%'",[cleaner]);
        await db.query("DELETE FROM audit_logs WHERE entity_id=ANY($1::text[])",[requestIds]);
        await db.query('DELETE FROM cleaner_documents WHERE file_id=ANY($1::uuid[])',[[photo,next]]);
        await db.query('DELETE FROM files WHERE id=ANY($1::uuid[])',[[photo,next]]);
      }
    });
    await t.test('Guru discount is identical in authenticated quote, package and ordinary order extras',async()=>{
      const user=randomUUID(),pkg=randomUUID(),ordinary=randomUUID(),special=randomUUID(),address=randomUUID(),order=randomUUID(),payment=randomUUID();
      const token=signAccessToken({id:user,role:'customer',phone:'guru'});
      const old=(await db.query("SELECT value FROM app_settings WHERE key='customerTierRules'")).rows[0];
      try{
        await db.query("DELETE FROM app_settings WHERE key='customerTierRules'");
        await db.query("INSERT INTO app_users(id,phone,role,status) VALUES($1,$2,'customer','approved')",[user,'guru-'+user]);
        await db.query("INSERT INTO payments(id,customer_id,provider,status,amount,paid_at) VALUES($1,$2,'kaspi','paid',600000,NOW())",[payment,user]);
        await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,months,base_price,price_per_m2) VALUES($1,'Guru package',2,1,0,100)",[pkg]);
        await db.query("INSERT INTO catalog_addons(id,title_ru,price,duration_minutes,paid_separately) VALUES($1,'Ordinary',1000,30,FALSE),($2,'Specialist',9000,120,TRUE)",[ordinary,special]);
        await db.query("INSERT INTO customer_addresses(id,user_id,city,street,house,area) VALUES($1,$2,'Астана','Test','1',100)",[address,user]);
        const input={packageId:pkg,area:100,addonsDetailed:[{id:ordinary,quantity:2},{id:special,quantity:1}]};
        const response=await fetch(base+'/packages/quote',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(input)});
        const quote=(await response.json() as any).data;assert.equal(response.status,200);assert.equal(quote.tierDiscountPercent,10);assert.equal(quote.tierDiscountAmount,2200);assert.equal(quote.monthlyPrice,19800);
        const anonymous=await fetch(base+'/packages/quote',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...input,customerId:user,tierDiscountPercent:100})});
        assert.equal((await anonymous.json() as any).data.monthlyPrice,22000);
        await db.query("INSERT INTO service_orders(id,customer_id,cleaner_id,address_id,scheduled_date,start_time,end_time,estimated_duration_minutes,status) VALUES($1,$2,$3,$4,'2039-04-02','08:00','10:40',160,'assigned')",[order,user,cleaner,address]);
        const changed=await updateOrderAddons(db,order,user,[{id:ordinary,quantity:2},{id:special,quantity:1}]);assert.equal(changed.payableAmount,1800);
        assert.equal(Number((await db.query('SELECT price FROM order_addons WHERE order_id=$1 AND addon_id=$2',[order,special])).rows[0].price),9000);
      }finally{
        if(old)await db.query("INSERT INTO app_settings(key,value) VALUES('customerTierRules',$1) ON CONFLICT(key) DO UPDATE SET value=EXCLUDED.value",[JSON.stringify(old.value)]);
        await db.query('DELETE FROM moon_ai_outbox WHERE payment_id IN (SELECT id FROM payments WHERE order_id=$1)',[order]);
        await db.query('DELETE FROM payments WHERE order_id=$1',[order]);
        await db.query('DELETE FROM service_orders WHERE id=$1',[order]);await db.query('DELETE FROM payments WHERE id=$1',[payment]);await db.query('DELETE FROM customer_addresses WHERE id=$1',[address]);await db.query('DELETE FROM catalog_addons WHERE id=ANY($1::uuid[])',[[ordinary,special]]);await db.query('DELETE FROM catalog_packages WHERE id=$1',[pkg]);await db.query('DELETE FROM app_users WHERE id=$1',[user]);
      }
    });
    await t.test('time selection includes extra quantities before filtering conflicting cleaners',async()=>{
      const pkg=randomUUID(),address=randomUUID(),purchase=randomUUID(),addon=randomUUID(),special=randomUUID(),busy=randomUUID();
      await db.query("UPDATE app_users SET status='approved' WHERE id=$1",[cleaner]);
      await db.query("UPDATE cleaner_profiles SET verification_status='approved' WHERE user_id=$1",[cleaner]);
      await approvedFixtureShift(cleaner,'2039-04-02','10:00','20:00');
      try{
        await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,base_price) VALUES($1,'Slot extras',4,100)",[pkg]);
        await db.query("INSERT INTO customer_addresses(id,user_id,city,street,house,area) VALUES($1,$2,'Астана','Тестовая','1',100)",[address,customer]);
        await db.query("INSERT INTO catalog_addons(id,title_ru,price,duration_minutes,paid_separately) VALUES($1,'Духовка',3000,25,FALSE),($2,'Химчистка',50000,90,TRUE)",[addon,special]);
        await db.query("INSERT INTO customer_packages(id,customer_id,package_id,address_id,total_cleanings,available_cleanings,status) VALUES($1,$2,$3,$4,4,4,'active')",[purchase,customer,pkg,address]);
        await db.query("INSERT INTO service_orders(id,customer_id,cleaner_id,scheduled_date,start_time,end_time,estimated_duration_minutes,status) VALUES($1,$2,$3,'2039-04-02','14:30','15:30',60,'assigned')",[busy,customer,cleaner]);
        const path='/scheduling/available-slots?date=2039-04-02&customerPackageId='+purchase;
        const baseSlots=await request(path,'GET',undefined,true);
        assert.ok(baseSlots.json.data.some((slot:any)=>slot.startTime==='10:00'&&slot.durationMinutes===160));
        const details=[{key:addon,quantity:2},{key:special,quantity:2}];
        const withExtras=await request(path+'&addonsDetailed='+encodeURIComponent(JSON.stringify(details)),'GET',undefined,true);
        assert.equal(withExtras.status,200,JSON.stringify(withExtras.json));
        assert.ok(withExtras.json.data.some((slot:any)=>slot.startTime==='18:00'&&slot.endTime==='21:30'&&slot.durationMinutes===210));
        assert.ok(!withExtras.json.data.some((slot:any)=>slot.startTime==='10:00'));
        await db.query("UPDATE service_orders SET estimated_duration_minutes=552,start_time='10:00',end_time='19:12' WHERE id=$1",[busy]);
        const edited=await request(path+'&orderId='+busy,'GET',undefined,true);
        assert.equal(edited.status,200,JSON.stringify(edited.json));
        assert.ok(edited.json.data.some((slot:any)=>slot.startTime==='10:00'&&slot.endTime==='19:12'&&slot.durationMinutes===552&&slot.cleanersCount===1));
        await db.query("INSERT INTO order_addons(order_id,addon_id,quantity,price,duration_minutes,payment_status,requires_customer_approval) VALUES($1,$2,2,1000,392,'paid',FALSE)",[busy,addon]);
        const preserved=await request(path+'&orderId='+busy+'&addonsDetailed='+encodeURIComponent(JSON.stringify([{id:addon,quantity:2}])),'GET',undefined,true);
        assert.ok(preserved.json.data.some((slot:any)=>slot.startTime==='10:00'&&slot.endTime==='19:12'&&slot.durationMinutes===552));
        const tooLate=await request('/orders/'+busy+'/reschedule','POST',{date:'2039-04-03',time:'14:00',addonsDetailed:[{id:addon,quantity:2}]},true);
        assert.equal(tooLate.status,409);assert.equal(tooLate.json.code,'cleaner_capacity_exceeded');
        const moved=await request('/orders/'+busy+'/reschedule','POST',{date:'2039-04-03',time:'10:00',addonsDetailed:[{id:addon,quantity:2}]},true);
        assert.equal(moved.status,200,JSON.stringify(moved.json));assert.equal(moved.json.data.order.end_time,'19:12:00');assert.equal(Number(moved.json.data.order.estimated_duration_minutes),552);
        const blockedAdmin=await request('/admin/orders/'+busy,'PATCH',{startTime:'18:00',endTime:'23:00'});
        assert.equal(blockedAdmin.status,409);assert.equal(blockedAdmin.json.code,'cleaner_capacity_exceeded');
        assert.equal((await db.query('SELECT start_time::text FROM service_orders WHERE id=$1',[busy])).rows[0].start_time,'10:00:00');

        const other=await request('/scheduling/available-slots?date=2039-04-02&orderId='+busy);assert.equal(other.status,404);
        const unavailable=await request('/scheduling/available-slots?date=2039-04-05&orderId='+busy,'GET',undefined,true);assert.deepEqual(unavailable.json.data,[]);
        for(const quantity of [0,51])assert.equal((await request(path+'&addonsDetailed='+encodeURIComponent(JSON.stringify([{id:addon,quantity}])),'GET',undefined,true)).status,400);
      }finally{
        await db.query('DELETE FROM notifications WHERE target_id=$1',[busy]);
        await db.query('DELETE FROM service_orders WHERE id=$1',[busy]);
        await db.query('DELETE FROM customer_packages WHERE id=$1',[purchase]);
        await db.query('DELETE FROM catalog_packages WHERE id=$1',[pkg]);
        await db.query('DELETE FROM catalog_addons WHERE id=ANY($1::uuid[])',[[addon,special]]);
        await db.query('DELETE FROM customer_addresses WHERE id=$1',[address]);
        await db.query("UPDATE app_users SET status='pending' WHERE id=$1",[cleaner]);
        await db.query("UPDATE cleaner_profiles SET verification_status='pending' WHERE user_id=$1",[cleaner]);
      }
    });
    await t.test('evening slots respect approved shift end plus two hours; fixed extras are consumed only once',async()=>{
      await db.query("UPDATE app_users SET status='approved' WHERE id=$1",[cleaner]);
      await db.query("UPDATE cleaner_profiles SET verification_status='approved' WHERE user_id=$1",[cleaner]);
      try {
        const evening=await request('/scheduling/available-slots?date=2039-02-03&durationMinutes=180');
        assert.equal(evening.status,200);
        assert.equal(evening.json.data.some((slot:any)=>slot.startTime==='18:00'),false);
        assert.ok(evening.json.data.some((slot:any)=>slot.startTime==='16:00'&&slot.endTime==='19:00'));
        const revision=async()=>{
          const result=await request('/scheduling/availability-revision?month=2039-02','GET',undefined,true);
          assert.equal(result.status,200);
          return result.json.data.revision;
        };
        const beforeShift=await revision();
        assert.equal(await revision(),beforeShift);
        // A later approved shift can still take longer evening work.
        await approvedFixtureShift(cleaner,'2039-02-03','08:00','23:00');
        await approvedFixtureShift(cleaner,'2039-02-04','08:00','23:00');
        assert.notEqual(await revision(),beforeShift);
        const longer=await request('/scheduling/available-slots?date=2039-02-03&durationMinutes=240');
        assert.equal(longer.status,200);
        assert.ok(longer.json.data.some((slot:any)=>slot.startTime==='16:00'&&slot.endTime==='20:00'));
        assert.ok(longer.json.data.every((slot:any)=>slot.startTime<='18:00'));
        assert.ok(longer.json.data.some((slot:any)=>slot.startTime==='18:00'&&slot.endTime==='22:00'));
        const overnight=await request('/scheduling/available-slots?date=2039-02-03&durationMinutes=401');
        assert.ok(overnight.json.data.some((slot:any)=>slot.startTime==='18:00'&&slot.endTime==='00:41'&&slot.durationMinutes===401));
        const pkg=randomUUID(),address=randomUUID(),purchase=randomUUID(),addon=randomUUID();
        const key='late-preview-'+purchase;
        try{
          await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,base_price) VALUES($1,'Preview',4,100)",[pkg]);
          await db.query("INSERT INTO customer_addresses(id,user_id,city,street,house,area) VALUES($1,$2,'Астана','Тестовая','1',100)",[address,customer]);
          await db.query("INSERT INTO catalog_addons(id,title_ru,price,duration_minutes) VALUES($1,'Окна',100,60)",[addon]);
          await db.query("INSERT INTO customer_packages(id,customer_id,package_id,address_id,total_cleanings,available_cleanings,status,purchase_config) VALUES($1,$2,$3,$4,4,4,'active',$5)",[purchase,customer,pkg,address,{addons:[{id:addon,pricingType:'fixed',durationMinutes:60,price:100,quantity:1}]}]);
          const preview=await request('/scheduling/available-slots?date=2039-02-03&customerPackageId='+purchase+'&durationMinutes=1','GET',undefined,true);
          assert.equal(preview.status,200);
          assert.ok(preview.json.data.some((slot:any)=>slot.startTime==='16:00'&&slot.endTime==='19:40'&&slot.durationMinutes===220));
          assert.ok(preview.json.data.some((slot:any)=>slot.startTime==='18:00'&&slot.endTime==='21:40'));
          assert.equal((await request('/scheduling/available-slots?date=2039-02-03&customerPackageId='+purchase)).status,404);
          const booked=await request('/orders','POST',{customerPackageId:purchase,date:'2039-02-03',startTime:'18:00',idempotencyKey:key},true);
          assert.equal(booked.status,201,JSON.stringify(booked.json));
          const next=await request('/scheduling/available-slots?date=2039-02-04&customerPackageId='+purchase+'&addonIds='+addon,'GET',undefined,true);
          assert.ok(next.json.data.some((slot:any)=>slot.startTime==='18:00'&&slot.endTime==='20:40'&&slot.durationMinutes===160));
          const second=await request('/orders','POST',{customerPackageId:purchase,date:'2039-02-04',startTime:'18:00',addonIds:[addon],idempotencyKey:key+'-second'},true);
          assert.equal(second.status,201,JSON.stringify(second.json));
          const visits=(await db.query('SELECT estimated_duration_minutes,payable_amount FROM service_orders WHERE customer_package_id=$1 ORDER BY scheduled_date',[purchase])).rows;
          assert.deepEqual(visits.map((r:any)=>r.estimated_duration_minutes),[220,160]);
          assert.ok(visits.every((r:any)=>Number(r.payable_amount)===0));
          assert.equal((await db.query('SELECT available_cleanings FROM customer_packages WHERE id=$1',[purchase])).rows[0].available_cleanings,2);
        }finally{
          await db.query('DELETE FROM api_idempotency WHERE user_id=$1 AND key=ANY($2::text[])',[customer,[key,key+'-second']]);
          await db.query('DELETE FROM notifications WHERE target_id IN (SELECT id::text FROM service_orders WHERE customer_package_id=$1)',[purchase]);
          await db.query('DELETE FROM service_orders WHERE customer_package_id=$1',[purchase]);
          await db.query('DELETE FROM customer_packages WHERE id=$1',[purchase]);
          await db.query('DELETE FROM catalog_packages WHERE id=$1',[pkg]);
          await db.query('DELETE FROM catalog_addons WHERE id=$1',[addon]);
          await db.query('DELETE FROM customer_addresses WHERE id=$1',[address]);
        }

      } finally {
        await db.query("UPDATE cleaner_working_days SET end_time='18:00' WHERE cleaner_id=$1 AND work_date IN ('2039-02-03','2039-02-04')",[cleaner]);
        await db.query("UPDATE app_users SET status='pending' WHERE id=$1",[cleaner]);
        await db.query("UPDATE cleaner_profiles SET verification_status='pending' WHERE user_id=$1",[cleaner]);
      }
    });
    await t.test('home exposes only the assigned cleaner approved standalone selfie', async()=>{
      const selfie=randomUUID(),identity=randomUUID(),order=randomUUID(),banner=randomUUID();
      try{
        await db.query("INSERT INTO files(id,owner_id,bucket,object_key,public_url) VALUES($1::uuid,$3,'test',$1::text,'https://example.com/profile-selfie'),($2::uuid,$3,'test',$2::text,'https://example.com/private-id')",[selfie,identity,cleaner]);
        await db.query("INSERT INTO cleaner_documents(cleaner_id,type,file_id,status) VALUES($1,'selfieUrl',$2,'approved'),($1,'selfieWithIdUrl',$3,'approved')",[cleaner,selfie,identity]);
        await db.query("INSERT INTO service_orders(id,customer_id,cleaner_id,status) VALUES($1,$2,$3,'assigned')",[order,customer,cleaner]);
        const response=await request('/orders','GET',undefined,true);
        assert.equal(response.status,200);assert.equal(response.json.data.find((o:any)=>o.id===order).cleaner_photo_url,'https://example.com/profile-selfie');
        await db.query("INSERT INTO banners(id,title_ru,image_url) VALUES($1,'Аватарка не должна быть баннером','https://example.com/profile-selfie')",[banner]);
        assert.equal((await request('/orders','GET',undefined,true)).json.data.find((o:any)=>o.id===order).cleaner_photo_url,null);
        await db.query('DELETE FROM banners WHERE id=$1',[banner]);
        await db.query("UPDATE cleaner_documents SET status='pending' WHERE file_id=$1",[selfie]);
        assert.equal((await request('/orders','GET',undefined,true)).json.data.find((o:any)=>o.id===order).cleaner_photo_url,null);
      }finally{await db.query('DELETE FROM banners WHERE id=$1',[banner]);await db.query('DELETE FROM service_orders WHERE id=$1',[order]);await db.query('DELETE FROM cleaner_documents WHERE file_id=ANY($1::uuid[])',[[selfie,identity]]);await db.query('DELETE FROM files WHERE id=ANY($1::uuid[])',[[selfie,identity]]);}
    });
    await t.test('information document retains its full body and independent bilingual summaries', async () => {
      const slug='legal-regression-'+randomUUID();
      const body='1. Первый пункт\n'+ 'Полный текст. '.repeat(1000)+'\n\n20. Последний пункт\nКонец документа';
      try {
        const payload={slug,titleRu:'Документ',titleKk:'Құжат',bodyRu:body,bodyKk:'Толық мәтін',kind:'info',presentation:{shortInfo:'Кратко',shortInfoKk:'Қысқаша'}};
        assert.equal((await request('/admin/content-pages','POST',payload)).status,201);
        const published=(await request('/content-pages/'+slug)).json.data;
        assert.equal(published.body_ru,body);assert.equal(published.body_kk,payload.bodyKk);
        assert.deepEqual(published.presentation,payload.presentation);
      } finally {await db.query('DELETE FROM content_pages WHERE slug=$1',[slug]);}
    });
    await t.test('existing client translations show live package rates without changing catalog names or quotes', async () => {
      const nameRu='Тариф для проверки цены '+randomUUID();
      const nameKk='Бағаны тексеру пакеті';
      const key='t_'+createHash('sha1').update(nameRu).digest('hex').slice(0,16);
      let packageId='';
      try {
        const created=await request('/admin/catalog/packages','POST',{
          nameRu,nameKk,cleaningCount:2,months:1,basePrice:0,pricePerM2:95,
          features:{requiresConsent:true,importantInfo:'Условия тестового пакета.',discountPercent:10},
        });
        assert.equal(created.status,201);
        packageId=created.json.data.id;
        const findLabel=(rows:any[])=>rows.find(row=>row.key===key);
        const label=findLabel((await request('/translations')).json.data);
        assert.equal(label.source,nameRu);
        assert.equal(label.ru,nameRu+' · 95 ₸/м²');
        assert.equal(label.kk,nameKk+' · 95 ₸/м²');
        for(const endpoint of ['/app/config','/app/bootstrap']) {
          const response=await request(endpoint);
          assert.equal(response.status,200);
          assert.equal(findLabel(response.json.data.translations).ru,label.ru);
        }
        const catalog=(await request('/catalog/packages')).json.data.find((row:any)=>row.id===packageId);
        assert.equal(catalog.name_ru,nameRu);
        assert.equal(catalog.name_kk,nameKk);
        assert.equal(catalog.consentVersion,packageConsentVersion(catalog));
        assert.equal((await packageQuote(db,{packageId,area:100})).monthlyPrice,17100);
        assert.equal((await db.query('SELECT key FROM translations WHERE key=$1',[key])).rows.length,0);

        assert.equal((await request('/admin/catalog/packages/'+packageId,'PATCH',{pricePerM2:120})).status,200);
        assert.equal(findLabel((await request('/translations')).json.data).ru,nameRu+' · 120 ₸/м²');
        assert.equal((await packageQuote(db,{packageId,area:100})).monthlyPrice,21600);
        assert.equal((await request('/admin/catalog/packages/'+packageId,'PATCH',{active:false})).status,200);
        assert.equal(findLabel((await request('/translations')).json.data),undefined);
      } finally {
        if(packageId)await db.query('DELETE FROM catalog_packages WHERE id=$1',[packageId]);
      }
    });
    await t.test('text editing survives source synchronization and is protected from customers', async () => {
      const key = 'text-regression-'+randomUUID();
      try {
        const edited = {key,ru:'Изменённое описание',kk:'Өзгертілген сипаттама',namespace:'app'};
        assert.equal((await request('/admin/translations','POST',edited,true)).status,403);
        assert.equal((await request('/admin/translations','POST',edited)).status,200);
        assert.equal((await request('/admin/translations/bulk','POST',{preserveExisting:true,items:[{key,ru:'Исходный текст',kk:'Бастапқы мәтін'}]})).status,200);
        const rows=(await request('/admin/translations?search='+encodeURIComponent(key))).json.data;
        assert.equal(rows.length,1);assert.equal(rows[0].ru,edited.ru);assert.equal(rows[0].kk,edited.kk);
        const published=(await request('/translations')).json.data.find((r:any)=>r.key===key);
        assert.equal(published.ru,edited.ru);assert.equal(published.kk,edited.kk);
        for (const encoding of ['gzip','identity']) {
          const response=await fetch(base+'/translations',{headers:{'Accept-Encoding':encoding}});
          assert.match(response.headers.get('content-type') ?? '', /charset=utf-8/);
          assert.equal(response.headers.get('content-encoding'),encoding==='gzip'?'gzip':null);
          const body=await response.json() as any;
          assert.equal(body.data.find((r:any)=>r.key===key).kk,edited.kk);
        }
      } finally {await db.query('DELETE FROM translations WHERE key=$1',[key]);}
    });
    await t.test('generated catalogue deployment preserves administrator wording', async () => {
      const sql=readFileSync('sql/ui_text_catalog.sql','utf8');
      const rollback=new Error('rollback catalogue fixture');
      await assert.rejects(db.transaction(async tx => {
        await tx.query(sql);
        const row=(await tx.query("SELECT key,source FROM translations WHERE source='Заказать уборку'")).rows[0];
        assert.ok(row);
        await tx.query('UPDATE translations SET ru=$2,kk=$3 WHERE key=$1',[row.key,'Мой текст администратора','Әкімші мәтіні']);
        await tx.query(sql);
        const saved=(await tx.query('SELECT ru,kk,source,locations FROM translations WHERE key=$1',[row.key])).rows[0];
        assert.equal(saved.ru,'Мой текст администратора');assert.equal(saved.kk,'Әкімші мәтіні');
        assert.equal(saved.source,'Заказать уборку');assert.ok(saved.locations.length>0);
        throw rollback;
      }),error=>error===rollback);
    });
    await t.test('editable templates preserve source and reject missing or invented amounts', async () => {
      const key='text-template-'+randomUUID();
      const source='К оплате: {amount} ₸';
      try {
        const payload={key,source,ru:'Сумма: {amount} ₸',kk:'Сома: {amount} ₸'};
        assert.equal((await request('/admin/translations','POST',payload)).status,200);
        for (const ru of ['Оплатить','{total} ₸','{amount} {extra}']) {
          assert.equal((await request('/admin/translations','POST',{...payload,source:'Оплатить',ru})).status,400);
        }
        const row=(await request('/translations')).json.data.find((r:any)=>r.key===key);
        assert.equal(row.source,source);assert.equal(row.ru,payload.ru);
      } finally {await db.query('DELETE FROM translations WHERE key=$1',[key]);}
    });
    await t.test('cleaner key proposals persist before payment and active extras respect the next order',async()=>{
      const worker=randomUUID(),order=randomUUID(),next=randomUUID(),addon=randomUUID(),special=randomUUID();let payment=randomUUID();
      async function propose(items:any[]){const response=await fetch(base+'/orders/'+order+'/addon-requests',{method:'POST',headers:{Authorization:'Bearer '+signAccessToken({id:worker,role:'cleaner',phone:'proposal'}),'Content-Type':'application/json'},body:JSON.stringify({addonsDetailed:items})});return {status:response.status,json:await response.json() as any};}
      try{
        await db.query("INSERT INTO app_users(id,phone,role,status) VALUES($1,$2,'cleaner','approved')",[worker,'proposal-'+worker]);
        await db.query("INSERT INTO cleaner_profiles(user_id,verification_status) VALUES($1,'approved')",[worker]);
        await approvedFixtureShift(worker,'2039-06-01');
        await db.query("INSERT INTO service_orders(id,customer_id,cleaner_id,scheduled_date,start_time,end_time,estimated_duration_minutes,area,status) VALUES($1,$3,$4,'2039-06-01','10:00','12:00',120,100,'in_progress'),($2,$3,$4,'2039-06-01','14:30','15:30',60,100,'assigned')",[order,next,customer,worker]);
        await db.query("INSERT INTO catalog_addons(id,title_ru,price,duration_minutes,paid_separately) VALUES($1,'Духовка',3000,25,FALSE),($2,'Химчистка',50000,90,TRUE)",[addon,special]);
        const first=await propose([{key:addon,label:'Духовка',quantity:2,price:1}]);
        assert.equal(first.status,201,JSON.stringify(first.json));
        assert.equal(Number(first.json.data.addons[0].price),3000);assert.equal(first.json.data.addons[0].requires_customer_approval,true);
        const calendarResponse=await fetch(base+'/cleaner/orders',{headers:{Authorization:'Bearer '+signAccessToken({id:worker,role:'cleaner',phone:'proposal'})}});
        assert.equal(calendarResponse.status,200);
        const calendarRows=((await calendarResponse.json()) as any).data;
        const calendarOrder=calendarRows.find((row:any)=>row.id===order);
        assert.equal(Number(calendarOrder.area),100);
        assert.ok(calendarOrder.addons.some((row:any)=>row.id===addon&&row.label==='Духовка'&&Number(row.quantity)===2&&row.requires_customer_approval===true));
        const replay=await propose([{key:addon,quantity:2}]);assert.equal(replay.json.data.addons[0].id,first.json.data.addons[0].id);
        const proposals=await request('/addon-requests','GET',undefined,true);
        assert.ok(proposals.json.data.some((row:any)=>row.order_id===order&&row.addon_id===addon&&row.requires_customer_approval===true&&row.addon_title_ru==='Духовка'));
        assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM payments WHERE order_id=$1',[order])).rows[0].n,0);
        assert.equal((await db.query("SELECT COUNT(*)::int AS n FROM notifications WHERE target_id=$1 AND target_type='addon_request'",[order])).rows[0].n,1);
        assert.equal((await propose([{key:randomUUID(),quantity:1}])).status,400);
        const untouched=await request('/orders/'+order+'/addons','POST',{addonsDetailed:[]},true);
        assert.equal(untouched.status,200);assert.equal(untouched.json.data.order.estimated_duration_minutes,120);
        assert.equal((await db.query('SELECT requires_customer_approval FROM order_addons WHERE order_id=$1',[order])).rows[0].requires_customer_approval,true);
        assert.equal((await request('/orders/'+order+'/addon-requests/reject','POST',{},true)).status,200);
        const changed=await request('/orders/'+order+'/addons','POST',{addonsDetailed:[{id:addon,quantity:2}]},true);
        assert.equal(changed.status,200,JSON.stringify(changed.json));assert.equal(changed.json.data.order.status,'in_progress');assert.equal(changed.json.data.order.estimated_duration_minutes,170);
        const overlap=await request('/orders/'+order+'/addons','POST',{addonsDetailed:[{id:addon,quantity:3}]},true);
        assert.equal(overlap.status,409);assert.match(JSON.stringify(overlap.json),/cleaner_unavailable|cleaner_capacity_exceeded/);
        assert.equal((await db.query('SELECT estimated_duration_minutes FROM service_orders WHERE id=$1',[order])).rows[0].estimated_duration_minutes,170);
        await request('/orders/'+order+'/addons','POST',{addonsDetailed:[]},true);
        assert.equal((await propose([{key:special,quantity:1}])).status,201);
        const approved=await request('/orders/'+order+'/addon-requests/approve','POST',{paymentMethod:'separate'},true);
        assert.equal(approved.status,200,JSON.stringify(approved.json));assert.equal(approved.json.data.payableAmount,0);
        assert.equal((await db.query('SELECT requires_customer_approval FROM order_addons WHERE order_id=$1',[order])).rows[0].requires_customer_approval,false);
        assert.equal((await db.query("SELECT COUNT(*)::int AS n FROM payments WHERE order_id=$1 AND status<>'cancelled'",[order])).rows[0].n,0,'removed extras retain only the cancelled draft; specialist approval creates no invoice');
        const initialChecklist=await request('/orders/'+order+'/checklist','GET',undefined,true);
        assert.equal(initialChecklist.status,200);
        const checkedId=initialChecklist.json.data.items[0].id;
        await db.query('UPDATE checklist_report_items SET checked=TRUE,checked_at=NOW() WHERE id=$1',[checkedId]);
        const own=await request('/orders/'+order+'/addons','POST',{addonsDetailed:[{id:addon,quantity:2},{id:special,quantity:1}]},true);
        assert.equal(own.status,200);
        payment=own.json.data.payment.id;
        await db.query("UPDATE payments SET provider='kaspi_direct',status='invoice_requested' WHERE id=$1",[payment]);
        const before=(await db.query("SELECT status FROM service_orders WHERE id=$1",[order])).rows[0];
        await db.query("UPDATE service_orders SET status='cancelled' WHERE id=$1",[order]);
        for(const action of ['confirm','reject']){
          assert.equal((await request('/payments/'+payment+'/'+action,'POST',{manualApproval:true})).status,409);
        }
        await db.query('UPDATE service_orders SET status=$2 WHERE id=$1',[order,before.status]);
        const confirmed=await request('/payments/'+payment+'/confirm','POST',{manualApproval:true});
        assert.equal((await db.query('SELECT approval_source FROM payments WHERE id=$1',[payment])).rows[0].approval_source,'manual');
        assert.equal(confirmed.status,200,JSON.stringify(confirmed.json));
        assert.equal((await db.query('SELECT payment_status FROM order_addons WHERE order_id=$1 AND addon_id=$2',[order,addon])).rows[0].payment_status,'paid');
        const checklist=await request('/orders/'+order+'/checklist','GET',undefined,true);
        assert.ok(checklist.json.data.items.some((item:any)=>item.title_ru==='Доп. услуга: Духовка'&&item.required));
        assert.ok(checklist.json.data.items.some((item:any)=>item.id===checkedId&&item.checked));
      }finally{
        await db.query('DELETE FROM moon_ai_outbox WHERE payment_id IN (SELECT id FROM payments WHERE order_id=$1)',[order]);
        await db.query('DELETE FROM notifications WHERE target_id IN (SELECT id::text FROM payments WHERE order_id=$1)',[order]);
        await db.query('DELETE FROM payments WHERE order_id=$1',[order]);
        await db.query('DELETE FROM notifications WHERE target_id=ANY($1::text[])',[[order,next]]);
        await db.query('DELETE FROM service_orders WHERE id=ANY($1::uuid[])',[[order,next]]);
        await db.query('DELETE FROM catalog_addons WHERE id=ANY($1::uuid[])',[[addon,special]]);
        await db.query('DELETE FROM app_users WHERE id=$1',[worker]);
      }
    });
    await t.test('addon rejection protects other customers and preserves paid addons', async () => {
      const owner=randomUUID(),orderId=randomUUID(),addonId=randomUUID();
      try {
        await db.query("INSERT INTO app_users(id,phone,role) VALUES($1,$2,'customer')",[owner,'addon-owner-'+owner]);
        await db.query("INSERT INTO service_orders(id,customer_id,scheduled_date,start_time,end_time,status) VALUES($1,$2,'2035-02-02','08:00','10:00','assigned')",[orderId,owner]);
        await db.query("INSERT INTO catalog_addons(id,title_ru,price) VALUES($1,'Проверка доступа',100)",[addonId]);
        await db.query("INSERT INTO order_addons(order_id,addon_id,quantity,price,payment_status) VALUES($1,$2,1,100,'pending'),($1,$2,1,100,'paid')",[orderId,addonId]);
        assert.equal((await request(`/orders/${orderId}/addon-requests/reject`,'POST',{},true)).status,404);
        assert.equal((await db.query('SELECT id FROM order_addons WHERE order_id=$1',[orderId])).rows.length,2,'foreign request must not delete addons');
        const token=signAccessToken({id:owner,role:'customer',phone:'fixture'});
        const listing=await fetch(base+'/addon-requests',{headers:{Authorization:'Bearer '+token}});
        const visible=(await listing.json() as any).data.filter((r:any)=>r.order_id===orderId);
        assert.equal(visible.length,2);assert.ok(visible.every((r:any)=>r.order_status==='assigned'));
        const own=await fetch(base+`/orders/${orderId}/addon-requests/reject`,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:'{}'});
        assert.equal(own.status,200);
        assert.deepEqual((await db.query('SELECT payment_status FROM order_addons WHERE order_id=$1',[orderId])).rows.map(r=>r.payment_status),['paid']);
        await db.query("INSERT INTO order_addons(order_id,addon_id,quantity,price,payment_status) VALUES($1,$2,1,100,'pending')",[orderId,addonId]);
        assert.equal((await request(`/orders/${orderId}/addon-requests/reject`,'POST',{})).status,200,'staff may reject a visible order request');
        assert.equal((await db.query('SELECT id FROM order_addons WHERE order_id=$1',[orderId])).rows.length,1);
        assert.equal((await request(`/orders/${randomUUID()}/addon-requests/reject`,'POST',{},true)).status,404);
      } finally {
        await db.query('DELETE FROM order_addons WHERE order_id=$1',[orderId]);
        await db.query('DELETE FROM service_orders WHERE id=$1',[orderId]);
        await db.query('DELETE FROM catalog_addons WHERE id=$1',[addonId]);
        await db.query('DELETE FROM audit_logs WHERE actor_id=$1 OR entity_id=$1::text',[owner]);
        await db.query('DELETE FROM app_users WHERE id=$1',[owner]);
      }
    });
    await t.test('parallel offers reuse their transaction connection without exhausting the pool', async () => {
      const ids=Array.from({length:10},()=>randomUUID());
      try {
        for (const id of ids) await db.query("INSERT INTO service_orders(id,customer_id,scheduled_date,start_time,end_time,status) VALUES($1,$2,'2035-02-02','08:00','10:00','pending_assignment')",[id,customer]);
        const results=await Promise.allSettled(ids.map(id=>new SchedulingService(db).offerNextCleaner(id)));
        assert.equal(results.filter(r=>r.status==='rejected').length,0,JSON.stringify(results.filter(r=>r.status==='rejected').map((r:any)=>r.reason.message)));
      } finally {
        await db.query('DELETE FROM order_offers WHERE order_id=ANY($1::uuid[])',[ids]);
        await db.query('DELETE FROM service_orders WHERE id=ANY($1::uuid[])',[ids]);
      }
    });
    await t.test('cleaner verification keeps address and emergency contact private to staff', async () => {
      const token=signAccessToken({id:cleaner,role:'cleaner',phone:'fixture'});
      const saved=await fetch(base+'/cleaner/profile',{method:'PATCH',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({homeAddress:'Тәуелсіздік 29/2',emergencyContactPhone:'+77000000000',emergencyContactRelation:'Сестра'})});
      assert.equal(saved.status,200);
      const own=await fetch(base+'/cleaner/profile',{headers:{Authorization:'Bearer '+token}});
      assert.equal((await own.json()).data.profile.home_address,'Тәуелсіздік 29/2');
      const list=await request('/admin/cleaners');
      const row=list.json.data.find((item:any)=>item.id===cleaner);
      assert.equal(row.emergency_contact_phone,'+77000000000');
      const details=await request('/admin/cleaners/'+cleaner+'/details');
      assert.equal(details.json.data.cleaner.emergency_contact_relation,'Сестра');
      assert.equal((await request('/admin/cleaners','GET',undefined,true)).status,403);
    });
    await t.test('complex search lists every building across pages with distinct addresses', async () => {
      const complex=housePrefix+' ЖК';
      for(let n=1;n<=23;n++) await db.query("INSERT INTO connected_houses(city,street_ru,house,residential_complex_ru,active) VALUES('Астана',$1,$2,$3,TRUE)",[housePrefix,String(n),complex]);
      const ids=new Set<string>();let offset=0;
      do {
        const page=await request('/geo/address-suggestions?city='+encodeURIComponent('Астана')+'&search='+encodeURIComponent(complex)+'&limit=10&offset='+offset);
        assert.equal(page.status,200);assert.equal(page.json.data.exactComplex,true);
        for(const item of page.json.data.suggestions){assert.ok(item.house);assert.equal(item.residentialComplex,complex);assert.ok(!ids.has(item.id));ids.add(item.id);}
        if(!page.json.data.hasMore)break;
        assert.ok(page.json.data.nextOffset>offset);offset=page.json.data.nextOffset;
      } while(offset<100);
      assert.equal(ids.size,23);
    });
    await t.test('customer settings and address search persist across requests', async () => {
      const updated=await request('/me/settings','PATCH',{language:'kk',darkMode:true,animations:false,tutorialCompleted_customer:true},true);
      assert.equal(updated.status,200);
      const current=await request('/me/settings','GET',undefined,true);
      assert.equal(current.json.data.language,'kk');
      assert.equal(current.json.data.darkMode,true);
      assert.equal(current.json.data.animations,false);
      assert.equal(current.json.data.tutorialCompleted_customer,true);
      const address=await request('/addresses','POST',{city:'Астана',street:'Тәуелсіздік',house:'29/2',area:100,residentialComplex:'ЖК Тестовый'},true);
      assert.equal(address.status,201);
      assert.equal(address.json.data.residential_complex,'ЖК Тестовый');
      const edited=await request('/addresses/'+address.json.data.id,'PATCH',{city:'Астана',street:'Тәуелсіздік',house:'29/2',area:110,residentialComplex:'ЖК Новый'},true);
      assert.equal(edited.status,200);
      assert.equal(edited.json.data.residential_complex,'ЖК Новый');
      const addresses=await request('/addresses','GET',undefined,true);
      assert.ok(addresses.json.data.some((item:any)=>item.id===address.json.data.id && item.house==='29/2' && item.service_available===true && item.residential_complex==='ЖК Новый'));
    });
    await t.test('Russian and Kazakh searches find the same Astana address in the chosen language', async () => {
      const id=randomUUID(), house='29/2-'+id.slice(0,6);
      await db.query("INSERT INTO connected_houses(id,city,street_ru,street_kk,house,active,residential_complex_ru,residential_complex_kk) VALUES($1,'Астана','Тауелсиздик','Тәуелсіздік',$2,FALSE,'ЖК Проверочный '||$2,'Тексеру '||$2)",[id,house]);
      for(const [search,lang,street] of [['тауелсиздык','ru','Тауелсиздик'],['Тәуелсіздік','kk','Тәуелсіздік'],['Проверочный','ru','Тауелсиздик'],['Тексеру','kk','Тәуелсіздік']]) {
        const result=await request('/geo/address-suggestions?city='+encodeURIComponent('Астана')+'&search='+encodeURIComponent(search+' '+house)+'&lang='+lang);
        assert.equal(result.status,200);
        assert.equal(result.json.data.suggestions.find((row:any)=>row.id===id)?.street,street);
      }
      const exact=await request('/geo/connected-houses?id='+id);
      assert.equal(exact.status,200);assert.equal(exact.json.data.length,1);
      assert.equal(exact.json.data[0].status,'ACTIVE');
      assert.ok(exact.json.data[0].address.includes(house));
      assert.equal(exact.json.data[0].id,id);
      assert.equal((await request('/geo/connected-houses?id=not-a-uuid')).status,400);
      await db.query('DELETE FROM connected_houses WHERE id=$1',[id]);
    });
    await t.test('priced add-ons keep a booking awaiting payment before cleaner search',async()=>{
      const packageId=randomUUID(),purchaseId=randomUUID(),addonId=randomUUID();
      await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,months,base_price,price_per_m2) VALUES($1,'Пакет допов',4,1,4000,100)",[packageId]);
      await db.query("INSERT INTO catalog_addons(id,title_ru,price,duration_minutes) VALUES($1,'Проверочная допуслуга',4300,15)",[addonId]);
      await db.query("INSERT INTO customer_packages(id,customer_id,package_id,total_cleanings,available_cleanings,status) VALUES($1,$2,$3,4,4,'active')",[purchaseId,customer,packageId]);
      try {
        const unknown=await request('/orders','POST',{customerPackageId:purchaseId,date:'2032-10-14',startTime:'10:00',addonsDetailed:[{label:'Несуществующая услуга',quantity:1}]},true);
        assert.equal(unknown.status,400);
        const created=await request('/orders','POST',{customerPackageId:purchaseId,date:'2032-10-14',startTime:'10:00',addonsDetailed:[{key:addonId,label:'Проверочная допуслуга',quantity:2}]},true);
        assert.equal(created.status,201);
        const order=created.json.data.order;
        assert.equal(order.status,'pending_payment');
        assert.equal(Number(order.addon_amount),8600);
        assert.equal(created.json.data.offer,null);
        assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM order_offers WHERE order_id=$1',[order.id])).rows[0].n,0);
        const lines=(await db.query('SELECT quantity,payment_status FROM order_addons WHERE order_id=$1',[order.id])).rows;
        assert.equal(Number(lines[0].quantity),2);
        assert.equal(lines[0].payment_status,'pending');
        await db.query('DELETE FROM service_orders WHERE id=$1',[order.id]);
      } finally {
        await db.query('DELETE FROM customer_packages WHERE id=$1',[purchaseId]);
        await db.query('DELETE FROM catalog_addons WHERE id=$1',[addonId]);
        await db.query('DELETE FROM catalog_packages WHERE id=$1',[packageId]);
      }
    });
    await t.test('BCC sandbox form and callbacks verify bank result without fulfilling real orders',async()=>{
      const paymentId=randomUUID(),orderId=randomUUID();
      const previous={bccMode:env.bccMode,bccNotifyUrl:env.bccNotifyUrl,publicApiUrl:env.publicApiUrl,bccNotifyUser:env.bccNotifyUser,bccNotifyPassword:env.bccNotifyPassword};
      const originalFetch=global.fetch;
      Object.assign(env,{bccMode:'test',bccNotifyUrl:'https://domly.kz:443/api/v1/payments/bcc/webhook',publicApiUrl:'https://domly.kz',bccNotifyUser:'',bccNotifyPassword:''});
      await db.query("INSERT INTO service_orders(id,customer_id,status,payable_amount) VALUES($1,$2,'pending_payment',350)",[orderId,customer]);
      await db.query("INSERT INTO payments(id,customer_id,order_id,provider,status,amount,payload) VALUES($1,$2,$3,'kaspi','invoice_requested',350,'{\"kind\":\"addon_edit_checkout\"}')",[paymentId,customer,orderId]);
      try {
        const methods=await request('/payments/methods');assert.equal(methods.json.data.online,true);assert.equal(methods.json.data.onlineTest,true);
        assert.equal((await request('/payments/'+paymentId+'/bcc-session','POST',{},true)).status,400,'an already queued Kaspi surcharge cannot also open BCC');
        assert.equal((await db.query('SELECT provider FROM payments WHERE id=$1',[paymentId])).rows[0].provider,'kaspi');
        await db.query("UPDATE payments SET status='pending' WHERE id=$1",[paymentId]);
        const session=await request('/payments/'+paymentId+'/bcc-session','POST',{},true);
        assert.equal(session.status,200);
        assert.equal((await db.query('SELECT payload FROM payments WHERE id=$1',[paymentId])).rows[0].payload.addonCheckoutSelected,true);
        assert.match(session.json.data.paymentHtml,/test3ds.bcc.kz:5445/);
        assert.equal(session.json.data.testMode,true);
        const reference=session.json.data.providerPayload.ORDER;
        const repeated=await request('/payments/'+paymentId+'/bcc-session','POST',{},true);
        assert.equal(repeated.json.data.providerPayload.ORDER,reference);
        let bankResponse:any={ORDER:reference,TERMINAL:'88888881',AMOUNT:'350.00',CURRENCY:'398',ACTION:'0',RC:'00'};
        global.fetch=(async(input:any,init:any)=>String(input).startsWith('https://test3ds.bcc.kz:5445/')
          ? new Response(JSON.stringify(bankResponse),{status:200,headers:{'Content-Type':'application/json'}}) : originalFetch(input,init)) as typeof fetch;
        const callback=await originalFetch(base+'/payments/bcc/webhook',{method:'POST',headers:{'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({ORDER:reference,ACTION:'0',RC:'00'})});
        assert.equal(callback.status,200);
        assert.equal((await callback.json()).data.bankStatus,'paid');
        const saved=(await db.query('SELECT * FROM payments WHERE id=$1',[paymentId])).rows[0];
        assert.equal(saved.status,'pending');assert.equal(saved.payload.bccBankStatus,'paid');
        assert.equal((await db.query('SELECT status FROM service_orders WHERE id=$1',[orderId])).rows[0].status,'pending_payment');
        assert.equal(Number((await db.query('SELECT COUNT(*) AS n FROM order_offers WHERE order_id=$1',[orderId])).rows[0].n),0);
        bankResponse={...bankResponse,AMOUNT:'999.00'};
        assert.equal((await request('/payments/bcc/webhook','POST',{ORDER:reference,ACTION:'0',RC:'00'})).status,502);
        bankResponse={ACTION:'0',RC:'00'};
        assert.equal((await request('/payments/bcc/webhook','POST',{ORDER:reference,ACTION:'0',RC:'00'})).status,502);
        bankResponse={ORDER:reference,TERMINAL:'88888881',ACTION:'2',RC:'05'};
        assert.equal((await request('/payments/bcc/webhook','POST',{ORDER:reference,ACTION:'0',RC:'00'})).status,200);
        assert.equal((await db.query('SELECT status FROM payments WHERE id=$1',[paymentId])).rows[0].status,'rejected');
      } finally {
        global.fetch=originalFetch;Object.assign(env,previous);
        await db.query('DELETE FROM payment_events WHERE payment_id=$1',[paymentId]);
        await db.query('DELETE FROM payments WHERE id=$1',[paymentId]);
        await db.query('DELETE FROM service_orders WHERE id=$1',[orderId]);
      }
    });
    await t.test('live BCC callbacks require auth and bank confirmation, fulfill once and record paid date',async()=>{
      const pkg=randomUUID(),purchase=randomUUID(),payment=randomUUID(),reference='98'+Date.now();
      const previous=Object.fromEntries(['bccMode','bccGatewayUrl','bccMerchantId','bccTerminalId','bccPrivateKey','bccNotifyUrl','bccReturnUrl','publicApiUrl','bccNotifyUser','bccNotifyPassword'].map(key=>[key,(env as any)[key]]));
      const originalFetch=global.fetch;
      Object.assign(env,{bccMode:'live',bccGatewayUrl:'https://3dsecure.bcc.kz/webview',bccMerchantId:'FIXTURE',bccTerminalId:'90040001',bccPrivateKey:'1234567890ABCDEF1234567890ABCDEF',bccNotifyUrl:'https://domly.kz:443/api/v1/payments/bcc/webhook',bccReturnUrl:'https://domly.kz/customer/',publicApiUrl:'https://domly.kz',bccNotifyUser:'fixture-user',bccNotifyPassword:'fixture-pass'});
      let response:any={ORDER:reference,TERMINAL:'90040001',AMOUNT:'350.00',CURRENCY:'398',ACTION:'3',RC:'-33'},calls=0;
      global.fetch=(async(input:any,init:any)=>{
        if(String(input)==='https://3dsecure.bcc.kz/webview'){
          calls++;assert.equal(init.method,'POST');const fields=new URLSearchParams(init.body);assert.equal(fields.get('TRTYPE'),'90');assert.equal(fields.get('ORDER'),reference);assert.ok(fields.get('P_SIGN'));
          return new Response(JSON.stringify(response),{status:200,headers:{'Content-Type':'application/json'}});
        }return originalFetch(input,init);
      }) as typeof fetch;
      const callback=async(auth=true)=>{
        const headers:any={'Content-Type':'application/x-www-form-urlencoded'};
        if(auth)headers.Authorization='Basic '+Buffer.from('fixture-user:fixture-pass').toString('base64');
        const res=await originalFetch(base+'/payments/bcc/webhook',{method:'POST',headers,body:new URLSearchParams({ORDER:reference,ACTION:'0',RC:'00'})});
        return {status:res.status,json:await res.json() as any};
      };
      try{
        await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,months,base_price,price_per_m2) VALUES($1,'BCC live fixture',4,1,0,0)",[pkg]);
        await db.query("INSERT INTO customer_packages(id,customer_id,package_id,total_cleanings,available_cleanings,status) VALUES($1,$2,$3,4,4,'pending_payment')",[purchase,customer,pkg]);
        await db.query("INSERT INTO payments(id,customer_id,customer_package_id,provider,status,amount,external_id,payload) VALUES($1,$2,$3,'bcc','pending',350,$4,$5)",[payment,customer,purchase,reference,{bccTestMode:false,providerPayload:{ORDER:reference,TERMINAL:'90040001'}}]);
        assert.equal((await callback(false)).status,401);assert.equal(calls,0);
        assert.equal((await callback()).status,200);assert.equal((await db.query('SELECT status FROM payments WHERE id=$1',[payment])).rows[0].status,'pending');
        response={...response,ACTION:'0',RC:'00',AMOUNT:'999.00'};assert.equal((await callback()).status,502);
        response.AMOUNT='350.00';
        const paid=await callback();assert.equal(paid.status,200,JSON.stringify(paid.json));
        let saved=(await db.query('SELECT * FROM payments WHERE id=$1',[payment])).rows[0];assert.equal(saved.status,'paid');assert.ok(saved.paid_at);assert.ok(saved.applied_at);assert.equal(saved.approval_source,'bcc');
        const originalPaidAt=new Date(saved.paid_at).getTime();
        const wallet=(await db.query('SELECT * FROM customer_packages WHERE id=$1',[purchase])).rows[0];assert.equal(wallet.status,'active');assert.equal(wallet.purchase_payment_id,payment);assert.equal(wallet.available_cleanings,4);
        assert.equal((await callback()).status,200);
        saved=(await db.query('SELECT * FROM payments WHERE id=$1',[payment])).rows[0];assert.equal(new Date(saved.paid_at).getTime(),originalPaidAt);
        assert.equal((await db.query('SELECT available_cleanings FROM customer_packages WHERE id=$1',[purchase])).rows[0].available_cleanings,4);
        assert.equal(Number((await db.query("SELECT COUNT(*) FROM audit_logs WHERE action='payment.applied' AND entity_id=$1",[payment])).rows[0].count),1);
      }finally{
        global.fetch=originalFetch;Object.assign(env,previous);
        await db.query('DELETE FROM notifications WHERE target_id=ANY($1::text[])',[[purchase,payment]]);
        await db.query('DELETE FROM audit_logs WHERE entity_id=$1',[payment]);
        await db.query('DELETE FROM payment_events WHERE payment_id=$1',[payment]);
        await db.query('DELETE FROM notifications WHERE target_id IN (SELECT id::text FROM quality_check_requests WHERE customer_package_id=$1)',[purchase]);
        await db.query('DELETE FROM quality_check_requests WHERE customer_package_id=$1',[purchase]);
        await db.query('DELETE FROM payments WHERE id=$1',[payment]);await db.query('DELETE FROM customer_packages WHERE id=$1',[purchase]);await db.query('DELETE FROM catalog_packages WHERE id=$1',[pkg]);
      }
    });
    await t.test('unbooked package purchase appears in customer orders while awaiting payment and after approval', async () => {
      const pkgId=randomUUID(), purchaseId=randomUUID(), payId=randomUUID();
      await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,months,base_price,price_per_m2) VALUES($1,'Пакет проверки',4,1,4000,100)",[pkgId]);
      await db.query("INSERT INTO customer_packages(id,customer_id,package_id,total_cleanings,available_cleanings) VALUES($1,$2,$3,4,4)",[purchaseId,customer,pkgId]);
      await db.query("INSERT INTO payments(id,customer_id,customer_package_id,provider,status,amount) VALUES($1,$2,$3,'kaspi','invoice_requested',4000)",[payId,customer,purchaseId]);
      const pending=await request('/orders','GET',undefined,true);
      assert.equal(pending.status,200);
      assert.equal(pending.json.data.find((item:any)=>item.id===payId)?.status,'pending_payment');
      await db.query("UPDATE payments SET status='paid' WHERE id=$1",[payId]);
      const paid=await request('/orders','GET',undefined,true);
      assert.equal(paid.json.data.find((item:any)=>item.id===payId)?.status,'pending_assignment');
      await db.query('DELETE FROM payments WHERE id=$1',[payId]);
      await db.query('DELETE FROM customer_packages WHERE id=$1',[purchaseId]);
      await db.query('DELETE FROM catalog_packages WHERE id=$1',[pkgId]);
    });
    await t.test('banner creation, metadata, hidden visibility, editing and deletion', async () => {
      assert.equal((await request('/admin/banners','POST',{titleRu:''})).status,400);
      assert.equal((await request('/admin/banners','POST',{titleRu:'No access'},true)).status,403);
      const created=await request('/admin/banners','POST',{
        titleRu:'Тестовый баннер',subtitleRu:'Краткий текст',descriptionRu:'Подробности',
        imageUrl:env.minioPublicUrl+'/promo_banners/test.jpg',ctaLabelRu:'Пакеты',
        targetType:'route',targetValue:'/client/package-selection',active:false,
      });
      assert.equal(created.status,201);
      const id=created.json.data.id;
      try {
        assert.equal(created.json.data.placement,'home_top');
        assert.equal(created.json.data.subtitle_ru,'Краткий текст');
        assert.equal(created.json.data.cta_label_ru,'Пакеты');
        assert.match(created.json.data.image_url,/\/api\/v1\/files\/media\?/);
        assert.ok((await request('/admin/banners')).json.data.some((row:any)=>row.id===id));
        assert.ok(!(await request('/catalog/banners')).json.data.some((row:any)=>row.id===id));
        const edited=await request('/admin/banners/'+id,'PATCH',{active:true,targetType:'external',targetValue:'https://domly.kz',ctaLabelRu:'Открыть'});
        assert.equal(edited.status,200);
        assert.equal(edited.json.data.subtitle_ru,'Краткий текст');
        const published=(await request('/catalog/banners')).json.data.find((row:any)=>row.id===id);
        assert.equal(published.target_value,'https://domly.kz');
        assert.equal(published.cta_label_ru,'Открыть');
        assert.match(published.image_url,/\/api\/v1\/files\/media\?/);
        assert.equal((await request('/admin/banners/'+id,'PATCH',{imageUrl:'',subtitleRu:'',ctaLabelRu:''})).status,200);
        assert.equal((await request('/admin/banners/'+id,'DELETE',undefined,true)).status,403);
        assert.equal((await request('/admin/banners/'+id,'DELETE')).status,200);
        assert.ok(!(await request('/admin/banners')).json.data.some((row:any)=>row.id===id));
      } finally { await db.query('DELETE FROM banners WHERE id=$1',[id]); }
    });
    await t.test('promotions accept any package and preserve reward and presentation',async()=>{
      const packageId=randomUUID();
      await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,base_price) VALUES($1,'Тестовый пакет',1,10000)",[packageId]);
      const ids:string[]=[];
      try {
        assert.equal((await request('/admin/promotions','POST',{titleRu:'',packageId:''})).status,400);
        assert.equal((await request('/admin/promotions','POST',{titleRu:'Bad',packageId:'invalid'})).status,400);
        assert.equal((await request('/admin/promotions','POST',{titleRu:'Bad',rewardType:'percent',rewardValue:101})).status,400);
        assert.equal((await request('/admin/promotions','POST',{titleRu:'No access'},true)).status,403);
        for(const type of ['fixed','percent']) {
          const value=type==='fixed'?15000:10;
          const created=await request('/admin/promotions','POST',{titleRu:'Тест акции',descriptionRu:'Кратко',packageId:'',rewardType:type,rewardValue:value,maxBonusSpendPercent:50,oncePerCustomer:true,active:false,presentation:{fullInfo:'Подробно',features:['Окна'],exclusions:['Балкон'],homeBannerImageUrl:env.minioPublicUrl+'/promo_banners/promotion.jpg',showBannerTitle:false,rewardTarget:'addons'}});
          assert.equal(created.status,201);
          const row=created.json.data;ids.push(row.id);
          assert.equal(row.package_id,null);assert.equal(row.reward_type,type);assert.equal(Number(row.reward_value),value);assert.equal(row.active,false);
          assert.equal(row.presentation.fullInfo,'Подробно');assert.deepEqual(row.presentation.features,['Окна']);assert.equal(row.presentation.showBannerTitle,false);
          assert.match(row.presentation.homeBannerImageUrl,/\/api\/v1\/files\/media\?/);
          assert.ok((await request('/admin/promotions')).json.data.some((item:any)=>item.id===row.id));
          assert.equal((await request('/admin/promotions/'+row.id,'PATCH',{packageId,active:true})).status,200);
          assert.equal((await request('/admin/promotions/'+row.id,'PATCH',{packageId:null,descriptionRu:'Обновлено'})).json.data.package_id,null);
          const updated=(await request('/admin/promotions')).json.data.find((item:any)=>item.id===row.id);
          assert.equal(updated.presentation.fullInfo,'Подробно');
          await db.query('INSERT INTO promotion_redemptions(promotion_id,customer_id,reward_amount) VALUES($1,$2,100)',[row.id,customer]);
          assert.equal((await request('/admin/promotions/'+row.id,'DELETE')).status,200);
          assert.ok(!(await request('/admin/promotions')).json.data.some((item:any)=>item.id===row.id));
          assert.equal((await db.query('SELECT id FROM promotion_redemptions WHERE promotion_id=$1',[row.id])).rowCount,1);
          assert.equal((await request('/admin/promotions/'+row.id+'/active','PATCH',{active:true})).status,404);
        }
      } finally {
        for(const id of ids)await db.query('DELETE FROM promotions WHERE id=$1',[id]);
        await db.query('DELETE FROM catalog_packages WHERE id=$1',[packageId]);
      }
    });
    await t.test('quarterly gift follows the paid monthly frequency and leaves earlier purchases untouched',async()=>{
      const catalog=randomUUID(), old=randomUUID(), fresh=randomUUID(), oldPayment=randomUUID(), payment=randomUUID();
      let promotion:string|undefined;
      try {
        await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,months,base_price,features) VALUES($1,'Квартальный тест',2,3,12000,$2)",[catalog,{isQuarterly:true}]);
        const created=await request('/admin/promotions','POST',{titleRu:'Подарочный месяц',packageId:catalog,rewardType:'gift_cleanings',rewardValue:0,presentation:{giftMonths:1,giftMatchingMonthly:true,showOnHome:false},active:true});
        assert.equal(created.status,201,JSON.stringify(created.json));promotion=created.json.data.id;
        const catalogOffer = async () => {
          const response = await request('/catalog/packages');
          assert.equal(response.status, 200);
          return response.json.data.find((pkg: any) => pkg.id === catalog).gift_offers;
        };
        assert.deepEqual((await catalogOffer()).map((offer: any) => ({
          matchingMonthly: offer.matchingMonthly, months: offer.months,
        })), [{matchingMonthly:true, months:1}]);
        const nativePackage = async () => {
          const response = await fetch(base+'/catalog/packages', {headers:{'User-Agent':'Dart/3.12 (dart:io)'}});
          assert.equal(response.status, 200);
          const payload = await response.json() as any;
          return payload.data.find((pkg: any) => pkg.id === catalog);
        };
        const promoted = await nativePackage();
        assert.equal(promoted.name_ru, '🎁 +2/4/8 · Квартальный тест');
        assert.match(promoted.features.shortInfo, /2 → \+2, 4 → \+4, 8 → \+8/);
        assert.equal((await request('/admin/promotions/'+promotion+'/active','PATCH',{active:false})).status,200);
        assert.deepEqual(await catalogOffer(), []);
        assert.equal((await nativePackage()).name_ru, 'Квартальный тест');
        assert.equal((await request('/admin/promotions/'+promotion+'/active','PATCH',{active:true})).status,200);
        for(const [id,pay,state] of [[old,oldPayment,'paid'],[fresh,payment,'pending']]){
          await db.query("INSERT INTO customer_packages(id,customer_id,package_id,total_cleanings,available_cleanings,months) VALUES($1,$2,$3,12,12,3)",[id,customer,catalog]);
          await db.query("INSERT INTO payments(id,customer_id,customer_package_id,provider,status,amount,paid_at) VALUES($1,$2,$3,'kaspi',$4::payment_status,12000,CASE WHEN $4::payment_status='paid' THEN NOW()-INTERVAL '1 day' END)",[pay,customer,id,state]);
        }
        await db.query("UPDATE customer_packages SET status='active',purchase_payment_id=$2 WHERE id=$1",[old,oldPayment]);
        for(let i=0;i<2;i++){
          const confirm=await request('/payments/'+payment+'/confirm','POST',{});
          assert.equal(confirm.status,200,JSON.stringify(confirm.json));
        }
        const previous=await refreshPackageUsage(db,old);
        assert.equal(previous.periods.length,3);
        const gifted=await refreshPackageUsage(db,fresh);
        assert.deepEqual(gifted.periods.map(p=>Number(p.quota)),[4,4,4,4]);
        assert.equal(Number(gifted.pkg.total_cleanings),16);
        assert.equal(Number(gifted.pkg.available_cleanings),16);
        assert.ok(gifted.periods[3].promotion_redemption_id);
        assert.equal(new Date(gifted.periods[2].ends_at).getTime(),new Date(gifted.periods[3].starts_at).getTime());
      }finally{
        await db.query('DELETE FROM quality_check_requests WHERE customer_package_id=ANY($1::uuid[])',[[old,fresh]]);
        await db.query("UPDATE customer_packages SET purchase_payment_id=NULL WHERE id=ANY($1::uuid[])",[[old,fresh]]);
        await db.query('DELETE FROM payments WHERE id=ANY($1::uuid[])',[[oldPayment,payment]]);
        await db.query('DELETE FROM customer_packages WHERE id=ANY($1::uuid[])',[[old,fresh]]);
        if(promotion)await db.query('DELETE FROM promotions WHERE id=$1',[promotion]);
        await db.query('DELETE FROM catalog_packages WHERE id=$1',[catalog]);
      }
    });
    await t.test('admin session refresh rotates tokens and preserves access after reopening',async()=>{
      const original=signRefreshToken({id:admin,role:'superadmin',phone:'fixture'});
      await db.query("INSERT INTO refresh_sessions(user_id,token_hash,expires_at) VALUES($1,$2,NOW()+INTERVAL '30 days')",[admin,hashToken(original)]);
      let token=original;
      for(let i=0;i<3;i++) {
        const response=await request('/auth/refresh','POST',{refreshToken:token});
        assert.equal(response.status,200);
        const next=response.json.data;
        assert.notEqual(next.refreshToken,token);
        assert.equal(verifyAccessToken(next.accessToken).id,admin);
        assert.equal((await fetch(base+'/admin/quality',{headers:{Authorization:'Bearer '+next.accessToken}})).status,200);
        assert.equal((await request('/auth/refresh','POST',{refreshToken:token})).status,401);
        token=next.refreshToken;
      }
      assert.equal((await request('/auth/refresh','POST',{refreshToken:'invalid'})).status,401);
    });
    await t.test('order start confirmation, completion, ownership and retry are consistent',async()=>{
      const order=randomUUID();
      await db.query("INSERT INTO service_orders(id,customer_id,cleaner_id,status) VALUES($1,$2,$3,'assigned')",[order,customer,cleaner]);
      async function cleanerRequest(path:string,body:object) {
        const token=signAccessToken({id:cleaner,role:'cleaner',phone:'fixture'});
        const res=await fetch(base+path,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
        return {status:res.status,json:await res.json() as any};
      }
      try {
        const other=randomUUID();
        await db.query("INSERT INTO app_users(id,phone,role,status) VALUES($1,$2,'customer','approved')",[other,'order-owner-'+other]);
        try {
          const token=signAccessToken({id:other,role:'customer',phone:'fixture'});
          for (const path of ['cancel','confirm-start']) {
            const res=await fetch(base+`/orders/${order}/${path}`,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({confirmed:true})});
            assert.ok([403,404].includes(res.status));
          }
          assert.equal((await db.query('SELECT status FROM service_orders WHERE id=$1',[order])).rows[0].status,'assigned');
        } finally {await db.query('DELETE FROM app_users WHERE id=$1',[other]);}
        assert.equal((await cleanerRequest(`/orders/${order}/status`,{status:'completed'})).status,409);
        assert.equal((await cleanerRequest(`/orders/${order}/photo-report`,{photoUrls:['a','b','c']})).status,409);
        const start=await cleanerRequest(`/orders/${order}/status`,{status:'in_progress'});
        assert.equal(start.status,200);
        assert.equal(start.json.data.status,'start_pending');
        assert.equal(start.json.data.start_requires_customer_confirmation,true);
        assert.equal((await request(`/orders/${order}/confirm-start`,'POST',{confirmed:false},true)).status,200);
        assert.equal((await cleanerRequest(`/orders/${order}/status`,{status:'in_progress'})).status,200);
        const confirm=await request(`/orders/${order}/confirm-start`,'POST',{confirmed:true},true);
        assert.equal(confirm.status,200);
        assert.equal(confirm.json.data.order.status,'in_progress');
        assert.equal(confirm.json.data.order.cleaning_start_confirmed,true);
        assert.ok(confirm.json.data.order.started_at);
        const count=Number((await db.query('SELECT COUNT(*) AS count FROM notifications WHERE target_id=$1',[order])).rows[0].count);
        assert.equal((await request(`/orders/${order}/confirm-start`,'POST',{confirmed:true},true)).status,200);
        assert.equal(Number((await db.query('SELECT COUNT(*) AS count FROM notifications WHERE target_id=$1',[order])).rows[0].count),count);
        assert.equal((await request(`/orders/${order}/photo-report`,'GET',undefined,true)).json.data.canSubmit,true);
        assert.equal((await cleanerRequest(`/orders/${order}/status`,{status:'completed'})).status,409);
        assert.equal((await cleanerRequest(`/orders/${order}/photo-report`,{photoUrls:['a','b','c']})).status,400);
        const photoKey='photo_reports/'+cleaner+'/'+randomUUID()+'.jpg';
        const photoUrl=env.minioPublicUrl.replace(/\/$/,'')+'/'+photoKey;
        await db.query("INSERT INTO files(owner_id,bucket,object_key,mime_type,public_url) VALUES($1,$2,$3,'image/jpeg',$4)",[cleaner,env.minioBucket,photoKey,photoUrl]);
        assert.equal((await cleanerRequest(`/orders/${order}/photo-report`,{photoUrls:[photoUrl,photoUrl,photoUrl]})).status,201);
        assert.equal((await cleanerRequest(`/orders/${order}/status`,{status:'completed'})).status,409);
        assert.equal((await cleanerRequest(`/orders/${order}/checklist`,{completedTasks:defaultRequiredTasks.slice(0,1),note:'Проверка заметки'})).status,200);
        assert.equal((await cleanerRequest(`/orders/${order}/status`,{status:'completed'})).status,409);
        const draft=await request(`/orders/${order}/checklist`,'GET');
        assert.equal(draft.json.data.items.filter((i:any)=>i.required&&!i.checked).length,4);
        assert.equal(draft.json.data.report.note,'Проверка заметки');
        // A legacy draft retained only checked rows; opening it must restore missing requirements.
        await db.query('DELETE FROM checklist_report_items WHERE report_id=$1 AND NOT checked',[draft.json.data.report.id]);
        await db.query('UPDATE checklist_reports SET requirements_initialized=FALSE WHERE id=$1',[draft.json.data.report.id]);
        const restored=await request(`/orders/${order}/checklist`,'GET');
        assert.equal(restored.json.data.items.filter((i:any)=>i.required).length,5);
        assert.equal(restored.json.data.items.filter((i:any)=>i.checked).length,1);
        assert.equal((await cleanerRequest(`/orders/${order}/checklist`,{completedTasks:defaultRequiredTasks})).status,200);
        const reportId=draft.json.data.report.id;
        await db.query("INSERT INTO checklist_report_items(report_id,title_ru,required) VALUES($1,'Доп. услуга: Мытьё окон',TRUE)",[reportId]);
        assert.equal((await cleanerRequest(`/orders/${order}/status`,{status:'completed'})).status,409);
        assert.equal((await cleanerRequest(`/orders/${order}/checklist`,{completedTasks:defaultRequiredTasks,addons:['Мытьё окон']})).status,200);
        assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM checklist_report_items WHERE report_id=$1 AND required AND NOT checked',[reportId])).rows[0].n,0);
        assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM checklist_report_items WHERE report_id=$1',[reportId])).rows[0].n,6);
        const complete=await cleanerRequest(`/orders/${order}/status`,{status:'completed'});
        assert.equal(complete.status,200);
        assert.equal(complete.json.data.status,'in_progress');
        const pending=(await request('/quality','GET',undefined,true)).json.data.pending;
        assert.equal(pending.id,order);
        assert.equal((await request('/quality','POST',{kind:'accepted',orderId:order,revision:pending.revision},true)).status,200);
        assert.ok((await db.query('SELECT completed_at FROM service_orders WHERE id=$1',[order])).rows[0].completed_at);
        assert.equal((await request(`/orders/${order}/photo-report`,'GET',undefined,true)).json.data.canSubmit,false);
        assert.equal((await cleanerRequest(`/orders/${order}/status`,{status:'completed'})).status,200);
        assert.equal((await cleanerRequest(`/orders/${order}/status`,{status:'in_progress'})).status,409);
        assert.equal((await request(`/orders/${order}/reschedule`,'POST',{date:'2030-01-01',time:'10:00'},true)).status,409);
        assert.equal((await request(`/orders/${order}/cancel`,'POST',{},true)).status,404);
        const history=(await db.query('SELECT new_status FROM order_status_history WHERE order_id=$1 ORDER BY created_at',[order])).rows.map((row:any)=>row.new_status);
        assert.deepEqual(history,['start_pending','assigned','start_pending','in_progress','completed']);
        const notices=(await db.query('SELECT user_id,title_ru FROM notifications WHERE target_id=$1',[order])).rows;
        assert.ok(notices.some((row:any)=>row.user_id===customer&&row.title_ru==='Уборка завершена'));
        assert.ok(notices.every((row:any)=>[customer,cleaner].includes(row.user_id)));
      } finally {
        await db.query('DELETE FROM notifications WHERE target_id=$1',[order]);
        await db.query('DELETE FROM service_orders WHERE id=$1',[order]);
      }
    });
    await t.test('cancelled package purchase disappears from orders after reload but its invoice stays in history',async()=>{
      const owner=randomUUID(),pkg=randomUUID(),purchase=randomUUID(),invoice=randomUUID();
      const send=async(path:string,method='GET')=>{
        const response=await fetch(base+path,{method,headers:{Authorization:'Bearer '+signAccessToken({id:owner,role:'customer',phone:'fixture'}),'Content-Type':'application/json'},body:method==='POST'?'{}':undefined});
        return {status:response.status,json:await response.json() as any};
      };
      try {
        await db.query("INSERT INTO app_users(id,phone,role) VALUES($1,$2,'customer')",[owner,'cancel-package-'+owner]);
        await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,base_price) VALUES($1,'Квартальный пакет',4,100)",[pkg]);
        await db.query("INSERT INTO customer_packages(id,customer_id,package_id,total_cleanings,available_cleanings,status) VALUES($1,$2,$3,4,0,'pending_payment')",[purchase,owner,pkg]);
        await db.query("INSERT INTO payments(id,customer_id,customer_package_id,provider,status,amount) VALUES($1,$2,$3,'kaspi','invoice_requested',100)",[invoice,owner,purchase]);
        assert.ok((await send('/orders')).json.data.some((o:any)=>o.id===invoice && o.view_kind==='package_purchase'));
        assert.equal((await request('/payments/'+invoice+'/cancel-purchase','POST',{},true)).status,404);
        const cancelled=await send('/payments/'+invoice+'/cancel-purchase','POST');
        assert.equal(cancelled.status,200);assert.equal(cancelled.json.data.cancelled,true);
        for(let reload=0;reload<2;reload++)assert.ok(!(await send('/orders')).json.data.some((o:any)=>o.customer_package_id===purchase));
        const history=(await send('/payments/my')).json.data.find((p:any)=>p.id===invoice);
        assert.ok(history);assert.equal(history.status,'cancelled');
        assert.equal((await send('/payments/'+invoice+'/cancel-purchase','POST')).status,200);
      } finally {
        await db.query('DELETE FROM payments WHERE customer_id=$1',[owner]);
        await db.query('DELETE FROM customer_packages WHERE id=$1',[purchase]);
        await db.query('DELETE FROM catalog_packages WHERE id=$1',[pkg]);
        await db.query('DELETE FROM audit_logs WHERE actor_id=$1 OR entity_id=$1::text',[owner]);
        await db.query('DELETE FROM app_users WHERE id=$1',[owner]);
      }
    });
    await t.test('admin lists every visit with details and can assign or cancel unassigned orders',async()=>{
      const owner=randomUUID(),worker=randomUUID(),address=randomUUID(),pkg=randomUUID(),purchase=randomUUID(),addon=randomUUID();
      const orders=[randomUUID(),randomUUID()],payments=[randomUUID(),randomUUID()];
      const phone='admin-order-owner-'+owner;
      try {
        await db.query("INSERT INTO app_users(id,phone,role,status,full_name) VALUES($1,$2,'customer','approved','Клиент заказа'),($3,$4,'cleaner','approved','Уборщица заказа')",[owner,phone,worker,'admin-order-worker-'+worker]);
        await db.query("INSERT INTO cleaner_profiles(user_id,verification_status) VALUES($1,'approved')",[worker]);
        await approvedFixtureShift(worker,'2038-01-01');
        await db.query("INSERT INTO customer_addresses(id,user_id,city,street,house,apartment,area) VALUES($1,$2,'Астана','Тестовая','1','12',100)",[address,owner]);
        await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,base_price) VALUES($1,'Пакет заказа',4,800)",[pkg]);
        await db.query("INSERT INTO customer_packages(id,customer_id,package_id,address_id,total_cleanings,available_cleanings,status) VALUES($1,$2,$3,$4,4,4,'active')",[purchase,owner,pkg,address]);
        for(const id of orders)await db.query("INSERT INTO service_orders(id,customer_id,package_id,address_id,status,scheduled_date,start_time,end_time,area,total_amount) VALUES($1,$2,$3,$4,'waiting_cleaner','2038-01-01','08:00','10:00',100,200)",[id,owner,pkg,address]);
        await db.query("INSERT INTO catalog_addons(id,title_ru,price) VALUES($1,'Окна',20)",[addon]);
        await db.query("INSERT INTO order_addons(order_id,addon_id,quantity,price,payment_status) VALUES($1,$2,2,20,'paid')",[orders[0],addon]);
        await db.query("INSERT INTO payments(id,customer_id,order_id,provider,status,amount) VALUES($1,$2,$3,'kaspi','paid',200)",[payments[0],owner,orders[0]]);
        await db.query("INSERT INTO payments(id,customer_id,customer_package_id,provider,status,amount) VALUES($1,$2,$3,'kaspi','paid',800)",[payments[1],owner,purchase]);
        await db.query("INSERT INTO order_offers(order_id,cleaner_id,status,expires_at) VALUES($1,$2,'offered',NOW()+INTERVAL '2 minutes')",[orders[0],worker]);
        const list=await request('/admin/orders?search='+phone);
        assert.equal(list.status,200);assert.equal(list.json.data.length,2);
        const row=list.json.data.find((o:any)=>o.id===orders[0]);
        assert.equal(row.customer_name,'Клиент заказа');assert.equal(row.customer_phone,phone);
        assert.equal(row.street,'Тестовая');assert.equal(row.package_name_ru,'Пакет заказа');
        assert.equal(row.latest_payment_status,'paid');assert.equal(row.addons[0].label,'Окна');
        const first=(await request('/admin/orders?search='+phone+'&limit=1&offset=0')).json.data;
        const second=(await request('/admin/orders?search='+phone+'&limit=1&offset=1')).json.data;
        assert.equal(first.length,1);assert.equal(second.length,1);assert.notEqual(first[0].id,second[0].id);
        const purchases=await request('/admin/packagePurchases?search='+phone);
        assert.equal(purchases.status,200);assert.equal(purchases.json.data[0].id,purchase);
        assert.equal(purchases.json.data[0].latest_payment_status,'paid');
        const purchaseDetails=await request('/admin/packagePurchases/'+purchase+'/details');
        assert.equal(purchaseDetails.status,200);assert.equal(purchaseDetails.json.data.payments[0].id,payments[1]);
        assert.equal((await request('/admin/packagePurchases/'+purchase+'/details','GET',undefined,true)).status,403);
        assert.equal((await request('/admin/orders/'+orders[0]+'/assign-cleaner','POST',{cleanerId:worker})).status,200);
        const details=await request('/admin/orders/'+orders[0]+'/details');
        assert.equal(details.status,200);assert.equal(details.json.data.order.cleaner_id,worker);
        assert.equal(details.json.data.payments[0].id,payments[0]);
        assert.equal(details.json.data.offers[0].status,'expired');
        assert.equal(details.json.data.history.at(-1).new_status,'assigned');
        assert.equal((await request('/admin/orders/'+orders[1],'PATCH',{status:'cancelled'})).status,200);
        assert.equal((await db.query('SELECT status FROM service_orders WHERE id=$1',[orders[1]])).rows[0].status,'cancelled');
        assert.equal((await request('/admin/orders/'+orders[0],'PATCH',{status:'cancelled'})).status,200);
        const ownerToken=signAccessToken({id:owner,role:'customer',phone});
        assert.equal((await fetch(base+'/me',{method:'DELETE',headers:{Authorization:'Bearer '+ownerToken}})).status,200);
        await db.query('UPDATE service_orders SET customer_package_id=$2 WHERE id=ANY($1::uuid[])',[orders,purchase]);
        const deleted=(await request('/admin/users?search='+phone)).json.data.find((u:any)=>u.id===owner);
        assert.ok(deleted.deleted_at);assert.ok(deleted.restore_until);assert.equal(deleted.paid_package_count,1);
        assert.equal(Number(deleted.remaining_paid_cleanings),4);assert.equal(Number(deleted.paid_total),1000);
        assert.equal(deleted.house,'1');assert.equal(Number(deleted.area),100);assert.ok(deleted.address.includes('Тестовая'));
        assert.ok(deleted.package_names.includes('Пакет заказа'));
        await db.query("UPDATE catalog_packages SET name_ru='Изменённый тариф' WHERE id=$1",[pkg]);
        await db.query("UPDATE customer_addresses SET area=110,verified_area=110 WHERE id=$1",[address]);
        const verified=(await request('/admin/users/'+owner+'/purchases')).json.data.purchases.find((p:any)=>p.id===purchase);
        assert.equal(Number(verified.current_verified_area),110);
        assert.equal(Number(verified.purchased_address.area),100);
        await db.query("UPDATE customer_addresses SET house='2',area=200 WHERE id=$1",[address]);
        const purchaseHistory=await request('/admin/users/'+owner+'/purchases');
        assert.equal(purchaseHistory.status,200);
        assert.ok(purchaseHistory.json.data.customer.deleted_at);
        const saved=purchaseHistory.json.data.purchases.find((p:any)=>p.id===purchase);
        assert.equal(saved.package_name,'Пакет заказа');
        assert.equal(saved.purchased_address.street,'Тестовая');assert.equal(saved.purchased_address.house,'1');
        assert.equal(Number(saved.purchased_address.area),100);assert.equal(saved.available_cleanings,4);
        assert.equal(saved.current_verified_area,null);
        assert.equal(saved.payments.length,2);assert.equal(saved.orders.length,2);
        assert.ok(saved.payments.some((p:any)=>p.status==='paid'&&Number(p.amount)===800));
        assert.equal((await request('/admin/users/'+owner+'/purchases','GET',undefined,true)).status,403);

        assert.equal((await request('/admin/users/'+owner+'/restore','POST',{})).status,200);
        const active=(await request('/admin/users?search='+phone)).json.data.find((u:any)=>u.id===owner);
        assert.equal(active.deleted_at,null);assert.equal(Number(active.remaining_paid_cleanings),4);

      } finally {
        await db.query('DELETE FROM notifications WHERE target_id=ANY($1::text[]) OR user_id=ANY($2::uuid[])',[orders,[owner,worker]]);
        await db.query('DELETE FROM payments WHERE id=ANY($1::uuid[])',[payments]);
        await db.query('DELETE FROM service_orders WHERE id=ANY($1::uuid[])',[orders]);
        await db.query('DELETE FROM customer_packages WHERE id=$1',[purchase]);
        await db.query('DELETE FROM catalog_addons WHERE id=$1',[addon]);
        await db.query('DELETE FROM catalog_packages WHERE id=$1',[pkg]);
        await db.query('DELETE FROM customer_addresses WHERE id=$1',[address]);
        await db.query('DELETE FROM cleaner_profiles WHERE user_id=$1',[worker]);
        await db.query('DELETE FROM audit_logs WHERE actor_id=ANY($1::uuid[]) OR entity_id=$2::text',[[owner,worker],owner]);
        await db.query('DELETE FROM app_users WHERE id=ANY($1::uuid[])',[[owner,worker]]);
      }
    });
    await t.test('cancel searching order expires offers and permits account deletion', async()=>{
      const owner=randomUUID(),order=randomUUID();
      const ownRequest=async(path:string,method='POST')=>fetch(base+path,{method,headers:{
        Authorization:'Bearer '+signAccessToken({id:owner,role:'customer',phone:'fixture'}),
        'Content-Type':'application/json',
      },body:method==='POST'?'{}':undefined});
      try {
        await db.query("INSERT INTO app_users(id,phone,role) VALUES($1,$2,'customer')",[owner,'cancel-search-'+owner]);
        await db.query("INSERT INTO service_orders(id,customer_id,status,scheduled_date,start_time,end_time) VALUES($1,$2,'waiting_cleaner','2031-01-01','10:00','12:00')",[order,owner]);
        await db.query("INSERT INTO order_offers(order_id,cleaner_id,status,expires_at) VALUES($1,$2,'offered',NOW()+INTERVAL '2 minutes')",[order,cleaner]);
        assert.equal((await ownRequest('/me','DELETE')).status,409);
        assert.equal((await request('/orders/'+order+'/cancel','POST',{},true)).status,403);
        assert.equal((await ownRequest('/orders/'+order+'/cancel')).status,200);
        assert.equal((await db.query('SELECT status FROM service_orders WHERE id=$1',[order])).rows[0].status,'cancelled');
        assert.equal((await db.query('SELECT status FROM order_offers WHERE order_id=$1',[order])).rows[0].status,'expired');
        assert.equal(await new SchedulingService(db).offerNextCleaner(order),null);
        assert.equal((await ownRequest('/me','DELETE')).status,200);
        assert.ok((await db.query('SELECT deleted_at FROM app_users WHERE id=$1',[owner])).rows[0].deleted_at);
      } finally {
        await db.query('DELETE FROM notifications WHERE user_id=$1 OR target_id=$2',[owner,order]);
        await db.query('DELETE FROM service_orders WHERE id=$1',[order]);
        await db.query('DELETE FROM audit_logs WHERE actor_id=$1 OR entity_id=$1::text',[owner]);
        await db.query('DELETE FROM app_users WHERE id=$1',[owner]);
      }
    });
    await t.test('admin releases a paid one-off exactly once after cutoff',async()=>{
      const order=randomUUID(),catalog=randomUUID(),pack=randomUUID();
      try{
        await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,base_price) VALUES($1,'Разовый пакет',1,100)",[catalog]);
        await db.query("INSERT INTO customer_packages(id,customer_id,package_id,total_cleanings,available_cleanings,status) VALUES($1,$2,$3,1,0,'active')",[pack,customer,catalog]);
        await db.query("INSERT INTO payments(customer_id,customer_package_id,provider,status,amount,paid_at) VALUES($1,$2,'manual','paid',100,now()-interval '1 day')",[customer,pack]);
        await db.query("INSERT INTO service_orders(id,customer_id,customer_package_id,status,scheduled_date,start_time,end_time) VALUES($1,$2,$3,'assigned',(now() AT TIME ZONE 'Asia/Almaty')::date,'17:30','19:28')",[order,customer,pack]);
        const cancel=(client=false,packageId=pack)=>request('/orders/'+order+'/cancel','POST',{keepVisit:true,packageId},client);
        assert.equal((await cancel(true)).status,403);
        assert.equal((await cancel(false,randomUUID())).status,409);
        const result=await cancel();
        assert.equal(result.status,200,JSON.stringify(result.json));
        assert.equal(result.json.data.visitReturned,true);
        assert.equal((await cancel()).status,404);
        const state=(await db.query(`SELECT cp.available_cleanings,cp.status,p.status payment,o.status visit,o.visit_forfeited_at
          FROM customer_packages cp JOIN payments p ON p.customer_package_id=cp.id JOIN service_orders o ON o.customer_package_id=cp.id WHERE cp.id=$1`,[pack])).rows[0];
        assert.deepEqual(state,{available_cleanings:1,status:'active',payment:'paid',visit:'cancelled',visit_forfeited_at:null});
      }finally{
        await db.query('DELETE FROM notifications WHERE target_id=$1',[order]);
        await db.query('DELETE FROM service_orders WHERE id=$1',[order]);
        await db.query('DELETE FROM payments WHERE customer_package_id=$1',[pack]);
        await db.query('DELETE FROM customer_packages WHERE id=$1',[pack]);
        await db.query('DELETE FROM catalog_packages WHERE id=$1',[catalog]);
      }
    });

    await t.test('Astana reminder, cutoff and explicit forfeiture',async()=>{
      const order=randomUUID(),catalog=randomUUID(),pack=randomUUID();
      const at=(t:string)=>new Date('2035-02-02T'+t+':00+05:00');
      try{
        await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,base_price) VALUES($1,'Квартиры',4,100)",[catalog]);
        await db.query("INSERT INTO customer_packages(id,customer_id,package_id,total_cleanings,available_cleanings,status) VALUES($1,$2,$3,4,3,'active')",[pack,customer,catalog]);
        await db.query("INSERT INTO service_orders(id,customer_id,customer_package_id,status,scheduled_date,start_time,end_time) VALUES($1,$2,$3,'assigned','2035-02-03','10:00','12:00')",[order,customer,pack]);
        const count=async()=> (await db.query("SELECT count(*)::int n FROM notifications WHERE target_id=$1",[order])).rows[0].n;
        await morningVisits(db,notifications,at('08:59'));
        assert.equal(await count(),0);
        for(const t of ['09:00','09:01']) await morningVisits(db,notifications,at(t));
        assert.equal(await count(),1);
        assert.equal((await visitPolicy(db,order,false,at('16:59'))).late,false);
        assert.equal((await visitPolicy(db,order,false,at('17:00'))).late,true);
        await db.query("UPDATE service_orders SET scheduled_date=(now() AT TIME ZONE 'Asia/Almaty')::date WHERE id=$1",[order]);
        const url='/orders/'+order;
        const p=(await request(url+'/cancellation-policy','GET',undefined,true)).json.data;
        assert.equal(p.late,true);
        const cancel=(body:object)=>request(url+'/cancel','POST',body,true);
        assert.equal((await cancel({})).status,409);
        assert.equal((await cancel({confirmForfeit:true,revision:'old'})).status,409);
        const target=(await db.query("SELECT ((now() AT TIME ZONE 'Asia/Almaty')::date+3)::text d")).rows[0].d;
        const move=(fields:object)=>request(url+'/reschedule','POST',{date:target,time:'13:00',...fields},true);
        assert.equal((await move({})).status,409);
        const accepted={confirmExtraVisit:true,revision:p.revision};
        await db.query('UPDATE customer_packages SET available_cleanings=0 WHERE id=$1',[pack]);
        assert.equal((await move(accepted)).status,409);
        await db.query('UPDATE customer_packages SET available_cleanings=3 WHERE id=$1',[pack]);
        const moved=await move(accepted);
        assert.equal(moved.status,200,JSON.stringify(moved.json));
        assert.equal((await move(accepted)).status,409);
        assert.equal((await db.query('SELECT available_cleanings FROM customer_packages WHERE id=$1',[pack])).rows[0].available_cleanings,2);
        await db.query("UPDATE service_orders SET scheduled_date=(now() AT TIME ZONE 'Asia/Almaty')::date WHERE id=$1",[order]);
        const fresh=(await request(url+'/cancellation-policy','GET',undefined,true)).json.data;
        const result=await cancel({confirmForfeit:true,revision:fresh.revision});
        assert.equal(result.status,200,JSON.stringify(result.json));
        assert.equal(result.json.data.penaltyApplied,true);
        assert.equal((await cancel({})).status,404);
        assert.equal((await db.query('SELECT available_cleanings FROM customer_packages WHERE id=$1',[pack])).rows[0].available_cleanings,2);
      }finally{
        await db.query('DELETE FROM notifications WHERE target_id=$1',[order]);
        await db.query('DELETE FROM service_orders WHERE id=$1',[order]);
        await db.query('DELETE FROM customer_packages WHERE id=$1',[pack]);
        await db.query('DELETE FROM catalog_packages WHERE id=$1',[catalog]);
      }
    });

    await t.test('paid one-off cancellation forfeits payment and cannot be transferred without paying again',async()=>{
      const catalog=randomUUID(),pack=randomUUID();
      const ids:string[]=[],paymentIds:string[]=[];
      try{
        await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,months,base_price) VALUES($1,'Разовая уборка',1,1,500)",[catalog]);
        await db.query("INSERT INTO customer_packages(id,customer_id,package_id,total_cleanings,available_cleanings,status) VALUES($1,$2,$3,1,0,'active')",[pack,customer,catalog]);
        for(const purchase of [pack,null]){
          const order=randomUUID(),payment=randomUUID();ids.push(order);paymentIds.push(payment);
          await db.query("INSERT INTO service_orders(id,customer_id,customer_package_id,status,scheduled_date,start_time,end_time) VALUES($1,$2,$3,'assigned',(now() AT TIME ZONE 'Asia/Almaty')::date,'15:30','17:30')",[order,customer,purchase]);
          await db.query("INSERT INTO payments(id,customer_id,order_id,provider,status,amount) VALUES($1,$2,$3,'manual','paid',500)",[payment,customer,order]);
          const p=(await request('/orders/'+order+'/cancellation-policy','GET',undefined,true)).json.data;
          assert.equal(p.oneOff,true);assert.equal(p.late,true);
          assert.equal((await request('/orders/'+order+'/cancel','POST',{},true)).status,409);
          const date=(await db.query("SELECT ((now() AT TIME ZONE 'Asia/Almaty')::date+3)::text d")).rows[0].d;
          const moved=await request('/orders/'+order+'/reschedule','POST',{date,time:'13:00',confirmExtraVisit:true,revision:p.revision},true);
          assert.equal(moved.status,409);assert.equal(moved.json.code,'one_off_repayment_required');
          assert.equal((await db.query('SELECT status FROM service_orders WHERE id=$1',[order])).rows[0].status,'assigned');
          const unpaid=randomUUID();paymentIds.push(unpaid);
          await db.query("INSERT INTO payments(id,customer_id,order_id,provider,status,amount) VALUES($1,$2,$3,'manual','invoice_requested',200)",[unpaid,customer,order]);
          const cancelled=await request('/orders/'+order+'/cancel','POST',{confirmForfeit:true,revision:p.revision},true);
          assert.equal(cancelled.status,200,JSON.stringify(cancelled.json));assert.equal(cancelled.json.data.penaltyApplied,true);
          assert.equal((await db.query('SELECT status FROM payments WHERE id=$1',[payment])).rows[0].status,'paid');
          assert.equal((await db.query('SELECT status FROM payments WHERE id=$1',[unpaid])).rows[0].status,'cancelled');
          assert.equal((await request('/orders/'+order+'/cancel','POST',{confirmForfeit:true,revision:p.revision},true)).status,404);
        }
        assert.equal((await db.query('SELECT available_cleanings FROM customer_packages WHERE id=$1',[pack])).rows[0].available_cleanings,0);
      }finally{
        await db.query('DELETE FROM payments WHERE id=ANY($1::uuid[])',[paymentIds]);
        await db.query('DELETE FROM notifications WHERE target_id=ANY($1::text[])',[ids]);
        await db.query('DELETE FROM service_orders WHERE id=ANY($1::uuid[])',[ids]);
        await db.query('DELETE FROM customer_packages WHERE id=$1',[pack]);await db.query('DELETE FROM catalog_packages WHERE id=$1',[catalog]);
      }
    });
    await t.test('upcoming legacy notices are reformatted without a second notification or losing read state',async()=>{
      const order=randomUUID(),notice=randomUUID(),stale=randomUUID();
      try{
        await db.query("INSERT INTO service_orders(id,customer_id,status,scheduled_date,start_time,end_time) VALUES($1,$2,'assigned',(now() AT TIME ZONE 'Asia/Almaty')::date+3,'15:30','17:30')",[order,customer]);
        const p=await visitPolicy(db,order);
        const old=`Уборка ${p.day.split('-').reverse().join('.')} в 15:30. Отменить или перенести уборку без потери можно до 17:00 ${p.deadline} по времени Астаны. С 17:00 для переноса нужна ещё одна уборка, при отмене уборка не вернётся в пакет.`;
        await db.query("INSERT INTO notifications(id,user_id,title_ru,body_ru,target_type,target_id,read_at) VALUES($1,$2,'Условия отмены и переноса',$3,'order',$4,now()),($5,$2,'Условия отмены и переноса','Уборка 01.01.2001 в 10:00. Старое время.','order',$4,NULL)",[notice,customer,old,order,stale]);
        const before=(await db.query('SELECT read_at,created_at FROM notifications WHERE id=$1',[notice])).rows[0];
        await refreshUpcomingPolicyNotices(db);await refreshUpcomingPolicyNotices(db);
        const after=(await db.query('SELECT title_ru,body_ru,read_at,created_at FROM notifications WHERE id=$1',[notice])).rows[0];
        assert.equal(after.title_ru,'Условия отмены и переноса уборки');
        assert.match(after.body_ru,/Перенос требует повторной оплаты/);
        assert.ok(after.body_ru.includes(p.deadline));
        assert.equal(String(after.read_at),String(before.read_at));assert.equal(String(after.created_at),String(before.created_at));
        assert.equal((await db.query('SELECT count(*)::int n FROM notifications WHERE target_id=$1',[order])).rows[0].n,2);
        assert.equal((await db.query('SELECT count(*)::int n FROM notification_deliveries WHERE notification_id=$1',[notice])).rows[0].n,0);
        assert.equal((await db.query('SELECT title_ru FROM notifications WHERE id=$1',[stale])).rows[0].title_ru,'Условия отмены и переноса');
      }finally{
        await db.query('DELETE FROM notifications WHERE target_id=$1',[order]);await db.query('DELETE FROM service_orders WHERE id=$1',[order]);
      }
    });
    await t.test('rescheduling and cancellation notify both parties and retain history',async()=>{
      const order=randomUUID();
      await db.query("INSERT INTO service_orders(id,customer_id,cleaner_id,status,scheduled_date,start_time,end_time,estimated_duration_minutes) VALUES($1,$2,$3,'assigned','2031-01-01','10:00','12:00',120)",[order,customer,cleaner]);
      await approvedFixtureShift(cleaner,'2031-01-02');
      try {
        const move=await request(`/orders/${order}/reschedule`,'POST',{date:'2031-01-02',time:'13:00'},true);
        assert.equal(move.status,200);
        assert.equal(String(move.json.data.start_time),'13:00:00');
        assert.equal((await request(`/orders/${order}/cancel`,'POST',{reason:'test'},true)).status,200);
        assert.equal((await db.query('SELECT status FROM service_orders WHERE id=$1',[order])).rows[0].status,'cancelled');
        assert.equal((await request(`/orders/${order}/cancel`,'POST',{},true)).status,404);
        assert.equal((await request(`/orders/${order}/status`,'POST',{status:'in_progress'})).status,409);
        const history=(await db.query('SELECT new_status FROM order_status_history WHERE order_id=$1 ORDER BY created_at',[order])).rows;
        assert.deepEqual(history.map((row:any)=>row.new_status),['assigned','cancelled']);
        const notices=(await db.query('SELECT user_id,title_ru FROM notifications WHERE target_id=$1',[order])).rows;
        for(const user of [customer,cleaner]) {
          assert.ok(notices.some((row:any)=>row.user_id===user&&row.title_ru==='Время уборки изменено'));
          assert.ok(notices.some((row:any)=>row.user_id===user&&row.title_ru==='Заказ отменён'));
        }
      } finally {
        await db.query('DELETE FROM notifications WHERE target_id=$1',[order]);
        await db.query('DELETE FROM service_orders WHERE id=$1',[order]);
      }
    });
    await t.test('cleaner cancellation releases assignment without cancelling payment and rejects late withdrawal',async()=>{
      const order=randomUUID(),late=randomUUID();
      const token=signAccessToken({id:cleaner,role:'cleaner',phone:'fixture'});
      async function release(id:string) {
        return fetch(base+`/orders/${id}/status`,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({status:'canceled'})});
      }
      try {
        await db.query("INSERT INTO service_orders(id,customer_id,cleaner_id,status,scheduled_date,start_time,end_time,estimated_duration_minutes,total_amount) VALUES($1,$3,$4,'assigned','2032-01-01','10:00','12:00',120,22000),($2,$3,$4,'assigned',CURRENT_DATE,'00:01','02:01',120,22000)",[order,late,customer,cleaner]);
        assert.equal((await fetch(base+`/orders/${order}/cancel`,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:'{}'})).status,403);
        assert.equal((await release(late)).status,409);
        const releasedResponse = await release(order);
        assert.equal(releasedResponse.status,200,JSON.stringify(await releasedResponse.json()));
        const row=(await db.query('SELECT * FROM service_orders WHERE id=$1',[order])).rows[0];
        assert.equal(row.cleaner_id,null);
        assert.ok(['pending_assignment','waiting_cleaner'].includes(row.status));
        assert.equal(Number(row.total_amount),22000);
        assert.equal(row.cancelled_by,null);
        assert.equal((await release(order)).status,403);
        assert.ok((await db.query("SELECT id FROM notifications WHERE target_id=$1 AND user_id=$2 AND title_ru='Подбираем другую уборщицу'",[order,customer])).rows.length);
      } finally {
        await db.query('DELETE FROM notifications WHERE target_id=ANY($1::text[])',[[order,late]]);
        await db.query('DELETE FROM service_orders WHERE id=ANY($1::uuid[])',[[order,late]]);
      }
    });
    await t.test('verification uploads survive reopening without sending drafts for review or approving a selfie',async()=>{
      const worker=randomUUID(),other=randomUUID(),files:string[]=[];
      for(const id of [worker,other])await db.query("INSERT INTO app_users(id,phone,role,status) VALUES($1,$2,'cleaner','pending')",[id,'verification-draft-'+id]);
      await db.query('INSERT INTO cleaner_profiles(user_id) VALUES($1)',[worker]);
      const token=signAccessToken({id:worker,role:'cleaner',phone:'fixture'});
      const profile=async(id=worker)=>(await (await fetch(base+'/cleaner/profile',{headers:{Authorization:'Bearer '+signAccessToken({id,role:'cleaner',phone:'fixture'})}})).json() as any).data.profile;
      const upload=async(type:string)=>{
        const pixels=Buffer.from(Array.from({length:640*480*3},(_,i)=>((Math.floor(i/3)%640)>>2)%2===((Math.floor(i/(640*3)))>>2)%2?210:40));
        const bytes=await sharp(pixels,{raw:{width:640,height:480,channels:3}}).jpeg().toBuffer();
        const form=new FormData();form.append('folder','cleaner_verification/'+worker);form.append('documentType',type);form.append('file',new Blob([new Uint8Array(bytes)],{type:'image/jpeg'}),'verification.jpg');
        const response=await fetch(base+'/files',{method:'POST',headers:{Authorization:'Bearer '+token},body:form});assert.equal(response.status,201);
        const row=(await response.json() as any).data;files.push(row.id);return row;
      };
      try {
        const first=await upload('selfie');
        assert.ok((await profile()).selfieUrl);assert.equal((await profile()).profile_photo_url,null);
        assert.equal((await profile(other)).selfieUrl,undefined);
        assert.equal((await db.query('SELECT COUNT(*)::int n FROM cleaner_documents WHERE cleaner_id=$1',[worker])).rows[0].n,0);
        assert.equal((await db.query('SELECT COUNT(*)::int n FROM notifications WHERE target_id=$1',[worker])).rows[0].n,0);
        const second=await upload('selfie');assert.notEqual(second.id,first.id);
        assert.equal((await db.query("SELECT file_id FROM cleaner_verification_drafts WHERE cleaner_id=$1 AND document_type='selfieUrl'",[worker])).rows[0].file_id,second.id);
        const stored=(await db.query('SELECT public_url FROM files WHERE id=$1',[second.id])).rows[0].public_url;
        assert.equal((await db.query('SELECT verification_status FROM cleaner_profiles WHERE user_id=$1',[worker])).rows[0].verification_status,'pending');
        const invalid=await fetch(base+'/cleaner/verification',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({selfieUrl:stored,idDocumentUrl:'https://example.com/not-owned'})});assert.equal(invalid.status,400);
        assert.equal((await db.query('SELECT COUNT(*)::int n FROM cleaner_verification_drafts WHERE cleaner_id=$1',[worker])).rows[0].n,1);
        const sent=await fetch(base+'/cleaner/verification',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({selfieUrl:stored})});assert.equal(sent.status,201);
        assert.equal((await db.query('SELECT COUNT(*)::int n FROM cleaner_verification_drafts WHERE cleaner_id=$1',[worker])).rows[0].n,0);
        assert.ok((await profile()).selfieUrl);assert.equal((await profile()).profile_photo_url,null);
        await db.query("UPDATE cleaner_documents SET status='rejected' WHERE cleaner_id=$1",[worker]);assert.equal((await profile()).selfieUrl,undefined);
      } finally {
        await db.query('DELETE FROM notifications WHERE target_id=$1',[worker]);
        await db.query('DELETE FROM cleaner_documents WHERE cleaner_id=$1',[worker]);
        await db.query('DELETE FROM cleaner_verification_drafts WHERE cleaner_id=$1',[worker]);
        await db.query('DELETE FROM tech_files WHERE file_id=ANY($1::uuid[])',[files]);
        await db.query('DELETE FROM files WHERE id=ANY($1::uuid[])',[files]);
        await db.query('DELETE FROM cleaner_profiles WHERE user_id=$1',[worker]);
        await db.query('DELETE FROM app_users WHERE id=ANY($1::uuid[])',[[worker,other]]);
      }
    });

    await t.test('uploads and photo reports use signed media across customer, Pro and admin without opening private storage',async()=>{
      const order=randomUUID();let uploaded:any;
      const token=signAccessToken({id:cleaner,role:'cleaner',phone:'fixture'});
      try {
        await db.query("INSERT INTO service_orders(id,customer_id,cleaner_id,status) VALUES($1,$2,$3,'in_progress')",[order,customer,cleaner]);
        const validPhoto=await sharp({create:{width:640,height:480,channels:3,background:'#238a65'}}).jpeg().toBuffer();
        const form=new FormData();form.append('folder','photo_reports');form.append('file',new Blob([new Uint8Array(validPhoto)],{type:'image/jpeg'}),'report.jpg');
        const upload=await fetch(base+'/files',{method:'POST',headers:{Authorization:'Bearer '+token},body:form});
        assert.equal(upload.status,201);uploaded=(await upload.json() as any).data;
        const url=new URL(uploaded.public_url);
        assert.equal(url.pathname,'/api/v1/files/media');
        const image=await fetch(base+url.pathname.replace('/api/v1','')+url.search);
        assert.equal(image.status,200);assert.equal(image.headers.get('content-type'),'image/jpeg');
        assert.equal(await image.text(),'test image');
        assert.equal((await fetch(base+'/files/media?key=private')).status,403);
        const tampered=new URL(url);tampered.searchParams.set('key','other/file.jpg');
        assert.equal((await fetch(base+tampered.pathname.replace('/api/v1','')+tampered.search)).status,403);
        const stored=(await db.query('SELECT public_url FROM files WHERE id=$1',[uploaded.id])).rows[0].public_url;
        assert.equal((await request('/complaints','POST',{title:'test',body:'test',photoUrls:[stored]},true)).status,403);
        const report=await fetch(base+`/orders/${order}/photo-report`,{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({photoUrls:[uploaded.public_url,uploaded.public_url,uploaded.public_url]})});
        assert.equal(report.status,201);
        assert.equal((await db.query('SELECT photo_urls FROM photo_reports WHERE order_id=$1',[order])).rows[0].photo_urls[0],stored);
        for(const asCustomer of [true,false]) {
          const response=await request(`/orders/${order}/photo-report`,'GET',undefined,asCustomer);
          assert.equal(response.status,200);
          const photo=new URL(response.json.data.report.photo_urls[0]);
          assert.equal(photo.pathname,'/api/v1/files/media');
          assert.equal((await fetch(base+photo.pathname.replace('/api/v1','')+photo.search)).status,200);
        }
        const preview=await request('/admin/files/preview?url='+encodeURIComponent(uploaded.public_url));
        assert.equal(preview.status,200);assert.equal(Buffer.from(preview.json.data.base64,'base64').toString(),'test image');
      } finally {
        await db.query('DELETE FROM notifications WHERE target_id=$1',[order]);
        await db.query('DELETE FROM service_orders WHERE id=$1',[order]);
        if(uploaded)await db.query('DELETE FROM files WHERE id=$1',[uploaded.id]);
      }
    });
    await t.test('both order participants review completed work once and ratings stay separate',async()=>{
      const order=randomUUID(),other=randomUUID();
      const token=signAccessToken({id:cleaner,role:'cleaner',phone:'fixture'});
      const outsider=signAccessToken({id:other,role:'cleaner',phone:'fixture'});
      async function review(asCleaner:boolean,rating:number) {
        if(!asCleaner)return request('/reviews','POST',{orderId:order,rating,comment:'Тестовый отзыв клиента',cleanerId:other},true);
        const res=await fetch(base+'/reviews',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({orderId:order,rating})});
        return {status:res.status,json:await res.json() as any};
      }
      try {
        await db.query("INSERT INTO app_users(id,phone,role,status) VALUES($1,$2,'cleaner','approved')",[other,'review-test-'+other]);
        await db.query("INSERT INTO service_orders(id,customer_id,cleaner_id,status) VALUES($1,$2,$3,'in_progress')",[order,customer,cleaner]);
        assert.equal((await review(true,5)).status,409);
        await db.query("UPDATE service_orders SET status='completed' WHERE id=$1",[order]);
        assert.equal((await fetch(base+'/reviews',{method:'POST',headers:{Authorization:'Bearer '+outsider,'Content-Type':'application/json'},body:JSON.stringify({orderId:order,rating:5})})).status,403);
        assert.equal((await review(true,6)).status,400);

        const pro=await review(true,4);assert.equal(pro.status,201);assert.equal(pro.json.data.author_role,'cleaner');
        assert.equal((await review(true,4)).status,200);
        const client=await review(false,5);assert.equal(client.status,201);assert.equal(client.json.data.cleaner_id,cleaner);
        const received=(await (await fetch(base+'/reviews',{headers:{Authorization:'Bearer '+token}})).json() as any).data;
        assert.ok(received.some((r:any)=>r.id===client.json.data.id&&r.author_role==='customer'&&r.comment==='Тестовый отзыв клиента'));
        const notice=(await db.query("SELECT * FROM notifications WHERE user_id=$1 AND dedupe_key=$2",[cleaner,'received-review:'+client.json.data.id])).rows[0];
        assert.equal(notice.target_type,'user');assert.equal(notice.target_id,'review:'+client.json.data.id);
        assert.ok(notice.body_ru.includes('Тестовый отзыв клиента'));assert.ok(notice.body_ru.includes('Профиль → Рейтинг'));
        const hidden=(await (await fetch(base+'/reviews',{headers:{Authorization:'Bearer '+outsider}})).json() as any).data;
        assert.equal(hidden.some((r:any)=>r.id===client.json.data.id),false);
        await db.query("INSERT INTO notifications(user_id,title_ru,body_ru,target_type,target_id) VALUES($1,'legacy','old','review',$2),($3,'legacy-other','unchanged','review',$4)",[cleaner,client.json.data.id,customer,pro.json.data.id]);
        await db.query("INSERT INTO notifications(role,title_ru,body_ru,target_type,target_id) VALUES('admin','legacy-admin','unchanged','review',$1)",[client.json.data.id]);
        const backfill=readFileSync('sql/schema.sql','utf8').split('-- Backfill received-review notification links for already installed Pro clients.')[1].split('-- End received-review notification backfill.')[0];
        await db.query(backfill);await db.query(backfill);
        const legacy=(await db.query("SELECT * FROM notifications WHERE title_ru='legacy' AND user_id=$1",[cleaner])).rows[0];
        assert.equal(legacy.target_type,'user');assert.equal(legacy.target_id,'review:'+client.json.data.id);assert.ok(legacy.body_ru.includes('Тестовый отзыв клиента'));
        const others=(await db.query("SELECT * FROM notifications WHERE title_ru IN ('legacy-other','legacy-admin') AND target_id=ANY($1::text[])",[[pro.json.data.id,client.json.data.id]])).rows;
        assert.equal(others.length,2);assert.ok(others.every((n:any)=>n.target_type==='review'&&n.body_ru==='unchanged'));


        assert.equal((await review(false,5)).status,200);
        assert.equal(Number((await db.query('SELECT COUNT(*) AS count FROM reviews WHERE order_id=$1',[order])).rows[0].count),2);
        assert.equal(Number((await db.query('SELECT rating FROM app_users WHERE id=$1',[customer])).rows[0].rating),4);
        const visit=(await request('/orders','GET',undefined,true)).json.data.find((o:any)=>o.id===order);
        assert.equal(Number(visit.cleaner_stars),5);
        assert.equal(Number(visit.customer_stars),4);
        assert.equal(visit.visit_stars[0].stars,4);
        assert.deepEqual(Object.keys(visit.visit_stars[0]).sort(),['name','stars']);
        assert.equal(Number((await db.query('SELECT rating FROM app_users WHERE id=$1',[cleaner])).rows[0].rating),5);
      } finally {
        const reviews=(await db.query('SELECT id FROM reviews WHERE order_id=$1',[order])).rows.map((r:any)=>r.id);
        if(reviews.length)await db.query("DELETE FROM notifications WHERE target_id=ANY($1::text[]) OR dedupe_key=ANY($2::text[])",[reviews.flatMap((id:any)=>[id,'review:'+id]),reviews.map((id:any)=>'received-review:'+id)]);
        await db.query('DELETE FROM reviews WHERE order_id=$1',[order]);
        await db.query('DELETE FROM service_orders WHERE id=$1',[order]);
        await db.query('DELETE FROM app_users WHERE id=$1',[other]);
      }
    });
    await t.test('admin user page counts do not multiply all orders by all payments',async()=>{
      const marker='listing-work-'+randomUUID();
      const users=[randomUUID(),randomUUID(),randomUUID()];
      const query=db.query.bind(db); let captured:any;
      try {
        for(const id of users) {
          await query("INSERT INTO app_users(id,phone,role,full_name) VALUES($1,$2,'customer',$3)",[id,id,marker]);
          await query("INSERT INTO service_orders(customer_id,scheduled_date,start_time,end_time,status) SELECT $1,'2035-01-01','08:00','10:00','cancelled' FROM generate_series(1,40)",[id]);
          await query("INSERT INTO payments(customer_id,provider,status,amount) SELECT $1,'kaspi','paid',100 FROM generate_series(1,40)",[id]);
        }
        db.query=async(text:string,values?:unknown[])=>{
          if(text.includes('AS payments_count')) captured={text,values};
          return query(text,values);
        };
        const page=await request('/admin/users?search='+marker+'&limit=1');
        assert.equal(page.status,200);assert.equal(page.json.data.length,1);
        assert.equal(page.json.data[0].orders_count,40);assert.equal(page.json.data[0].payments_count,40);
        assert.ok(captured);
        const plan=(await query('EXPLAIN (ANALYZE,FORMAT JSON) '+captured.text,captured.values)).rows[0]['QUERY PLAN'][0].Plan;
        const maxRows=(node:any):number=>Math.max(Number(node['Actual Rows'])*Number(node['Actual Loops']),...(node.Plans??[]).map(maxRows),0);
        assert.ok(maxRows(plan)<500,'one user page must not materialize thousands of order/payment combinations');
      } finally {
        db.query=query;
        await query('DELETE FROM payments WHERE customer_id=ANY($1::uuid[])',[users]);
        await query('DELETE FROM service_orders WHERE customer_id=ANY($1::uuid[])',[users]);
        await query('DELETE FROM app_users WHERE id=ANY($1::uuid[])',[users]);
      }
    });
    await t.test('payment tabs include older matching payments beyond the first page',async()=>{
      const marker='payment-page-'+randomUUID();
      const ids=Array.from({length:64},()=>randomUUID());
      await db.query('UPDATE app_users SET full_name=$2 WHERE id=$1',[customer,marker]);
      try {
        for(let i=0;i<ids.length;i++) await db.query("INSERT INTO payments(id,customer_id,provider,status,amount,created_at) VALUES($1,$2,'kaspi',$3,100,NOW()-($4::int*INTERVAL '1 minute'))",[ids[i],customer,i<60?'paid': ['pending','cancelled','rejected','refunded'][i-60],i]);
        const old=(await request('/admin/payments?search='+marker)).json.data;
        assert.equal(old.length,50);
        assert.ok(old.every((r:any)=>r.status==='paid'),'old first-page filtering hides pending payments');
        const first=await request('/admin/payment-history?search='+marker);
        assert.equal(first.status,200);
        assert.equal(first.json.data.items.length,50);
        assert.deepEqual(first.json.data.counts,{all:64,waiting:1,paid:60,cancelled:2,errors:1});
        for (const [tab,count] of Object.entries({waiting:1,paid:60,cancelled:2,errors:1})) {
          const page=(await request('/admin/payment-history?search='+marker+'&tab='+tab+'&limit=100')).json.data;
          assert.equal(page.items.length,count);
          assert.equal(page.total,count);
        }
        const waiting=(await request('/admin/payment-history?search='+marker+'&tab=waiting')).json.data;
        assert.equal(waiting.items[0].id,ids[60]);
        const all=(await request('/admin/payment-history?search='+marker+'&limit=100')).json.data;
        assert.equal(all.items.length,64);
        const oldest=(await request('/admin/payment-history?search='+marker+'&sort=asc&limit=1')).json.data;
        assert.equal(oldest.items[0].id,ids[63]);
        const future=encodeURIComponent(new Date(Date.now()+86400000).toISOString());
        const empty=(await request('/admin/payment-history?search='+marker+'&dateFrom='+future)).json.data;
        assert.equal(empty.total,0); assert.deepEqual(empty.items,[]);
        for (const query of ['limit=0','limit=1.5','limit=2147483648','sort=invalid','dateFrom=invalid']) {
          assert.equal((await request('/admin/payment-history?'+query)).status,400);
        }
        assert.equal((await request('/admin/payment-history?tab=invalid')).status,400);
        assert.equal((await request('/admin/payment-history','GET',undefined,true)).status,403);
      } finally {
        await db.query('DELETE FROM payments WHERE id=ANY($1::uuid[])',[ids]);
        await db.query("UPDATE app_users SET full_name='Тестовая анкета' WHERE id=$1",[customer]);
      }
    });
    await t.test('notification history loads a bounded prefix without losing older records',async()=>{
      const ids=Array.from({length:65},()=>randomUUID());
      try {
        for (const id of ids) await db.query("INSERT INTO notifications(id,user_id,role,title_ru,body_ru) VALUES($1,$2,'customer','Page test','Test')",[id,customer]);
        const first=await request('/notifications/page','GET',undefined,true);
        assert.equal(first.status,200);
        assert.equal(first.json.data.items.length,50);
        const newest=first.json.data.items[0].id;
        assert.equal((await request('/notifications/'+newest+'/read','POST',{},true)).status,200);
        const refreshed=(await request('/notifications/page?limit=1','GET',undefined,true)).json.data;
        assert.equal(refreshed.items[0].id,newest);
        assert.ok(refreshed.items[0].read_at);
        assert.equal(refreshed.hasUnread,true);
        assert.equal((await request('/notifications','GET',undefined,true)).json.data[0].id,newest);
        const total=first.json.data.total;
        assert.ok(total>=65);
        const all=(await request('/notifications/page?limit='+total,'GET',undefined,true)).json.data;
        assert.equal(all.items.length,total);
        assert.equal(new Set(all.items.map((r:any)=>r.id)).size,total);
        assert.ok(ids.every(id=>all.items.some((r:any)=>r.id===id)));
        assert.deepEqual(first.json.data.items.map((r:any)=>r.id),all.items.slice(0,50).map((r:any)=>r.id));
        for(const limit of ['0','-1','abc','1.5','2147483648']) assert.equal((await request('/notifications/page?limit='+limit,'GET',undefined,true)).status,400);
      } finally { await db.query('DELETE FROM notifications WHERE id=ANY($1::uuid[])',[ids]); }
    });
    await t.test('personal notifications never leak through role membership',async()=>{
      const other=randomUUID();
      const ids=[randomUUID(),randomUUID(),randomUUID()];
      await db.query("INSERT INTO app_users(id,phone,role,status) VALUES($1,$2,'customer','approved')",[other,'notification-test-'+other]);
      try {
        for(const [id,user,role] of [[ids[0],customer,'customer'],[ids[1],other,'customer'],[ids[2],null,'customer']]) {
          await db.query("INSERT INTO notifications(id,user_id,role,title_ru,body_ru) VALUES($1,$2,$3,'Test','Test')",[id,user,role]);
        }
        const rows=(await request('/notifications','GET',undefined,true)).json.data;
        assert.ok(rows.some((row:any)=>row.id===ids[0]));
        assert.ok(rows.some((row:any)=>row.id===ids[2]));
        assert.ok(!rows.some((row:any)=>row.id===ids[1]));
        const page=(await request('/notifications/page','GET',undefined,true)).json.data;
        assert.ok(!page.items.some((row:any)=>row.id===ids[1]));
        assert.ok(page.items.some((row:any)=>row.id===ids[0]));
        assert.ok(page.items.some((row:any)=>row.id===ids[2]));
        assert.equal((await request('/notifications/'+ids[1]+'/read','POST',{},true)).status,404);
        const before=(await request('/notifications/unread-count','GET',undefined,true)).json.data.count;
        await request('/notifications/'+ids[0]+'/read','POST',{},true);
        assert.equal((await request('/notifications/unread-count','GET',undefined,true)).json.data.count,before-1);
        assert.equal((await request('/notifications/read-all','POST',{},true)).status,200);
        assert.equal((await db.query('SELECT read_at FROM notifications WHERE id=$1',[ids[1]])).rows[0].read_at,null);
        assert.equal((await db.query('SELECT COUNT(*)::int AS count FROM notification_reads WHERE notification_id=$1 AND user_id=$2',[ids[1],customer])).rows[0].count,0);
      } finally {
        await db.query('DELETE FROM notifications WHERE id=ANY($1::uuid[])',[ids]);
        await db.query('DELETE FROM app_users WHERE id=$1',[other]);
      }
    });
    await t.test('cleaner zones load, persist, clear and reject inactive selections',async()=>{
      const active=randomUUID(),inactive=randomUUID();
      const token=signAccessToken({id:cleaner,role:'cleaner',phone:'fixture'});
      async function cleanerRequest(body?:object) {
        const res=await fetch(base+'/cleaner/profile',{method:body?'PATCH':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
        return {status:res.status,json:await res.json() as any};
      }
      try {
        await db.query("INSERT INTO service_zones(id,name_ru,city,active) VALUES($1,'Test Active','Test',TRUE),($2,'Test Inactive','Test',FALSE)",[active,inactive]);
        const zones=(await request('/geo/zones?city=Test')).json.data;
        assert.ok(zones.some((row:any)=>row.id===active));
        assert.ok(!zones.some((row:any)=>row.id===inactive));
        assert.equal((await fetch(base+'/admin/zones',{headers:{Authorization:'Bearer '+token}})).status,403);
        assert.equal((await cleanerRequest({zoneIds:[active,active]})).status,200);
        assert.deepEqual((await cleanerRequest()).json.data.zones.map((z:any)=>z.id),[active]);
        assert.equal((await cleanerRequest({soundVolume:50})).status,200);
        assert.equal((await cleanerRequest()).json.data.zones.length,1);
        assert.equal((await cleanerRequest({zoneIds:[inactive],fullName:'Must Roll Back'})).status,400);
        assert.equal((await cleanerRequest()).json.data.profile.full_name,'Тестовая анкета');
        assert.equal((await cleanerRequest()).json.data.zones.length,1);
        assert.equal((await cleanerRequest({zoneIds:[]})).status,200);
        assert.equal((await cleanerRequest()).json.data.zones.length,0);
      } finally {await db.query('DELETE FROM cleaner_zones WHERE cleaner_id=$1',[cleaner]);await db.query('DELETE FROM service_zones WHERE id=ANY($1::uuid[])',[[active,inactive]]);}
    });
    await t.test('apartment numbers keep all digits across save and edit',async()=>{
      let id='';
      try {
        const created=await request('/addresses','POST',{city:'Астана',street:'Тест',house:'43',apartment:'103,',area:67,residentialComplex:'ЖК Тест'},true);
        assert.equal(created.status,201);id=created.json.data.id;
        assert.equal(created.json.data.apartment,'103');
        const edited=await request('/addresses/'+id,'PATCH',{city:'Астана',street:'Тест',house:'43',apartment:'1003',area:67},true);
        assert.equal(edited.status,200);assert.equal(edited.json.data.apartment,'1003');
        assert.equal(edited.json.data.residential_complex,'ЖК Тест');
        const cleared=await request('/addresses/'+id,'PATCH',{city:'Астана',street:'Тест',house:'43',apartment:'1003',area:67,residentialComplex:''},true);
        assert.equal(cleared.status,200);assert.equal(cleared.json.data.residential_complex,null);
        assert.equal((await request('/addresses/'+id,'PATCH',{city:'Астана',street:'Тест',house:'43',apartment:'10,3',area:67},true)).status,400);
        assert.equal((await db.query('SELECT apartment FROM customer_addresses WHERE id=$1',[id])).rows[0].apartment,'1003');
      } finally {if(id)await db.query('DELETE FROM customer_addresses WHERE id=$1',[id]);}
    });
    await t.test('cleaner receives every completed order, including more than one page of old visits, without other cleaners orders',async()=>{
      const other=randomUUID(),ids:string[]=[];
      try {
        await db.query("INSERT INTO app_users(id,phone,role,status) VALUES($1,$2,'cleaner','approved')",[other,'+7'+String(Date.now()).slice(-10)]);
        const rows=(await db.query(`INSERT INTO service_orders(customer_id,cleaner_id,status,area,scheduled_date,start_time,end_time,completed_at)
          SELECT $1,$2,'completed',50,DATE '2020-01-01'+i,TIME '08:00',TIME '10:00',TIMESTAMPTZ '2020-01-01 10:00:00+05'+i*INTERVAL '1 day'
          FROM generate_series(1,225) i RETURNING id`,[customer,cleaner])).rows;
        ids.push(...rows.map((r:any)=>r.id));
        const foreign=(await db.query("INSERT INTO service_orders(customer_id,cleaner_id,status,area,scheduled_date,start_time,end_time) VALUES($1,$2,'completed',50,'2020-01-01','08:00','10:00') RETURNING id",[customer,other])).rows[0];ids.push(foreign.id);
        const response=await fetch(base+'/cleaner/orders',{headers:{Authorization:'Bearer '+signAccessToken({id:cleaner,role:'cleaner',phone:'fixture'})}});
        assert.equal(response.status,200);const data=(await response.json() as any).data;
        const returned=new Set(data.map((row:any)=>row.id));assert.ok(rows.every((r:any)=>returned.has(r.id)));assert.ok(!returned.has(foreign.id));
      } finally {if(ids.length)await db.query('DELETE FROM service_orders WHERE id=ANY($1::uuid[])',[ids]);await db.query('DELETE FROM app_users WHERE id=$1',[other]);}
    });
    await t.test('quarterly credits may all be booked in one week without removing monthly expiry or cancellation protection',async()=>{
      const pkg=randomUUID(),address=randomUUID(),purchase=randomUUID(),payment=randomUUID();const visits:string[]=[];
      try{
        await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,months,base_price,price_per_m2) VALUES($1,'Quota fixture',2,3,0,100)",[pkg]);
        await db.query("INSERT INTO customer_addresses(id,user_id,city,street,house,area) VALUES($1,$2,'Астана','Quota','1',50)",[address,customer]);
        await db.query("INSERT INTO customer_packages(id,customer_id,package_id,address_id,total_cleanings,available_cleanings,months,status) VALUES($1,$2,$3,$4,6,6,3,'active')",[purchase,customer,pkg,address]);
        await db.query("INSERT INTO payments(id,customer_id,customer_package_id,provider,status,amount,paid_at) VALUES($1,$2,$3,'manual','paid',1200,NOW())",[payment,customer,purchase]);
        const initial=await refreshPackageUsage(db,purchase);
        const frozen=await freezePackage(db,customer,purchase,{days:2});
        const after=await refreshPackageUsage(db,purchase);
        assert.equal(new Date(after.periods[0].starts_at).getTime(),new Date(initial.periods[0].starts_at).getTime());
        for(let i=0;i<3;i++)assert.equal(new Date(after.periods[i].ends_at).getTime()-new Date(initial.periods[i].ends_at).getTime(),2*86400000);
        assert.ok(frozen.freeze_until);
        const date=(offset:number)=>new Date(Date.now()+(offset*24+5)*3600000).toISOString().slice(0,10);
        const replies=await Promise.all(Array.from({length:7},(_,i)=>request('/orders','POST',{customerPackageId:purchase,date:date(i+3),startTime:'10:00',idempotencyKey:randomUUID()},true)));
        for(const r of replies)if(r.status===201)visits.push(r.json.data.order.id);
        assert.equal(visits.length,6,JSON.stringify(replies));
        assert.equal(replies.filter(r=>r.status===400&&['package_cleanings_used','no_cleanings_left'].includes(r.json.code)).length,1);
        assert.equal((await db.query('SELECT available_cleanings FROM customer_packages WHERE id=$1',[purchase])).rows[0].available_cleanings,0);
        const moved=await request('/orders/'+visits[0]+'/reschedule','POST',{date:date(9),startTime:'10:00'},true);
        assert.equal(moved.status,200,JSON.stringify(moved.json));
        const next=new Date(new Date(after.periods[1].starts_at).getTime()+2*86400000+5*3600000).toISOString().slice(0,10);
        const borrowed=(await db.query('SELECT o.id FROM service_orders o JOIN customer_package_periods p ON p.id=o.usage_period_id WHERE o.customer_package_id=$1 AND p.period_index=1 LIMIT 1',[purchase])).rows[0];
        const nextMonth=await request('/orders/'+borrowed.id+'/reschedule','POST',{date:next,startTime:'10:00'},true);
        assert.equal(nextMonth.status,200,JSON.stringify(nextMonth.json));
        assert.equal((await db.query('SELECT available_cleanings FROM customer_packages WHERE id=$1',[purchase])).rows[0].available_cleanings,0);
        let spent=await refreshPackageUsage(db,purchase);
        assert.deepEqual(spent.periods.map((p:any)=>p.used),[2,2,2]);
        const end=new Date(spent.periods[0].ends_at).getTime();
        spent=await refreshPackageUsage(db,purchase,end);
        assert.deepEqual(spent.periods.map((p:any)=>p.expired_cleanings),[0,0,0]);
        const old=(await db.query('SELECT id FROM service_orders WHERE customer_package_id=$1 AND usage_period_id=$2 LIMIT 1',[purchase,spent.periods[0].id])).rows[0];
        await db.atomic(async()=>{
          await db.query("UPDATE service_orders SET status='cancelled' WHERE id=$1",[old.id]);
          await db.query('UPDATE customer_packages SET available_cleanings=available_cleanings+1 WHERE id=$1',[purchase]);
          await refreshPackageUsage(db,purchase,end+60000);
        });
        spent=await refreshPackageUsage(db,purchase,end+120000);
        assert.equal(spent.pkg.available_cleanings,0);
        assert.deepEqual(spent.periods.map((p:any)=>p.expired_cleanings),[1,0,0]);
      }finally{
        await db.query('DELETE FROM notification_deliveries WHERE notification_id IN (SELECT id FROM notifications WHERE target_id=ANY($1::text[]))',[visits]);
        await db.query('DELETE FROM notifications WHERE target_id=ANY($1::text[])',[visits]);
        await db.query('DELETE FROM order_offers WHERE order_id=ANY($1::uuid[])',[visits]);
        await db.query('DELETE FROM service_orders WHERE customer_package_id=$1',[purchase]);
        await db.query('DELETE FROM api_idempotency WHERE user_id=$1 AND scope=\'order_create\' AND response::text LIKE $2',[customer,'%'+purchase+'%']);
        await db.query('DELETE FROM payments WHERE id=$1',[payment]);await db.query('DELETE FROM customer_packages WHERE id=$1',[purchase]);
        await db.query('DELETE FROM customer_addresses WHERE id=$1',[address]);await db.query('DELETE FROM catalog_packages WHERE id=$1',[pkg]);
      }
    });
    await t.test('quarterly monthly expiry preserves future quotas; 7/3/1 reminders and cancellation retries are idempotent',async()=>{
      const pkg=randomUUID(),purchase=randomUUID(),payment=randomUUID(),visit=randomUUID();
      try {
        await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,months,base_price,price_per_m2) VALUES($1,'Period fixture',4,3,0,100)",[pkg]);
        await db.query("INSERT INTO customer_packages(id,customer_id,package_id,total_cleanings,available_cleanings,months,status) VALUES($1,$2,$3,12,11,3,'active')",[purchase,customer,pkg]);
        await db.query("INSERT INTO payments(id,customer_id,customer_package_id,provider,status,amount,paid_at) VALUES($1,$2,$3,'manual','paid',1200,'2027-01-31T10:00:00Z')",[payment,customer,purchase]);
        await db.query("INSERT INTO service_orders(id,customer_id,customer_package_id,status,scheduled_date,start_time,end_time) VALUES($1,$2,$3,'assigned','2027-02-10','10:00','12:00')",[visit,customer,purchase]);
        for(const at of ['2027-02-21T10:00:00Z','2027-02-25T10:00:00Z','2027-02-27T10:00:00Z']){
          for(let retry=0;retry<2;retry++)await processPackageUsageForPackage(db,notifications,purchase,Date.parse(at));
        }
        const notes=(await db.query("SELECT id,body_ru,target_type FROM notifications WHERE target_id=$1 AND dedupe_key LIKE 'package-period-%'",[purchase])).rows;
        assert.equal(notes.length,3);assert.ok(notes.every((n:any)=>n.body_ru.includes('Неиспользованных уборок: 3')&&n.target_type==='package'));
        assert.equal((await db.query('SELECT COUNT(*)::int n FROM notification_deliveries WHERE notification_id=ANY($1::uuid[])',[notes.map((n:any)=>n.id)])).rows[0].n,3);
        const before=await refreshPackageUsage(db,purchase,Date.parse('2027-02-28T09:59:59Z'));
        assert.equal(before.pkg.available_cleanings,11);
        const failure='expiry_fail_'+purchase.replaceAll('-','');
        await db.query(`CREATE FUNCTION ${failure}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.action='package.month_expired' AND NEW.entity_id='${purchase}' THEN RAISE EXCEPTION 'expiry audit unavailable'; END IF; RETURN NEW; END $$`);
        await db.query(`CREATE TRIGGER ${failure} BEFORE INSERT ON audit_logs FOR EACH ROW EXECUTE FUNCTION ${failure}()`);
        try{
          await assert.rejects(()=>refreshPackageUsage(db,purchase,Date.parse('2027-02-28T10:00:00Z')),/expiry audit unavailable/);
          assert.equal((await db.query('SELECT available_cleanings FROM customer_packages WHERE id=$1',[purchase])).rows[0].available_cleanings,11);
          assert.equal((await db.query('SELECT SUM(expired_cleanings)::int n FROM customer_package_periods WHERE customer_package_id=$1',[purchase])).rows[0].n,0);
        }finally{await db.query(`DROP TRIGGER IF EXISTS ${failure} ON audit_logs`);await db.query(`DROP FUNCTION IF EXISTS ${failure}()`);}
        await Promise.all(Array.from({length:4},()=>refreshPackageUsage(db,purchase,Date.parse('2027-02-28T10:00:00Z'))));
        let state=await refreshPackageUsage(db,purchase,Date.parse('2027-02-28T10:01:00Z'));
        assert.equal(state.pkg.available_cleanings,8);assert.equal(state.pkg.status,'active');
        assert.deepEqual(state.periods.map((p:any)=>p.expired_cleanings),[3,0,0]);
        assert.equal((await db.query("SELECT COUNT(*)::int n FROM audit_logs WHERE entity_id=$1 AND action='package.month_expired'",[purchase])).rows[0].n,1);
        await assert.rejects(()=>validatePackagePeriod(db,purchase,'2027-02-28','14:59',undefined,Date.parse('2027-02-28T10:00:00Z')),/Остаток за прошедший месяц/);
        await validatePackagePeriod(db,purchase,'2027-02-28','15:00',undefined,Date.parse('2027-02-28T10:00:00Z'));
        await db.atomic(async()=>{
          await db.query("UPDATE service_orders SET status='cancelled' WHERE id=$1",[visit]);
          await db.query('UPDATE customer_packages SET available_cleanings=available_cleanings+1 WHERE id=$1',[purchase]);
          await refreshPackageUsage(db,purchase,Date.parse('2027-02-28T10:02:00Z'));
        });
        state=await refreshPackageUsage(db,purchase,Date.parse('2027-03-31T10:00:00Z'));
        assert.equal(state.pkg.available_cleanings,4);assert.equal(state.pkg.status,'active');
        assert.deepEqual(state.periods.map((p:any)=>p.expired_cleanings),[4,4,0]);
        state=await refreshPackageUsage(db,purchase,Date.parse('2027-04-30T10:00:00Z'));
        assert.equal(state.pkg.available_cleanings,0);assert.equal(state.pkg.status,'expired');
      }finally{
        await db.query('DELETE FROM notification_deliveries WHERE notification_id IN (SELECT id FROM notifications WHERE target_id=$1)',[purchase]);
        await db.query('DELETE FROM notifications WHERE target_id=$1',[purchase]);
        await db.query('DELETE FROM audit_logs WHERE entity_id=$1',[purchase]);
        await db.query('DELETE FROM service_orders WHERE id=$1',[visit]);
        await db.query('DELETE FROM payments WHERE id=$1',[payment]);
        await db.query('DELETE FROM customer_packages WHERE id=$1',[purchase]);
        await db.query('DELETE FROM catalog_packages WHERE id=$1',[pkg]);
      }
    });
    await t.test('calendar is an admin-only consistent month of complete jobs, team shares and approved schedules',async()=>{
      const a=randomUUID(),b=randomUUID(),c=randomUUID(),mattress=randomUUID(),jobs=[randomUUID(),randomUUID(),randomUUID(),randomUUID(),randomUUID()],day='2044-06-03';
      try{
        for(const id of [a,b,c]){
          await db.query("INSERT INTO app_users(id,phone,role,status,full_name) VALUES($1,$2,'cleaner','approved','Calendar fixture')",[id,'calendar-'+id]);
          await db.query("INSERT INTO cleaner_profiles(user_id,verification_status) VALUES($1,'approved')",[id]);
        }
        await approvedFixtureShift(a,day);await approvedFixtureShift(b,day);
        await db.query("INSERT INTO cleaner_work_schedule_requests(cleaner_id,week_start,days,status) VALUES($1,'2044-05-30','[]','pending')",[c]);
        await db.query("INSERT INTO service_orders(id,customer_id,cleaner_id,scheduled_date,start_time,end_time,estimated_duration_minutes,status,area,required_cleaners,labor_duration_minutes) VALUES($1,$2,$3,$4,'08:00','13:20',320,'in_progress',400,2,640)",[jobs[0],customer,a,day]);
        for(const [slot,id] of [a,b].entries())await db.query("INSERT INTO order_team_members(order_id,cleaner_id,slot_number,allocated_area,status) VALUES($1,$2,$3,200,'in_progress')",[jobs[0],id,slot]);
        await db.query("INSERT INTO service_orders(id,customer_id,cleaner_id,scheduled_date,start_time,end_time,estimated_duration_minutes,status,area) VALUES($1,$5,$6,$7,'14:00','15:00',60,'completed',30),($2,$5,$6,$7,'15:00','16:00',60,'cancelled',999),($3,$5,NULL,$7,'16:00','17:00',60,'waiting_cleaner',80),($4,$5,$6,'2044-05-31','18:00','12:00',1080,'assigned',15)",[jobs[1],jobs[2],jobs[3],jobs[4],customer,a,day]);
        await db.query("INSERT INTO order_offers(order_id,cleaner_id,status,expires_at) VALUES($1,$2,'offered',NOW()+INTERVAL '10 minutes')",[jobs[3],c]);
        await db.query("UPDATE app_users SET status='blocked' WHERE id=$1",[b]);
        await db.query("INSERT INTO catalog_addons(id,title_ru) VALUES($1,'Химчистка матрасов Одноместный')",[mattress]);
        await db.query("INSERT INTO order_addons(order_id,addon_id,payment_status,requires_customer_approval,paid_separately) VALUES($1,$4,'draft',false,true),($2,$4,'cancelled',false,true),($3,$4,'draft',true,true),($5,$4,'paid',false,false)",[jobs[0],jobs[1],jobs[3],mattress,jobs[4]]);
        const url='/admin/calendar?from=2044-06-01&to=2044-06-30';
        assert.equal((await request(url,'GET',undefined,true)).status,403);
        const denied=await fetch(base+url,{headers:{Authorization:'Bearer '+signAccessToken({id:a,role:'cleaner',phone:'fixture'})}});assert.equal(denied.status,403);
        assert.equal((await fetch(base+url)).status,401);
        const response=await request(url);assert.equal(response.status,200,JSON.stringify(response.json));
        const data=response.json.data,own=data.orders.filter((o:any)=>jobs.includes(o.id));
        assert.deepEqual(own.filter((o:any)=>o.separate_addons.length).map((o:any)=>o.id),[jobs[0]]);
        assert.deepEqual(own.find((o:any)=>o.id===jobs[0]).separate_addons,['Химчистка матрасов Одноместный']);
        assert.equal(own.length,5);assert.ok(own.every((o:any)=>o.customer_name&&o.service_date));
        assert.equal(data.areaNorm,220);assert.equal(data.areaMaximum,230);
        assert.equal(data.assignments.filter((m:any)=>m.order_id===jobs[0]).length,2);
        assert.equal(data.assignments.filter((m:any)=>m.order_id===jobs[0]).reduce((n:number,m:any)=>n+Number(m.allocated_area),0),400);
        assert.ok(data.cleaners.some((u:any)=>u.id===b));
        assert.ok(data.workingDays.some((w:any)=>w.cleaner_id===a&&w.service_date===day&&w.start_time==='08:00'));
        assert.equal(data.approvedWeeks.some((w:any)=>w.cleaner_id===c),false);
        assert.equal(data.orders.find((o:any)=>o.id===jobs[3]).offers[0].cleaner_id,c);
        const bounded=await request('/admin/calendar?from=2044-06-01&to=2044-06-01');assert.equal(bounded.json.data.orders.some((o:any)=>o.id===jobs[4]),true);assert.equal(bounded.json.data.orders.some((o:any)=>o.id===jobs[0]),false);
        for(const query of ['from=2044-02-30&to=2044-03-01','from=2044-06-30&to=2044-06-01','from=2044-01-01&to=2044-12-31','from=0000-01-01&to=0000-01-02'])assert.equal((await request('/admin/calendar?'+query)).status,400);
        const unchanged=(await db.query('SELECT status,area FROM service_orders WHERE id=$1',[jobs[0]])).rows[0];assert.equal(unchanged.status,'in_progress');assert.equal(Number(unchanged.area),400);
      }finally{
        await db.query('DELETE FROM service_orders WHERE id=ANY($1::uuid[])',[jobs]);
        await db.query('DELETE FROM catalog_addons WHERE id=$1',[mattress]);
        await db.query('DELETE FROM app_users WHERE id=ANY($1::uuid[])',[[a,b,c]]);
      }
    });
    await t.test('large booking API reserves a whole team, consumes one visit and exposes both participants to installed Pro clients',async()=>{
      const address=randomUUID(),pkg=randomUUID(),purchase=randomUUID(),workers=[randomUUID(),randomUUID(),randomUUID(),randomUUID()],day='2043-06-03';
      const key='team-api-'+randomUUID();let visit='';
      async function pro(id:string,path:string,method='GET',body?:object){
        const res=await fetch(base+path,{method,headers:{Authorization:'Bearer '+signAccessToken({id,role:'cleaner',phone:'team-fixture'}),'Content-Type':'application/json'},body:body?JSON.stringify(body):undefined});
        return {status:res.status,json:await res.json() as any};
      }
      try{
        await db.query("INSERT INTO customer_addresses(id,user_id,city,street,house,area,verified_area) VALUES($1,$2,'Астана','Team API','1',600,600)",[address,customer]);
        await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,months,base_price,price_per_m2) VALUES($1,'Team API fixture',4,1,0,95)",[pkg]);
        await db.query("INSERT INTO customer_packages(id,customer_id,package_id,address_id,total_cleanings,available_cleanings,status) VALUES($1,$2,$3,$4,4,4,'active')",[purchase,customer,pkg,address]);
        for(const worker of workers){
          await db.query("INSERT INTO app_users(id,phone,role,status) VALUES($1,$2,'cleaner','approved')",[worker,'team-api-'+worker]);
          await db.query("INSERT INTO cleaner_profiles(user_id,verification_status) VALUES($1,'approved')",[worker]);
          await approvedFixtureShift(worker,day);
        }
        const slots=await request('/scheduling/available-slots?date='+day+'&customerPackageId='+purchase,'GET',undefined,true);
        assert.equal(slots.status,200);assert.ok(slots.json.data.length>0);
        const first=slots.json.data.find((s:any)=>s.startTime==='10:00');assert.equal(first.requiredCleaners,3);assert.equal(first.durationMinutes,320);
        const empty=await request('/scheduling/available-slots?date=2043-06-04&customerPackageId='+purchase,'GET',undefined,true);assert.deepEqual(empty.json.data,[]);
        const body={customerPackageId:purchase,date:day,startTime:'10:00',idempotencyKey:key};
        const created=await request('/orders','POST',body,true);assert.equal(created.status,201,JSON.stringify(created.json));visit=created.json.data.order.id;
        assert.equal(created.json.data.order.required_cleaners,3);assert.equal(created.json.data.order.estimated_duration_minutes,320);
        assert.equal((await db.query('SELECT available_cleanings FROM customer_packages WHERE id=$1',[purchase])).rows[0].available_cleanings,3);
        assert.equal((await request('/orders','POST',body,true)).json.data.order.id,visit);
        const blocked=await request('/orders','POST',{...body,idempotencyKey:key+'-second'},true);assert.equal(blocked.status,409);
        let offers=(await db.query("SELECT f.* FROM order_offers f JOIN order_team_members m ON m.order_id=f.order_id AND m.cleaner_id=f.cleaner_id WHERE f.order_id=$1 AND f.status='offered' ORDER BY m.slot_number",[visit])).rows;assert.equal(offers.length,3);
        const refused=offers[2];
        const declined=await pro(refused.cleaner_id,'/cleaner/offers/'+refused.id+'/decline','POST',{});assert.equal(declined.status,200);
        const replacementOffer=(await db.query("SELECT f.* FROM order_offers f JOIN order_team_members m ON m.order_id=f.order_id AND m.cleaner_id=f.cleaner_id WHERE f.order_id=$1 AND m.slot_number=2 AND f.status='offered'",[visit])).rows[0];
        assert.ok(replacementOffer);assert.notEqual(replacementOffer.cleaner_id,refused.cleaner_id);
        assert.equal((await db.query("SELECT COUNT(*)::int n FROM notifications WHERE user_id=$1 AND target_type='order_offer' AND target_id=$2",[replacementOffer.cleaner_id,visit])).rows[0].n,1);
        offers=(await db.query("SELECT * FROM order_offers WHERE order_id=$1 AND status='offered'",[visit])).rows;
        for(const offer of offers)assert.equal((await pro(offer.cleaner_id,'/cleaner/offers/'+offer.id+'/accept','POST',{})).status,200);
        for(const offer of offers){
          const list=await pro(offer.cleaner_id,'/orders');const own=list.json.data.find((o:any)=>o.id===visit);
          assert.ok(own);assert.equal(own.cleaner_id,offer.cleaner_id);assert.equal(Number(own.area),200);assert.equal(own.team_members.length,3);
          const calendar=await pro(offer.cleaner_id,'/cleaner/orders');assert.ok(calendar.json.data.some((o:any)=>o.id===visit));
          const detail=await pro(offer.cleaner_id,'/orders/'+visit+'/details');assert.equal(detail.status,200);assert.equal(detail.json.data.order.cleaner_id,offer.cleaner_id);
          const checklist=await pro(offer.cleaner_id,'/orders/'+visit+'/checklist');assert.equal(checklist.status,200);assert.equal(checklist.json.data.report.cleaner_id,offer.cleaner_id);
        }
        const memberRows=(await db.query('SELECT * FROM order_team_members WHERE order_id=$1 ORDER BY slot_number',[visit])).rows;
        const replacement=workers.find(id=>!memberRows.some(m=>m.cleaner_id===id))!;
        const assigned=await request('/admin/orders/'+visit+'/assign-cleaner','POST',{cleanerId:replacement,teamSlot:memberRows[0].slot_number});assert.equal(assigned.status,200,JSON.stringify(assigned.json));
        const preserved=(await db.query('SELECT * FROM order_team_members WHERE order_id=$1 ORDER BY slot_number',[visit])).rows;
        assert.equal(preserved[0].cleaner_id,replacement);assert.deepEqual(preserved.slice(1).map(m=>m.cleaner_id),memberRows.slice(1).map(m=>m.cleaner_id));
        const moved=await request('/orders/'+visit+'/reschedule','POST',{date:'2043-06-04',startTime:'10:00'},true);assert.equal(moved.status,409);
        assert.equal((await db.query('SELECT scheduled_date::text AS service_day FROM service_orders WHERE id=$1',[visit])).rows[0].service_day,day);
      }finally{
        if(visit){await db.query('DELETE FROM notifications WHERE target_id=$1',[visit]);await db.query('DELETE FROM service_orders WHERE id=$1',[visit]);}
        await db.query('DELETE FROM customer_packages WHERE id=$1',[purchase]);await db.query('DELETE FROM customer_addresses WHERE id=$1',[address]);await db.query('DELETE FROM catalog_packages WHERE id=$1',[pkg]);
        await db.query('DELETE FROM app_users WHERE id=ANY($1::uuid[])',[workers]);
      }
    });
    await t.test('230 m² with any add-on reserves two workers and spends one visit',async()=>{
      const address=randomUUID(),pkg=randomUUID(),purchase=randomUUID(),addon=randomUUID();
      const workers=[randomUUID(),randomUUID()],visits:string[]=[];
      const day='2043-06-10',soloDay='2043-06-11';
      try{
        await db.query("INSERT INTO customer_addresses(id,user_id,city,street,house,area) VALUES($1,$2,'Астана','Team addons','1',230)",[address,customer]);
        await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,base_price) VALUES($1,'Team addons fixture',4,100)",[pkg]);
        await db.query("INSERT INTO customer_packages(id,customer_id,package_id,address_id,total_cleanings,available_cleanings,status) VALUES($1,$2,$3,$4,4,4,'active')",[purchase,customer,pkg,address]);
        await db.query("INSERT INTO catalog_addons(id,title_ru,price,duration_minutes) VALUES($1,'Short team addon',150,20)",[addon]);
        for(const worker of workers){
          await db.query("INSERT INTO app_users(id,phone,role,status) VALUES($1,$2,'cleaner','approved')",[worker,'team-addons-'+worker]);
          await db.query("INSERT INTO cleaner_profiles(user_id,verification_status) VALUES($1,'approved')",[worker]);
          await approvedFixtureShift(worker,day,'10:00','18:00');
        }
        await approvedFixtureShift(workers[0],soloDay,'10:00','18:00');
        const slotsPath='/scheduling/available-slots?customerPackageId='+purchase+'&date=';
        const options='&addonsDetailed='+encodeURIComponent(JSON.stringify([{id:addon,quantity:1}]));
        const solo=await request(slotsPath+soloDay,'GET',undefined,true);
        assert.ok(solo.json.data.some((slot:any)=>slot.startTime==='10:00'));
        const insufficient=await request(slotsPath+soloDay+options,'GET',undefined,true);
        assert.deepEqual(insufficient.json.data,[]);
        const team=await request(slotsPath+day+options,'GET',undefined,true);
        const slot=team.json.data.find((s:any)=>s.startTime==='10:00');
        assert.equal(slot.requiredCleaners,2);
        assert.equal(slot.durationMinutes,194);
        const body={customerPackageId:purchase,startTime:'10:00',addonsDetailed:[{id:addon,quantity:1}]};
        const unavailable=await request('/orders','POST',{...body,date:soloDay},true);
        assert.equal(unavailable.status,409);
        const created=await request('/orders','POST',{...body,date:day},true);
        assert.equal(created.status,201,JSON.stringify(created.json));
        const order=created.json.data.order;
        visits.push(order.id);
        assert.equal(order.required_cleaners,2);
        assert.equal(order.labor_duration_minutes,388);
        assert.equal(order.estimated_duration_minutes,194);
        assert.equal(Number(order.addon_amount),150);
        assert.deepEqual((await db.query('SELECT allocated_area FROM order_team_members WHERE order_id=$1 ORDER BY slot_number',[order.id])).rows.map(r=>Number(r.allocated_area)),[115,115]);
        assert.equal((await db.query('SELECT available_cleanings FROM customer_packages WHERE id=$1',[purchase])).rows[0].available_cleanings,3);
        const plain=await request('/orders','POST',{customerPackageId:purchase,date:soloDay,startTime:'10:00'},true);
        assert.equal(plain.status,201,JSON.stringify(plain.json));
        visits.push(plain.json.data.order.id);
        assert.equal(plain.json.data.order.required_cleaners,1);
        assert.equal(plain.json.data.order.estimated_duration_minutes,368);
        await approvedFixtureShift(workers[1],soloDay,'10:00','18:00');
        const assigned=await request('/admin/orders/'+plain.json.data.order.id+'/assign-cleaner','POST',{cleanerId:workers[0]});
        assert.equal(assigned.status,200,JSON.stringify(assigned.json));
        const edited=await request('/orders/'+plain.json.data.order.id+'/reschedule','POST',{date:soloDay,startTime:'10:00',addonsDetailed:body.addonsDetailed},true);
        assert.equal(edited.status,200,JSON.stringify(edited.json));
        assert.equal(edited.json.data.order.id,plain.json.data.order.id);
        assert.equal(edited.json.data.order.required_cleaners,2);
        assert.equal(edited.json.data.order.estimated_duration_minutes,194);
        assert.deepEqual((await db.query('SELECT cleaner_id,status FROM order_team_members WHERE order_id=$1 ORDER BY slot_number',[plain.json.data.order.id])).rows,[
          {cleaner_id:workers[0],status:'accepted'},{cleaner_id:workers[1],status:'reserved'},
        ]);
        assert.equal((await db.query('SELECT available_cleanings FROM customer_packages WHERE id=$1',[purchase])).rows[0].available_cleanings,2);

      } finally {
        await db.query('DELETE FROM notifications WHERE target_id=ANY($1::text[])',[visits]);
        await db.query('DELETE FROM payments WHERE order_id=ANY($1::uuid[])',[visits]);
        await db.query('DELETE FROM service_orders WHERE customer_package_id=$1',[purchase]);
        await db.query('DELETE FROM customer_packages WHERE id=$1',[purchase]);
        await db.query('DELETE FROM customer_addresses WHERE id=$1',[address]);
        await db.query('DELETE FROM catalog_packages WHERE id=$1',[pkg]);
        await db.query('DELETE FROM catalog_addons WHERE id=$1',[addon]);
        await db.query('DELETE FROM app_users WHERE id=ANY($1::uuid[])',[workers]);
      }
    });
    await t.test('single cleaning previews real slots, holds one before payment and confirms the same visit',async()=>{
      const address=randomUUID(),pkg=randomUUID(),worker=randomUUID();
      const day=new Date(Date.now()+77*3600000).toISOString().slice(0,10);
      try{
        await db.query("INSERT INTO customer_addresses(id,user_id,city,street,house,area,verified_area) VALUES($1,$2,'Астана','Single booking','1',50,50)",[address,customer]);
        await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,months,base_price) VALUES($1,'Single checkout fixture',1,1,1200)",[pkg]);
        await db.query("INSERT INTO app_users(id,phone,role,status) VALUES($1,$2,'cleaner','approved')",[worker,'single-checkout-'+worker]);
        await db.query("INSERT INTO cleaner_profiles(user_id,verification_status) VALUES($1,'approved')",[worker]);
        await approvedFixtureShift(worker,day,'10:00','18:00');
        const options='/packages/'+pkg+'/booking-options?date='+day+'&addressId='+address;
        const slots=await request(options,'GET',undefined,true);
        assert.equal(slots.status,200,JSON.stringify(slots.json));
        assert.ok(slots.json.data.slots.some((slot:any)=>slot.startTime==='10:00'));
        const body={packageId:pkg,addressId:address,provider:'manual',selectedBooking:{date:day,startTime:'10:00'}};
        const first=await request('/packages/purchase','POST',body,true);
        assert.equal(first.status,200,JSON.stringify(first.json));
        const payment=first.json.data.payment;
        const visit=(await db.query('SELECT * FROM service_orders WHERE customer_package_id=$1',[payment.customer_package_id])).rows[0];
        assert.equal(visit.status,'pending_payment');
        assert.equal((await db.query('SELECT cleaner_id FROM order_team_members WHERE order_id=$1',[visit.id])).rows[0].cleaner_id,worker);
        assert.equal((await db.query('SELECT COUNT(*)::int n FROM order_offers WHERE order_id=$1',[visit.id])).rows[0].n,0);
        const orders=await request('/orders','GET',undefined,true);
        assert.ok(orders.json.data.some((order:any)=>order.id===payment.id && order.view_kind==='package_purchase'));
        assert.ok(!orders.json.data.some((order:any)=>order.id===visit.id));
        const blocked=await request('/packages/purchase','POST',body,true);
        assert.equal(blocked.status,409,JSON.stringify(blocked.json));
        assert.equal((await db.query('SELECT COUNT(*)::int n FROM customer_packages WHERE package_id=$1',[pkg])).rows[0].n,1);
        const confirmed=await request('/payments/'+payment.id+'/confirm','POST',{});
        assert.equal(confirmed.status,200,JSON.stringify(confirmed.json));
        const paid=(await db.query('SELECT id,status FROM service_orders WHERE customer_package_id=$1',[payment.customer_package_id])).rows;
        assert.deepEqual(paid,[{id:visit.id,status:'pending_assignment'}]);
        assert.equal((await db.query("SELECT COUNT(*)::int n FROM order_offers WHERE order_id=$1 AND status='offered'",[visit.id])).rows[0].n,1);
        const cancellation=await request('/packages/purchase','POST',{...body,selectedBooking:{date:day,startTime:'16:00'}},true);
        assert.equal(cancellation.status,200,JSON.stringify(cancellation.json));
        const secondPayment=cancellation.json.data.payment;
        assert.equal((await request('/payments/'+secondPayment.id+'/cancel-purchase','POST',{},true)).status,200);
        assert.equal((await db.query('SELECT status FROM service_orders WHERE customer_package_id=$1',[secondPayment.customer_package_id])).rows[0].status,'cancelled');
      }finally{
        await db.query("DELETE FROM notifications WHERE target_id IN (SELECT id::text FROM service_orders WHERE package_id=$1 UNION SELECT p.id::text FROM payments p JOIN customer_packages cp ON cp.id=p.customer_package_id WHERE cp.package_id=$1)",[pkg]);
        await db.query('DELETE FROM payment_events WHERE payment_id IN (SELECT p.id FROM payments p JOIN customer_packages cp ON cp.id=p.customer_package_id WHERE cp.package_id=$1)',[pkg]);
        await db.query('DELETE FROM payments WHERE customer_package_id IN (SELECT id FROM customer_packages WHERE package_id=$1)',[pkg]);
        await db.query('DELETE FROM service_orders WHERE package_id=$1',[pkg]);
        await db.query('DELETE FROM customer_packages WHERE package_id=$1',[pkg]);
        await db.query('DELETE FROM catalog_packages WHERE id=$1',[pkg]);
        await db.query('DELETE FROM customer_addresses WHERE id=$1',[address]);
        await db.query('DELETE FROM app_users WHERE id=$1',[worker]);
      }
    });
    for(const systemKey of ['post_renovation','general_cleaning']) await t.test(`${systemKey} uses four starts from the day after tomorrow with manual dispatch`,async()=>{
      const pkg=randomUUID(),address=randomUUID(),purchase=randomUUID();let visit='';
      try{
        await db.query(`INSERT INTO catalog_packages(id,name_ru,cleaning_count,months,base_price,price_per_m2,features)
          VALUES($1,'Special cleaning fixture',1,1,0,850,$2)`,[pkg,JSON.stringify({systemKey})]);
        await db.query("INSERT INTO customer_addresses(id,user_id,city,street,house,area) VALUES($1,$2,'Астана','Timing','1',20)",[address,customer]);
        await db.query("INSERT INTO customer_packages(id,customer_id,package_id,address_id,total_cleanings,available_cleanings,status) VALUES($1,$2,$3,$4,1,1,'active')",[purchase,customer,pkg,address]);
        const tomorrow=new Date(Date.now()+29*3600000).toISOString().slice(0,10);
        const firstOpenDay=earliestSpecialCleaningDate();
        const slotsPath=(date:string)=>'/scheduling/available-slots?date='+date+'&customerPackageId='+purchase;
        const booking=(date:string,startTime:string)=>request('/orders','POST',{customerPackageId:purchase,date,startTime},true);

        const early=await booking(tomorrow,'09:00');
        assert.equal(early.status,fullSpecialCleaningDates.includes(tomorrow)?409:400,JSON.stringify(early.json));
        assert.equal(early.json.code,fullSpecialCleaningDates.includes(tomorrow)?'special_cleaning_fully_booked':'special_cleaning_from_day_after_tomorrow');
        const tomorrowSlots=await request(slotsPath(tomorrow),'GET',undefined,true);
        assert.equal(tomorrowSlots.status,200);
        assert.deepEqual(tomorrowSlots.json.data,[]);
        const available=await request(slotsPath(firstOpenDay),'GET',undefined,true);
        assert.equal(available.status,200,JSON.stringify(available.json));
        assert.deepEqual(available.json.data.map((slot:any)=>slot.startTime),['09:00','10:00','11:00','12:00']);
        assert.ok(available.json.data.every((slot:any)=>slot.manualDispatch===true));

        const late=await booking(firstOpenDay,'13:00');
        assert.equal(late.status,400,JSON.stringify(late.json));
        assert.equal(late.json.code,'special_cleaning_start_time');
        const quote=await request('/packages/quote','POST',{packageId:pkg,area:20},true);
        assert.equal(quote.status,200,JSON.stringify(quote.json));
        assert.equal(quote.json.data.monthlyPrice,17000);
        if(systemKey==='post_renovation')assert.equal(quote.json.data.estimatedDurationMinutes,500);

        const booked=await booking(firstOpenDay,'09:00');
        assert.equal(booked.status,201,JSON.stringify(booked.json));
        const {order,offer}=booked.json.data;
        visit=order.id;
        assert.equal(order.manual_dispatch,true);
        assert.equal(order.cleaner_id,null);
        assert.equal(offer,null);
        const adminDetails=await request('/admin/orders/'+visit+'/details');
        assert.equal(adminDetails.status,200,JSON.stringify(adminDetails.json));
        assert.equal(adminDetails.json.data.order.customer_phone,'admin-test-'+customer);
        assert.equal(adminDetails.json.data.order.manual_dispatch,true);
        assert.deepEqual(adminDetails.json.data.offers,[]);
        assert.equal((await db.query('SELECT 1 FROM order_team_members WHERE order_id=$1',[visit])).rowCount,0);
        assert.equal((await db.query('SELECT 1 FROM order_offers WHERE order_id=$1',[visit])).rowCount,0);
        assert.equal((await db.query(`SELECT 1 FROM notifications WHERE target_id=$1 AND user_id=$2 AND title_ru='Запись на уборку принята'`,[visit,customer])).rowCount,1);

        const movedEarly=await request('/orders/'+visit+'/reschedule','POST',{date:tomorrow,startTime:'12:00'},true);
        assert.equal(movedEarly.status,early.status);
        assert.equal(movedEarly.json.code,early.json.code);
        const moved=await request('/orders/'+visit+'/reschedule','POST',{date:firstOpenDay,startTime:'12:00'},true);
        assert.equal(moved.status,200,JSON.stringify(moved.json));
        assert.equal(moved.json.data.start_time,'12:00:00');
      }finally{
        if(visit){await db.query('DELETE FROM notifications WHERE target_id=$1',[visit]);await db.query('DELETE FROM order_offers WHERE order_id=$1',[visit]);await db.query('DELETE FROM service_orders WHERE id=$1',[visit]);}
        await db.query('DELETE FROM customer_packages WHERE id=$1',[purchase]);await db.query('DELETE FROM customer_addresses WHERE id=$1',[address]);
        await db.query('DELETE FROM catalog_packages WHERE id=$1',[pkg]);
      }
    });
    await t.test('special checkout requires a slot and confirmation books it once',async()=>{
      const pkg=randomUUID(),address=randomUUID();
      let purchaseId='',invoiceId='',orderId='';
      try{
        await db.query(`INSERT INTO catalog_packages(id,name_ru,cleaning_count,months,base_price,price_per_m2,features)
          VALUES($1,'Special prepaid fixture',1,1,0,800,'{"systemKey":"general_cleaning"}')`,[pkg]);
        await db.query(`INSERT INTO customer_addresses(id,user_id,city,street,house,area,verified_area)
          VALUES($1,$2,'Астана','Prepaid timing','1',20,20)`,[address,customer]);
        const options=await request('/packages/'+pkg+'/booking-options','GET',undefined,true);
        assert.equal(options.status,200);
        assert.deepEqual(options.json.data.startTimes,['09:00','10:00','11:00','12:00']);
        const checkout={packageId:pkg,addressId:address,provider:'manual'};
        const missing=await request('/packages/purchase','POST',checkout,true);
        assert.equal(missing.status,400,JSON.stringify(missing.json));
        const selectedBooking={date:options.json.data.firstDate,startTime:'11:00'};
        const extra=await request('/packages/purchase','POST',{...checkout,selectedBooking,addonsDetailed:[{id:randomUUID()}]},true);
        assert.equal(extra.json.code,'package_addons_unavailable');
        const purchased=await request('/packages/purchase','POST',{...checkout,selectedBooking},true);
        assert.equal(purchased.status,200,JSON.stringify(purchased.json));
        purchaseId=purchased.json.data.customerPackage.id;
        invoiceId=purchased.json.data.payment.id;
        assert.equal((await db.query('SELECT id FROM service_orders WHERE customer_package_id=$1',[purchaseId])).rowCount,0);
        for(let attempt=0;attempt<2;attempt++){
          const paid=await request('/payments/'+invoiceId+'/confirm','POST');
          assert.equal(paid.status,200,JSON.stringify(paid.json));
        }
        const orders=(await db.query(`SELECT id,scheduled_date::text AS date,start_time,manual_dispatch,cleaner_id
          FROM service_orders WHERE customer_package_id=$1`,[purchaseId])).rows;
        assert.equal(orders.length,1);
        orderId=orders[0].id;
        assert.equal(orders[0].date,selectedBooking.date);
        assert.equal(orders[0].start_time,'11:00:00');
        assert.equal(orders[0].manual_dispatch,true);
        assert.equal(orders[0].cleaner_id,null);
        const proposal=await request('/orders/'+orderId+'/addon-requests','POST',{addonsDetailed:[{id:randomUUID()}]});
        assert.equal(proposal.json.code,'package_addons_unavailable');
        const url='/admin/orders/'+orderId+'/special-status';
        const accepted=await request(url,'PATCH',{status:'confirmed'});
        assert.equal(accepted.status,200,JSON.stringify(accepted.json));
        assert.equal(accepted.json.data.status,'confirmed');
        assert.equal(accepted.json.data.cleaner_id,null);
        const finished=await request(url,'PATCH',{status:'completed'});
        assert.equal(finished.status,200,JSON.stringify(finished.json));
        assert.ok(finished.json.data.completed_at);
        const history=await request('/orders','GET',undefined,true);
        assert.equal(history.json.data.find((order:any)=>order.id===orderId).status,'completed');
      }finally{
        if(purchaseId){
          await db.query('DELETE FROM notifications WHERE target_id=ANY($1::text[])',[[invoiceId,purchaseId,...(orderId?[orderId]:[])]]);
          await db.query('DELETE FROM service_orders WHERE customer_package_id=$1',[purchaseId]);
          await db.query('UPDATE customer_packages SET purchase_payment_id=NULL WHERE id=$1',[purchaseId]);
          await db.query('DELETE FROM payments WHERE customer_package_id=$1',[purchaseId]);
          await db.query('DELETE FROM customer_packages WHERE id=$1',[purchaseId]);
        }
        await db.query('DELETE FROM customer_addresses WHERE id=$1',[address]);
        await db.query('DELETE FROM catalog_packages WHERE id=$1',[pkg]);
      }
    });
    await t.test('post renovation rejects addon quotes while other tariffs retain addon support',async()=>{
      const pkg=randomUUID();
      try {
        await db.query(`INSERT INTO catalog_packages(id,name_ru,cleaning_count,months,base_price,price_per_m2,features)
          VALUES($1,'Renovation',1,1,0,850,'{"systemKey":"post_renovation"}')`,[pkg]);
        const listing=(await request('/catalog/packages')).json.data.find((p:any)=>p.id===pkg);
        assert.equal(listing.features.allowAddons,false);
        const quote=await request('/packages/quote','POST',{packageId:pkg,area:67.5},true);
        assert.equal(quote.status,200);assert.equal(quote.json.data.monthlyPrice,57375);
        const rejected=await request('/packages/quote','POST',{packageId:pkg,area:67.5,addonsDetailed:[{id:randomUUID(),quantity:1}]},true);
        assert.equal(rejected.status,400);assert.equal(rejected.json.code,'package_addons_unavailable');
        await db.query(`UPDATE catalog_packages SET features='{"isSpecial":true}' WHERE id=$1`,[pkg]);
        assert.equal((await request('/catalog/packages')).json.data.find((p:any)=>p.id===pkg).features.allowAddons,true);
      } finally {await db.query('DELETE FROM catalog_packages WHERE id=$1',[pkg]);}
    });
    await t.test('legacy checkout preflight defers area submission without a plan and changes no payment or verification',async()=>{
      const address=randomUUID(),pkg=randomUUID(),purchase=randomUUID(),payment=randomUUID();
      try {
        await db.query("INSERT INTO customer_addresses(id,user_id,city,street,house,area) VALUES($1,$2,'Астана','Checkout','1',90)",[address,customer]);
        await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,months,base_price,price_per_m2) VALUES($1,'Checkout',1,1,0,95)",[pkg]);
        await db.query("INSERT INTO customer_packages(id,customer_id,package_id,address_id,total_cleanings,available_cleanings,status) VALUES($1,$2,$3,$4,1,0,'pending_payment')",[purchase,customer,pkg,address]);
        await db.query("INSERT INTO payments(id,customer_id,customer_package_id,provider,status,amount) VALUES($1,$2,$3,'manual','pending',8550)",[payment,customer,purchase]);
        for(const orderId of [undefined,randomUUID(),'not-an-id']) {
          const rejected=await request('/quality-checks/from-file','POST',{addressId:address,actualArea:90,orderId},true);
          assert.equal(rejected.status,400);assert.equal(rejected.json.code,'document_required');
        }
        for(let attempt=0;attempt<2;attempt++) {
          const accepted=await request('/quality-checks/from-file','POST',{addressId:address,actualArea:90,orderId:payment},true);
          assert.equal(accepted.status,200);assert.equal(accepted.json.data.deferred,true);
          assert.equal(accepted.json.data.request.status,'awaiting_document');
        }
        assert.equal((await request('/quality-checks/from-file','POST',{addressId:randomUUID(),actualArea:90,orderId:payment},true)).status,400);
        assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM quality_check_requests WHERE address_id=$1',[address])).rows[0].n,0);
        assert.equal((await db.query('SELECT verified_area FROM customer_addresses WHERE id=$1',[address])).rows[0].verified_area,null);
        assert.equal((await db.query('SELECT status FROM payments WHERE id=$1',[payment])).rows[0].status,'pending');
        await db.query("UPDATE payments SET status='cancelled' WHERE id=$1",[payment]);
        assert.equal((await request('/quality-checks/from-file','POST',{actualArea:90,orderId:payment},true)).status,400);
      } finally {
        await db.query('DELETE FROM payments WHERE id=$1',[payment]);
        await db.query('DELETE FROM customer_packages WHERE id=$1',[purchase]);
        await db.query('DELETE FROM catalog_packages WHERE id=$1',[pkg]);
        await db.query('DELETE FROM customer_addresses WHERE id=$1',[address]);
      }
    });
    await t.test('area submissions require an owned plan, become visible and notify once without approving implicitly',async()=>{
      const address=randomUUID(),document=randomUUID(),replacement=randomUUID();let check='';
      try {
        await db.query("INSERT INTO customer_addresses(id,user_id,city,street,house,area) VALUES($1,$2,'Астана','Queue Test','1',90)",[address,customer]);
        const missing=await request('/quality-checks/from-file','POST',{addressId:address,actualArea:90},true);
        assert.equal(missing.status,400);assert.equal(missing.json.code,'document_required');
        assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM quality_check_requests WHERE address_id=$1',[address])).rows[0].n,0);
        check=randomUUID();
        await db.query("INSERT INTO quality_check_requests(id,customer_id,address_id,requested_area) VALUES($1,$2,$3,90)",[check,customer,address]);
        await db.query("INSERT INTO files(id,owner_id,bucket,object_key,mime_type,size_bytes,public_url) VALUES($1,$2,'test',$3,'image/jpeg',10,'https://example.com/queue-plan.jpg')",[document,customer,'queue-test-'+document]);
        const created=await request('/quality-checks/from-file','POST',{addressId:address,actualArea:90,fileId:document},true);
        assert.equal(created.status,201);assert.equal(created.json.data.request.id,check);
        assert.equal(created.json.data.request.status,'pending');
        const listed=await request('/admin/quality?status=pending');
        assert.equal(listed.status,200);const queueItem=listed.json.data.find((row:any)=>row.id===check);
        assert.ok(queueItem);assert.equal(queueItem.status,'open');assert.equal(queueItem.review_status,'pending');
        assert.equal(queueItem.document_file_id,document);
        const orders=await request('/admin/orders');assert.equal(orders.status,200);
        for(const order of orders.json.data) {if(order.start_time)assert.match(order.start_time,/^\d{2}:\d{2}$/);if(order.end_time)assert.match(order.end_time,/^\d{2}:\d{2}$/);}
        await request('/quality-checks/from-file','POST',{addressId:address,actualArea:90,fileId:document},true);
        const rows=(await db.query("SELECT * FROM notifications WHERE target_type='quality_check' AND target_id=$1 AND role='superadmin'",[check])).rows;
        assert.equal(rows.length,1);assert.equal(rows[0].body_ru,'Клиент отправил документы на проверку площади.');
        assert.equal((await db.query('SELECT verified_area FROM customer_addresses WHERE id=$1',[address])).rows[0].verified_area,null);
        await db.query("UPDATE customer_addresses SET area_invalidated_at=NOW()+INTERVAL '1 second' WHERE id=$1",[address]);
        await db.query("UPDATE app_settings SET value='true' WHERE key='enforceServiceZones'");
        try {
          for(const [path,method,body] of [
            ['/admin/quality-checks/'+check+'/approve','POST',{approvedArea:90}],
            ['/admin/quality-checks/'+check,'PATCH',{status:'approved',approvedArea:90}],
          ] as const){
            const refused=await request(path,method,body);
            assert.equal(refused.status,409,JSON.stringify(refused.json));
            assert.equal(refused.json.code,'area_address_changed_after_upload');
            assert.match(refused.json.message,/адрес был изменён.*квитанцию/);
          }
        }finally{
          await db.query("UPDATE app_settings SET value='false' WHERE key='enforceServiceZones'");
        }
        const old=await request('/quality-checks/from-file','POST',{addressId:address,actualArea:90,fileId:document},true);
        assert.equal(old.status,409);
        assert.equal(old.json.code,'address_area_reverification_required');
        await db.query("INSERT INTO files(id,owner_id,bucket,object_key,mime_type,size_bytes,created_at) VALUES($1,$2,'test',$3,'image/jpeg',10,NOW()+INTERVAL '2 seconds')",[replacement,customer,'queue-test-'+replacement]);
        const updated=await request('/quality-checks/from-file','POST',{addressId:address,actualArea:91,fileId:replacement},true);
        assert.equal(updated.status,201,JSON.stringify(updated.json));
        assert.equal(updated.json.data.request.id,check);
        assert.equal(updated.json.data.request.document_file_id,replacement);
        const approved=await request('/admin/quality-checks/'+check+'/approve','POST',{approvedArea:91});
        assert.equal(approved.status,200,JSON.stringify(approved.json));
        assert.equal((await db.query('SELECT verified_area FROM customer_addresses WHERE id=$1',[address])).rows[0].verified_area,'91.00');
        // Submit again with a different photo after approval, as an old client can do.
        await db.query("UPDATE customer_addresses SET area_invalidated_at=NULL WHERE id=$1",[address]);
        const repeats=await Promise.all([document,replacement].map(fileId=>
          request('/quality-checks/from-file','POST',{addressId:address,actualArea:91,fileId},true)));
        for (const repeat of repeats) {
          assert.equal(repeat.json.data.request.status,'approved');
          assert.equal(repeat.json.data.request.id,check);
        }
        const checks=await db.query('SELECT document_file_id FROM quality_check_requests WHERE address_id=$1',[address]);
        assert.deepEqual(checks.rows,[{document_file_id:replacement}]);
        const changed=await request('/quality-checks/from-file','POST',{addressId:address,actualArea:92,fileId:document},true);
        assert.equal(changed.json.data.request.status,'pending');
        assert.notEqual(changed.json.data.request.id,check);
        await db.query('DELETE FROM notifications WHERE target_id=$1',[changed.json.data.request.id]);
        await db.query('DELETE FROM quality_check_requests WHERE id=$1',[changed.json.data.request.id]);
      } finally {
        if(check) {await db.query('DELETE FROM notifications WHERE target_id=$1',[check]);await db.query('DELETE FROM quality_check_requests WHERE id=$1',[check]);}
        await db.query('DELETE FROM files WHERE id=ANY($1::uuid[])',[[document,replacement]]);await db.query('DELETE FROM customer_addresses WHERE id=$1',[address]);
      }
    });
    await t.test('approved bot plans remain readable in list and details and never mix customer or request evidence',async()=>{
      const q=randomUUID(),other=randomUUID(),uploaded=randomUUID();
      const events=[randomUUID(),randomUUID(),randomUUID()];
      try {
        await db.query("INSERT INTO files(id,owner_id,bucket,object_key,mime_type,size_bytes,public_url) VALUES($1::uuid,$2,'test',$1::text,'image/jpeg',10,'https://example.com/uploaded-plan.jpg')",[uploaded,customer]);
        await db.query("INSERT INTO quality_check_requests(id,customer_id,status,requested_area,approved_area) VALUES($1,$2,'approved',90,90),($3,$2,'approved',80,80)",[q,customer,other]);
        await db.query('UPDATE quality_check_requests SET document_file_id=$2 WHERE id=$1',[q,uploaded]);
        for(const [i,owner,check,url] of [[0,customer,q,'https://example.com/reviewed-by-bot.jpg'],[1,cleaner,q,'https://example.com/wrong-customer.jpg'],[2,customer,other,'https://example.com/other-request.pdf']] as const) {
          await db.query('INSERT INTO bot_area_events(event_id,customer_id,request_hash,result,evidence) VALUES($1,$2,$3,$4,$5)',[events[i],owner,'fixture',JSON.stringify({qualityCheckId:check,status:'approved'}),JSON.stringify({documentType:'technical_plan',documentUrl:url,readable:true,addressMatches:true,totalApartmentAreaConfirmed:true})]);
        }
        const list=await request('/admin/quality?status=approved');assert.equal(list.status,200);
        const item=list.json.data.find((row:any)=>row.id===q);assert.ok(item);
        assert.equal(item.areaTechnicalPlanUrl,'https://example.com/reviewed-by-bot.jpg');
        assert.equal(item.document_url,item.areaTechnicalPlanUrl);
        assert.equal(item.uploaded_document_url,'https://example.com/uploaded-plan.jpg');
        assert.ok(item.bot_verified_at);
        const details=await request('/admin/quality-checks/'+q+'/details');assert.equal(details.status,200);
        assert.equal(details.json.data.qualityCheck.document_url,item.document_url);
        assert.equal(details.json.data.qualityCheck.bot_evidence.readable,true);
        const legacy=await request('/admin/quality-checks/'+other+'/details');
        assert.equal(legacy.json.data.qualityCheck.document_file_id,null);
        assert.equal(legacy.json.data.qualityCheck.areaTechnicalPlanUrl,'https://example.com/other-request.pdf');
        assert.equal((await request('/admin/quality-checks/'+q+'/details','GET',undefined,true)).status,403);
      } finally {
        await db.query('DELETE FROM bot_area_events WHERE event_id=ANY($1::text[])',[events]);
        await db.query('DELETE FROM quality_check_requests WHERE id=ANY($1::uuid[])',[[q,other]]);
        await db.query('DELETE FROM files WHERE id=$1',[uploaded]);
      }
    });
    await t.test('area rejection notifies once, preserves the rejected plan and accepts a new owned document',async()=>{
      const address=randomUUID(),q=randomUUID(),a=randomUUID(),b=randomUUID();let resubmitted='';
      try {
        await db.query("INSERT INTO customer_addresses(id,user_id,city,street,house,area) VALUES($1,$2,'Астана','Reject Test','1',90)",[address,customer]);
        for(const file of [a,b])await db.query("INSERT INTO files(id,owner_id,bucket,object_key,mime_type,size_bytes,public_url) VALUES($1::uuid,$2,'test',$1::text,'image/jpeg',10,$3)",[file,customer,'https://example.com/'+file+'.jpg']);
        await db.query("INSERT INTO quality_check_requests(id,customer_id,address_id,requested_area,document_file_id) VALUES($1,$2,$3,90,$4)",[q,customer,address,a]);
        const path='/admin/quality-checks/'+q+'/reject';
        assert.equal((await request(path,'POST',{reason:' ' })).status,400);
        assert.equal((await request(path,'POST',{reason:'План нечитаемый'},true)).status,403);
        const responses=await Promise.all(Array.from({length:3},()=>request(path,'POST',{reason:'План нечитаемый'})));
        assert.ok(responses.every(r=>r.status===200&&r.json.data.status==='rejected'));
        assert.equal((await request('/admin/quality-checks/'+q,'PATCH',{status:'rejected',adminComment:'План нечитаемый'})).status,200);
        assert.equal((await request('/admin/quality-checks/'+q+'/approve','POST',{approvedArea:90})).status,409);
        assert.equal((await request('/admin/quality-checks/'+q,'PATCH',{status:'approved',approvedArea:90})).status,409);
        const notices=(await db.query("SELECT * FROM notifications WHERE user_id=$1 AND dedupe_key=$2",[customer,'area-document-rejected-'+q])).rows;
        assert.equal(notices.length,1);assert.equal(notices[0].target_type,'area_verification');assert.equal(notices[0].target_id,address);
        assert.match(notices[0].body_ru,/План нечитаемый/);assert.match(notices[0].body_ru,/новое фото/);
        assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM notification_deliveries WHERE notification_id=$1',[notices[0].id])).rows[0].n,1);
        assert.equal((await request('/quality-checks/from-file','POST',{addressId:address,actualArea:90,fileId:a},true)).json.code,'new_document_required');
        const fresh=await request('/quality-checks/from-file','POST',{addressId:address,actualArea:90,fileId:b},true);
        assert.equal(fresh.status,201);resubmitted=fresh.json.data.request.id;assert.notEqual(resubmitted,q);
        assert.equal(fresh.json.data.request.status,'pending');assert.equal(fresh.json.data.request.document_file_id,b);
        const old=(await db.query('SELECT * FROM quality_check_requests WHERE id=$1',[q])).rows[0];
        assert.equal(old.status,'rejected');assert.equal(old.document_file_id,a);
      } finally {
        await db.query("DELETE FROM notifications WHERE dedupe_key=$1 OR target_id=ANY($2::text[])",['area-document-rejected-'+q,[q,resubmitted].filter(Boolean)]);
        await db.query("DELETE FROM audit_logs WHERE entity_type='quality_check' AND entity_id=$1",[q]);
        await db.query('DELETE FROM quality_check_requests WHERE id=ANY($1::uuid[])',[[q,resubmitted].filter(Boolean)]);
        await db.query('DELETE FROM files WHERE id=ANY($1::uuid[])',[[a,b]]);await db.query('DELETE FROM customer_addresses WHERE id=$1',[address]);
      }
    });
    await t.test('rejecting an approved plan is atomic, preserves balances and protects a later approval',async()=>{
      const address=randomUUID(),q=randomUUID(),newer=randomUUID();
      const balance=(await db.query('SELECT bonus_balance FROM app_users WHERE id=$1',[customer])).rows[0].bonus_balance;
      try {
        await db.query("INSERT INTO customer_addresses(id,user_id,city,street,house,area,verified_area) VALUES($1,$2,'Астана','Rollback Test','2',100,100)",[address,customer]);
        await db.query("INSERT INTO quality_check_requests(id,customer_id,address_id,status,approved_area) VALUES($1,$2,$3,'approved',100)",[q,customer,address]);
        await assert.rejects(rejectAreaDocument(db,{create:async()=>{throw Error('notification storage offline')}} as any,q,admin,'План не подходит'));
        assert.equal((await db.query('SELECT status FROM quality_check_requests WHERE id=$1',[q])).rows[0].status,'approved');
        assert.equal((await db.query('SELECT verified_area FROM customer_addresses WHERE id=$1',[address])).rows[0].verified_area,'100.00');
        const rejected=await request('/admin/quality-checks/'+q+'/reject','POST',{reason:'План не подходит'});assert.equal(rejected.status,200);
        assert.equal((await db.query('SELECT verified_area FROM customer_addresses WHERE id=$1',[address])).rows[0].verified_area,null);
        await db.query("UPDATE quality_check_requests SET status='approved',updated_at=NOW()-INTERVAL '1 day' WHERE id=$1",[q]);
        await db.query("INSERT INTO quality_check_requests(id,customer_id,address_id,status,approved_area) VALUES($1,$2,$3,'approved',110)",[newer,customer,address]);
        await db.query('UPDATE customer_addresses SET verified_area=110 WHERE id=$1',[address]);
        assert.equal((await request('/admin/quality-checks/'+q+'/reject','POST',{reason:'Старый план отклонён'})).status,200);
        assert.equal((await db.query('SELECT verified_area FROM customer_addresses WHERE id=$1',[address])).rows[0].verified_area,'110.00');
        assert.equal((await db.query('SELECT bonus_balance FROM app_users WHERE id=$1',[customer])).rows[0].bonus_balance,balance);
      } finally {
        await db.query('DELETE FROM notifications WHERE dedupe_key=$1',['area-document-rejected-'+q]);
        await db.query("DELETE FROM audit_logs WHERE entity_type='quality_check' AND entity_id=$1",[q]);
        await db.query('DELETE FROM quality_check_requests WHERE id=ANY($1::uuid[])',[[q,newer]]);
        await db.query('DELETE FROM customer_addresses WHERE id=$1',[address]);
      }
    });
    await t.test('area approval credits bonus once across both endpoints and retries',async()=>{
      const address=randomUUID(),check=randomUUID();
      const initial=Number((await db.query('SELECT bonus_balance FROM app_users WHERE id=$1',[customer])).rows[0].bonus_balance);
      try {
        await db.query("INSERT INTO customer_addresses(id,user_id,city,street,house,area,is_primary) VALUES($1,$2,'Астана','Test','1',90,TRUE)",[address,customer]);
        await db.query("INSERT INTO quality_check_requests(id,customer_id,address_id,requested_area) VALUES($1,$2,$3,100)",[check,customer,address]);
        const repeatedRequests=await Promise.all(Array.from({length:3},()=>request('/quality-checks/from-file','POST',{addressId:address,actualArea:100},true)));
        assert.ok(repeatedRequests.every(result=>result.status===400 && result.json.code==='document_required'));
        assert.equal(Number((await db.query("SELECT COUNT(*) AS n FROM quality_check_requests WHERE customer_id=$1 AND address_id=$2 AND status IN ('pending','scheduled')",[customer,address])).rows[0].n),1);
        assert.equal((await request('/admin/quality-checks/'+check,'PATCH',{status:'approved',approvedArea:100})).status,200);
        assert.equal((await request('/admin/quality-checks/'+check,'PATCH',{actualArea:100,difference:10,reviewStatus:'verified',confirmedByQualityControl:true})).status,200);
        assert.equal(Number((await db.query('SELECT bonus_balance FROM app_users WHERE id=$1',[customer])).rows[0].bonus_balance),initial+2000);
        assert.equal(Number((await db.query('SELECT verified_area FROM customer_addresses WHERE id=$1',[address])).rows[0].verified_area),100);
        const repeated=await Promise.all([request('/admin/quality-checks/'+check+'/approve','POST',{approvedArea:100}),request('/admin/users/'+customer+'/confirm-area','POST',{actualArea:100})]);
        for(const res of repeated) assert.equal(res.status,200);
        assert.equal(Number((await db.query('SELECT bonus_balance FROM app_users WHERE id=$1',[customer])).rows[0].bonus_balance),initial+2000);
        const history=(await request('/bonus/history','GET',undefined,true)).json.data;
        assert.equal(history.filter((row:any)=>row.dedupe_key==='area-confirmation:'+customer+':'+address).length,1);
        assert.equal((await request('/admin/quality-checks/'+check+'/approve','POST',{approvedArea:-5})).status,400);
      } finally {
        await db.query('DELETE FROM quality_check_requests WHERE id=$1',[check]);
        await db.query('DELETE FROM bonus_transactions WHERE user_id=$1',[customer]);
        await db.query('UPDATE app_users SET bonus_balance=$2 WHERE id=$1',[customer,initial]);
        await db.query('DELETE FROM customer_addresses WHERE id=$1',[address]);
      }
    });
    await t.test('approval bills the original tariff difference once and exposes it to the customer',async()=>{
      const address=randomUUID(),check=randomUUID(),catalog=randomUUID(),packageId=randomUUID(),purchase=randomUUID();
      const quote={area:60,monthlyPrice:7200,pricingSnapshot:{basePrice:0,pricePerM2:120,cleaningCount:1,discountRate:0,referralDiscountPercent:0}};
      try {
        await db.query("INSERT INTO customer_addresses(id,user_id,city,street,house,area) VALUES($1,$2,'Астана','Repricing Test','1',60)",[address,customer]);
        await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,months,base_price,price_per_m2) VALUES($1,'Repricing Test',1,1,0,999)",[catalog]);
        await db.query("INSERT INTO customer_packages(id,customer_id,address_id,package_id,total_cleanings,available_cleanings,status,purchase_config) VALUES($1,$2,$3,$4,1,1,'active',$5)",[packageId,customer,address,catalog,quote]);
        await db.query("INSERT INTO payments(id,customer_id,customer_package_id,provider,status,amount) VALUES($1,$2,$3,'kaspi','paid',7200)",[purchase,customer,packageId]);
        await db.query('UPDATE customer_packages SET purchase_payment_id=$2 WHERE id=$1',[packageId,purchase]);
        await db.query("INSERT INTO quality_check_requests(id,customer_id,address_id,requested_area) VALUES($1,$2,$3,70)",[check,customer,address]);
        const approval=await request('/admin/quality-checks/'+check,'PATCH',{status:'approved',approvedArea:70,recalculationAmount:0});
        assert.equal(approval.status,200,JSON.stringify(approval.json));
        const repeat=await request('/admin/quality-checks/'+check+'/approve','POST',{approvedArea:70,recalculationAmount:1});
        assert.equal(repeat.status,200);
        const history=await request('/payments/my','GET',undefined,true);
        const topups=history.json.data.filter((p:any)=>p.payload.originalPaymentId===purchase);
        assert.equal(topups.length,1);
        assert.equal(Number(topups[0].amount),1200);
        assert.equal(topups[0].status,'pending');
        const notices=await request('/notifications','GET',undefined,true);
        assert.equal(notices.json.data.filter((n:any)=>n.target_id===topups[0].id && n.target_type==='area_recalculation_payment').length,1);
        assert.equal(Number((await db.query('SELECT amount FROM payments WHERE id=$1',[purchase])).rows[0].amount),7200);
        const corrected=await request('/admin/quality-checks/'+check+'/approve','POST',{approvedArea:60});
        assert.equal(corrected.status,200);
        assert.equal((await db.query('SELECT status FROM payments WHERE id=$1',[topups[0].id])).rows[0].status,'cancelled');
      } finally {
        await db.query("DELETE FROM notifications WHERE dedupe_key IN (SELECT 'area-topup:'||id::text FROM payments WHERE payload->>'originalPaymentId'=$1)",[purchase]);
        await db.query('DELETE FROM area_package_adjustments WHERE customer_package_id=$1',[packageId]);
        await db.query("UPDATE customer_packages SET purchase_payment_id=NULL WHERE id=$1",[packageId]);
        await db.query("DELETE FROM payments WHERE id=$1::uuid OR payload->>'originalPaymentId'=$1::text",[purchase]);
        await db.query('DELETE FROM quality_check_requests WHERE id=$1',[check]);
        await db.query('DELETE FROM customer_packages WHERE id=$1',[packageId]);
        await db.query('DELETE FROM catalog_packages WHERE id=$1',[catalog]);
        await db.query('DELETE FROM customer_addresses WHERE id=$1',[address]);
      }
    });
    await t.test('dispatched order reaches cleaner and acceptance keeps it in cleaner orders',async()=>{
      const order=randomUUID();
      const token=signAccessToken({id:cleaner,role:'cleaner',phone:'fixture'});
      const service=new SchedulingService(db);
      try {
        await db.query("UPDATE app_users SET status='approved' WHERE id=$1",[cleaner]);
        await db.query("UPDATE cleaner_profiles SET verification_status='approved' WHERE user_id=$1",[cleaner]);
        await db.query("INSERT INTO service_orders(id,customer_id,scheduled_date,start_time,end_time,estimated_duration_minutes,area,status) VALUES($1,$2,'2030-01-02','10:00','12:00',120,100,'pending_assignment')",[order,customer]);
        const shift=(await db.query("INSERT INTO cleaner_work_schedule_requests(cleaner_id,week_start,days,status) VALUES($1,'2029-12-31','[]'::jsonb,'approved') RETURNING id",[cleaner])).rows[0];
        await db.query("INSERT INTO cleaner_working_days(cleaner_id,work_date,start_time,end_time,request_id) VALUES($1,'2030-01-02','08:00','18:00',$2)",[cleaner,shift.id]);
        const candidates=await service.availableCleaners('2030-01-02','10:00','12:00');
        const offer=await service.offerNextCleaner(order,candidates.filter((c:any)=>c.id!==cleaner).map((c:any)=>c.id)) as any;
        assert.equal(offer.cleaner_id,cleaner);
        const remaining=Date.parse(offer.expires_at)-Date.now();
        assert.ok(remaining>110000 && remaining<=120000,'Default offer expires after two minutes');
        const offersResponse=await fetch(base+'/cleaner/offers',{headers:{Authorization:'Bearer '+token}});
        assert.equal(offersResponse.status,200);
        const offers=(await offersResponse.json() as any).data;
        assert.equal(offers.find((row:any)=>row.order_id===order).id,offer.id);
        assert.ok(Date.parse(offers.find((row:any)=>row.order_id===order).expires_at)>Date.now());
        assert.equal((await request('/orders/'+order+'/offers/accept','POST',{},true)).status,403);
        const responses=await Promise.all([service.acceptOffer(order,cleaner),service.acceptOffer(order,cleaner)].map(p=>p.then(()=>200,error=>error.statusCode??error.status??409)));
        assert.equal(responses.filter(status=>status===200).length,1);
        const accepted=(await (await fetch(base+'/cleaner/orders',{headers:{Authorization:'Bearer '+token}})).json() as any).data.find((row:any)=>row.id===order);
        assert.equal(accepted.cleaner_id,cleaner);assert.equal(accepted.status,'assigned');assert.ok(accepted.scheduled_date);
        assert.ok(!(await service.cleanerOffers(cleaner)).some((row:any)=>row.order_id===order));
        await assert.rejects(service.declineOffer(order,cleaner));
        assert.equal(await service.offerNextCleaner(order),null);
        assert.equal((await db.query('SELECT status FROM service_orders WHERE id=$1',[order])).rows[0].status,'assigned');
      } finally {
        await db.query('DELETE FROM order_offers WHERE order_id=$1',[order]);
        await db.query('DELETE FROM service_orders WHERE id=$1',[order]);
        await db.query("UPDATE app_users SET status='pending' WHERE id=$1",[cleaner]);
        await db.query("UPDATE cleaner_profiles SET verification_status='pending' WHERE user_id=$1",[cleaner]);
      }
    });
    await t.test('document preview reads stored objects only and rejects customer access',async()=>{
      const url='https://example.com/document';
      const preview=await request('/admin/files/preview?url='+encodeURIComponent(url));
      assert.equal(preview.status,200);
      assert.equal(Buffer.from(preview.json.data.base64,'base64').toString(),'test image');
      assert.equal((await request('/admin/files/preview?url='+encodeURIComponent(url),'GET',undefined,true)).status,403);
      assert.equal((await request('/admin/files/preview?url=http%3A%2F%2Flocalhost%2Fprivate')).status,404);
    });
    await t.test('all admin list sections load and deny customer access',async()=>{
      for(const section of ['cities','orders','packagePurchases','payments','complaints','reviews','checklistReports','photoReports','cleaners','users','preorders','quality','addressRequests','payouts','audit','zones','houses','checklistTemplates','packages','addons','addonGroups','banners','promotions','promotionRedemptions','contentPages','videoViews']) {
        assert.equal((await request('/admin/'+section)).status,200,section);
        assert.equal((await request('/admin/'+section,'GET',undefined,true)).status,403,section+' permissions');
      }
      const rows=(await request('/admin/cleaners?status=pending&search=Тестовая')).json.data;
      const row=rows.find((item:any)=>item.id===cleaner);
      assert.equal(row.full_name,'Тестовая анкета');
      assert.equal(row.verification_status,'pending');
      assert.equal(row.documents[0].url,'https://example.com/document');
      assert.equal((await request('/admin/cleaners/'+cleaner+'/details')).json.data.documents[0].public_url,'https://example.com/document');
    });
    await t.test('all cities and address matches beyond the first 500 are available',async()=>{
      assert.equal((await request('/geo/cities?limit=200')).json.data.length,90);
      assert.equal((await request('/geo/cities?search=Капчагай')).json.data[0].name_ru,'Конаев');
      assert.equal((await request('/geo/cities?search=Косшы')).json.data[0].name_ru,'Косшы');
      await db.query(`INSERT INTO connected_houses(city,street_ru,house,active)
        SELECT $1,'Ааа тест',n::text,FALSE FROM generate_series(1,501) n`,[housePrefix]);
      await db.query(`INSERT INTO connected_houses(city,street_ru,house,active) VALUES($1,'Момышұлы','14',FALSE)`,[housePrefix]);
      const rows=(await request('/geo/address-suggestions?city='+housePrefix+'&search=Момышулы%2014&limit=1')).json.data.suggestions;
      assert.equal(rows.length,1);assert.equal(rows[0].house,'14');
      assert.equal(rows[0].source,'address_directory');assert.equal(rows[0].connected,false);
    });
    await t.test('admin can create, edit and hide catalogue and geography records',async()=>{
      const name=housePrefix;
      const pkg=await request('/admin/catalog/packages','POST',{nameRu:name,cleaningCount:2,months:1,basePrice:0,pricePerM2:180,features:['Поддерживающая уборка']});
      assert.equal(pkg.status,201);catalogIds.pkg=pkg.json.data.id;
      assert.equal((await request('/admin/catalog/packages/'+catalogIds.pkg,'PATCH',{nameRu:name+' edited',pricePerM2:190})).status,200);
      assert.equal((await request('/admin/packages/'+catalogIds.pkg+'/active','PATCH',{active:false})).status,200);
      const group=await request('/admin/catalog/addon-groups','POST',{titleRu:name});
      assert.equal(group.status,201);catalogIds.group=group.json.data.id;
      const addon=await request('/admin/catalog/addons','POST',{titleRu:name,groupId:catalogIds.group,price:2000,durationMinutes:30,fullDescriptionRu:'Первоначальные условия'});
      assert.equal(addon.status,201);catalogIds.addon=addon.json.data.id;assert.equal(addon.json.data.full_description_ru,'Первоначальные условия');
      assert.equal((await request('/admin/catalog/addons/'+catalogIds.addon,'PATCH',{price:2500})).status,200);
      const collapsed='Удаление жира.  В стоимость входит:  Очистка стенок.  Очистка дверцы.  Размер техники: до 70 литров.';
      const formatted='Удаление жира.\n\nВ стоимость входит:\n• Очистка стенок.\n• Очистка дверцы.\n\nРазмер техники: до 70 литров.';
      const saved=await request('/admin/catalog/addons/'+catalogIds.addon,'PATCH',{descriptionRu:collapsed,hintRu:collapsed});
      assert.equal(saved.status,200);assert.equal(saved.json.data.description_ru,formatted);
      // Simulate an untouched legacy record: all old client read paths must format it.
      await db.query('UPDATE catalog_addons SET description_ru=$2,hint_ru=$2 WHERE id=$1',[catalogIds.addon,collapsed]);
      for(const endpoint of ['/catalog/addons','/app/bootstrap','/app/config']) {
        const response=await request(endpoint);
        assert.equal(response.status,200);
        const rows=endpoint==='/catalog/addons'?response.json.data:response.json.data.catalog.addons;
        const item=rows.find((x:any)=>x.id===catalogIds.addon);
        assert.equal(item.description_ru,formatted);assert.equal(item.hint_ru,formatted);
        assert.equal(Number(item.price),2500);
      }
      const multiline='Описание\n\n• Первый пункт\n• Второй пункт';
      assert.equal((await request('/admin/catalog/addons/'+catalogIds.addon,'PATCH',{descriptionRu:multiline})).json.data.description_ru,multiline);
      const detailed='Условия\n• Духовка должна остыть';
      const separate=await request('/admin/catalog/addons/'+catalogIds.addon,'PATCH',{fullDescriptionRu:detailed,fullDescriptionKk:'Шарттар'});
      assert.equal(separate.status,200);assert.equal(separate.json.data.full_description_ru,detailed);
      assert.equal(separate.json.data.description_ru,multiline);
      const reopened=(await request('/admin/addons?limit=200')).json.data.find((x:any)=>x.id===catalogIds.addon);
      assert.equal(reopened.full_description_ru,detailed);assert.equal(reopened.description_ru,multiline);
      const oldClient=await request('/admin/catalog/addons/'+catalogIds.addon,'PATCH',{price:2500});
      assert.equal(oldClient.json.data.full_description_ru,detailed);
      const cleared=await request('/admin/catalog/addons/'+catalogIds.addon,'PATCH',{fullDescriptionRu:''});
      assert.equal(cleared.json.data.full_description_ru,'');assert.equal(cleared.json.data.description_ru,multiline);
      const zone=await request('/admin/service-zones','POST',{nameRu:name,city:housePrefix,polygon:[{lat:51.1,lng:71.4},{lat:51.2,lng:71.4},{lat:51.1,lng:71.5}]});
      assert.equal(zone.status,201);catalogIds.zone=zone.json.data.id;
      assert.equal((await request('/admin/service-zones/'+catalogIds.zone,'PATCH',{polygon:[{lat:51.1,lng:71.4}]})).status,200);
      const house=await request('/admin/connected-houses','POST',{city:housePrefix,streetRu:'Тестовая',house:'15',zoneId:catalogIds.zone,active:false});
      assert.equal(house.status,201);catalogIds.house=house.json.data.id;
      assert.equal((await request('/admin/connected-houses/'+catalogIds.house,'PATCH',{active:true})).status,200);
    });
    await t.test('renaming, hiding and deleting addons keeps identity and historical records',async()=>{
      const id=catalogIds.addon;
      const renamed=await request('/admin/catalog/addons/'+id,'PATCH',{titleRu:housePrefix+' renamed',active:false});
      assert.equal(renamed.status,200);assert.equal(renamed.json.data.id,id);
      assert.equal((await db.query('SELECT COUNT(*)::int n FROM catalog_addons WHERE group_id=$1',[catalogIds.group])).rows[0].n,1);
      for(const endpoint of ['/catalog/addons','/app/bootstrap','/app/config']) {
        const data=(await request(endpoint)).json.data;
        assert.ok(!(endpoint==='/catalog/addons'?data:data.catalog.addons).some((x:any)=>x.id===id));
      }
      assert.equal((await request('/admin/catalog/addons/'+id,'PATCH',{active:true})).status,200);
      assert.equal((await request('/admin/catalog/addons/'+id,'DELETE',undefined,true)).status,403);
      for(let n=0;n<2;n++)assert.equal((await request('/admin/catalog/addons/'+id,'DELETE')).status,200);
      assert.ok(!(await request('/admin/addons?search='+encodeURIComponent(housePrefix))).json.data.some((x:any)=>x.id===id));
      const stored=(await db.query('SELECT * FROM catalog_addons WHERE id=$1',[id])).rows[0];
      assert.ok(stored.deleted_at);assert.equal(stored.active,false);
      assert.equal((await request('/admin/addons/'+id+'/active','PATCH',{active:true})).status,404);
      assert.equal((await request('/admin/catalog/addons/'+id,'PATCH',{active:true})).status,404);
    });
    await t.test('deleting an old cleaner hides only that profile and preserves order history',async()=>{
      const oldCleaner=randomUUID(),otherCustomer=randomUUID(),order=randomUUID(),phone='delete-fixture-'+randomUUID();
      try {
        for(const [id,role] of [[oldCleaner,'cleaner'],[otherCustomer,'customer']])await db.query("INSERT INTO app_users(id,phone,role,status) VALUES($1,$2,$3,'approved')",[id,phone,role]);
        await db.query('INSERT INTO cleaner_profiles(user_id) VALUES($1)',[oldCleaner]);
        await db.query("INSERT INTO service_orders(id,customer_id,cleaner_id,status) VALUES($1,$2,$3,'assigned')",[order,customer,oldCleaner]);
        assert.equal((await request('/admin/cleaners/'+oldCleaner,'DELETE')).status,409);
        assert.equal((await db.query('SELECT deleted_at FROM app_users WHERE id=$1',[oldCleaner])).rows[0].deleted_at,null);
        await db.query("UPDATE service_orders SET status='completed',scheduled_date='2039-03-09',start_time='10:00',end_time='11:00' WHERE id=$1",[order]);
        await approvedFixtureShift(oldCleaner,'2039-03-09');
        const calendarPath='/admin/calendar?from=2039-03-01&to=2039-03-31';
        assert.ok((await request(calendarPath)).json.data.cleaners.some((row:any)=>row.id===oldCleaner));
        for(let n=0;n<2;n++)assert.equal((await request('/admin/cleaners/'+oldCleaner,'DELETE')).status,200);
        assert.ok(!(await request('/admin/cleaners?search='+phone)).json.data.some((x:any)=>x.id===oldCleaner));
        assert.equal((await db.query('SELECT cleaner_id FROM service_orders WHERE id=$1',[order])).rows[0].cleaner_id,oldCleaner);
        const calendar=await request(calendarPath);
        assert.equal(calendar.status,200,JSON.stringify(calendar.json));
        assert.ok(!calendar.json.data.cleaners.some((row:any)=>row.id===oldCleaner));
        for(const section of ['assignments','approvedWeeks','workingDays']){
          assert.ok(!calendar.json.data[section].some((row:any)=>row.cleaner_id===oldCleaner));
        }
        assert.ok(calendar.json.data.orders.some((row:any)=>row.id===order && row.cleaner_id===oldCleaner));
        const schedules=await request('/admin/work-schedules?status=approved');
        assert.equal(schedules.status,200);
        assert.ok(!schedules.json.data.some((row:any)=>row.cleaner_id===oldCleaner));
        const other=(await db.query('SELECT status,deleted_at FROM app_users WHERE id=$1',[otherCustomer])).rows[0];
        assert.equal(other.status,'approved');assert.equal(other.deleted_at,null);
      } finally {
        await db.query('DELETE FROM service_orders WHERE id=$1',[order]);
        await db.query('DELETE FROM cleaner_working_days WHERE cleaner_id=$1',[oldCleaner]);
        await db.query('DELETE FROM cleaner_work_schedule_requests WHERE cleaner_id=$1',[oldCleaner]);
        await db.query('DELETE FROM cleaner_profiles WHERE user_id=$1',[oldCleaner]);
        await db.query('DELETE FROM app_users WHERE id=ANY($1::uuid[])',[[oldCleaner,otherCustomer]]);
      }
    });
    await t.test('payment cards include customer, package, address and creation date',async()=>{
      const address=randomUUID(),purchase=randomUUID(),payment=randomUUID();
      try {
        await db.query("INSERT INTO customer_addresses(id,user_id,city,street,house,apartment,area,verified_area) VALUES($1,$2,'Астана','Test Street','14','5',100,100)",[address,customer]);
        await db.query('INSERT INTO customer_packages(id,customer_id,package_id,address_id,total_cleanings,available_cleanings) VALUES($1,$2,$3,$4,2,2)',[purchase,customer,catalogIds.pkg,address]);
        await db.query("INSERT INTO payments(id,customer_id,customer_package_id,provider,status,amount,invoice_phone) VALUES($1,$2,$3,'kaspi','invoice_requested',22000,'+77000000000')",[payment,customer,purchase]);
        const row=(await request('/admin/payments')).json.data.find((item:any)=>item.id===payment);
        assert.equal(row.customer_name,'Тестовая анкета');
        assert.equal(row.customer_phone,'admin-test-'+customer);
        assert.equal(row.package_name_ru,housePrefix+' edited');
        assert.equal(row.street,'Test Street');assert.equal(row.house,'14');assert.equal(row.apartment,'5');
        assert.equal(Number(row.verified_area),100);
        assert.ok(row.created_at);assert.equal(row.invoice_phone,'+77000000000');
      } finally {
        await db.query('DELETE FROM payments WHERE id=$1',[payment]);
        await db.query('DELETE FROM customer_packages WHERE id=$1',[purchase]);
        await db.query('DELETE FROM customer_addresses WHERE id=$1',[address]);
      }
    });
    await t.test('failed notification persistence rolls back the entire decision',async()=>{
      await assert.rejects(verifyCleaner(db,{persist:async()=>{throw Error('Storage failure');}} as any,cleaner,'approved',admin));
      const state=(await db.query('SELECT u.status,cp.verification_status FROM app_users u JOIN cleaner_profiles cp ON cp.user_id=u.id WHERE u.id=$1',[cleaner])).rows[0];
      assert.equal(state.status,'pending');assert.equal(state.verification_status,'pending');
      assert.equal((await db.query('SELECT status FROM cleaner_documents WHERE cleaner_id=$1',[cleaner])).rows[0].status,'pending');
    });
    await t.test('approve is atomic and repeated clicks do not duplicate notifications',async()=>{
      failPush=true;
      for(let i=0;i<2;i++)assert.equal((await request('/admin/cleaners/'+cleaner+'/verification','PATCH',{status:'approved'})).status,200);
      const state=(await db.query('SELECT u.status,cp.verification_status,cp.verified_at FROM app_users u JOIN cleaner_profiles cp ON cp.user_id=u.id WHERE u.id=$1',[cleaner])).rows[0];
      assert.equal(state.status,'approved');assert.equal(state.verification_status,'approved');assert.ok(state.verified_at);
      assert.equal((await db.query('SELECT status FROM cleaner_documents WHERE cleaner_id=$1',[cleaner])).rows[0].status,'approved');
      assert.equal(Number((await db.query('SELECT COUNT(*) FROM notifications WHERE user_id=$1',[cleaner])).rows[0].count),1);
      assert.equal(Number((await db.query("SELECT COUNT(*) FROM audit_logs WHERE actor_id=$1 AND action='cleaner.verification'",[admin])).rows[0].count),1);
    });
    await t.test('reject, block and pending keep user, profile and documents consistent',async()=>{
      failPush=false;
      for(const status of ['rejected','blocked','pending']){
        const res=await request('/admin/cleaners/'+cleaner+'/verification','PATCH',{status});
        assert.equal(res.status,200);assert.equal(res.json.data.cleaner.status,status);assert.equal(res.json.data.profile.verification_status,status);assert.equal(res.json.data.profile.verified_at,null);
        assert.equal((await db.query('SELECT status FROM cleaner_documents WHERE cleaner_id=$1',[cleaner])).rows[0].status,status);
      }
      assert.equal((await request('/admin/cleaners/'+cleaner+'/verification','PATCH',{status:'wrong'})).status,400);
      assert.equal((await request('/admin/cleaners/'+customer+'/verification','PATCH',{status:'approved'})).status,404);
    });
    await t.test('area photo request persists an owned file and admin can review it',async()=>{
      const ownFile=randomUUID();
      await db.query("INSERT INTO files(id,owner_id,bucket,object_key,public_url,mime_type,size_bytes) VALUES($1::uuid,$2,'test',$1::text,'https://example.com/area-plan','image/jpeg',10)",[ownFile,customer]);
      try {
        assert.equal((await request('/quality-checks/from-file','POST',{actualArea:100,fileId:file},true)).status,404);
        assert.equal((await request('/quality-checks/from-file','POST',{actualArea:100,addressId:randomUUID(),fileId:ownFile},true)).status,404);
        assert.equal((await request('/quality-checks/from-file','POST',{actualArea:100,fileUrl:'upload-error://fake'},true)).status,404);
        assert.equal((await request('/quality-checks/from-file','POST',{actualArea:100,fileUrl:'https://example.com/area-plan'},true)).status,201);
        const result=await request('/quality-checks/from-file','POST',{actualArea:100,fileId:ownFile},true);
        assert.equal(result.status,201);assert.equal(result.json.data.request.document_file_id,ownFile);
        const rows=(await request('/admin/quality')).json.data;
        assert.equal(rows.find((row:any)=>row.id===result.json.data.request.id).areaTechnicalPlanUrl,'https://example.com/area-plan');
        assert.equal((await request('/admin/quality-checks/'+result.json.data.request.id,'PATCH',{adminComment:'Проверено',approvedArea:100,status:'approved'})).status,200);
        assert.equal((await request('/quality-checks/from-file','POST',{actualArea:0,fileId:ownFile},true)).status,400);
      } finally {
        await db.query('DELETE FROM quality_check_requests WHERE customer_id=$1',[customer]);
        await db.query('DELETE FROM files WHERE id=$1',[ownFile]);
      }
    });
    await t.test('quality visit time reaches existing admin cards and details in Astana local time',async()=>{
      const check=randomUUID();
      try {
        await db.query("INSERT INTO quality_check_requests(id,customer_id,requested_area,status) VALUES($1,$2,89,'pending')",[check,customer]);
        const unscheduled=(await request('/admin/quality')).json.data.find((row:any)=>row.id===check);
        assert.equal(unscheduled.preferredDate,null);assert.equal(unscheduled.preferredTime,null);
        // The bot stores a timestamp; installed admin clients consume these two aliases.
        await db.query("UPDATE quality_check_requests SET status='scheduled',scheduled_at='2039-01-04T21:30:00Z' WHERE id=$1",[check]);
        const list=await request('/admin/quality');assert.equal(list.status,200);
        const card=list.json.data.find((row:any)=>row.id===check);
        const details=await request('/admin/quality-checks/'+check+'/details');assert.equal(details.status,200);
        for(const row of [card,details.json.data.qualityCheck]){
          assert.equal(row.preferredDate,'05.01.2039');assert.equal(row.preferredTime,'02:30');
          assert.equal(new Date(row.scheduled_at).toISOString(),'2039-01-04T21:30:00.000Z');
        }
        assert.equal(card.review_status,'scheduled');assert.equal(card.status,'open');
        assert.equal((await request('/admin/quality-checks/'+check+'/details','GET',undefined,true)).status,403);
      } finally {await db.query('DELETE FROM quality_check_requests WHERE id=$1',[check]);}
    });

    await t.test('21:00 cutoff removes next-morning slots and rejects stale booking and reschedule requests',async t=>{
      const worker=randomUUID(),order=randomUUID();
      try {
        await db.query("INSERT INTO app_users(id,phone,role,status) VALUES($1,$2,'cleaner','approved')",[worker,'night-cutoff-'+worker]);
        await db.query("INSERT INTO cleaner_profiles(user_id,verification_status) VALUES($1,'approved')",[worker]);
        const schedule=(await db.query("INSERT INTO cleaner_work_schedule_requests(cleaner_id,week_start,days,status) VALUES($1,'2039-07-04','[]','approved') RETURNING id",[worker])).rows[0];
        await db.query("INSERT INTO cleaner_working_days(cleaner_id,work_date,start_time,end_time,request_id) VALUES($1,'2039-07-06','10:00','18:00',$2)",[worker,schedule.id]);
        await db.query("INSERT INTO service_orders(id,customer_id,status,scheduled_date,start_time,end_time) VALUES($1,$2,'waiting_cleaner','2039-07-07','10:00','10:00')",[order,customer]);
        t.mock.timers.enable({apis:['Date'],now:Date.parse('2039-07-05T20:59:59+05:00')});
        const path='/scheduling/available-slots?date=2039-07-06&durationMinutes=90';
        const before=await request(path,'GET',undefined,true);assert.equal(before.status,200);
        assert.ok(before.json.data.some((row:any)=>row.startTime==='10:00'));
        t.mock.timers.setTime(Date.parse('2039-07-05T21:00:00+05:00'));
        const after=await request(path,'GET',undefined,true);assert.equal(after.status,200);
        assert.ok(after.json.data.some((row:any)=>row.startTime==='12:00'));
        assert.ok(after.json.data.every((row:any)=>row.startTime>='12:00'));
        for(const time of ['10:00','11:59']){
          const denied=await request('/orders','POST',{customerPackageId:randomUUID(),date:'2039-07-06',startTime:time},true);
          assert.equal(denied.status,400);assert.equal(denied.json.code,'next_morning_booking_closed');
          const moved=await request('/orders/'+order+'/reschedule','POST',{date:'2039-07-06',startTime:time},true);
          assert.equal(moved.status,400);assert.equal(moved.json.code,'next_morning_booking_closed');
        }
        const unchanged=(await db.query('SELECT scheduled_date::text,start_time::text FROM service_orders WHERE id=$1',[order])).rows[0];
        assert.equal(unchanged.scheduled_date,'2039-07-07');assert.equal(unchanged.start_time,'10:00:00');
      } finally {
        t.mock.timers.reset();
        await db.query('DELETE FROM service_orders WHERE id=$1',[order]);
        await db.query('DELETE FROM cleaner_profiles WHERE user_id=$1',[worker]);
        await db.query('DELETE FROM app_users WHERE id=$1',[worker]);
      }
    });

    await t.test('concurrent admin assignments cannot double-book a cleaner',async()=>{
      const ids=[randomUUID(),randomUUID()];
      await approvedFixtureShift(cleaner,'2035-01-01');
      try {
        for(const id of ids)await db.query("INSERT INTO service_orders(id,customer_id,status,scheduled_date,start_time,end_time) VALUES($1,$2,'pending_assignment','2035-01-01','10:00','12:00')",[id,customer]);
        const results=await Promise.all(ids.map(id=>request('/admin/orders/'+id+'/assign-cleaner','POST',{cleanerId:cleaner})));
        assert.equal(results.filter(r=>r.status===200).length,1);
        assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM service_orders WHERE id=ANY($1::uuid[]) AND cleaner_id=$2',[ids,cleaner])).rows[0].n,1);
      } finally {
        await db.query('DELETE FROM notifications WHERE target_id=ANY($1::text[])',[ids]);
        await db.query('DELETE FROM service_orders WHERE id=ANY($1::uuid[])',[ids]);
      }
    });

    await t.test('concurrent rescheduling cannot double-book an assigned cleaner',async()=>{
      const ids=[randomUUID(),randomUUID()];
      await approvedFixtureShift(cleaner,'2035-02-03');
      try {
        for(let i=0;i<ids.length;i++)await db.query("INSERT INTO service_orders(id,customer_id,cleaner_id,status,scheduled_date,start_time,end_time,estimated_duration_minutes) VALUES($1,$2,$3,'assigned',$4,'10:00','12:00',120)",[ids[i],customer,cleaner,'2035-02-0'+(i+1)]);
        const results=await Promise.all(ids.map(id=>request('/orders/'+id+'/reschedule','POST',{date:'2035-02-03',startTime:'10:00'},true)));
        assert.equal(results.filter(r=>r.status===200).length,1);
        assert.equal((await db.query("SELECT COUNT(*)::int AS n FROM service_orders WHERE id=ANY($1::uuid[]) AND scheduled_date='2035-02-03'",[ids])).rows[0].n,1);
      } finally {
        await db.query('DELETE FROM notifications WHERE target_id=ANY($1::text[])',[ids]);
        await db.query('DELETE FROM service_orders WHERE id=ANY($1::uuid[])',[ids]);
      }
    });

    await t.test('checklist template search and date filters remain valid SQL',async()=>{
      for(const query of ['?search=absent','?dateFrom=2000-01-01&dateTo=2099-01-01','?search=absent&offset=5&limit=5'])assert.equal((await request('/admin/checklistTemplates'+query)).status,200);
    });
    await t.test('ordinary users cannot grant themselves a bonus',async()=>{
      const before=(await db.query('SELECT bonus_balance FROM app_users WHERE id=$1',[customer])).rows[0].bonus_balance;
      assert.equal((await request('/bonus/transactions','POST',{amount:100000},true)).status,403);
      assert.equal((await db.query('SELECT bonus_balance FROM app_users WHERE id=$1',[customer])).rows[0].bonus_balance,before);
    });
    await t.test('complaints are scoped to the customer and available to admin',async()=>{
      await db.query("INSERT INTO complaints(customer_id,title,body) VALUES($1,'Тестовая жалоба','Тест')",[customer]);
      assert.equal((await request('/complaints','GET',undefined,true)).status,200);
      const res=await request('/admin/complaints');assert.equal(res.status,200);assert.ok(res.json.data.some((row:any)=>row.customer_id===customer));
      assert.equal((await request('/complaints')).status,403);
      const order=randomUUID(),address=randomUUID(),complaint=randomUUID();
      try {
        await db.query("INSERT INTO customer_addresses(id,user_id,city,street,house,area) VALUES($1,$2,'Астана','Тестовая','1',67)",[address,customer]);
        const booked=(await db.query("INSERT INTO service_orders(id,customer_id,cleaner_id,address_id,scheduled_date,start_time,end_time,estimated_duration_minutes,status,area) VALUES($1,$2,$3,$4,'2030-02-02','10:00','12:00',120,'completed',67) RETURNING numeric_id",[order,customer,cleaner,address])).rows[0];
        await db.query("INSERT INTO complaints(id,customer_id,order_id,title,body) VALUES($1,$2,$3,'Связанный заказ','Полный текст жалобы')",[complaint,customer,order]);
        const listed=await request('/admin/complaints');
        const row=listed.json.data.find((r:any)=>r.id===complaint);
        assert.equal(row.order_id,order);assert.equal(String(row.order_number),String(booked.numeric_id));
        assert.equal(row.customer_name,'Тестовая анкета');assert.equal(row.cleaner_name,'Тестовая анкета');assert.equal(row.start_time,'10:00:00');
        const search=await request('/admin/complaints?search='+booked.numeric_id);assert.ok(search.json.data.some((r:any)=>r.id===complaint));
        const detail=await request('/admin/complaints/'+complaint+'/details');assert.equal(detail.status,200);
        assert.equal(detail.json.data.complaint.order_id,order);assert.equal(String(detail.json.data.complaint.order_number),String(booked.numeric_id));
        assert.equal(detail.json.data.complaint.cleaner_name,'Тестовая анкета');assert.equal(detail.json.data.complaint.body,'Полный текст жалобы');
        assert.equal((await request('/admin/complaints/'+complaint+'/details','GET',undefined,true)).status,403);
        assert.ok(listed.json.data.some((r:any)=>r.customer_id===customer&&r.order_id===null));
        for(const query of ['?status=open','?dateFrom=2000-01-01&dateTo=2099-01-01','?search=absent&offset=1&limit=2'])assert.equal((await request('/admin/complaints'+query)).status,200);
      } finally {
        await db.query('DELETE FROM complaints WHERE id=$1',[complaint]);
        await db.query('DELETE FROM service_orders WHERE id=$1',[order]);
        await db.query('DELETE FROM customer_addresses WHERE id=$1',[address]);
      }

    });
  } finally {
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    await db.query('DELETE FROM connected_houses WHERE city=$1',[housePrefix]);
    if(catalogIds.zone)await db.query('DELETE FROM service_zones WHERE id=$1',[catalogIds.zone]);
    if(catalogIds.addon)await db.query('DELETE FROM catalog_addons WHERE id=$1',[catalogIds.addon]);
    if(catalogIds.group)await db.query('DELETE FROM addon_groups WHERE id=$1',[catalogIds.group]);
    if(catalogIds.pkg)await db.query('DELETE FROM catalog_packages WHERE id=$1',[catalogIds.pkg]);
    await db.query('DELETE FROM complaints WHERE customer_id=$1',[customer]);
    await db.query('DELETE FROM audit_logs WHERE actor_id=$1',[admin]);
    await db.query('DELETE FROM cleaner_documents WHERE cleaner_id=$1',[cleaner]);
    await db.query('DELETE FROM files WHERE id=$1',[file]);
    await db.query('DELETE FROM files WHERE owner_id=ANY($1::uuid[])',[[admin,cleaner,customer]]);
    await db.query('DELETE FROM app_users WHERE id=ANY($1::uuid[])',[[admin,cleaner,customer]]);
    await db.close();
  }
});

test('purchase idempotency and legacy payment callback authentication',{skip:!process.env.DOMLY_INTEGRATION_DATABASE_URL},async()=>{
  const {BonusService,PaymentService,PricingService}=await import('../modules/domainServices');
  const db=new Database(process.env.DOMLY_INTEGRATION_DATABASE_URL!),customer=randomUUID(),pkg=randomUUID(),address=randomUUID();
  const bonuses=new BonusService(db);const notifications=new NotificationService(db,{send:async()=>({sent:0})} as any);
  const app=express();app.use(express.json(),buildV1Router({db,bonuses,payments:new PaymentService(db,bonuses),pricing:new PricingService(),notifications,paymentGateway:{createKaspiInvoice:async()=>null},scheduling:new SchedulingService(db)} as any),errorHandler);
  const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
  const token=signAccessToken({id:customer,role:'customer',phone:'audit-'+customer});const previousToken=env.kaspiWebhookToken,previousMoon=env.moonAiEnabled;env.moonAiEnabled=false;env.kaspiWebhookToken=randomUUID();
  try{
    await db.query("INSERT INTO app_users(id,phone,role,status) VALUES($1,$2,'customer','approved')",[customer,'audit-'+customer]);
    await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,months,base_price,price_per_m2) VALUES($1,$2,1,1,0,10)",[pkg,'Аудит '+pkg]);
    await db.query("INSERT INTO customer_addresses(id,user_id,city,street,house,area) VALUES($1,$2,'Астана','Аудит','1',100)",[address,customer]);
    const body={packageId:pkg,addressId:address,provider:'kaspi',idempotencyKey:randomUUID()};
    const purchase=()=>fetch(base+'/packages/purchase',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
    const responses=await Promise.all([purchase(),purchase(),purchase()]);assert.ok(responses.every(r=>r.status===200));const rows=await Promise.all(responses.map(r=>r.json() as Promise<any>));assert.equal(new Set(rows.map(r=>r.data.customerPackage.id)).size,1);
    assert.equal((await db.query('SELECT COUNT(*)::int AS n FROM customer_packages WHERE customer_id=$1',[customer])).rows[0].n,1);
    const reminders=(await db.query("SELECT * FROM notifications WHERE user_id=$1 AND target_type='area_verification' AND target_id=$2",[customer,address])).rows;
    assert.equal(reminders.length,1,'Area reminder is stored once even before package payment');
    const id=rows[0].data.payment.id;
    const failApply='audit_apply_'+customer.replaceAll('-','');
    await db.query(`CREATE FUNCTION ${failApply}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.customer_id='${customer}'::uuid AND NEW.status='active' THEN RAISE EXCEPTION 'injected application failure'; END IF; RETURN NEW; END $$`);
    await db.query(`CREATE TRIGGER ${failApply} BEFORE UPDATE ON customer_packages FOR EACH ROW EXECUTE FUNCTION ${failApply}()`);

    const hook=(secret?:string)=>fetch(base+'/payments/kaspi/webhook',{method:'POST',headers:{'Content-Type':'application/json',...(secret?{'X-Kaspi-Token':secret}:{})},body:JSON.stringify({paymentId:id,status:'paid'})});
    assert.equal((await hook()).status,401);assert.equal((await hook('wrong')).status,401);
    assert.notEqual((await db.query('SELECT status FROM payments WHERE id=$1',[id])).rows[0].status,'paid');
    try {
      assert.equal((await hook(env.kaspiWebhookToken)).status,500);
      assert.equal((await db.query('SELECT applied_at FROM payments WHERE id=$1',[id])).rows[0].applied_at,null,'failed application must remain retryable');
    } finally {
      await db.query(`DROP TRIGGER IF EXISTS ${failApply} ON customer_packages`);await db.query(`DROP FUNCTION IF EXISTS ${failApply}()`);
    }
    assert.equal((await hook(env.kaspiWebhookToken)).status,200);assert.equal((await hook(env.kaspiWebhookToken)).status,200);
    const cp=(await db.query('SELECT status,available_cleanings FROM customer_packages WHERE customer_id=$1',[customer])).rows[0];assert.equal(cp.status,'active');assert.equal(cp.available_cleanings,1);
    // Use the day after tomorrow in Kazakhstan so the 21:00 cutoff cannot reject the fixture.
    const orderBody={customerPackageId:rows[0].data.customerPackage.id,date:new Date(Date.now()+(48+5)*3600000).toISOString().slice(0,10),startTime:'10:00',idempotencyKey:randomUUID()};
    for(const stage of ['notification','idempotency']) {
      const fail='fail_order_completion_'+randomUUID().replace(/-/g,'');
      const table=stage==='notification'?'notifications':'api_idempotency';
      const condition=stage==='notification'?"NEW.target_type='order' AND NEW.title_ru='Новый заказ'":`NEW.scope='order_create' AND NEW.user_id='${customer}'::uuid AND NEW.status_code=201`;
      await db.query(`CREATE FUNCTION ${fail}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF ${condition} THEN RAISE EXCEPTION 'fixture completion unavailable'; END IF; RETURN NEW; END $$`);
      await db.query(`CREATE TRIGGER ${fail} BEFORE ${stage==='notification'?'INSERT':'UPDATE'} ON ${table} FOR EACH ROW EXECUTE FUNCTION ${fail}()`);
      try {
        const failed=await fetch(base+'/orders',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({...orderBody,idempotencyKey:randomUUID()})});
        assert.ok(failed.status>=500,stage+' fault must be reported');
        assert.equal((await db.query('SELECT count(*)::int AS n FROM service_orders WHERE customer_id=$1',[customer])).rows[0].n,0,stage+' failure must not leave a hidden booked order');
        assert.equal((await db.query('SELECT available_cleanings FROM customer_packages WHERE customer_id=$1',[customer])).rows[0].available_cleanings,1);
      } finally {await db.query(`DROP TRIGGER IF EXISTS ${fail} ON ${table}`);await db.query(`DROP FUNCTION IF EXISTS ${fail}()`);}
    }
    const legacyBody={...orderBody,idempotencyKey:randomUUID()};
    await db.query("INSERT INTO api_idempotency(user_id,scope,key,fingerprint) VALUES($1,'order_create',$2,$3)",
      [customer,legacyBody.idempotencyKey,createHash('sha256').update(JSON.stringify(legacyBody)).digest('hex')]);
    const legacy=await fetch(base+'/orders',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(legacyBody)});
    assert.equal(legacy.status,409,'An unversioned legacy claim cannot safely prove that no order was created');
    assert.equal((await db.query('SELECT count(*)::int AS n FROM service_orders WHERE customer_id=$1',[customer])).rows[0].n,0);
    // Simulate process failure after claiming the key but before starting the
    // atomic order transaction. Concurrent retries must recover it exactly once.
    await db.query("INSERT INTO api_idempotency(user_id,scope,key,fingerprint,recovery_safe) VALUES($1,'order_create',$2,$3,TRUE)",
      [customer,orderBody.idempotencyKey,createHash('sha256').update(JSON.stringify(orderBody)).digest('hex')]);
    const orders=await Promise.all([1,2,3].map(()=>fetch(base+'/orders',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(orderBody)})));
    assert.ok(orders.every(r=>r.status===201));
    const booked=await Promise.all(orders.map(r=>r.json() as Promise<any>));assert.equal(new Set(booked.map(r=>r.data.order.id)).size,1);
    assert.equal((await db.query('SELECT available_cleanings FROM customer_packages WHERE customer_id=$1',[customer])).rows[0].available_cleanings,0);
    const conflict=await fetch(base+'/orders',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({...orderBody,startTime:'09:00'})});
    assert.equal(conflict.status,409,'A recovered key still cannot be reused for different order details');
    assert.equal((await db.query('SELECT count(*)::int AS n FROM service_orders WHERE customer_id=$1',[customer])).rows[0].n,1);
    const orderId=booked[0].data.order.id;
    await db.query("UPDATE service_orders SET addon_amount=2000,total_amount=2000,payable_amount=2000,status='pending_payment' WHERE id=$1",[orderId]);
    await db.query('UPDATE app_users SET bonus_balance=10000 WHERE id=$1',[customer]);
    await db.query("INSERT INTO promotions(title_ru,package_id,reward_type,reward_value,max_bonus_spend_percent,active,presentation) VALUES('Audit full bonus',$1,'fixed',0,100,TRUE,'{\"rewardTarget\":\"addons\"}')",[pkg]);
    const paid=await fetch(base+'/orders/'+orderId+'/pay',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({provider:'kaspi',useBonus:true,requestedBonus:2000})});
    assert.equal(paid.status,200);
    const bonusResult=(await paid.json()).data;
    assert.equal(bonusResult.payableAmount,0,'Configured 100% bonus payment must not leave a 50% invoice');
    assert.equal(bonusResult.payment.status,'paid');
    assert.equal(bonusResult.payment.provider,'bonus');
    const savedOrder=(await db.query('SELECT status,payable_amount FROM service_orders WHERE id=$1',[orderId])).rows[0];
    assert.notEqual(savedOrder.status,'pending_payment');assert.equal(Number(savedOrder.payable_amount),0);
    const retryOrder=randomUUID();
    await db.query("INSERT INTO service_orders(id,customer_id,package_id,status,addon_amount,total_amount,payable_amount,scheduled_date,start_time,end_time,estimated_duration_minutes) VALUES($1,$2,$3,'pending_payment',2000,2000,2000,'2035-01-04','08:00','10:00',120)",[retryOrder,customer,pkg]);
    const payRetry=(requestedBonus:number)=>fetch(base+'/orders/'+retryOrder+'/pay',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify({provider:'manual',useBonus:true,requestedBonus})});
    const firstPart=await payRetry(1000);assert.equal(firstPart.status,200);assert.equal((await firstPart.json()).data.payableAmount,1000);
    const finalPart=await payRetry(1000);assert.equal(finalPart.status,200,JSON.stringify(await finalPart.clone().json()));const finalData=(await finalPart.json()).data;
    assert.equal(finalData.payableAmount,0);assert.equal(finalData.payment.status,'paid');assert.equal(Number(finalData.payment.bonus_amount),2000);
    assert.equal(Number((await db.query('SELECT bonus_balance FROM app_users WHERE id=$1',[customer])).rows[0].bonus_balance),6000);
    assert.equal((await payRetry(1000)).status,409);
    // A failed history write must not consume the only chance to cancel/refund.
    const failName='audit_cancel_'+customer.replaceAll('-','');
    await db.query(`CREATE FUNCTION ${failName}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF NEW.order_id='${orderId}'::uuid AND NEW.new_status='cancelled' THEN RAISE EXCEPTION 'injected cancellation failure'; END IF; RETURN NEW; END $$`);
    await db.query(`CREATE TRIGGER ${failName} BEFORE INSERT ON order_status_history FOR EACH ROW EXECUTE FUNCTION ${failName}()`);
    const cancel=()=>fetch(base+'/orders/'+orderId+'/cancel',{method:'POST',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:'{}'});
    try {
      assert.equal((await cancel()).status,500);
      assert.equal((await db.query('SELECT status FROM service_orders WHERE id=$1',[orderId])).rows[0].status,savedOrder.status,'failed cancellation must preserve order state');
      assert.equal((await db.query('SELECT available_cleanings FROM customer_packages WHERE customer_id=$1',[customer])).rows[0].available_cleanings,0);
      assert.equal(Number((await db.query('SELECT bonus_balance FROM app_users WHERE id=$1',[customer])).rows[0].bonus_balance),6000);
    } finally {
      await db.query(`DROP TRIGGER IF EXISTS ${failName} ON order_status_history`);await db.query(`DROP FUNCTION IF EXISTS ${failName}()`);
    }
    const cancelled=await Promise.all([cancel(),cancel(),cancel()]);
    assert.equal(cancelled.filter(r=>r.status===200).length,1);
    assert.equal((await db.query('SELECT available_cleanings FROM customer_packages WHERE customer_id=$1',[customer])).rows[0].available_cleanings,1);
    assert.equal(Number((await db.query('SELECT bonus_balance FROM app_users WHERE id=$1',[customer])).rows[0].bonus_balance),8000);


  }finally{
    env.kaspiWebhookToken=previousToken;env.moonAiEnabled=previousMoon;
    await db.query('DELETE FROM promotions WHERE package_id=$1',[pkg]);
    await new Promise<void>(r=>server.close(()=>r()));
    await db.query('DELETE FROM notifications WHERE user_id=$1 OR target_id IN(SELECT id::text FROM service_orders WHERE customer_id=$1)',[customer]);
    await db.query('DELETE FROM quality_check_requests WHERE customer_id=$1',[customer]);
    await db.query('DELETE FROM bonus_transactions WHERE user_id=$1',[customer]);
    await db.query('DELETE FROM payment_events WHERE payment_id IN(SELECT id FROM payments WHERE customer_id=$1)',[customer]);
    await db.query('DELETE FROM payments WHERE customer_id=$1',[customer]);
    await db.query('DELETE FROM service_orders WHERE customer_id=$1',[customer]);
    await db.query('DELETE FROM quality_check_requests WHERE customer_id=$1',[customer]);
    await db.query('DELETE FROM notifications WHERE user_id=$1',[customer]);
    await db.query('DELETE FROM customer_packages WHERE customer_id=$1',[customer]);
    await db.query('DELETE FROM app_users WHERE id=$1',[customer]);await db.query('DELETE FROM catalog_packages WHERE id=$1',[pkg]);await db.close();
  }
});


test('health database timeout returns 503 and the same process recovers',async()=>{
  const {healthHandler}=await import('../http/health');
  let fail=true;
  const app=express();app.get('/health',healthHandler({query:async()=>{if(fail)throw Error('connection timeout');return {rows:[]};}} as any));
  const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));
  const url='http://127.0.0.1:'+(server.address() as AddressInfo).port+'/health';
  try{assert.equal((await fetch(url)).status,503);fail=false;assert.equal((await fetch(url)).status,200);}
  finally{await new Promise<void>(r=>server.close(()=>r()));}
});

test('90 minute gaps start in December; actual cleaner workload is admin-only and team-aware', {skip:!process.env.DOMLY_INTEGRATION_DATABASE_URL},async()=>{
 const db=new Database(process.env.DOMLY_INTEGRATION_DATABASE_URL!);
 const {cleanerWorkloadRouter,workloadRange}=await import('../http/routes/cleanerWorkload');
 await db.query("INSERT INTO app_settings(key,value) VALUES('enforceServiceZones','false') ON CONFLICT(key) DO UPDATE SET value='false'");
 const ids={admin:randomUUID(),customer:randomUUID(),cleaner:randomUUID(),other:randomUUID()};
 const orders:string[]=[];const addon=randomUUID();
 const app=express();app.use(express.json(),cleanerWorkloadRouter(db),errorHandler);const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));
 const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 async function add(date:string,start:string,end:string,status='assigned',area=89,worker:string|null=ids.cleaner){const id=randomUUID();orders.push(id);await db.query('INSERT INTO service_orders(id,customer_id,cleaner_id,scheduled_date,start_time,end_time,status,area) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',[id,ids.customer,worker,date,start,end,status,area]);return id;}
 async function gap(date:string,start:string,end:string,exclude:string|null=null){return (await db.query('SELECT domly_cleaner_gap_allowed($1,$2,$3,$4,NULL,$5) allowed',[ids.cleaner,date,start,end,exclude])).rows[0].allowed;}
 try{
  for(const [key,id]of Object.entries(ids))await db.query("INSERT INTO app_users(id,phone,role,status) VALUES($1,$2,$3,'approved')",[id,'workload-'+id,key==='admin'?'superadmin':key==='customer'?'customer':'cleaner']);
  assert.throws(()=>workloadRange({from:'2026-02-30',to:'2026-12-01'}));
  assert.throws(()=>workloadRange({from:'2026-12-02',to:'2026-12-01'}));
  const november=await add('2026-11-29','11:00','13:00');assert.equal(await gap('2026-11-29','13:00','14:00'),true);
  const december=await add('2026-12-01','11:00','13:00');
  assert.equal(await gap('2026-12-01','14:29','15:00'),false);assert.equal(await gap('2026-12-01','14:30','15:00'),true);
  assert.equal(await gap('2026-12-01','08:00','09:30'),true);assert.equal(await gap('2026-12-01','08:00','09:31'),false);
  assert.equal(await gap('2026-12-01','11:00','13:00',december),true);
  await db.query("UPDATE service_orders SET status='cancelled' WHERE id=$1",[december]);assert.equal(await gap('2026-12-01','12:00','13:00'),true);
  const night=await add('2026-11-30','22:00','23:30');assert.equal(await gap('2026-12-01','00:59','02:00'),false);assert.equal(await gap('2026-12-01','01:00','02:00'),true);
  const pending=await add('2026-12-03','11:00','13:00','pending_assignment',89,null);
  const {pendingBookingCount}=await import('../modules/botBookingCapacity');
  assert.equal(await pendingBookingCount(db,'2026-12-03','14:29',60),1);assert.equal(await pendingBookingCount(db,'2026-12-03','14:30',60),0);
  const solo=await add('2026-12-02','08:00','10:30','completed');await db.query("UPDATE service_orders SET estimated_duration_minutes=125,started_at='2026-12-02 08:00+05',completed_at='2026-12-02 10:30+05' WHERE id=$1",[solo]);
  const team=await add('2026-12-02','13:00','15:00','in_progress',500,null);await db.query('UPDATE service_orders SET required_cleaners=2 WHERE id=$1',[team]);
  await db.query("INSERT INTO order_team_members(order_id,cleaner_id,slot_number,allocated_area,status,started_at,completed_at) VALUES($1,$2,0,250,'completed','2026-12-02 13:00+05','2026-12-02 15:00+05'),($1,$3,1,250,'in_progress','2026-12-02 13:00+05',NULL)",[team,ids.cleaner,ids.other]);
  await add('2026-12-02','16:00','17:00','completed',50);
  await db.query("INSERT INTO catalog_addons(id,title_ru,price) VALUES($1,'Тестовая услуга статистики',9999)",[addon]);
  // Snapshot prices, quantities, rejected proposals, specialist work, and unfinished team members.
  for(const [order,quantity,price,status,separate,approval] of [
    [solo,2,700,'paid',false,false],[solo,1,999,'pending',false,false],
    [solo,1,999,'paid',true,false],[solo,1,999,'paid',false,true],
    [solo,1,999,'cancelled',false,false],[team,3,100.01,'paid',false,false],
    [december,1,999,'paid',false,false],
  ] as const) await db.query('INSERT INTO order_addons(order_id,addon_id,quantity,price,payment_status,paid_separately,requires_customer_approval) VALUES($1,$2,$3,$4,$5,$6,$7)',[order,addon,quantity,price,status,separate,approval]);
  const request=async(role:'superadmin'|'customer')=>fetch(base+'/admin/cleaner-workload?from=2026-12-02&to=2026-12-02',{headers:{Authorization:'Bearer '+signAccessToken({id:role==='superadmin'?ids.admin:ids.customer,role,phone:'fixture'})}});
  assert.equal((await request('customer')).status,403);
  const response=await request('superadmin');assert.equal(response.status,200);const data=(await response.json() as any).data;
  const cleaner=data.cleaners.find((r:any)=>r.id===ids.cleaner),other=data.cleaners.find((r:any)=>r.id===ids.other);
  assert.equal(Number(cleaner.cleaned_area),389);assert.equal(cleaner.completed_count,3);assert.equal(Number(cleaner.actual_minutes),270);assert.equal(cleaner.missing_time_count,1);
  assert.equal(Number(other.cleaned_area),0);assert.equal(Number(other.actual_minutes),0);
  assert.equal(Number(cleaner.scheduled_minutes),305,'estimated minutes and legacy clock ranges are summed separately from actual time');
  assert.equal(Number(other.scheduled_minutes),0);
  assert.equal(Number(cleaner.addon_count),5,'quantity is summed, not the number of rows');
  assert.equal(Number(cleaner.addon_amount),1550.02,'historical unit prices and exact team share, no catalog repricing');
  assert.equal(cleaner.addons.length,2);
  assert.equal(Number(cleaner.addons.find((a:any)=>a.order_id===solo).amount),1400);
  assert.equal(Number(cleaner.addons.find((a:any)=>a.order_id===team).amount),150.02);
  assert.equal(cleaner.addons[0].title,'Тестовая услуга статистики');
  assert.equal(Number(other.addon_count),0,'unfinished participants have no performed addons');
  assert.equal(Number(other.addon_amount),0);
  assert.deepEqual(other.addons,[]);
  assert.equal(Number(cleaner.worked_days),1,'three cleanings on the same date count as one workday');
  assert.equal(Number(other.worked_days),0,'unfinished work does not count as a completed workday');
  const late=await add('2026-12-02','23:30','01:00','completed',20);
  await db.query("UPDATE service_orders SET started_at='2026-12-02 20:00Z',completed_at='2026-12-02 21:00Z' WHERE id=$1",[late]);
  await db.query("INSERT INTO order_addons(order_id,addon_id,quantity,price,payment_status,requires_customer_approval) VALUES($1,$2,1,50,'paid',FALSE)",[late,addon]);
  const cancelled=await add('2026-12-04','08:00','10:00','cancelled',100);
  await db.query("UPDATE service_orders SET started_at='2026-12-04 08:00+05',completed_at='2026-12-04 10:00+05' WHERE id=$1",[cancelled]);
  const expanded=await fetch(base+'/admin/cleaner-workload?from=2026-12-02&to=2026-12-04',{headers:{Authorization:'Bearer '+signAccessToken({id:ids.admin,role:'superadmin',phone:'fixture'})}});
  assert.equal(expanded.status,200);
  const expandedRow=((await expanded.json() as any).data.cleaners as any[]).find(r=>r.id===ids.cleaner);
  assert.equal(Number(expandedRow.worked_days),2,'completion dates use Astana time, including the midnight boundary; cancelled work is excluded');
  assert.equal(Number(expandedRow.completed_count),4);
  assert.equal(Number(expandedRow.addon_count),6,'period follows Astana completion date');
  assert.equal(Number(expandedRow.addon_amount),1600.02);
  assert.equal(Number(expandedRow.scheduled_minutes),395,'overnight clock fallback is 90 minutes, without cancelled jobs');

 }finally{
  await db.query('DELETE FROM order_team_members WHERE order_id=ANY($1::uuid[])',[orders]);await db.query('DELETE FROM service_orders WHERE id=ANY($1::uuid[])',[orders]);await db.query('DELETE FROM catalog_addons WHERE id=$1',[addon]);await db.query('DELETE FROM app_users WHERE id=ANY($1::uuid[])',[Object.values(ids)]);await new Promise<void>(r=>server.close(()=>r()));await db.close();
 }
});

test('expiry promotion preserves monthly credits and booking, pauses reminders, resumes once, and announces to every role', {skip:!process.env.DOMLY_INTEGRATION_DATABASE_URL},async()=>{
 const {setExpiryPromotion,announceExpiryPromotion}=await import('../modules/packageExpiryPromotion');
 const {refreshPackageUsage,validatePackagePeriod,processPackageUsageForPackage,packageBookingCapacity}=await import('../modules/packageUsage');
 const db=new Database(process.env.DOMLY_INTEGRATION_DATABASE_URL!);
 const old=(await db.query("SELECT value FROM app_settings WHERE key='packageExpiryPromotion'")).rows[0];
 const users=[randomUUID(),randomUUID(),randomUUID(),randomUUID()],deleted=randomUUID(),pkg=randomUUID(),purchase=randomUUID(),quarter=randomUUID(),booking=randomUUID();
 const oldZone=(await db.query("SELECT value FROM app_settings WHERE key='enforceServiceZones'")).rows[0];
 let campaignId='';const notifications=new NotificationService(db,{send:async()=>({sent:0})} as any);
 const time=(s:string)=>Date.parse(s+'T10:00:00+05:00');
 try{
  await db.query("INSERT INTO app_settings(key,value) VALUES('enforceServiceZones','false') ON CONFLICT(key) DO UPDATE SET value='false'");
  // Keep fixtures inside the campaign audience even when CI starts after its fixed test date.
  for(const [i,role]of ['customer','cleaner','admin','superadmin'].entries())await db.query("INSERT INTO app_users(id,phone,role,created_at) VALUES($1,$2,$3,'2026-12-01 00:00+05')",[users[i],'expiry-promo-'+users[i],role]);
  await db.query("INSERT INTO app_users(id,phone,role,deleted_at) VALUES($1,$2,'customer',NOW())",[deleted,'expiry-promo-'+deleted]);
  await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,months,base_price) VALUES($1,$2,4,1,0)",[pkg,'Promo fixture '+pkg]);
  await db.query("INSERT INTO customer_packages(id,customer_id,package_id,total_cleanings,available_cleanings,months,period_start,period_end,status) VALUES($1,$2,$3,4,4,1,'2026-12-01','2027-01-01','active')",[purchase,users[0],pkg]);
  await db.query("INSERT INTO payments(customer_id,customer_package_id,provider,status,amount,paid_at) VALUES($1,$2,'manual','paid',1000,'2026-12-01 10:00+05')",[users[0],purchase]);
  await db.query("INSERT INTO customer_packages(id,customer_id,package_id,total_cleanings,available_cleanings,months,period_start,period_end,status) VALUES($1,$2,$3,6,4,3,'2026-11-01','2027-02-01','active')",[quarter,users[0],pkg]);
  await db.query("INSERT INTO payments(customer_id,customer_package_id,provider,status,amount,paid_at) VALUES($1,$2,'manual','paid',1000,'2026-11-01 10:00+05')",[users[0],quarter]);
  await db.query(`INSERT INTO customer_package_periods(customer_package_id,period_index,starts_at,ends_at,quota,legacy_used,expired_cleanings)
   VALUES($1,0,'2026-11-01 10:00+05','2026-12-01 10:00+05',2,1,1),($1,1,'2026-12-01 10:00+05','2027-01-01 10:00+05',2,0,0),($1,2,'2027-01-01 10:00+05','2027-02-01 10:00+05',2,0,0)`,[quarter]);
  const promotion=await setExpiryPromotion(db,true,time('2026-12-20'));campaignId=promotion.campaign!.id;
  assert.equal((await setExpiryPromotion(db,true,time('2026-12-21'))).campaign!.id,campaignId,'activation retries do not create another campaign');
  let state=await refreshPackageUsage(db,purchase,time('2027-02-10'));
  const q=await refreshPackageUsage(db,quarter,time('2027-02-10'));assert.equal(Number(q.pkg.available_cleanings),4);assert.equal(Number(q.periods[0].expired_cleanings),1,'past burnt credits are not restored; the quarterly monthly remainder is protected');
  assert.equal(state.expiryPaused,true);assert.equal(state.pkg.status,'active');assert.equal(Number(state.pkg.available_cleanings),4);
  assert.equal(Number(state.periods[0].expired_cleanings),0);
  assert.equal(packageBookingCapacity(state.periods,'2027-03-01','12:00',undefined,state.expiryPaused),4,'dates after the original end remain bookable');
  await validatePackagePeriod(db,purchase,'2027-03-01','12:00',undefined,time('2027-02-10'));
  let warnings=0;await processPackageUsageForPackage(db,{create:async()=>{warnings++;return null;}} as any,purchase,time('2026-12-25'));assert.equal(warnings,0);
  await db.query("INSERT INTO service_orders(id,customer_id,customer_package_id,status,scheduled_date,start_time,end_time) VALUES($1,$2,$3,'pending_assignment','2027-03-01','12:00','13:00')",[booking,users[0],purchase]);
  await db.query('UPDATE customer_packages SET available_cleanings=3 WHERE id=$1',[purchase]);
  state=await refreshPackageUsage(db,purchase,time('2027-02-10'));assert.equal(Number(state.periods[0].used),1,'paused bookings allocate an existing credit, not a free visit');
  assert.equal(packageBookingCapacity(state.periods,'2027-03-02','12:00',undefined,true),3);
  await db.query("UPDATE service_orders SET status='cancelled' WHERE id=$1",[booking]);await db.query('UPDATE customer_packages SET available_cleanings=4 WHERE id=$1',[purchase]);
  const token=signAccessToken({id:users[0],role:'customer',phone:'fixture'});
  const app=express();app.use(express.json(),buildV1Router({db,notifications} as any),errorHandler);const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));
  try{const response=await fetch('http://127.0.0.1:'+(server.address() as AddressInfo).port+'/packages/my',{headers:{Authorization:'Bearer '+token}});assert.equal(response.status,200);const row=((await response.json() as any).data as any[]).find(r=>r.id===purchase);assert.equal(row.period_end,null);assert.equal(row.expiry_paused,true,'installed clients do not hide dates based on the old deadline');}finally{await new Promise<void>(r=>server.close(()=>r()));}
  await announceExpiryPromotion(db,notifications,promotion.campaign!);await announceExpiryPromotion(db,notifications,promotion.campaign!);
  const sent=(await db.query('SELECT user_id,body_ru FROM notifications WHERE dedupe_key=$1',['package-expiry-promo:'+campaignId])).rows;
  for(const id of users)assert.equal(sent.filter(n=>n.user_id===id).length,1,'all roles, even without packages, get one personal notification');
  assert.ok(!sent.some(n=>n.user_id===deleted));assert.ok(sent.every(n=>n.body_ru.includes('мы сделали для вас исключение')&&!n.body_ru.includes('сообщим дополнительно')));
  const raw=(await db.query('SELECT id FROM notifications WHERE dedupe_key=$1 AND user_id=$2',['package-expiry-promo:'+campaignId,users[0]])).rows[0];
  await notifications.deliver({...raw,user_id:users[0],role:null},{userId:users[0],titleRu:'Уборки скоро сгорят',bodyRu:'Old warning',dedupeKey:'package-period-fixture-reminder-1'},{throwOnError:true});
  // During the pause no deadline is debited, including the final package date.
  await setExpiryPromotion(db,false,time('2027-01-10'));
  state=await refreshPackageUsage(db,purchase,time('2027-01-11'));assert.equal(state.pkg.status,'active');assert.equal(Number(state.pkg.available_cleanings),4);
  assert.equal(new Date(state.periods[0].ends_at).getTime(),time('2027-01-22'),'the 21-day campaign extends the deadline, without catch-up burning');
  state=await refreshPackageUsage(db,purchase,time('2027-01-12'));assert.equal(new Date(state.periods[0].ends_at).getTime(),time('2027-01-22'),'resume is idempotent');
  state=await refreshPackageUsage(db,purchase,time('2027-01-23'));assert.equal(state.pkg.status,'expired');assert.equal(Number(state.pkg.available_cleanings),0,'normal expiry still works when explicitly resumed');
  await setExpiryPromotion(db,true,time('2027-01-24'));
  const expired=await refreshPackageUsage(db,purchase,time('2027-01-24'));assert.equal(expired.pkg.status,'expired');assert.equal(Number(expired.pkg.available_cleanings),0,'an already expired package is not resurrected by a new campaign');
 }finally{
  if(oldZone)await db.query("UPDATE app_settings SET value=$1::jsonb WHERE key='enforceServiceZones'",[JSON.stringify(oldZone.value)]);else await db.query("DELETE FROM app_settings WHERE key='enforceServiceZones'");
  if(old)await db.query("UPDATE app_settings SET value=$1::jsonb WHERE key='packageExpiryPromotion'",[JSON.stringify(old.value)]);else await db.query("DELETE FROM app_settings WHERE key='packageExpiryPromotion'");
  await db.query('DELETE FROM notifications WHERE dedupe_key=$1',['package-expiry-promo:'+campaignId]);
  await db.query('DELETE FROM service_orders WHERE id=$1',[booking]);await db.query('DELETE FROM payments WHERE customer_package_id=ANY($1::uuid[])',[[purchase,quarter]]);await db.query('DELETE FROM customer_packages WHERE id=ANY($1::uuid[])',[[purchase,quarter]]);
  await db.query('DELETE FROM catalog_packages WHERE id=$1',[pkg]);await db.query('DELETE FROM app_users WHERE id=ANY($1::uuid[])',[[...users,deleted]]);await db.close();
 }
});
