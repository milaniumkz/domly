import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter,once} from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import {join} from 'node:path';
import {OtpWhatsApp} from '../modules/otpWhatsApp';
import {WapiOtpService} from '../modules/integrations';

const tick=()=>new Promise(resolve=>setImmediate(resolve));
function setup(t:any){
  const dir=fs.mkdtempSync(join(os.tmpdir(),'otp-link-'));
  const events=new EventEmitter(), alerts:string[]=[], messages:any[]=[], paths:string[]=[];
  let fail=false;
  const create=()=>new OtpWhatsApp(dir,async key=>{alerts.push(key);},async path=>{
    paths.push(path);
    return {store:{saveCreds:async()=>{},close(){}},socket:{ev:events,
      user:{id:'77000000001:1@s.whatsapp.net'},end(){events.removeAllListeners();},
      requestPairingCode:async phone=>{assert.equal(phone,'77000000001');return 'ABCD1234';},
      sendMessage:async (...args)=>{messages.push(args);if(fail)throw new Error('uncertain');return {id:'ok'};},
    }} as any;
  });
  const link=create();link.start();
  t.after(()=>{link.stop();fs.rmSync(dir,{recursive:true,force:true});});
  return {link,create,alerts,messages,paths,fail:()=>fail=true,
    update:(u:any)=>events.emit('connection.update',u)};
}

test('link by phone, explicit cutover, persistent session, disconnect notice once',async t=>{
  const {link,create,alerts,messages,paths,update}=setup(t);
  assert.throws(()=>link.action('a','enable'));
  assert.throws(()=>link.action('a','code','bad'));
  link.action('a','code','+77000000001');await tick();
  update({qr:'test'});await tick();
  assert.equal(link.status('a').code,'ABCD1234');
  assert.equal(link.status('b').code,undefined);
  assert.throws(()=>link.action('b','qr'));
  update({connection:'open'});
  assert.equal(link.status('a').code,undefined);
  assert.equal(await link.send('+77000000002','123456'),false);
  link.action('a','enable');
  const service=new WapiOtpService();service.linked=link;
  await service.sendOtp('+77000000002','123456');
  assert.deepEqual(messages,[['77000000002@s.whatsapp.net',{text:'Ваш код входа в DomLY: 123456'}]]);
  link.stop();const next=create();next.start();await tick();
  assert.equal(paths[1],paths[0]);
  update({connection:'open'});
  assert.equal(next.status('a').enabled,true);
  update({connection:'close',lastDisconnect:{error:{output:{statusCode:401}}}});await tick();
  assert.equal(next.status('a').state,'lost');
  assert.equal(await next.send('+77000000002','123456'),false);
  next.stop();next.start();assert.equal(alerts.length,1);next.stop();
});
test('QR visible only to initiator, cancellation clears it',async t=>{
  const {link,update}=setup(t);
  link.action('a','qr');await tick();update({qr:'fixture'});
  for(let i=0;i<100&&!link.status('a').qr;i++)await new Promise(r=>setTimeout(r,10));
  assert.match(link.status('a').qr!,/^data:image\/png;base64,/);
  assert.equal(link.status('b').qr,undefined);
  link.action('a','cancel');assert.equal(link.status('a').qr,undefined);
});
test('uncertain send does not send a duplicate and transient disconnect reconnects',async t=>{
  const {link,update,alerts,messages,fail}=setup(t);
  link.action('a','qr');await tick();update({connection:'open'});link.action('a','enable');
  fail();await assert.rejects(()=>link.send('+77000000002','123456'),{code:'otp_delivery_error'});
  assert.equal(messages.length,1);
  assert.equal(link.status('a').state,'reconnecting');
  await new Promise(r=>setTimeout(r,1100));update({connection:'open'});
  assert.equal(link.status('a').state,'online');assert.equal(alerts.length,0);
  link.action('a','disable');assert.equal(await link.send('+77000000002','123456'),false);
});
test('Baileys SQLite store reopens with the same device identity', async t=>{
  const dir=fs.mkdtempSync(join(os.tmpdir(),'otp-db-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const wa=require('baileys');
  const open=()=>wa.useSqliteAuthState({dbPath:join(dir,'store.db'),driver:'node:sqlite'});
  const a=await open();const key=a.state.creds.noiseKey.public;
  await a.saveCreds();a.close();
  const b=await open();assert.deepEqual(b.state.creds.noiseKey.public,key);b.close();
});
