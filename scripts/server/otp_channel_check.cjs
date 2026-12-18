const channel='cdc43649-3ea7-4ed5-82e1-482c7e807873';
async function main(){
 const e=process.env;
 const out={otpProvider:e.OTP_PROVIDER??'wapi',wapiConfigured:Boolean(e.WAPI_TOKEN&&e.WAPI_PROFILE_ID),wapiUsesRequestedChannel:e.WAPI_PROFILE_ID===channel,moonWabaUsesRequestedChannel:e.MOON_AI_WABA_CHANNEL_ID===channel};
 if(e.WAPI_TOKEN && e.WAPI_PROFILE_ID){
  const wapi=new URL(e.WAPI_BASE_URL||'https://wappi.pro/api');
  if(wapi.protocol==='https:'&&!wapi.username&&!wapi.password){
   async function check(id){
    const endpoint=new URL(wapi.href.replace(/\/$/,'')+'/sync/get/status');
    endpoint.searchParams.set('profile_id',id);
    try{
     const r=await fetch(endpoint,{headers:{Authorization:e.WAPI_TOKEN},redirect:'error',signal:AbortSignal.timeout(9000)});
     const raw=await r.text();
     let d; try{d=JSON.parse(raw);}catch{}
     return {http:r.status,authorized:d?.authorized??null,appStatus:d?.app_status??null,paymentExpiredAt:d?.payment_expired_at??null,reason:!r.ok?String(d?.error??d?.message??raw.replace(/<[^>]*>/g,' ').replace(/\s+/g,' ')).replaceAll(e.WAPI_TOKEN,'[credential]').replace(/https?:\/\/\S+|[a-zA-Z0-9_-]{18,}|\d{4,}/g,'[redacted]').slice(0,180):null};
    }catch(error){return {networkError:error.name};}
   }
   [out.wappiReplacement,out.wappiExisting]=await Promise.all([check(channel),check(e.WAPI_PROFILE_ID)]);

  }
 }
 if(e.OTP_PROVIDER==='greenapi'&&e.GREEN_API_TOKEN){
   async function greenState(id){
     const r=await fetch(`https://7700.api.greenapi.com/waInstance${id}/getStateInstance/${e.GREEN_API_TOKEN}`,{redirect:'error',signal:AbortSignal.timeout(8000)}).catch(()=>null);
     const raw=r?await r.text():'';
     let state; try{state=JSON.parse(raw).stateInstance;}catch{}
     return {http:r?.status??null,state:state??null,deleted:raw.includes('Instance is deleted')};
   }
   out.greenExisting=await greenState(e.GREEN_API_INSTANCE_ID);
   out.greenRequested=await greenState(channel);
 }
 if(e.MOON_AI_REST_API_KEY?.startsWith('mai_')){
  const base=`https://app.moonai.kz/api/v1/organizations/${e.MOON_AI_ORGANIZATION_ID}/agents/${e.MOON_AI_AGENT_ID}`;
  const get=async path=>{
   const r=await fetch(base+path,{headers:{Authorization:`Bearer ${e.MOON_AI_REST_API_KEY}`},redirect:'error',signal:AbortSignal.timeout(12000)});
   const body=await r.json().catch(()=>null);
   return {http:r.status,data:r.ok?body:null,reason:!r.ok?JSON.stringify(body?.errors??body?.detail??body?.message??body?.error??'').slice(0,240):null};
  };
  const channels=await get('/channels');
  const list=Array.isArray(channels.data)?channels.data:channels.data?.channels??channels.data?.results??[];
  const match=list.find(c=>String(c.id)===channel);
  out.channelLookupHttp=channels.http;
  out.channelFound=!!match;
  if(match)out.channel={type:match.channel_type??match.type??match.messenger??null,status:match.status??null};
  const detail=await get('/channels/'+channel);
  out.detailHttp=detail.http;
  out.wapiHost=new URL(e.WAPI_BASE_URL||'https://wappi.pro/api').hostname;
  const templates=await get('/channels/'+channel+'/whatsapp-templates');
  const control=e.MOON_AI_WABA_CHANNEL_ID ? await get('/channels/'+e.MOON_AI_WABA_CHANNEL_ID+'/whatsapp-templates') : null;
  out.templateLookupHttp=templates.http;
  out.templateLookupReason=templates.reason;
  out.configuredTemplateLookupHttp=control?.http??null;
  out.configuredAuthenticationTemplates=(control?.data?.templates??[]).filter(t=>t.category==='AUTHENTICATION').map(t=>({name:t.name,status:t.status,language:t.language}));
  out.authenticationTemplates=(templates.data?.templates??[]).filter(t=>t.category==='AUTHENTICATION').map(t=>({name:t.name,status:t.status,language:t.language}));
 }
 console.log('OTP_CHANNEL='+JSON.stringify(out));
}
main().catch(e=>{console.error(e.code??e.name);process.exitCode=1;});
