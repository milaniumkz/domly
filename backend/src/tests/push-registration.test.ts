import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {Database} from '../infrastructure/db/Database';
import {signRefreshToken} from '../common/auth';
import {hashToken} from '../modules/domainServices';
import {refreshPushRegistration,revokePushRegistration} from '../modules/pushRegistration';

test('background push registration respects revocation and token ownership without rotating login',
 {skip:!process.env.DOMLY_INTEGRATION_DATABASE_URL},async()=>{
 const db=new Database(process.env.DOMLY_INTEGRATION_DATABASE_URL!);
 const uid=randomUUID(),other=randomUUID(),session=randomUUID();
 const refresh=signRefreshToken({id:uid,role:'customer',phone:'test-'+uid,authVersion:0});
 const token='test-fcm-'+randomUUID();
 try {
  for(const id of [uid,other])await db.query("INSERT INTO app_users(id,phone,role) VALUES($1,$2,'customer')",[id,'test-'+id]);
  await db.query("INSERT INTO refresh_sessions(id,user_id,token_hash,expires_at) VALUES($1,$2,$3,NOW()+INTERVAL '1 day')",[session,uid,hashToken(refresh)]);
  const input={userId:uid,refreshToken:refresh,platform:'ios',token};
  const grant=await refreshPushRegistration(db,input) as any;
  assert.equal((await db.query('SELECT user_id FROM device_tokens WHERE token=$1',[token])).rows[0].user_id,uid);
  assert.equal((await db.query('SELECT count(*)::int AS n FROM refresh_sessions WHERE user_id=$1 AND revoked_at IS NULL',[uid])).rows[0].n,1);
  await db.query('UPDATE refresh_sessions SET revoked_at=NOW() WHERE id=$1',[session]);
  await assert.rejects(()=>refreshPushRegistration(db,input),(e:any)=>e.statusCode===401||e.status===401);
  await db.query("UPDATE refresh_sessions SET expires_at=NOW()-INTERVAL '1 day' WHERE id=$1",[session]);
  const renewedToken='test-fcm-'+randomUUID();
  await refreshPushRegistration(db,{...grant,platform:'ios',token:renewedToken});
  assert.equal((await db.query('SELECT token FROM device_tokens WHERE id=$1',[grant.registrationId])).rows[0].token,renewedToken);
  // Push-only permission cannot restore an expired or revoked login session.
  assert.equal((await db.query('SELECT count(*)::int AS n FROM refresh_sessions WHERE user_id=$1 AND revoked_at IS NULL AND expires_at>NOW()',[uid])).rows[0].n,0);
  await db.query('UPDATE device_tokens SET token=$1 WHERE id=$2',[token,grant.registrationId]);
  await db.query("UPDATE refresh_sessions SET expires_at=NOW()+INTERVAL '1 day' WHERE id=$1",[session]);
  await db.query('UPDATE refresh_sessions SET revoked_at=NULL WHERE id=$1',[session]);
  await db.query('UPDATE app_users SET auth_version=1 WHERE id=$1',[uid]);
  await assert.rejects(()=>refreshPushRegistration(db,input),(e:any)=>e.statusCode===401||e.status===401);
  await assert.rejects(()=>refreshPushRegistration(db,{...grant,platform:'ios',token}),(e:any)=>e.status===401);
  await db.query('UPDATE app_users SET auth_version=0 WHERE id=$1',[uid]);
  await db.query('UPDATE device_tokens SET user_id=$1 WHERE token=$2',[other,token]);
  await assert.rejects(()=>refreshPushRegistration(db,input),(e:any)=>e.statusCode===409||e.status===409);
  assert.equal((await db.query('SELECT user_id FROM device_tokens WHERE token=$1',[token])).rows[0].user_id,other);
  await assert.rejects(()=>refreshPushRegistration(db,{...grant,platform:'ios',token}),(e:any)=>e.status===401);
  await db.query('UPDATE device_tokens SET user_id=$1 WHERE token=$2',[uid,token]);
  await revokePushRegistration(db,grant);
  await assert.rejects(()=>refreshPushRegistration(db,{...grant,platform:'ios',token}),(e:any)=>e.status===401);
  assert.equal((await db.query('SELECT enabled FROM device_tokens WHERE token=$1',[token])).rows[0].enabled,false);
  const nextGrant=await refreshPushRegistration(db,input) as any;
  assert.notEqual(nextGrant.registrationSecret,grant.registrationSecret);
  await assert.rejects(()=>refreshPushRegistration(db,{...grant,platform:'ios',token}),(e:any)=>e.status===401);
  await refreshPushRegistration(db,{...nextGrant,platform:'ios',token});
 } finally {
  await db.query('DELETE FROM app_users WHERE id=ANY($1::uuid[])',[[uid,other]]);
  await db.close();
 }
});
