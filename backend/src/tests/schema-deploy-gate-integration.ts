import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {mkdtemp,copyFile,writeFile,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {randomUUID,createHash} from 'node:crypto';
import {Pool} from 'pg';

const exec=promisify(execFile);
const sleep=(ms:number)=>new Promise(resolve=>setTimeout(resolve,ms));

test('deployment migration gate serializes one apply, preserves new deploy and failed retry, avoids repeated DDL lock', {skip:!process.env.DOMLY_INTEGRATION_DATABASE_URL}, async()=>{
  const source=new URL(process.env.DOMLY_INTEGRATION_DATABASE_URL!);
  assert.ok(['127.0.0.1','localhost'].includes(source.hostname));
  assert.equal(source.pathname,'/domly_test');
  const name='domly_gate_'+randomUUID().replaceAll('-','');
  const admin=new Pool({connectionString:source.href,max:1});
  const dbUrl=new URL(source.href);dbUrl.pathname='/'+name;
  let db:Pool|undefined;
  const dir=await mkdtemp(join(tmpdir(),'domly-schema-gate-'));
  const script=join(dir,'apply_release.sql');
  const goodSchema=[
    'CREATE TABLE IF NOT EXISTS service_orders(id int PRIMARY KEY);',
    'CREATE TABLE IF NOT EXISTS translations(id int PRIMARY KEY);',
    'CREATE TABLE IF NOT EXISTS app_users(id int PRIMARY KEY);',
    'CREATE TABLE IF NOT EXISTS synthetic_apply_count(id bigserial);',
    'ALTER TABLE translations ADD COLUMN IF NOT EXISTS fixture text;',
    'INSERT INTO synthetic_apply_count DEFAULT VALUES;'
  ].join('\n');
  const digest=(s:string)=>createHash('sha256').update(s).digest('hex');
  const apply=(run:string,hash:string)=>exec('psql',['-X','-v','ON_ERROR_STOP=1','-v','migration_run_id='+run,'-v','migration_digest='+hash,'-f',script,dbUrl.href],{timeout:15000,maxBuffer:1024*1024});
  const count=async()=>Number((await db!.query('SELECT count(*) AS count FROM synthetic_apply_count')).rows[0].count);
  try{
    // Unique local database, never use existing fixture database or a remote host.
    await admin.query('CREATE DATABASE '+name);
    db=new Pool({connectionString:dbUrl.href,max:6});
    await copyFile(resolve('sql/apply_release.sql'),script);
    await writeFile(join(dir,'schema.sql'),goodSchema);
    await writeFile(join(dir,'kazakh_translations.sql'),'SELECT 1;\n');
    await writeFile(join(dir,'ui_text_catalog.sql'),'SELECT 1;\n');
    const run=randomUUID(),hash=digest(goodSchema);
    const concurrent=await Promise.all([apply(run,hash),apply(run,hash),apply(run,hash)]);
    assert.equal(concurrent.filter(r=>r.stdout.includes('domly_schema_apply_complete')).length,1);
    assert.equal(concurrent.filter(r=>r.stdout.includes('domly_schema_already_applied')).length,2);
    assert.equal(await count(),1);

    // Hold an ACCESS SHARE lock, queue the baseline ALTER, then reproduce
    // cancellation of a new SELECT queued behind the exclusive DDL lock.
    const reader=await db.connect(), ddl=await db.connect(), incoming=await db.connect();
    try {
      await reader.query('BEGIN');await reader.query('SELECT * FROM translations');
      const pid=(await ddl.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      const blocked=ddl.query('ALTER TABLE translations ADD COLUMN IF NOT EXISTS fixture text');
      let observed=false;
      for(let i=0;i<40;i++){
        const wait=(await db.query('SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1',[pid])).rows[0]?.wait_event_type;
        if(wait==='Lock'){observed=true;break;}await sleep(25);
      }
      assert.equal(observed,true);
      await incoming.query('SET statement_timeout=250');
      await assert.rejects(incoming.query('SELECT * FROM translations'),e=>(e as {code?:string}).code==='57014');
      await reader.query('COMMIT');await blocked;

      // With the same successful release token and digest, no ALTER is queued:
      // concurrent traffic can still read while another reader holds its lock.
      await reader.query('BEGIN');await reader.query('SELECT * FROM translations');
      const skipped=await apply(run,hash);
      assert.match(skipped.stdout,/domly_schema_already_applied/);
      await incoming.query('SELECT * FROM translations');
      await reader.query('COMMIT');
      assert.equal(await count(),1);
    } finally {await reader.query('ROLLBACK').catch(()=>{});reader.release();ddl.release();incoming.release();}

    // Every new deployment still reapplies (even unchanged bytes).
    const next=randomUUID();await apply(next,hash);assert.equal(await count(),2);
    await apply(next,digest(goodSchema+' '));assert.equal(await count(),3);

    // Partial failure cannot mark the next run successful. Retry is required.
    const failed=randomUUID();
    await writeFile(join(dir,'schema.sql'),goodSchema+'\nSELECT * FROM intentional_missing_fixture;\n');
    await assert.rejects(apply(failed,digest('bad fixture')));
    const marker=await db.query('SELECT run_id FROM domly_schema_application');
    assert.equal(marker.rows[0].run_id,next);
    await writeFile(join(dir,'schema.sql'),goodSchema);
    const retried=await apply(failed,hash);assert.match(retried.stdout,/domly_schema_apply_complete/);
    assert.equal((await db.query('SELECT run_id FROM domly_schema_application')).rows[0].run_id,failed);
    assert.equal(await count(),5); // first failed apply ran one synthetic INSERT; no automatic replay was added.
    // A restored/damaged schema with the same marker cannot skip when a
    // required base relation is missing (synthetic database only).
    await db.query('DROP TABLE app_users');
    assert.match((await apply(failed,hash)).stdout,/domly_schema_apply_complete/);
    assert.equal(await count(),6);
    assert.equal((await db.query("SELECT to_regclass('public.app_users') IS NOT NULL AS present")).rows[0].present,true);
  } finally {
    if(db)await db.end();
    await admin.query('DROP DATABASE IF EXISTS '+name).catch(()=>{});
    await admin.end();
    await rm(dir,{recursive:true,force:true});
  }
});

test('full source migration provides every declared relation and skips unchanged same-run restart', {skip:!process.env.DOMLY_INTEGRATION_DATABASE_URL}, async()=>{
  const source=new URL(process.env.DOMLY_INTEGRATION_DATABASE_URL!);
  assert.ok(['127.0.0.1','localhost'].includes(source.hostname));assert.equal(source.pathname,'/domly_test');
  const name='domly_schema_'+randomUUID().replaceAll('-','');
  const admin=new Pool({connectionString:source.href,max:1});
  const dbUrl=new URL(source.href);dbUrl.pathname='/'+name;
  let db:Pool|undefined;
  try{
    await admin.query('CREATE DATABASE '+name);db=new Pool({connectionString:dbUrl.href,max:1});
    const schema=await readFile(resolve('sql/schema.sql'),'utf8');
    const files=await Promise.all(['schema.sql','kazakh_translations.sql','ui_text_catalog.sql'].map(x=>readFile(resolve('sql',x))));
    const hash=createHash('sha256');for(const f of files)hash.update(f);
    const run=randomUUID(),digest=hash.digest('hex');
    const apply=()=>exec('psql',['-X','-v','ON_ERROR_STOP=1','-v','migration_run_id='+run,'-v','migration_digest='+digest,'-f',resolve('sql/apply_release.sql'),dbUrl.href],{timeout:30000,maxBuffer:4*1024*1024});
    assert.match((await apply()).stdout,/domly_schema_apply_complete/);
    const declared=[...new Set([...schema.matchAll(/CREATE\s+(?:TABLE\s+IF\s+NOT\s+EXISTS|OR\s+REPLACE\s+VIEW)\s+([a-z_][a-z0-9_]*)/gi)].map(m=>m[1]))];
    assert.ok(declared.length>80);
    const missing=(await db.query("SELECT name FROM unnest($1::text[]) AS names(name) WHERE to_regclass('public.'||name) IS NULL",[declared])).rows;
    assert.deepEqual(missing,[]);
    const before=(await db.query('SELECT applied_at FROM domly_schema_application')).rows[0].applied_at;
    assert.match((await apply()).stdout,/domly_schema_already_applied/);
    assert.deepEqual((await db.query('SELECT applied_at FROM domly_schema_application')).rows[0].applied_at,before);
    assert.equal(Number((await db.query('SELECT count(*) FROM service_orders')).rows[0].count),0);
    assert.ok(Number((await db.query('SELECT count(*) FROM translations')).rows[0].count)>0);
  }finally{if(db)await db.end();await admin.query('DROP DATABASE IF EXISTS '+name).catch(()=>{});await admin.end();}
});
