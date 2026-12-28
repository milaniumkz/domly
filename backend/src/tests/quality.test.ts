import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import express from 'express';
import {AddressInfo} from 'node:net';
import {Database} from '../infrastructure/db/Database';
import {buildV1Router} from '../http/routes/v1';
import {errorHandler} from '../common/api';
import {signAccessToken} from '../common/auth';
import {validateFeedback,qualityDefaults,checkTransition} from '../modules/quality';

test('independent categories, rating bands and role boundaries',()=>{
 for(let i=1;i<=5;i++)for(const prefix of ['','client'])assert.equal(qualityDefaults[prefix+i].split('\n').length,7);
 validateFeedback({quality:5,discipline:1,repeat:'unsure',recommend:false});
 for(const invalid of [{quality:0},{quality:6},{repeat:'maybe'},{recommend:'false'},{unknown:1}])assert.throws(()=>validateFeedback(invalid));
 assert.throws(()=>checkTransition('customer','fixed','issue','ok'));
 assert.throws(()=>checkTransition('customer','issue','completed',' '));
 assert.throws(()=>checkTransition('cleaner','accepted','completed',''));
});
test('booking, optional photo, acceptance, correction race and rating', {skip:!process.env.DOMLY_INTEGRATION_DATABASE_URL},async()=>{
 const db=new Database(process.env.DOMLY_INTEGRATION_DATABASE_URL!);
 const ids:Record<string,string>={customer:randomUUID(),cleaner:randomUUID(),superadmin:randomUUID()};
 const pkg=randomUUID(),order=randomUUID(),zone=randomUUID(),house=randomUUID(),address=randomUUID();
 const app=express();
 app.use(express.json(),buildV1Router({db,notifications:{persist:async()=>({created:false}),create:async()=>{},createAdminEvent:async()=>{}}} as any),errorHandler);
 const server=app.listen(0,'127.0.0.1');
 await new Promise<void>(r=>server.once('listening',r));
 const call=async(role:string,body?:any,path='/quality',expected=200)=>{
 const token=signAccessToken({id:ids[role],role:role as any,phone:'fixture'});
 const r=await fetch('http://127.0.0.1:'+(server.address() as AddressInfo).port+path,{method:body?'POST':'GET',headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},body:JSON.stringify(body)});
 const j:any=await r.json();assert.equal(r.status,expected,JSON.stringify(j).slice(0,300));return j.data;
 };
 try{
 for(const [role,id] of Object.entries(ids))await db.query("INSERT INTO app_users(id,role,phone) VALUES($1,$2,$3)",[id,role,'quality-'+id]);
 await db.query("INSERT INTO service_zones(id,name_ru,city) VALUES($1,'Quality test','Quality test')",[zone]);
 await db.query("INSERT INTO connected_houses(id,zone_id,city,street_ru,house) VALUES($1,$2,'Quality test','Test','1')",[house,zone]);
 await db.query("INSERT INTO customer_addresses(id,user_id,city,street,house) VALUES($1,$2,'Quality test','Test','1')",[address,ids.customer]);
 await db.query("INSERT INTO catalog_packages(id,name_ru,cleaning_count,base_price) VALUES($1,'test',1,1000)",[pkg]);
 const booking={kind:'booking',packageId:pkg,date:'2035-10-01',time:'10:00'};
 const added=await call('customer',{...booking,addons:[{label:'Oven',quantity:2}],preview:true});
 assert.equal(added.scope.extras[0].quantity,2);
 assert.equal(added.scope.extras[0].title_ru,'Oven');
 const {scope}=await call('customer',{...booking,preview:true});
 assert.ok(scope.tasks.includes("Комнаты и гостиная:"));assert.match(scope.warning,/поддержки DOMLY/);
 await call('customer',{...booking,scope:{...scope,warning:'changed'}},'/quality',409);
 await call('customer',{...booking,scope});
 await db.query("INSERT INTO service_orders(id,package_id,customer_id,cleaner_id,address_id,status,scheduled_date,start_time) VALUES($1,$2,$3,$4,$5,'assigned','2035-10-01','10:00')",[order,pkg,ids.customer,ids.cleaner,address]);
 assert.equal((await db.query("SELECT count(*)::int n FROM quality_events WHERE order_id=$1 AND kind='booking'",[order])).rows[0].n,1);
 for(const role of ['cleaner','customer']){
 const b={kind:role+'_start',orderId:order};
 const preview=await call(role,{...b,preview:true});
 await call(role,{...b,scope:preview.scope,photo:null});
 }
 assert.equal((await call('customer')).pending,null);
 await db.query("UPDATE service_orders SET status='in_progress' WHERE id=$1",[order]);
 await call('customer',{...booking,preview:true},'/quality',409);
 await db.query("INSERT INTO quality_events(order_id,actor_id,kind) VALUES($1,$2,'inspection')",[order,ids.cleaner]);
 const pending=(await call('customer')).pending;
 await call('customer',{orderId:order,rating:5,feedback:{}},'/reviews',409);
 assert.equal(pending.id,order);
 const issue={kind:'issue',orderId:order,revision:pending.revision,note:'кухня'};
 await call('customer',issue);
 await call('customer',issue,'/quality',409);
 assert.equal((await call('customer')).pending,null);
 const problem=(await call('cleaner')).pending;
 await call('customer',{kind:'accepted',orderId:order,revision:problem.revision},'/quality',409);
 assert.equal((await db.query('select status from service_orders where id=$1',[order])).rows[0].status,'in_progress');
 await call('cleaner',{kind:'fixed',orderId:order,note:'готово',revision:problem.revision});
 const fixed=(await call('customer')).pending;
 assert.equal(fixed.kind,'fixed');
 await call('customer',{kind:'accepted',orderId:order,revision:fixed.revision});
 await call('customer',{...booking,preview:true},'/quality',409);
 await call('cleaner',{orderId:order,rating:1,comment:'   '},'/reviews',400);
 await call('cleaner',{orderId:order,rating:2,comment:'test',feedback:{comfort:'partial',returnVisit:'conditional'}},'/reviews',201);
 assert.equal((await call('customer',undefined,'/reviews')).length,0);
 await call('customer',{orderId:order,rating:5,negativeTraits:['Опоздание'],feedback:{quality:5,discipline:2}},'/reviews',201);
 assert.equal((await call('customer')).pending,null);
 await call('customer',{...booking,preview:true});
 await call('customer',{orderId:order,rating:2,feedback:{}},'/reviews',409);
 assert.ok((await call('superadmin',undefined,'/quality?number='+pending.numeric_id)).rows.some((x:any)=>x.order_id===order&&x.details.feedback?.discipline===2));
 await db.query("DELETE FROM quality_events WHERE order_id=$1 AND kind='rating'",[order]);
 await db.query('DELETE FROM reviews WHERE order_id=$1',[order]);
 await call('customer',{orderId:order,rating:2,feedback:{}},'/reviews',201);
 assert.equal((await db.query('SELECT id FROM complaints WHERE order_id=$1',[order])).rows.length,1);
 }finally{
 await db.query('DELETE FROM complaints WHERE order_id=$1',[order]);
 server.close();
 await db.query('DELETE FROM reviews WHERE order_id=$1',[order]);
 await db.query('DELETE FROM service_orders WHERE id=$1',[order]);
 await db.query('DELETE FROM quality_events WHERE actor_id=ANY($1::uuid[])',[Object.values(ids)]);
 await db.query('DELETE FROM catalog_packages WHERE id=$1',[pkg]);
 await db.query('DELETE FROM customer_addresses WHERE id=$1',[address]);
 await db.query('DELETE FROM connected_houses WHERE id=$1',[house]);
 await db.query('DELETE FROM service_zones WHERE id=$1',[zone]);
 await db.query('DELETE FROM app_users WHERE id=ANY($1::uuid[])',[Object.values(ids)]);
 await db.close();
 }
});
