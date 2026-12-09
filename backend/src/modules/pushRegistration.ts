import {ApiError} from '../common/api';
import {verifyRefreshToken} from '../common/auth';
import {Database} from '../infrastructure/db/Database';
import {hashToken} from './domainServices';

// Background isolates must not rotate login credentials: the foreground app
// may be refreshing the same session concurrently.
export async function refreshPushRegistration(db:Database,input:any) {
 const token=input?.token, platform=input?.platform, refreshToken=input?.refreshToken;
 if(typeof token!=='string'||token.length<20||token.length>4096||
    !['ios','android'].includes(platform)||typeof refreshToken!=='string'||refreshToken.length>8192)
  throw new ApiError(400,'invalid_device_token','Некорректная регистрация уведомлений.');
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
    ON CONFLICT(token) DO UPDATE SET platform=$2,enabled=TRUE,updated_at=NOW()
    WHERE device_tokens.user_id=$1 RETURNING id`,[user.id,platform,token])).rows[0];
  // An old background job cannot reclaim a token after switching accounts.
  if(!row)throw new ApiError(409,'device_account_changed','Аккаунт устройства изменился.');
  await tx.query('DELETE FROM assistant_installation_tokens WHERE token=$1',[token]);
  return row;
 });
}
