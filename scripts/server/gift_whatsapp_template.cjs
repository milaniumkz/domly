const name='domly_gift_certificate';
const text='Вам подарили сертификат DomLY на {{1}} ₸. Откройте подарок: https://domly.kz/api/v1/gifts/open/{{2}}\nВойдите или зарегистрируйтесь по номеру, на который пришло это сообщение. Сертификатом можно оплатить уборку и дополнительные услуги.';
async function main(){
 const e=process.env;
 if(!e.MOON_AI_REST_API_KEY?.startsWith('mai_') || !e.MOON_AI_WABA_CHANNEL_ID) throw Error('MoonAI 1.1 WABA configuration missing');
 const url=`https://app.moonai.kz/api/v1/organizations/${e.MOON_AI_ORGANIZATION_ID}/agents/${e.MOON_AI_AGENT_ID}/channels/${e.MOON_AI_WABA_CHANNEL_ID}/whatsapp-templates`;
 async function request(method,body,suffix=''){
   const response=await fetch(url+suffix,{method,headers:{Authorization:`Bearer ${e.MOON_AI_REST_API_KEY}`,'Content-Type':'application/json'},
     ...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(30000)});
   const result=await response.json();
   if(!response.ok) {
     const message=String(result.detail??result.message??'').slice(0,350);
     throw Error('Template HTTP '+response.status+' '+message);
   }
   return result;
 }
 const list=await request('GET');
 let template=(list.templates??[]).find(row=>row.name===name&&row.language==='ru');
 if(template?.status==='PENDING') {
   await request('POST',undefined,'/refresh-statuses');
   template=(await request('GET')).templates?.find(row=>row.name===name&&row.language==='ru') ?? template;
 }
 if(!template) template=await request('POST',{name,language:'ru',category:'UTILITY',components:{body:{text,parameters:[
  {position:1,name:'amount',example_value:'15000'},
  {position:2,name:'certificate_id',example_value:'a5076803-de5e-4f67-9286-585d7d4a2cd0'},
 ]}}});
 console.log('GIFT_TEMPLATE='+JSON.stringify({name:template.name??name,status:template.status??'unknown',category:template.category??null,
  rejected:template.rejected_reason??null}));
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
