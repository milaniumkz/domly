const {Database}=require('/app/dist/infrastructure/db/Database.js');
async function main(){
 const e=process.env, db=new Database(e.DATABASE_URL);
 try {
  const {rows}=await db.query(`SELECT COUNT(*)::int AS issued,
     COUNT(*) FILTER(WHERE consumed_at IS NOT NULL)::int AS used
     FROM auth_otp_codes WHERE created_at>=NOW()-INTERVAL '20 minutes'`);
  const provider=e.OTP_PROVIDER||'wapi';
  const result={provider,recent:rows[0]};
  if(provider==='greenapi'){
   const base='https://7700.api.greenapi.com/waInstance'+e.GREEN_API_INSTANCE_ID;
   const request=async (method,host=base)=>{
    const r=await fetch(host+'/'+method+'/'+e.GREEN_API_TOKEN,{signal:AbortSignal.timeout(8000)});
    const body=await r.text();
    const reason=[
      ['not_authorized',/not.authori[sz]ed|unauthori[sz]ed|не авториз/i],
      ['blocked_or_banned',/blocked|banned|заблок/i],
      ['rate_limited',/limit|too many/i],
      ['quota_or_plan',/tariff|subscription|payment|тариф|оплат/i],
      ['instance_unavailable',/not found|does not exist|wrong instance|instance id|instanceId|personal host|incorrect host/i],
      ['maintenance',/maintenance|starting|initializ|sleep|offline/i],
      ['bad_credentials',/invalid.*token|token.*invalid|incorrect.*token/i],
    ].find(([,rule])=>rule.test(body))?.[0];
    let summary=null;
    if(!r.ok){
      let parsed={}; try{parsed=JSON.parse(body||'{}');}catch{}
      summary=String(parsed.message??parsed.error??parsed.errorMessage??body.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim())
        .replaceAll(e.GREEN_API_TOKEN,'[credential]').replace(/https?:\/\/\S+|[a-zA-Z0-9_-]{18,}|\d{4,}/g,'[redacted]').slice(0,180);
    }
    return {http:r.status,data:r.ok?JSON.parse(body):null,reason:reason??null,summary};
   };
   const state=await request('getStateInstance');
   result.http=state.http;
   result.state=state.data?.stateInstance??null;
   result.reason=state.reason;
   result.summary=state.summary;
   result.fallbackEnabled=e.OTP_FAILURE_FALLBACK==='true'||Date.parse(e.OTP_FAILURE_FALLBACK_UNTIL||'')>Date.now();
   if(!state.data){
    const alt=await request('getSettings');
    result.settings={http:alt.http,reason:alt.reason,summary:alt.summary};
    const legacy=await request('getStateInstance','https://api.green-api.com/waInstance'+e.GREEN_API_INSTANCE_ID);
    result.global={http:legacy.http,state:legacy.data?.stateInstance??null,summary:legacy.summary};
    const prefix=String(e.GREEN_API_INSTANCE_ID).slice(0,4);
    if(/^\d{4}$/.test(prefix)&&prefix!=='7700'){
      const regional=await request('getStateInstance','https://'+prefix+'.api.greenapi.com/waInstance'+e.GREEN_API_INSTANCE_ID);
      result.regional={http:regional.http,state:regional.data?.stateInstance??null,summary:regional.summary};
    }
   }
  }
  console.log('OTP_HEALTH='+JSON.stringify(result));
 }finally{await db.close();}
}
main().catch(e=>{console.error(e.code??e.name);process.exitCode=1;});
