const e=process.env, db=new (require('pg').Pool)({connectionString:e.DATABASE_URL});
(async()=>{
const rows=(await db.query(`select d.provider_thread_id tid,d.status,d.failure_code,d.attempt_count,d.updated_at,a.id is not null awarded, encode(sha256(convert_to(u.phone,'UTF8')),'hex')=$1 mine,u.role from app_users u left join gift_certificate_campaign_awards a on a.user_id=u.id and a.campaign_key='new_year_3000_2027' left join gift_certificate_campaign_deliveries d on d.user_id=u.id and d.campaign_key='new_year_3000_2027' where d.user_id is not null or encode(sha256(convert_to(u.phone,'UTF8')),'hex')=$1 order by mine desc`,[e.CHECK_HASH])).rows;
const counts={}, ids=new Set();
for(const {tid,...row} of rows){
if(row.mine) console.log('ACCOUNT',JSON.stringify(row));
let state='missing_thread';
if(tid)try{
ids.add(tid);
const res=await fetch('https://app.moonai.kz/api/v1/organizations/'+e.MOON_AI_ORGANIZATION_ID+'/agents/'+e.MOON_AI_AGENT_ID+'/threads/'+encodeURIComponent(tid)+'/messages',{headers:{Authorization:'Bearer '+e.MOON_AI_REST_API_KEY},signal:AbortSignal.timeout(10000)});
if(res.status===429){console.log('RATE_LIMIT');break}
const ms=(await res.json()).results||[];
const m=ms.find(x=>/domly_new_year_3000_stores|DomLY дарит каждому/i.test(JSON.stringify(x.data)) && Math.abs(Date.parse(x.at)-Number(row.updated_at))<600000);
state=res.ok?m?'matched':'no_match':'http_'+res.status;
if(m){
const data=m.data||{};
const status=data.delivery_status||data.status||data.delivery?.status;
if(/^(failed|sent|delivered|read|enqueued|pending|error)$/.test(status))state=status;
const code=data.error?.code||data.error_code;
if(/^\d{3,6}$/.test(code))state+='_'+code;
if(row.mine||!Object.keys(counts).length)console.log('FIELDS',Object.keys(data).filter(k=>/^[a-z_]{1,40}$/.test(k)),m.at);
}
await new Promise(r=>setTimeout(r,150));
}catch{state='lookup_error'}
if(row.mine)console.log('ACCOUNT_RESULT',state);
counts[state]=(counts[state]||0)+1;
}
console.log('SUMMARY',JSON.stringify(counts),ids.size)
})().catch(()=>{console.log('lookup_failed');process.exitCode=1}).finally(()=>db.end())
