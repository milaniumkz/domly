import {Database} from '../infrastructure/db/Database';
let authDatabase:Database|null=null;
export function configureAuthDatabase(db:Database|null){authDatabase=db;}
import { createHmac, createSecretKey, randomUUID, timingSafeEqual } from 'node:crypto';
import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { ApiError } from './api';
import { env } from './env';

// Reuse parsed HMAC keys, never authentication results. Signature/expiry and
// live account revocation checks still run for every protected request.
const accessKey = createSecretKey(Buffer.from(env.jwtAccessSecret));
const refreshKey = createSecretKey(Buffer.from(env.jwtRefreshSecret));

export type AuthUser = {
  id: string;
  role: 'customer' | 'cleaner' | 'admin' | 'superadmin';
  phone: string;
  sessionId?: string;
  sessionFamilyId?: string;
  authVersion?: number;
  passwordChangeRequired?: boolean;
};

declare global {
  namespace Express {
    interface Request {
      moonWebhookBody?: Buffer;
      user?: AuthUser;
    }
  }
}

export function signAccessToken(user: AuthUser): string {
  return jwt.sign({ id: user.id, role: user.role, phone: user.phone, ...(user.sessionId?{sessionId:user.sessionId}:{}), ...(user.sessionFamilyId?{sessionFamilyId:user.sessionFamilyId}:{}), ...(user.authVersion!==undefined?{authVersion:user.authVersion}:{}), ...(user.passwordChangeRequired?{passwordChangeRequired:true}:{}) }, accessKey, { expiresIn: env.jwtAccessTtlSeconds });
}

// Only explicitly enrolled customer/cleaner installations can have a refresh
// credential without a calendar deadline. Its hash and family are checked in DB.
function persistentRefresh(user: AuthUser): boolean {
  return ['customer','cleaner'].includes(user.role) && Boolean(user.sessionFamilyId && user.sessionId);
}

// A domain-separated proof can only revoke this family. It stays valid across
// rotations and old-row cleanup, but never grants access or refresh.
export function sessionRevocationProof(userId:string,familyId:string):string {
  return createHmac('sha256',refreshKey).update('domly-revoke-family-v1\0'+userId+'\0'+familyId).digest('hex');
}
export function validSessionRevocationProof(userId:string,familyId:string,proof:string):boolean {
  return /^[0-9a-f]{64}$/.test(proof)&&timingSafeEqual(Buffer.from(proof,'hex'),
    Buffer.from(sessionRevocationProof(userId,familyId),'hex'));
}

export function signRefreshToken(user: AuthUser, issuedAt?: number): string {
  const persistent = persistentRefresh(user);
  return jwt.sign({ id: user.id, role: user.role, phone: user.phone,
    ...(user.sessionId?{sessionId:user.sessionId}:{}),
    ...(persistent?{sessionFamilyId:user.sessionFamilyId}:{}),
    ...(user.authVersion!==undefined?{authVersion:user.authVersion}:{}),
    ...(user.passwordChangeRequired?{passwordChangeRequired:true}:{}),
    ...(issuedAt===undefined?{}:{iat:issuedAt}) }, refreshKey, {
    ...(persistent?{}:{expiresIn: env.jwtRefreshTtlSeconds}),
    jwtid: persistent && issuedAt!==undefined ? user.sessionId! : randomUUID(),
  });
}

const uuidPattern=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function verifyRefreshCredential(token: string, allowExpiredRecovery = false): { user: AuthUser; expired: boolean } {
  try {
    const decoded = jwt.verify(token, refreshKey, {algorithms:['HS256'],ignoreExpiration:allowExpiredRecovery}) as jwt.JwtPayload;
    const family = decoded.sessionFamilyId;
    if (typeof decoded.id !== 'string' || !decoded.id || typeof decoded.phone !== 'string'
        || !['customer', 'cleaner', 'admin', 'superadmin'].includes(decoded.role)
        || (family!==undefined && (typeof family!=='string'||!uuidPattern.test(family)||
            typeof decoded.sessionId!=='string'||!uuidPattern.test(decoded.sessionId)||
            !['customer','cleaner'].includes(decoded.role)))
        || (decoded.exp===undefined && (!family||typeof decoded.jti!=='string'||!decoded.jti))) {
      throw new Error('Invalid refresh identity');
    }
    return { user: { id: decoded.id, role: decoded.role, phone: decoded.phone,
      ...(decoded.sessionId?{sessionId:decoded.sessionId}:{}), ...(family?{sessionFamilyId:family}:{}),
      ...(decoded.authVersion!==undefined?{authVersion:decoded.authVersion}:{}),
      ...(decoded.passwordChangeRequired?{passwordChangeRequired:true}:{}) },
      expired: typeof decoded.exp==='number' && decoded.exp<=Math.floor(Date.now()/1000) };
  } catch (_) {
    throw new ApiError(401, 'unauthorized', 'Сессия истекла. Войдите заново.');
  }
}

export function verifyRefreshToken(token: string): AuthUser {
  return verifyRefreshCredential(token).user;
}

export function verifyAccessToken(token: string): AuthUser {
  return jwt.verify(token, accessKey) as AuthUser;
}

// Request-local reuse only: every new request reads live account state.
// Include the token and database so middleware cannot reuse another identity.
const requestIdentities = new WeakMap<Request, {db: Database; token: string; result: Promise<{user: AuthUser; account: any}>}>();
export async function requestIdentity(req: Request, db: Database, token: string) {
  const previous = requestIdentities.get(req);
  if (previous?.db === db && previous.token === token) return previous.result;
  const result = (async () => {
    const user = verifyAccessToken(token);
    const account = (await db.query(`SELECT id,full_name,role,status,deleted_at,auth_version,password_change_required,
      CASE WHEN $2::uuid IS NULL THEN TRUE ELSE EXISTS(
        SELECT 1 FROM refresh_sessions s WHERE s.user_id=app_users.id AND s.family_id=$2::uuid
          AND s.revoked_at IS NULL AND s.expires_at>NOW()
      ) END AS active_session FROM app_users WHERE id=$1`, [user.id,user.sessionFamilyId??null])).rows[0];
    return {user, account};
  })();
  const entry = {db, token, result};
  requestIdentities.set(req, entry);
  try { return await result; }
  catch (error) {
    if (requestIdentities.get(req) === entry) requestIdentities.delete(req);
    throw error;
  }
}

export function auth(requiredRoles: AuthUser['role'][] = [], options: { allowQueryToken?: boolean } = {}) {
  return async (req: Request, _res: Response, next: NextFunction) => {
    const raw = req.header('authorization') ?? '';
    const queryToken = options.allowQueryToken
      ? String(req.query.access_token ?? req.query.accessToken ?? '')
      : '';
    const token = raw.startsWith('Bearer ') ? raw.slice(7) : queryToken;
    if (!token) return next(new ApiError(401, 'unauthorized', 'Войдите в аккаунт заново.'));
    try {
      const identity = authDatabase ? await requestIdentity(req, authDatabase, token) : null;
      const user = identity?.user ?? verifyAccessToken(token);
      if(authDatabase){
       const account=identity!.account;
       if(!account||account.deleted_at||account.status==='blocked'||account.role!==user.role||Number(account.auth_version)!==Number(user.authVersion??0)||(user.sessionFamilyId&&account.active_session!==true))return next(new ApiError(401,'unauthorized','Сессия завершена. Войдите заново.'));
       if(account.password_change_required&&!['/auth/password/change','/auth/logout','/me'].includes(req.path))return next(new ApiError(403,'password_change_required','Сначала смените временный пароль.'));
      }
      if (requiredRoles.length > 0 && !requiredRoles.includes(user.role)) {
        return next(new ApiError(403, 'forbidden', 'Недостаточно прав для этого действия.'));
      }
      req.user = user;
      return next();
    } catch (error:any) {
      if(['JsonWebTokenError','TokenExpiredError','NotBeforeError'].includes(error?.name))return next(new ApiError(401, 'unauthorized', 'Сессия истекла. Войдите заново.'));
      return next(new ApiError(503,'authentication_unavailable','Проверка сессии временно недоступна. Повторите позже.'));
    }
  };
}
