import test from 'node:test';
import assert from 'node:assert/strict';
import {Readable} from 'node:stream';
import express from 'express';
import {once} from 'node:events';
import {StorageDiagnostics, classifyStorageFailure, observeMinioClient} from '../infrastructure/logging/StorageDiagnostics';
import {healthHandler} from '../http/health';

function fixture(){
 const lines:string[]=[];
 const diagnostics=new StorageDiagnostics(line=>lines.push(line));
 return {diagnostics,lines,rows:()=>{diagnostics.flush();return lines.flatMap(line=>JSON.parse(line).samples);}};
}
test('fixed PostgreSQL and MinIO categories, unknown inputs never emitted',()=>{
 for(const [code,category] of [['23505','constraint'],['40P01','transaction'],['42501','permission'],['57014','cancelled_or_timeout'],['P0001','application_rejection'],['08006','connection'],['42P01','query_invalid'],['53100','resource'],['58030','storage'],['ABC12','unknown'],['PRIVATE-USER-SECRET','unknown']])
   assert.equal(classifyStorageFailure('postgres',{code}).category,category);
 for(const [code,category] of [['NoSuchKey','missing'],['AccessDenied','permission'],['RequestTimeout','timeout'],['SlowDown','resource'],['ECONNRESET','connection'],['InternalError','storage'],['anything-personal','unknown'],['__proto__','unknown']])
   assert.equal(classifyStorageFailure('minio',{code}).category,category);
 assert.deepEqual(classifyStorageFailure('minio',{code:'unknown',statusCode:503}),{category:'service_unavailable',status:'5xx'});
 assert.deepEqual(classifyStorageFailure('postgres',new Error('Query read timeout')),{category:'timeout',status:'transport'});
 assert.doesNotThrow(()=>classifyStorageFailure('postgres',{get code(){throw Error('sensitive');}}));
});
test('only bounded aggregate outcomes, no SQL, objects, response bodies or identifiers',async()=>{
 const {diagnostics,lines,rows}=fixture();
 const raw=Object.assign(Error('SELECT * FROM private_user WHERE phone=+77777777777'),{code:'23505',detail:'sensitive-key',query:'private-sql',stack:'private-stack',payload:{token:'private-token'}});
 await assert.rejects(diagnostics.observe('postgres','query',async()=>{throw raw}),e=>e===raw);
 for(let i=0;i<100;i++)assert.equal(await diagnostics.observe('postgres','query',async()=>({id:i})).then(x=>x.id),i);
 await diagnostics.observe('minio','bucket_exists',async()=>false);
 await assert.rejects(diagnostics.observe('minio','put_object',async()=>{throw Object.assign(new Error('file-name-secret'),{code:'unknown-key-value',statusCode:403})}));
 const result=rows();
 assert.equal(result.length,4);
 assert.ok(result.some(r=>r.operation==='query'&&r.outcome==='success'&&r.count===100));
 assert.ok(result.some(r=>r.category==='constraint'&&r.outcome==='failure'));
 assert.ok(result.some(r=>r.outcome==='negative'));
 assert.doesNotMatch(lines.join(' '),/SELECT|7777777|private-|sensitive-key|file-name-secret|unknown-key-value/);
 diagnostics.flush();assert.equal(lines.length,1);
});
test('record only actual existing retry and verified outcome, no new retries',async()=>{
 const {diagnostics,rows}=fixture();
 let calls=0;
 assert.equal(await diagnostics.recheckBucket(async()=>{calls++;return true}),true);
 assert.equal(await diagnostics.recheckBucket(async()=>{calls++;return false}),false);
 const failure=Object.assign(new Error('private'),{code:'AccessDenied'});
 await assert.rejects(diagnostics.recheckBucket(async()=>{calls++;throw failure}),e=>e===failure);
 assert.equal(calls,3);
 const result=rows();
 assert.ok(result.some(r=>r.outcome==='retry'&&r.count===3));
 assert.ok(result.some(r=>r.outcome==='retry_success'&&r.count===1));
 assert.equal(result.filter(r=>r.outcome==='retry_failure').reduce((a,r)=>a+r.count,0),2);
});
test('SDK promises preserve return/error/this and stream completion vs abort, no callback changes',async()=>{
 const {diagnostics,rows}=fixture();
 const raw=Object.assign(Error('private object'),{code:'NoSuchKey'});
 const source={internal:'secret',async bucketExists(_name:string){return this.internal==='secret';},
 async putObject(){throw raw;},async getObject(){return Readable.from(['data']);},
 removeObject(_a:string,cb:(v:string)=>void){cb('ok');return 'unchanged';}};
 const observed=observeMinioClient(source,diagnostics);
 assert.equal(await observed.bucketExists('private name'),true);
 await assert.rejects(observed.putObject(),e=>e===raw);
 const stream=await observed.getObject();
 const chunks=[];for await(const data of stream)chunks.push(data);
 assert.deepEqual(chunks,['data']);
 let value='';assert.equal(observed.removeObject('private',v=>{value=v;}),'unchanged');assert.equal(value,'ok');
 const aborted=new Readable({read(){}});
 diagnostics.observeReadStream(aborted);aborted.destroy();await once(aborted,'close');
 const broken=new Readable({read(){}});
 diagnostics.observeReadStream(broken);
 const handled=once(broken,'error');broken.destroy(raw);assert.deepEqual(await handled,[raw]);
 const result=rows();
 assert.equal(result.filter(r=>r.operation==='get_object_stream').length,3);
 assert.ok(result.some(r=>r.operation==='get_object_stream'&&r.outcome==='success'));
 assert.ok(result.some(r=>r.operation==='get_object_stream'&&r.outcome==='negative'));
 assert.ok(result.some(r=>r.operation==='get_object_stream'&&r.outcome==='failure'&&r.category==='missing'));
 assert.equal(result.some(r=>r.operation==='remove_object'),false);
});
test('monitor sink failure cannot interrupt app or error identity',async()=>{
 const diag=new StorageDiagnostics(()=>{throw Error('sink down');});
 assert.equal(await diag.observe('postgres','query',async()=>42),42);
 const e=Error('private');
 await assert.rejects(diag.observe('postgres','query',async()=>{throw e}),x=>x===e);
 assert.doesNotThrow(()=>diag.flush());
});
test('HTTP health entry point reports unavailable then recovered, telemetry has exact outcomes',async()=>{
 const {diagnostics,rows}=fixture();
 let available=false;
 const db={query:()=>diagnostics.observe('postgres','query',async()=>{
   if(!available)throw Object.assign(Error('private SQL'),{code:'08006'});
   return {rows:[]};
 })};
 const app=express();app.get('/health',healthHandler(db));
 const server=app.listen(0,'127.0.0.1');await once(server,'listening');
 try {
   const address=server.address();assert.ok(address&&typeof address!=='string');
   const url='http://127.0.0.1:'+address.port+'/health';
   const bad=await fetch(url);assert.equal(bad.status,503);assert.equal((await bad.json() as any).error.code,'dependency_unavailable');
   available=true;const good=await fetch(url);assert.equal(good.status,200);assert.equal((await good.json() as any).ok,true);
   const result=rows();assert.ok(result.some(r=>r.outcome==='failure'&&r.category==='connection'));assert.ok(result.some(r=>r.outcome==='success'));
 } finally {await new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()));}
});

test('real isolated PostgreSQL preserves transaction failure, rollback and later health recovery', {skip:!process.env.DOMLY_INTEGRATION_DATABASE_URL}, async()=>{
 const url=new URL(process.env.DOMLY_INTEGRATION_DATABASE_URL!);
 assert.equal(url.hostname,'127.0.0.1');
 assert.equal(url.pathname,'/domly_test');
 const {Database}=await import('../infrastructure/db/Database');
 const {storageDiagnostics}=await import('../infrastructure/logging/StorageDiagnostics');
 const target=new Database(url.href);
 storageDiagnostics.flush();
 try{
   await assert.rejects(target.transaction(async tx=>{
     await tx.query('SELECT 1');
     await tx.query('SELECT 1/0');
   }),e=>(e as {code?:string}).code==='22012');
   assert.equal((await target.query('SELECT 1 AS value')).rows[0].value,1);
   await target.atomic(async()=>{
     assert.equal((await target.query('SELECT 2 AS value')).rows[0].value,2);
     await target.transaction(async tx=>assert.equal((await tx.query('SELECT 3 AS value')).rows[0].value,3));
   });
 }finally{await target.close();}
});
