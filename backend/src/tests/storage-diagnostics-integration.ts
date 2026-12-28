import test from 'node:test';
import assert from 'node:assert/strict';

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
