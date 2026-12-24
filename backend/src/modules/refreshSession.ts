import { createHash, randomUUID } from 'node:crypto';
import { ApiError } from '../common/api';
import { AuthUser, sessionRevocationProof, signAccessToken, signRefreshToken, validSessionRevocationProof, verifyRefreshCredential } from '../common/auth';
import { env } from '../common/env';
import { Database } from '../infrastructure/db/Database';

const hash=(value:string)=>createHash('sha256').update(value).digest('hex');
const unauthorized=()=>new ApiError(401,'unauthorized','Сессия завершена. Войдите заново.');
const requestSecretPattern=/^[A-Za-z0-9_-]{43}$/;

export async function rotateRefreshSession(db:Database,input:any) {
  const raw=input?.refreshToken;
  const requestSecret=input?.rotationRequestId;
  if(typeof raw!=='string'||!raw||raw.length>8192)throw unauthorized();
  if(requestSecret!==undefined && (typeof requestSecret!=='string'||!requestSecretPattern.test(requestSecret)))
    throw new ApiError(400,'invalid_rotation_request','Некорректный идентификатор обновления сессии.');
  // An expired legacy token is accepted ONLY to recover a previously committed
  // rotation with the exact request secret and a still-active successor below.
  const {user,expired}=verifyRefreshCredential(raw,Boolean(requestSecret));
  const tokenHash=hash(raw);
  const requestHash=requestSecret?hash(requestSecret):null;
  return db.transaction(async tx=>{
    const account=(await tx.query('SELECT role,status,deleted_at,auth_version,password_change_required FROM app_users WHERE id=$1 FOR UPDATE',[user.id])).rows[0];
    if(!account||account.deleted_at||account.status==='blocked'||account.role!==user.role||
      Number(account.auth_version)!==Number(user.authVersion??0))throw unauthorized();
    user.authVersion=Number(account.auth_version);
    user.passwordChangeRequired=account.password_change_required;
    const row=(await tx.query(`SELECT id,family_id,revoked_at,expires_at>NOW() AS active_expiry,
      rotation_request_hash,rotation_next_id,rotation_issued_at FROM refresh_sessions
      WHERE user_id=$1 AND token_hash=$2 FOR UPDATE`,[user.id,tokenHash])).rows[0];
    if(!row)throw unauthorized();
    if(row.revoked_at) {
      if(!requestHash||row.rotation_request_hash!==requestHash||!row.rotation_next_id||!row.family_id)throw unauthorized();
      const child=(await tx.query(`SELECT id,token_hash FROM refresh_sessions
        WHERE user_id=$1 AND id=$2 AND family_id=$3 AND revoked_at IS NULL AND expires_at>NOW()`,
        [user.id,row.rotation_next_id,row.family_id])).rows[0];
      if(!child)throw unauthorized();
      const restored:AuthUser={...user,sessionId:child.id,sessionFamilyId:row.family_id};
      const next=signRefreshToken(restored,Number(row.rotation_issued_at));
      if(hash(next)!==child.token_hash)throw unauthorized();
      return {user:restored,accessToken:signAccessToken(restored),refreshToken:next,sessionRevocationToken:sessionRevocationProof(restored.id,row.family_id)};
    }
    if(expired||!row.active_expiry)throw unauthorized();
    // A persistent credential must always rotate with retry recovery enabled.
    // A downgraded/unsupported client cannot silently disable protection.
    if(user.sessionFamilyId&&!requestHash)throw new ApiError(400,'invalid_rotation_request','Необходим идентификатор обновления сессии.');
    const persistent=['customer','cleaner'].includes(user.role) &&
      Boolean(user.sessionFamilyId || (input.persistentSession===true && requestHash));
    if(user.sessionFamilyId && row.family_id!==user.sessionFamilyId)throw unauthorized();
    const nextUser:AuthUser={...user,sessionId:randomUUID(),
      ...(persistent?{sessionFamilyId:row.family_id??row.id}:{})};
    const issuedAt=Math.floor(Date.now()/1000);
    const next=signRefreshToken(nextUser,persistent?issuedAt:undefined);
    // Store no refresh credential in plaintext. The matching successor can
    // be deterministically signed after a lost acknowledgement.
    await tx.query(`UPDATE refresh_sessions SET revoked_at=NOW(),family_id=$2,
      rotation_request_hash=$3,rotation_next_id=$4,rotation_issued_at=$5 WHERE id=$1`,
      [row.id,nextUser.sessionFamilyId??null,persistent?requestHash:null,
       persistent&&requestHash?nextUser.sessionId:null,persistent&&requestHash?issuedAt:null]);
    await tx.query(`INSERT INTO refresh_sessions(user_id,token_hash,expires_at,id,family_id)
      VALUES($1,$2,CASE WHEN $5::uuid IS NOT NULL THEN 'infinity'::timestamptz ELSE NOW()+($3||' seconds')::interval END,$4,$5)`,
      [user.id,hash(next),env.jwtRefreshTtlSeconds,nextUser.sessionId,nextUser.sessionFamilyId??null]);
    return {user:nextUser,accessToken:signAccessToken(nextUser),refreshToken:next,
      ...(nextUser.sessionFamilyId?{sessionRevocationToken:sessionRevocationProof(nextUser.id,nextUser.sessionFamilyId)}:{})};
  });
}

// Possession of the family proof (or legacy hash) grants REVOKE ONLY. It cannot log in,
// refresh, access account data or revoke another device.
export async function revokeSessionByProof(db:Database,input:any):Promise<{loggedOut:true;familyId?:string}> {
  const uid=input?.userId,proof=input?.sessionRevocationToken,family=input?.sessionFamilyId;
  if(typeof uid!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(uid)||
     typeof proof!=='string'||!/^[0-9a-f]{64}$/.test(proof))throw new ApiError(400,'invalid_session_revocation','Некорректный запрос выхода.');
  if(family!==undefined) {
    if(typeof family!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(family))
      throw new ApiError(400,'invalid_session_revocation','Некорректный запрос выхода.');
    if(!validSessionRevocationProof(uid,family,proof))return {loggedOut:true};
    return db.transaction(async tx=>{
      await tx.query('SELECT id FROM app_users WHERE id=$1 FOR UPDATE',[uid]);
      await tx.query('UPDATE refresh_sessions SET revoked_at=NOW() WHERE user_id=$1 AND family_id=$2 AND revoked_at IS NULL',[uid,family]);
      return {loggedOut:true,familyId:family};
    });
  }
  // Compatibility: a not-yet-enrolled legacy client can send its hash
  // instead. This grants only revocation and never restores an expired login.
  return db.transaction(async tx=>{
    await tx.query('SELECT id FROM app_users WHERE id=$1 FOR UPDATE',[uid]);
    const row=(await tx.query('SELECT id,family_id FROM refresh_sessions WHERE user_id=$1 AND token_hash=$2',[uid,proof])).rows[0];
    if(!row)return {loggedOut:true}; // Same response for absent/revoked credentials.
    await tx.query(`UPDATE refresh_sessions SET revoked_at=NOW()
      WHERE user_id=$1 AND revoked_at IS NULL AND (id=$2 OR family_id=$3::uuid)`,
      [uid,row.id,row.family_id??row.id]);
    return {loggedOut:true,...(row.family_id?{familyId:row.family_id}:{})};
  });
}
