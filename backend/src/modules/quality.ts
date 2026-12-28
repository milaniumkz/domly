import {ApiError} from '../common/api';
import {isManuallyDispatchedCleaning} from './packageTerms';
import {defaultRequiredTasks} from './checklists';
import {Queryable} from '../domain/repositories/UnitOfWork';
export const qualityDefaults:Record<string,string>={
 warning:'Перед уходом клинера проверьте качество уборки. Если заметили недочёты, сообщите о них сразу, чтобы клинер мог всё исправить на месте.\n\nЕсли замечания появились позже, обратитесь в службу поддержки DOMLY.',
 standardScope:`Комнаты и гостиная:
Удаление пыли с доступных поверхностей.
Пылесос ковров, включая ковры на балконах.
Протирание зеркал.
Влажная уборка полов, включая балконы.
Кухня:
Протирание столешниц и обеденного стола.
Мытьё раковины, если она свободна от посуды и предметов.
Влажная очистка варочной поверхности.
Ванная и санузел:
Мытьё раковины, унитаза, биде, ванны и душевой зоны.
Протирание зеркал и доступных поверхностей.
Влажная уборка пола.
Мытьё стеклянных стенок душевой кабины относится к дополнительным услугам.
Дополнительно:
Сбор мусора из корзин и его вынос.`,
 scope:defaultRequiredTasks.join('\n'),
 exclusions:'Дополнительные услуги входят только при их выборе в заказе.',
 repeat:'Хотели бы вы пригласить этого клинера повторно?',
 recommend:'Порекомендовали бы вы этого клинера знакомым?',
 5:'Аккуратная в работе|Вежливая и доброжелательная|Опрятный внешний вид|Пришла вовремя|Профессионально выполнила уборку|Внимательна к мелочам|Бережно относится к имуществу|Качественно убрала труднодоступные места|Работала быстро и организованно|Полностью выполнила все пожелания',
 4:'Хорошее качество уборки|Вежливое общение|Аккуратное выполнение работы|Соблюдение договорённостей|В целом внимательна к деталям|Хорошо справилась с поставленной задачей|Бережно обращалась с вещами|Незначительные недочёты|Некоторые детали остались без внимания|Результатом в целом доволен(а)',
 3:'Уборка выполнена не полностью|Некоторые поверхности остались грязными|Пропущены отдельные зоны|Недостаточно внимания к деталям|Пришлось указывать на недочёты|Не везде соблюдена аккуратность|Работа выполнена дольше ожидаемого|Не все пожелания учтены|Качество уборки среднее|Ожидал(а) лучшего результата',
 2:'Низкое качество уборки|Многие зоны остались грязными|Не убраны труднодоступные места|Пропущены важные участки|Не соблюдались стандарты уборки|Пришлось самостоятельно исправлять недочёты|Не выполнена часть заказа|Недостаточно бережное отношение к вещам|Не соблюдалось время визита|Неудовлетворительное общение',
 1:'Уборка практически не выполнена|Работа выполнена крайне некачественно|Не соблюдались основные требования|Грубое или некорректное общение|Клинер не выполнила договорённости|Неуважительное отношение к имуществу|Самовольное изменение условий уборки|Серьёзные нарушения стандартов DOMLY|Отсутствие профессионального подхода|Полное несоответствие ожиданиям'
};
for(const k of ['1','2','3','4','5'])qualityDefaults[k]=qualityDefaults[k].replaceAll('|','\n');
export function validateQuality(v:any){
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.entries(v).some(([k,s])=>!Object.hasOwn(qualityDefaults,k)||typeof s!=='string'||!s.trim()||s.length>8000))
 throw new ApiError(400,'invalid_quality','Проверьте настройки качества.');
}
export function validateFeedback(v:any){
 if(!v||typeof v!=='object'||Array.isArray(v)||Object.entries(v).some(([k,s])=>
 k==='repeat'?!['yes','no','unsure'].includes(String(s))||typeof s!=='string':k==='recommend'?typeof s!=='boolean':
 !['quality','discipline','communication','skills'].includes(k)||![1,2,3,4,5].includes(s as number)))
 throw new ApiError(400,'invalid_feedback','Проверьте ответы.');
}
export async function qualityConfig(db:Queryable){
 return {...qualityDefaults,...(await db.query("SELECT value FROM app_settings WHERE key='qualityRules'")).rows[0]?.value};
}
export async function scopeFor(db:Queryable,user:string,b:any,order?:any){
 const rules=await qualityConfig(db);
 const subscription=order?.customer_package_id??b.subscriptionId;
 const pkg=order?.package_id??(subscription?(await db.query('SELECT package_id FROM customer_packages WHERE id=$1 AND customer_id=$2',[subscription,order?.customer_id??user])).rows[0]?.package_id:b.packageId);
 const product=pkg?(await db.query('SELECT name_ru,features FROM catalog_packages WHERE id=$1',[pkg])).rows[0]:null;
 const special=isManuallyDispatchedCleaning(product)||/генеральная уборка|после ремонта/i.test(product?.name_ru??'');
 const tasks=(await db.query('SELECT i.title_ru FROM checklist_templates t JOIN checklist_template_items i ON i.template_id=t.id WHERE t.active AND (t.package_id=$1 OR t.package_id IS NULL) ORDER BY i.sort_order,i.id',[pkg??null])).rows.map(i=>i.title_ru);
 const fromOrder=order&&b.kind!=='change';
 const extras=fromOrder?(await db.query("SELECT a.title_ru,coalesce(a.full_description_ru,a.description_ru) description_ru,oa.quantity FROM order_addons oa JOIN catalog_addons a ON a.id=oa.addon_id WHERE oa.order_id=$1 AND oa.payment_status='paid' ORDER BY oa.id",[order.id])).rows:[];
 if(!fromOrder && Array.isArray(b.addons)){
 const catalog=(await db.query('SELECT id,title_ru,coalesce(full_description_ru,description_ru) description_ru FROM catalog_addons')).rows;
 for(const x of b.addons.slice(0,100)){
 const a=catalog.find(i=>i.id===(x.addonId??x.id??x.serviceId??x.key))??catalog.find(i=>i.title_ru===(x.label??x.title??x.name));
 const quantity=Number(x.quantity??x.count??1);
 if(!Number.isFinite(quantity)||quantity<=0)throw new ApiError(400,'invalid_quantity','Проверьте количество услуг.');
 extras.push({title_ru:a?.title_ru??String(x.label??x.title??x.name??'Дополнительная услуга').slice(0,250),description_ru:a?.description_ru??null,quantity});
 }}
 const standard=!special&&!tasks.length&&rules.scope===qualityDefaults.scope;
 const description=standard?rules.standardScope:rules.scope;
 return {packageId:pkg??null,title:standard?'Стандартная влажная уборка':product?.name_ru??'',tasks:tasks.length?tasks:description.split('\n').map((t:string)=>t.trim()).filter(Boolean),extras,warning:rules.warning,exclusions:rules.exclusions};
}
export function checkTransition(role:string,kind:string,last:string,note:string){
 const allowed:Record<string,string[]>={
 completed:['accepted','absent','issue'],fixed:['accepted','issue','absent'],issue:['fixed']
 };
 if((kind==='fixed'?'cleaner':'customer')!==role||!allowed[last]?.includes(kind))
 throw new ApiError(409,'quality_changed','Статус изменился. Обновите заказ.');
 if(['issue','fixed'].includes(kind)&&!note.trim())throw new ApiError(400,'empty_note','Опишите ситуацию.');
}
