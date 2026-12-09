import {ApiError} from '../common/api';
import {verifyRefreshToken} from '../common/auth';
import {Database} from '../infrastructure/db/Database';
import {hashToken} from './domainServices';
import {createHmac,timingSafeEqual} from 'node:crypto';
import {env} from '../common/env';

export function pushRegistrationGrant(id:string,userId:string,authVersion:number,version=0) {
 return {registrationId:id,registrationSecret:createHmac('sha256',env.jwtRefreshSecret)
  .update(`domly-push-only-v1:${id}:${userId}:${authVersion}:${version}`).digest('hex')};
}

async function withPushGrant(db:Database,input:any,revoke:boolean) {
 if(typeof input.registrationId!=='string'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(input.registrationId)||
    typeof input.registrationSecret!=='string'||!/^[a-f0-9]{64}$/.test(input.registrationSecret))
  throw new ApiError(401,'unauthorized','Регистрация устройства недействительна.');
 return db.transaction(async tx=>{
  if(!revoke)await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`push:${input.token}`]);
  const row=(await tx.query(
   `SELECT dt.id,dt.user_id,dt.platform,dt.registration_revoked_at,dt.registration_version,u.auth_version
    FROM device_tokens dt JOIN app_users u ON u.id=dt.user_id
    WHERE dt.id=$1 AND dt.registration_revoked_at IS NULL
      AND u.status<>'blocked' AND u.deleted_at IS NULL AND u.role IN ('customer','cleaner')
    FOR UPDATE OF dt FOR SHARE OF u`,[input.registrationId])).rows[0];
  if(!row)throw new ApiError(401,'unauthorized','Регистрация устройства недействительна.');
  const grant=pushRegistrationGrant(row.id,row.user_id,Number(row.auth_version),row.registration_version);
  if(!timingSafeEqual(Buffer.from(grant.registrationSecret,'hex'),Buffer.from(input.registrationSecret,'hex')))
   throw new ApiError(401,'unauthorized','Регистрация устройства недействительна.');
  if(revoke){
   await tx.query('UPDATE device_tokens SET enabled=FALSE,registration_revoked_at=NOW(),registration_version=registration_version+1,updated_at=NOW() WHERE id=$1',[row.id]);
   return {revoked:true};
  }
  if(row.platform!==input.platform)throw new ApiError(400,'invalid_device_platform','Платформа устройства изменилась.');
  const conflict=(await tx.query('SELECT id FROM device_tokens WHERE token=$1 AND id<>$2',[input.token,row.id])).rows[0];
  if(conflict)throw new ApiError(409,'device_account_changed','Регистрация устройства изменилась.');
  await tx.query('UPDATE device_tokens SET token=$2,enabled=TRUE,updated_at=NOW() WHERE id=$1',[row.id,input.token]);
  return {id:row.id,...grant};
 });
}

export async function revokePushRegistration(db:Database,input:any) {
 return withPushGrant(db,input,true);
}

// Background isolates must not rotate login credentials: the foreground app
// may be refreshing the same session concurrently.
export async function refreshPushRegistration(db:Database,input:any) {
 const token=input?.token, platform=input?.platform, refreshToken=input?.refreshToken;
 if(typeof token!=='string'||token.length<20||token.length>4096||!['ios','android'].includes(platform))
  throw new ApiError(400,'invalid_device_token','Некорректная регистрация уведомлений.');
 if(input.registrationId||input.registrationSecret)return withPushGrant(db,input,false);
 if(typeof refreshToken!=='string'||refreshToken.length>8192)throw new ApiError(401,'unauthorized','Сессия завершена.');
 const user=verifyRefreshToken(refreshToken);
 if(!['customer','cleaner'].includes(user.role)||input.userId!==user.id)
  throw new ApiError(401,'unauthorized','Сессия завершена.');
 return db.transaction(async tx=>{
  const session=(await tx.query(
   `SELECT s.id FROM refresh_sessions s JOIN app_users u ON u.id=s.user_id
    WHERE s.user_id=$1 AND s.token_hash=$2 AND s.revoked_at IS NULL AND s.expires_at>NOW()
      AND u.deleted_at IS NULL AND u.status<>'blocked' AND u.role=$3 AND u.auth_version=$4
    FOR SHARE OF s,u`,[user.id,hashToken(refreshToken),user.role,user.authVersion??0])).rows[0];
  if(!session)throw new ApiError(401,'unauthorized','Сессия завершена.');
  await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`push:${token}`]);
  const row=(await tx.query(
   `INSERT INTO device_tokens(user_id,platform,token) VALUES($1,$2,$3)
    ON CONFLICT(token) DO UPDATE SET platform=$2,enabled=TRUE,registration_revoked_at=NULL,updated_at=NOW()
    WHERE device_tokens.user_id=$1 RETURNING id,registration_version`,[user.id,platform,token])).rows[0];
  // An old background job cannot reclaim a token after switching accounts.
  if(!row)throw new ApiError(409,'device_account_changed','Аккаунт устройства изменился.');
  await tx.query('DELETE FROM assistant_installation_tokens WHERE token=$1',[token]);
  return {...row,...pushRegistrationGrant(row.id,user.id,user.authVersion??0,row.registration_version)};
 });
}
