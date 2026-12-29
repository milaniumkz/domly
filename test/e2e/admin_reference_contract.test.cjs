const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const root=path.resolve(__dirname,'../..'),fixture=require('../fixtures/admin_reference_fixture.json');
function setup(){const messages=[],handlers={},parent={},nodes={},document={getElementById:id=>(nodes[id]??=( {innerHTML:'',style:{}})),addEventListener(){},querySelector(){return null;},querySelectorAll(){return [];},body:{style:{}}};const c=vm.createContext({URLSearchParams,Date,JSON,Math,Number,String,Array,Object,Map,Set,Promise,Error,console,location:{origin:'http://fixture',search:'?frame=test'},document,parent,innerWidth:1402,setInterval(){},setTimeout(){return 1;},clearTimeout(){},window:{addEventListener:(key,f)=>handlers[key]=f,scrollTo(){}}});parent.postMessage=data=>messages.push(JSON.parse(data));for(const file of ['reference.js','planner.js'])vm.runInContext(fs.readFileSync(path.join(root,'assets/admin_planner',file),'utf8'),c);c.fixture=JSON.parse(JSON.stringify(fixture));const run=s=>vm.runInContext(s,c);run("snapshot=fixture.fixture;requests=fixture.requests;selectedIso='2026-12-01';applySnapshot()");return {c,messages,handlers,parent,run};}
test('no sample accounts or API requests are exposed before the host initializes',()=>{const{messages}=setup();assert.deepEqual(messages.map(m=>m.action),['ready']);assert.ok(!fs.readFileSync(path.join(root,'assets/admin_planner/planner.js'),'utf8').includes('accessToken'));});
test('team allocations stay visible without multiplying the order total',()=>{const{run}=setup();assert.equal(run('ordersOn(selectedIso).length'),6);run("snapshot.assignments.push({...snapshot.assignments[0],cleaner_id:snapshot.cleaners[1].id});applySnapshot()");assert.equal(run('jobs.filter(j=>j.uuid===snapshot.orders[0].id).length'),2);});
test('overnight cleaning occupies both dates and area is counted once',()=>{const{run}=setup();run("snapshot.orders=[{id:'night',numeric_id:999,service_date:'2026-12-01',start_time:'23:30',end_time:'01:30',estimated_duration_minutes:120,status:'assigned',area:30}];snapshot.assignments=[{order_id:'night',cleaner_id:snapshot.cleaners[0].id,allocated_area:30}];applySnapshot()");assert.equal(run('jobs.length'),2);assert.equal(run('jobs[1].date'),'2026-12-02');assert.equal(run('jobs[0].end'),'24:00');assert.equal(run('jobs[1].countsArea'),false);assert.equal(run("ordersOn('2026-12-02').length"),1);});
test('month ranges cross the year correctly',()=>{const{run}=setup();run("selectedIso='2027-01-01';state.view='month'");assert.equal(run('range()[0]'),'2026-12-28');assert.equal(run('range()[1]'),'2027-01-31');});
test('profile text cannot insert executable HTML',()=>{const{run}=setup();run("snapshot.cleaners[0].full_name='<img src=x onerror=evil()>';applySnapshot()");assert.ok(!run('gridHTML()').includes('<img'));assert.ok(run('gridHTML()').includes('&lt;img'));});
test('only changed dates are marked as waiting for review',()=>{const{run}=setup();assert.equal(run('pendingDay(people[0],1)'),true);assert.equal(run('pendingDay(people[0],0)'),false);assert.equal(run('pendingDay(people[3],2)'),true);assert.equal(run('pendingDay(people[3],3)'),false);});
test('all unassigned orders are displayed',()=>{const{run}=setup();run("snapshot.orders.push({...snapshot.orders.find(o=>o.status==='pending_assignment'),id:'another',numeric_id:500});applySnapshot()");assert.equal((run('unassignedHTML()').match(/class="unassigned"/g)||[]).length,2);});
test('responses require the parent window, origin and frame identity',async()=>{const{run,handlers,parent,messages}=setup();const response=run("api('GET','/admin/calendar')"),m=messages.at(-1);handlers.message({origin:'http://other',source:parent,data:JSON.stringify({...m,action:'response',data:{wrong:true}})});assert.equal(run('pending.size'),1);handlers.message({origin:'http://fixture',source:{},data:JSON.stringify({...m,action:'response',data:{wrong:true}})});assert.equal(run('pending.size'),1);handlers.message({origin:'http://fixture',source:parent,data:JSON.stringify({...m,action:'response',data:{ok:true}})});assert.equal((await response).ok,true);assert.equal(run('pending.size'),0);});

test('old pending schedule requests remain in the archive',()=>{const{run}=setup();assert.equal(run("archivedRequests([{status:'pending',week_start:'2020-01-06'},{status:'pending',week_start:'2099-01-05'},{status:'approved',week_start:'2020-01-06'}]).length"),2);});

test('view filters affect the desktop and compact mobile rows',()=>{const{run}=setup();run("onlyWorking=true;state.search='Жанна'");assert.equal(run('visiblePeople().length'),1);assert.equal((run('gridHTML()').match(/class="person"/g)||[]).length,1);assert.equal((run('compactWeekHTML()').match(/class="matrix-person"/g)||[]).length,1);});

test('an empty successful calendar is not left showing a loading placeholder',()=>{const{run}=setup();run("people=[];jobs=[];requests=[];state.requests=[];hasSnapshot=true;render()");assert.ok(run("document.getElementById('app').innerHTML").includes('План работы'));assert.ok(!run("document.getElementById('app').innerHTML").includes('Загрузка графиков'));});

test('reference breakpoints evaluate and follow the host width rather than the iframe width',()=>{const{c,parent,run}=setup();const rule={type:4,conditionText:'(min-width:1700px)',media:{mediaText:''}};c.document.styleSheets=[{cssRules:[rule]}];c.window.innerWidth=1640;c.window.matchMedia=()=>({matches:false});parent.location={origin:'http://fixture'};parent.innerWidth=1920;parent.matchMedia=()=>({matches:parent.innerWidth>=1700});run('syncReferenceMedia()');assert.equal(rule.media.mediaText,'all');parent.innerWidth=1100;run('syncReferenceMedia()');assert.equal(rule.media.mediaText,'not all');});

test('a sparse approved week stays aligned across November and December',()=>{const{run}=setup();run("snapshot.workingDays=snapshot.workingDays.filter(w=>w.cleaner_id!==snapshot.cleaners[0].id);for(const day of ['2026-12-02','2026-12-03','2026-12-06'])snapshot.workingDays.push({cleaner_id:snapshot.cleaners[0].id,service_date:day,start_time:'08:00',end_time:'18:00'});selectedIso='2026-12-02';applySnapshot()");assert.equal(run('people[0].days.join()'),'false,false,true,true,false,false,true');assert.ok(run('cellHTML(people[0],2)').includes('08:00–18:00'));assert.ok(!run('cellHTML(people[0],2)').includes('Выходной'));assert.ok(!run('cellHTML(people[0],3)').includes('Выходной'));assert.ok(run('mobilePerson(people[0])').includes('08:00–18:00'));});

test('changing the requested week never displays the old shifts as new days off',async()=>{const{run,messages,handlers,parent}=setup();run("render=()=>{};hasSnapshot=true;snapshot.from='2026-11-30';snapshot.to='2026-12-06';selectedIso='2026-12-09'");const loading=run('reload()');assert.equal(run('hasSnapshot'),false);assert.equal(run('people.length'),0);const api=messages.filter(m=>m.action==='api').slice(-2);for(const m of api){const data=m.path==='/admin/calendar'?{from:'2026-12-07',to:'2026-12-13',cleaners:[{id:'worker',full_name:'Тест'}],workingDays:[{cleaner_id:'worker',service_date:'2026-12-09',start_time:'10:00',end_time:'18:00'}]}:[];handlers.message({origin:'http://fixture',source:parent,data:JSON.stringify({...m,action:'response',data})});}await loading;assert.equal(run('hasSnapshot'),true);assert.equal(run('people[0].days[2]'),true);});

test('date-only and serialized work dates resolve to the same calendar day',()=>{const{run}=setup();run("snapshot.workingDays=[{cleaner_id:snapshot.cleaners[0].id,work_date:'2026-12-02T00:00:00.000Z',start_time:'08:00',end_time:'18:00'}];selectedIso='2026-12-02';applySnapshot()");assert.equal(run('people[0].days[2]'),true);assert.equal(run('people[0].days[3]'),false);});

test('completed and active special orders appear on their own dated rows',()=>{
 const {run,messages}=setup();
 run(`snapshot.orders.push(
  {id:'special-done',numeric_id:80,service_date:'2026-12-03',start_time:'12:00',status:'completed',manual_dispatch:true,package_system_key:'general_cleaning'},
  {id:'special-active',numeric_id:82,service_date:'2026-12-04',start_time:'11:00',status:'confirmed',manual_dispatch:true,package_system_key:'post_renovation'}
 );applySnapshot()`);
 const week=run('gridHTML()');
 assert.match(week,/Генеральная уборка/);
 assert.match(week,/Уборка после ремонта/);
 assert.match(week,/openSpecialOrder\('2026-12-03',0\)[\s\S]*№80[\s\S]*Завершён/);
 assert.match(week,/openSpecialOrder\('2026-12-04',0\)[\s\S]*№82[\s\S]*Принят/);
 assert.equal(run("jobs.some(j=>j.uuid==='special-done'||j.uuid==='special-active')"),false);
 assert.match(run('compactWeekHTML()'),/№80/);
 assert.doesNotMatch(run('specialDayRows()'),/№80/);
 run("selectedIso='2026-12-03';openSpecialOrder(selectedIso,0)");
 assert.match(run('specialDayRows()'),/№80/);
 assert.equal(messages.at(-1).order.id,'special-done');
});

test('order date editor round trips DD.MM.YYYY without normalizing invalid dates',()=>{
 const {run}=setup();
 assert.equal(run("displayInputDate('2026-12-07')"),'07.12.2026');
 assert.equal(run("parseInputDate('29.02.2028')"),'2028-02-29');
 assert.equal(run("parseInputDate('31.11.2026')"),null);
});

test('debt is explicit on mobile and desktop, and drops after payment',()=>{
  const {run}=setup();
  run("jobs[0].order.payable_amount='600'; jobs[0].order.addon_debt=true");
  assert.match(run('jobHTML(jobs[0])'),/Есть доплата/);
  assert.match(run('compactWeekHTML()'),/matrix-day unpaid/);
  run("jobs[0].order.payable_amount=0; jobs[0].order.addon_debt=false; jobs[0].order.status='pending_payment'");
  assert.match(run('jobHTML(jobs[0])'),/Не оплачен/);
  run("jobs[0].order.status='assigned'");
  assert.doesNotMatch(run('jobHTML(jobs[0])'),/debt-label/);
  assert.equal(run("unpaid({status:'cancelled',payable_amount:10})"),false);
});
test('separate extras retain debt warning and bell opens inbox',()=>{
 const {run,messages}=setup();
 run("globalThis.extra={status:'assigned',is_unpaid:true,separate_addons:['Мойка дивана','<матрас>']}");
 assert.equal(run('debtClass(extra)'), 'unpaid separate');
 const html=run('debtLabel(extra)');
 assert.match(html,/Не оплачен/);
 assert.match(html,/Мойка дивана · &lt;матрас&gt;/);
 assert.equal(run("debtClass({status:'assigned',separate_addons:[]})"),'');
 run("navigate('notifications')");
 assert.equal(messages.at(-1).action,'inbox');
});
