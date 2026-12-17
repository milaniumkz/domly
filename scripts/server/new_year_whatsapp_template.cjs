const name='domly_new_year_3000';
const text=`🎁 DomLY дарит каждому пользователю 3 000 тенге в честь Нового года! 🎄

Новый год — время подарков, и мы хотим порадовать каждого из вас! Забирайте 3 000 тенге на услуги в приложении DomLY и пользуйтесь с удовольствием!

А это ещё не всё! Мы подготовили для вас дополнительные новогодние предложения:

1. Выгодный пакет: две уборки в месяц всего за 130 ₸/м² вместо обычных 180 ₸/м².

2. Подарочные сертификаты: теперь в приложении можно подарить сертификат на любую сумму от 1 до 1 000 000 ₸! Его можно использовать для оплаты уборок, пакетов и дополнительных услуг.

✨ Спасибо, что выбираете DomLY и доверяете нам заботу о чистоте вашего дома!

Встречайте Новый год с чистотой, комфортом и приятными подарками вместе с DomLY! ❤️`;

async function main(){
 const e=process.env;
 if(!e.MOON_AI_REST_API_KEY?.startsWith('mai_') || !e.MOON_AI_WABA_CHANNEL_ID) throw Error('MoonAI 1.1 WABA configuration missing');
 if(text.length>1024) throw Error('Template exceeds the WhatsApp body limit');
 const url=`https://app.moonai.kz/api/v1/organizations/${e.MOON_AI_ORGANIZATION_ID}/agents/${e.MOON_AI_AGENT_ID}/channels/${e.MOON_AI_WABA_CHANNEL_ID}/whatsapp-templates`;
 async function request(method,body){
   const response=await fetch(url,{method,headers:{Authorization:`Bearer ${e.MOON_AI_REST_API_KEY}`,...(body?{'Content-Type':'application/json'}:{})},
     ...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(30000)});
   const result=await response.json().catch(()=>({}));
   if(!response.ok) throw Error('Template HTTP '+response.status+' '+String(result.detail??result.message??'').slice(0,250));
   return result;
 }
 const list=await request('GET');
 let template=(list.templates??[]).find(row=>row.name===name&&row.language==='ru');
 if(template && template.components?.body?.text!==text) throw Error('Existing template has a different body');
 if(!template) template=await request('POST',{name,language:'ru',category:'MARKETING',components:{body:{text}}});
 const saved=template.name===name?template:(await request('GET')).templates?.find(row=>row.name===name&&row.language==='ru');
 if(!saved) throw Error('Template creation could not be verified');
 console.log('NEW_YEAR_TEMPLATE='+JSON.stringify({name:saved.name,status:saved.status,category:saved.category}));
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
