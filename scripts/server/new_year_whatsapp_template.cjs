const name='domly_new_year_3000_stores';
const buttons=[
 {type:'URL',text:'Google Play',url:'https://play.google.com/store/apps/details?id=com.domly.customer'},
 {type:'URL',text:'App Store',url:'https://apps.apple.com/kz/app/domly-kz/id6789061543'},
];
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
 async function request(method,body,suffix=""){
   const response=await fetch(url+suffix,{method,headers:{Authorization:`Bearer ${e.MOON_AI_REST_API_KEY}`,...(body?{'Content-Type':'application/json'}:{})},
     ...(body?{body:JSON.stringify(body)}:{}),redirect:'error',signal:AbortSignal.timeout(30000)});
   const result=await response.json().catch(()=>({}));
   if(!response.ok) throw Error('Template HTTP '+response.status+' '+String(result.detail??result.message??'').slice(0,250));
   return result;
 }
 const findTemplate=async()=> (await request('GET')).templates?.find(row=>row.name===name&&row.language==='ru');
 let saved=await findTemplate();
 if(!saved) {
   await request('POST',{name,language:'ru',category:'MARKETING',components:{body:{text},buttons}});
   saved=await findTemplate();
   if(!saved) throw Error('New template could not be verified');
 }
 if(saved.status==='PENDING') {
   await request('POST',{},'/refresh-statuses');
   saved=await findTemplate();
   if(!saved) throw Error('Template was not found after the refresh');
 }
 console.log('NEW_YEAR_TEMPLATE='+JSON.stringify({name:saved.name,status:saved.status,category:saved.category,rejected:saved.rejected_reason??null}));
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});
