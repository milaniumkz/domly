const e=process.env;
const channel=e.MOON_AI_CHANNEL_URL;
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
console.log(JSON.stringify({
 enabled:e.MOON_AI_ENABLED==='true',
 channel: channel==='https://app.moonai.kz/api/v1/channels/api/messages'?'1.1'
   :channel?.startsWith('https://core.mooonai.com/')?'1.0':channel?'other':'absent',
 channelKeyConfigured:Boolean(e.MOON_AI_CHANNEL_API_KEY),
 restTokenFormat:e.MOON_AI_REST_API_KEY?.startsWith('mai_')?'1.1':e.MOON_AI_REST_API_KEY?'legacy':'absent',
 agentUuid:uuid.test(e.MOON_AI_AGENT_ID ?? ''),
 whatsappChannelUuid:uuid.test(e.MOON_AI_WABA_CHANNEL_ID ?? ''),
 paymentTokenConfigured:Boolean(e.MOON_AI_WEBHOOK_TOKEN),
}));

async function verifyWebhook() {
 const {createHmac}=require('node:crypto');
 const url='http://127.0.0.1:'+(e.PORT||8080)+'/api/v1/integrations/moon-ai/messages';
 const body='{ "event_type": "test" }';
 const signed='sha256='+createHmac('sha256',e.MOON_AI_CHANNEL_API_KEY).update(body).digest('hex');
 const probe=(value,headers)=>fetch(url,{method:'POST',body:value,
   headers:{'Content-Type':'application/json',...headers},signal:AbortSignal.timeout(8000)});
 const [valid,tampered,legacy]=await Promise.all([
   probe(body,{'X-MoonAI-Signature':signed}),
   probe('{ "event_type": "test", "tampered": true }',{'X-MoonAI-Signature':signed}),
   probe(body,{'X-MoonAI-Token':e.MOON_AI_WEBHOOK_TOKEN}),
 ]);
 console.log(JSON.stringify({signed:valid.status,tampered:tampered.status,legacyTest:legacy.status}));
 if(valid.status!==200 || tampered.status!==401 || legacy.status!==200)process.exitCode=1;
}
verifyWebhook().catch(error=>{console.error(error.code||error.name);process.exitCode=1});
