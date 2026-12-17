import {env} from '../common/env';
import {ApiError} from '../common/api';

export const signupWelcomeText = 'Здравствуйте! 👋 Я Анара из поддержки DomLY. Вижу, вы только что установили приложение. Разобрались, как оно работает, или подсказать, какой вариант уборки лучше выбрать под вашу квартиру, чтобы сэкономить?';
export const signupWelcomeTemplate = 'domly_welcome_anara_formal_20261126';
export const giftCertificateTemplate = 'domly_gift_certificate';
const giftCertificateText = 'Вам подарили сертификат DomLY на {{1}} ₸. Откройте подарок: https://domly.kz/api/v1/gifts/open/{{2}}\nВойдите или зарегистрируйтесь по номеру, на который пришло это сообщение. Сертификатом можно оплатить уборку и дополнительные услуги.';


const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const moonV11Rest = () => env.moonAiRestApiKey.startsWith('mai_');
const moonChannelIdValid = (id:string) => moonV11Rest() ? uuid.test(id) : /^\d+$/.test(id);

export function moonMessengerReady(): boolean {
  const org=env.moonAiOrganizationId;
  return Boolean(env.moonAiEnabled && env.moonAiRestApiKey && moonChannelIdValid(env.moonAiAgentId) &&
    (moonV11Rest() ? uuid.test(org) || /^\d+-\d+$/.test(org) : /^\d+$/.test(org)));
}
export function messengerPhone(value: unknown): string {
  let phone=String(value ?? '').replace(/\D/g,'');
  if(phone.length===11 && phone.startsWith('8'))phone='7'+phone.slice(1);
  return /^7\d{10}$/.test(phone)?phone:'';
}
export class MoonMessengerError extends ApiError {
  constructor(public readonly failureCode:string,public readonly retryable=false) {super(503,failureCode,'Не удалось отправить сообщение в WhatsApp.');}
}

// Native messenger conversations never share the application's API-channel thread.
export async function sendMessengerFollowup(input:{id:string;kind:string;text:string;phone:string;gift?:{id:string;amount:number}},send:typeof fetch=fetch) {
  if(!moonMessengerReady())throw new MoonMessengerError('whatsapp_not_configured',true);
  const phone=messengerPhone(input.phone);
  if(!phone)throw new MoonMessengerError('whatsapp_phone_unavailable');
  const modern=moonV11Rest();
  const isGift=input.kind==='gift_certificate';
  const gift=input.gift;
  if(isGift && (!gift || !uuid.test(gift.id) || !Number.isInteger(gift.amount) || gift.amount<=0))
    throw new MoonMessengerError('whatsapp_gift_invalid');
  const host=modern?'https://app.moonai.kz':'https://core.mooonai.com';
  const base=`${host}/api/v1/organizations/${env.moonAiOrganizationId}/agents/${env.moonAiAgentId}`;
  async function request(path:string,method='GET',body?:unknown) {
    let response:Response;
    try {response=await send(base+path,{method,headers:{Authorization:`Bearer ${env.moonAiRestApiKey}`,...(body===undefined?{}:{'Content-Type':'application/json'})},
      ...(body===undefined?{}:{body:JSON.stringify(body)}),
      // Background messenger calls have a separate deadline from login codes.
      redirect:'error',signal:AbortSignal.timeout(45000)});}
    catch(error){if(method==='GET')throw new MoonMessengerError('whatsapp_lookup_unavailable',true);throw error;}
    const value:any=await response.json().catch(()=>null);
    if(!response.ok)throw new MoonMessengerError(`whatsapp_http_${response.status}`,method==='GET');
    if(value===null)throw new MoonMessengerError('whatsapp_response_unknown',method==='GET');
    return value;
  }
  const found=await request('/threads?'+new URLSearchParams({phone_number:phone,messengers:'whatsapp_business',limit:'100'}));
  if(!Array.isArray(found?.results))throw new MoonMessengerError('whatsapp_lookup_invalid',true);
  const threads=found.results.filter((thread:any)=>thread.channel_type==='whatsapp_business'
    && messengerPhone(thread.metadata?.phone ?? thread.metadata?.phone_number)===phone);
  threads.sort((a:any,b:any)=>Date.parse(b.last_message?.at ?? b.modified ?? b.created ?? 0)-Date.parse(a.last_message?.at ?? a.modified ?? a.created ?? 0));
  // Respect a manager's pause, including a customer's request not to be contacted.
  const thread=modern && threads[0]?.id ? await request(`/threads/${encodeURIComponent(threads[0].id)}`) : threads[0];
  if(thread && thread.status!=='active')throw new MoonMessengerError('whatsapp_conversation_paused');
  const reference=`domly:${input.kind}:${input.id}`;
  const intro=isGift && gift ? giftCertificateText.replace('{{1}}',String(gift.amount)).replace('{{2}}',gift.id) : ['address_reverification','package_renewal'].includes(input.kind) ? input.text : input.kind==='area_verification'
    ? 'Перед уборкой нужно подтвердить площадь квартиры. Пришлите в этот WhatsApp-чат чёткий технический план с адресом и общей площадью квартиры. Либо откройте мобильное приложение DomLY → Профиль → Подтвердить площадь → Фото технического плана, прикрепите чёткий снимок и нажмите «Подтвердить площадь». Если не хотите отправлять документ, напишите — согласуем дату и время проверки отделом качества до уборки.'
    : input.kind==='inactive_signup'
    ? signupWelcomeText
    : 'Вы начали оформление уборки в DomLY, но оплата пока не завершена. Можем помочь с оформлением или оплатой.';
  if(thread && Date.parse(thread.free_form_window_expires_at ?? '')>Date.now()+30000) {
    const result=await request(`/threads/${encodeURIComponent(thread.id)}/messages`,'POST',{
      data:{text:isGift ? intro : input.kind==='inactive_signup'?signupWelcomeText:`Здравствуйте! ${intro} Напишите нам, если нужна помощь.`},message_type:'text',from_type:'manager',
    });
    if(!result?.id)throw new MoonMessengerError('whatsapp_response_unknown');
    // MooonAI pauses AI after a manager message; resume the previously active bot.
    await request(`/threads/${encodeURIComponent(thread.id)}/status`,'PATCH',{status:'active'});
    return {threadId:String(thread.id),delivery:'message',messageId:String(result.id),channel:thread.channel_type,reference};
  }
  const isSignup=input.kind==='inactive_signup';
  const configuredTemplate=env.moonAiWabaTemplateId;
  if((!isSignup && !isGift && !(modern ? /^[a-z0-9_-]+$/i.test(configuredTemplate) : /^\d+$/.test(configuredTemplate)))||!moonChannelIdValid(env.moonAiWabaChannelId))
    throw new MoonMessengerError('whatsapp_template_not_configured',true);
  const templates=await request(`/channels/${env.moonAiWabaChannelId}/whatsapp-templates?status=APPROVED`);
  const template=(templates?.templates ?? []).find((item:any)=>
    (isGift ? item.name===giftCertificateTemplate && item.language==='ru' : isSignup?item.name===signupWelcomeTemplate:String(item.id)===configuredTemplate || (modern && item.name===configuredTemplate)) && item.status==='APPROVED');
  if(!template)throw new MoonMessengerError('whatsapp_template_not_approved',true);
  const templateId=modern ? String(template.id) : Number(template.id);
  const variables=isGift && gift ? {'1':String(gift.amount),'2':gift.id} : isSignup?{}:{'1':intro};
  if(thread) {
    const result=await request(`/threads/${encodeURIComponent(thread.id)}/whatsapp-template`,'POST',{template_id:templateId,variables});
    if(!result?.thread_id)throw new MoonMessengerError('whatsapp_response_unknown');
    await request(`/threads/${encodeURIComponent(result.thread_id)}/status`,'PATCH',{status:'active'});
    return {threadId:String(result.thread_id),delivery:'template',channel:'whatsapp_business'};
  }
  const result=await request(`/channels/${env.moonAiWabaChannelId}/whatsapp-chat/initiate`,'POST',{
    phone:'+'+phone,template_id:templateId,variables,wait_for_delivery:false,
  });
  if(!result?.thread_id || !['enqueued','delivered'].includes(result.delivery_status))
    throw new MoonMessengerError('whatsapp_delivery_'+String(result?.delivery_status ?? 'unknown').replace(/[^a-z_]/g,''));
  await request(`/threads/${encodeURIComponent(result.thread_id)}/status`,'PATCH',{status:'active'});
  return {threadId:String(result.thread_id),delivery:result.delivery_status,channel:'whatsapp_business'};
}
