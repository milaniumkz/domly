const db=new(require('pg').Client)({connectionString:process.env.DATABASE_URL});
const {qualityConfig}=require('./dist/modules/quality');
(async()=>{
 await db.connect();
 await db.query('BEGIN');
 await db.query("SET LOCAL lock_timeout='3s'");
 const before=await qualityConfig(db);
 const question='Порекомендуете ли вы DomLY знакомым?';
 await db.query(`INSERT INTO app_settings(key,value) VALUES ('qualityRules',jsonb_build_object('recommend',$1::text))
 ON CONFLICT(key) DO UPDATE SET value=app_settings.value||excluded.value,updated_at=now()`,[question]);
 const after=await qualityConfig(db);
 require('node:assert/strict').deepEqual(after,{...before,recommend:question});
 await db.query('COMMIT');
 const live=await qualityConfig(db);
 console.log('LIVE_QUESTION',live.recommend,'REPEAT_UNCHANGED',live.repeat===before.repeat);
})().catch(async e=>{await db.query('ROLLBACK').catch(()=>{});console.error(e.code);process.exitCode=1}).finally(()=>db.end())
