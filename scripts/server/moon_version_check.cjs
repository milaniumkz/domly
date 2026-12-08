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
