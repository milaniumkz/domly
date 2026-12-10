const {Pool}=require('pg');
const pool=new Pool({connectionString:process.env.DATABASE_URL,max:1});
const env=process.env;
(async()=>{
 const rows=(await pool.query(`SELECT p.id,p.numeric_id,o.provider_thread_id
   FROM payments p JOIN moon_ai_outbox o ON o.payment_id=p.id
   WHERE p.numeric_id IN (207,208) AND p.amount=64125 AND o.kind='invoice' AND o.state='sent' ORDER BY p.numeric_id`)).rows;
 const base=`https://core.mooonai.com/api/v1/organizations/${env.MOON_AI_ORGANIZATION_ID}/agents/${env.MOON_AI_AGENT_ID}`;
 const get=path=>fetch(base+path,{headers:{Authorization:`Bearer ${env.MOON_AI_REST_API_KEY}`},redirect:'error',signal:AbortSignal.timeout(16000)});
 for(const row of rows){
   const lookup=await get('/threads?'+new URLSearchParams({message_text:row.id,limit:'5'})).catch(()=>null);
   if(!lookup){console.log(JSON.stringify({payment:row.numeric_id,history:'lookup_unavailable'}));continue;}
   const data=lookup.ok?await lookup.json():{};
   const matching=(data.results??[]).find(t=>t.id===row.provider_thread_id)??(data.results?.length===1?data.results[0]:null);
   if(!matching){console.log(JSON.stringify({payment:row.numeric_id,lookupHttp:lookup.status,history:'unavailable'}));continue;}
   const history=await get('/threads/'+encodeURIComponent(matching.id)+'/messages');
   const messages=history.ok?(await history.json()).results??[]:[];
   const replies=messages.filter(m=>m.from_type==='agent');
   const recognized=[
     ['recipient_unavailable', /не зарегистрирован|не найден.*пользовател|номер.*не найден/i],
     ['phone_invalid', /неверн.*номер|некорректн.*номер/i],
     ['recipient_declined', /отклон[её]н клиентом|клиент отклонил/i],
     ['provider_unavailable', /сервис недоступен|техническ.*ошибк|ошибка.*кас[pп]и/i],
   ];
   const reasons=[...new Set(replies.flatMap(m=>recognized.filter(([,pattern])=>pattern.test(m.data?.text??'')).map(([code])=>code)))];
   console.log(JSON.stringify({payment:row.numeric_id,historyHttp:history.status,agentReplies:replies.length,reasons}));
 }
})().catch(e=>{console.error(e.code||e.name);process.exitCode=1;}).finally(()=>pool.end());
