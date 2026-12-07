import {ApiError} from '../common/api';
export function validatePromotionBody(body:any,partial=false) {
  const bad=(message:string)=>{throw new ApiError(400,'invalid_request',message);};
  if(!partial || body.titleRu!==undefined) if(typeof body.titleRu!=='string'||!body.titleRu.trim())bad('Укажите название акции.');
  if(body.packageId && (typeof body.packageId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.packageId)))bad('Выберите пакет из списка.');
  if(body.rewardType!==undefined && !['fixed','percent','gift_cleanings'].includes(body.rewardType))bad('Выберите сумму бонуса, процент или подарочные уборки.');
  if(body.rewardValue!==undefined && (!Number.isFinite(Number(body.rewardValue))||Number(body.rewardValue)<0|| (body.rewardType==='percent' && Number(body.rewardValue)>100)))bad('Укажите корректную сумму или процент бонуса.');
  if(body.rewardType==='gift_cleanings'){
    const cleanings=Number(body.rewardValue),months=Number(body.presentation?.giftMonths??1);
    if(!body.packageId||!Number.isInteger(months)||months<1||months>12||
      (body.presentation?.giftMatchingMonthly!==true&&(!Number.isInteger(cleanings)||cleanings<months||cleanings>120))){
      bad('Выберите тариф, срок подарка от 1 до 12 месяцев и число уборок на весь подарочный срок.');
    }
  }
  for(const date of [body.startsAt,body.endsAt]){
    if(date!=null && (typeof date!=='string'||!/(?:Z|[+-]\d{2}:\d{2})$/.test(date)||!Number.isFinite(Date.parse(date))))bad('Укажите дату акции с часовым поясом.');
  }
  if(body.startsAt&&body.endsAt&&Date.parse(body.startsAt)>=Date.parse(body.endsAt))bad('Окончание акции должно быть позже начала.');
  if(body.maxBonusSpendPercent!=null && (!Number.isFinite(Number(body.maxBonusSpendPercent))||Number(body.maxBonusSpendPercent)<0||Number(body.maxBonusSpendPercent)>100))bad('Лимит списания должен быть от 0 до 100%.');
  if(body.presentation!=null && (typeof body.presentation!=='object'||Array.isArray(body.presentation)))bad('Некорректное оформление акции.');
}
