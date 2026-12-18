async function main(){
 const e=process.env;
 if(!e.MOON_AI_REST_API_KEY?.startsWith('mai_') || !e.MOON_AI_WABA_CHANNEL_ID) throw Error('MoonAI 1.1 WABA configuration missing');
 const url=`https://app.moonai.kz/api/v1/organizations/${e.MOON_AI_ORGANIZATION_ID}/agents/${e.MOON_AI_AGENT_ID}/channels/${e.MOON_AI_WABA_CHANNEL_ID}/whatsapp-templates`;
 async function request(method,suffix=''){
  const response=await fetch(url+suffix,{method,headers:{Authorization:`Bearer ${e.MOON_AI_REST_API_KEY}`},redirect:'error',signal:AbortSignal.timeout(30000)});
  const result=await response.json().catch(()=>({}));
  if(!response.ok) throw Error('Template status HTTP '+response.status);
  return result;
 }
 await request('POST','/refresh-statuses');
 const data=await request('GET');
 const names=['domly_new_year_3000','domly_new_year_3000_stores'];
 const statuses=names.map(name=>{
  const template=(data.templates??[]).find(row=>row.name===name);
  return {name,status:template?.status??'NOT_FOUND',rejected_reason:template?.rejected_reason??null};
 });
 console.log('NEW_YEAR_TEMPLATE='+JSON.stringify(statuses.find(item=>item.name==='domly_new_year_3000_stores')));
 console.log('NEW_YEAR_TEMPLATES='+JSON.stringify(statuses));
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
