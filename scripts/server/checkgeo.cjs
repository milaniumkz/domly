(async()=>{
const apikey=process.env.YANDEX_GEOCODER_API_KEY;
console.log('GEO_CONFIG',!!apikey?.trim(),!!process.env.YANDEX_GEOSUGGEST_API_KEY?.trim());
if(!apikey?.trim())return;
for(const results of ['100','10']){
const params=new URLSearchParams({apikey,geocode:'Райымбек батыр 54/1, Астана',format:'json',lang:'ru_RU',kind:'house',results});
const r=await fetch('https://geocode-maps.yandex.ru/1.x/?'+params,{signal:AbortSignal.timeout(7000)});
const j=await r.json().catch(()=>({}));
const rows=j.response?.GeoObjectCollection?.featureMember||[];
console.log('GEO_RESPONSE',results,r.status,rows.length,rows.some(x=>x.GeoObject?.metaDataProperty?.GeocoderMetaData?.Address?.Components?.some(c=>c.kind==='house'&&c.name==='54/1')),String(j.message||'').replaceAll(apikey,'***').replace(/[A-Za-z0-9-]{15,}/g,'***').slice(0,90));
}
})().catch(e=>console.log('GEO_FAILED',e.name,e.cause?.code))
