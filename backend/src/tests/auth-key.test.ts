import test from 'node:test';
import assert from 'node:assert/strict';
import jwt from 'jsonwebtoken';
import { env } from '../common/env';
import { signAccessToken, signRefreshToken, verifyAccessToken, verifyRefreshToken, requestIdentity, sessionRevocationProof, validSessionRevocationProof } from '../common/auth';
const user = {id:'00000000-0000-4000-8000-000000000001',phone:'+70000000000',role:'customer' as const};
test('prepared HMAC keys preserve existing tokens and reject invalid credentials', () => {
  assert.equal(verifyAccessToken(jwt.sign(user,env.jwtAccessSecret,{expiresIn:60})).id,user.id);
  assert.equal(verifyRefreshToken(jwt.sign(user,env.jwtRefreshSecret,{expiresIn:60})).id,user.id);
  assert.equal((jwt.verify(signAccessToken(user),env.jwtAccessSecret) as any).role,'customer');
  assert.equal((jwt.verify(signRefreshToken(user),env.jwtRefreshSecret) as any).role,'customer');
  for (const token of [jwt.sign(user,'different-secret',{expiresIn:60}),jwt.sign(user,env.jwtAccessSecret,{expiresIn:-1}),jwt.sign(user,env.jwtAccessSecret,{algorithm:'none'})]) assert.throws(()=>verifyAccessToken(token));
  assert.throws(()=>verifyRefreshToken(jwt.sign(user,env.jwtRefreshSecret,{expiresIn:-1})));
  assert.throws(()=>verifyRefreshToken(jwt.sign({...user,role:'invented'},env.jwtRefreshSecret)));
});

test('request identity reuse is isolated by request, token and database and retries failed reads', async () => {
  let calls=0,fail=false;
  const db:any={query:async(_sql:string,values:string[])=>{calls++;if(fail)throw Error('offline');return{rows:[{id:values[0],role:'customer'}]};}};
  const req:any={},token=signAccessToken(user);
  const results=await Promise.all([requestIdentity(req,db,token),requestIdentity(req,db,token)]);
  assert.equal(calls,1);assert.equal(results[0].account.id,user.id);
  const other={...user,id:'00000000-0000-4000-8000-000000000002'};
  assert.equal((await requestIdentity(req,db,signAccessToken(other))).account.id,other.id);
  assert.equal(calls,2);
  await requestIdentity({} as any,db,token);assert.equal(calls,3);
  await requestIdentity(req,{query:db.query} as any,token);assert.equal(calls,4);
  const retry:any={};fail=true;await assert.rejects(requestIdentity(retry,db,token));
  fail=false;await requestIdentity(retry,db,token);assert.equal(calls,6);
  await assert.rejects(requestIdentity(req,db,'invalid'));assert.equal(calls,6);
});

test('only mobile session-family refresh is non-expiring, access and admin remain bounded',()=>{
  const family='00000000-0000-4000-8000-000000000002';
  const mobile={...user,sessionId:family,sessionFamilyId:family};
  const longAgo=Math.floor(Date.now()/1000)-366*86400;
  const refresh=signRefreshToken(mobile,longAgo);
  const decoded=jwt.decode(refresh) as jwt.JwtPayload;
  assert.equal(decoded.exp,undefined);
  assert.equal(decoded.iat,longAgo);
  assert.equal(verifyRefreshToken(refresh).sessionFamilyId,family);
  assert.equal(signRefreshToken(mobile,longAgo),refresh,'exact recovery token');
  assert.ok((jwt.decode(signAccessToken(mobile)) as jwt.JwtPayload).exp);
  const admin={...mobile,role:'admin' as const};
  assert.ok((jwt.decode(signRefreshToken(admin)) as jwt.JwtPayload).exp);
  assert.throws(()=>verifyRefreshToken(jwt.sign(user,env.jwtRefreshSecret)));
});

test('the stable revoke-only family proof is domain-separated and bound to user and family',()=>{
  const family='00000000-0000-4000-8000-000000000002';
  const proof=sessionRevocationProof(user.id,family);
  assert.match(proof,/^[0-9a-f]{64}$/);
  assert.equal(validSessionRevocationProof(user.id,family,proof),true);
  assert.equal(validSessionRevocationProof(user.id,user.id,proof),false);
  assert.equal(validSessionRevocationProof(family,family,proof),false);
  assert.throws(()=>verifyRefreshToken(proof));
});
