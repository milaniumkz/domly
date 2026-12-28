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
 recommend:'Порекомендовали бы вы DOMLY знакомым?',
 comfort:'Было ли комфортно работать у клиента?',
 returnVisit:'Хотели бы вы вернуться к этому клиенту?',
 5:'Отличное качество уборки\nАккуратная и внимательная\nВежливая и доброжелательная\nПунктуальная\nОпрятный внешний вид\nБережно относится к вещам\nВнимательна к мелочам',
 4:'Хорошее качество уборки\nВежливая в общении\nСтарательная и ответственная\nАккуратно выполняет работу\nСоблюдает договорённости\nЕсть небольшие недочёты\nНе все детали учтены',
 3:'Уборка выполнена не полностью\nПропущены отдельные зоны\nНедостаточно внимания к деталям\nНекоторые поверхности убраны некачественно\nНе все пожелания учтены\nПришлось указывать на недочёты\nОжидал(а) лучшего результата',
 2:'Низкое качество уборки\nМногие зоны остались грязными\nПропущены важные участки\nНе соблюдены стандарты уборки\nРабота выполнена не полностью\nНедостаточно аккуратное отношение к вещам\nНеудовлетворительное общение',
 1:'Уборка практически не выполнена\nКрайне низкое качество работы\nНе выполнены основные задачи\nНарушены договорённости\nГрубое или некорректное общение\nНебрежное отношение к имуществу\nСерьёзные нарушения стандартов DOMLY',
 client5:'Вежливый и доброжелательный\nУважительно относится к клинеру\nЧётко формулирует пожелания\nПредоставляет комфортные условия для работы\nСоблюдает договорённости\nСвоевременно подтверждает заказ\nБлагодарит за выполненную работу',
 client4:'В целом вежливый в общении\nПонятно объясняет задачи\nСоблюдает основные договорённости\nОперативно отвечает на сообщения\nКорректно относится к замечаниям\nНезначительные изменения в заказе\nВ целом комфортное взаимодействие',
 client3:'Не всегда чётко формулирует пожелания\nМеняет задачи во время уборки\nНе всегда оперативно отвечает\nЕсть дополнительные требования\nНеобходимо уточнять детали заказа\nНе всегда соблюдает время встречи\nВзаимодействие требует дополнительного внимания',
 client2:'Некорректно общается\nЧасто меняет условия заказа\nПредъявляет дополнительные требования без согласования\nНе соблюдает договорённости\nНеобоснованно критикует работу\nСоздаёт сложности при выполнении заказа\nНеуважительно относится к сотруднику',
 client1:'Грубое или оскорбительное общение\nУгрозы в адрес клинера\nНеуважительное отношение к сотруднику\nНарушение согласованных условий заказа\nТребование выполнить небезопасную работу\nНекорректное поведение во время визита\nКонфликтное поведение',
};
export async function requirePreviousReview(db:Queryable,user:string){
 const row=(await db.query(`SELECT o.numeric_id,o.status FROM service_orders o WHERE o.customer_id=$1 AND
 (o.status='in_progress' OR (o.status='completed' AND
 (o.cleaner_id IS NOT NULL OR EXISTS(SELECT 1 FROM order_team_members m WHERE m.order_id=o.id AND m.cleaner_id IS NOT NULL))
 AND EXISTS(SELECT 1 FROM quality_events q WHERE q.order_id=o.id AND q.kind='completed')
 AND NOT EXISTS(SELECT 1 FROM reviews r WHERE r.order_id=o.id AND r.author_role='customer')))
 LIMIT 1`,[user])).rows[0];
 if(row)throw new ApiError(409,'review_required','Сначала завершите и оцените уборку №'+row.numeric_id+'. Откройте раздел «Заказы».');
}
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
 inspection:['accepted','issue'],completed:['accepted','issue'],fixed:['accepted','issue'],issue:['fixed']
 };
 if((kind==='fixed'?'cleaner':'customer')!==role||!allowed[last]?.includes(kind))
 throw new ApiError(409,'quality_changed','Статус изменился. Обновите заказ.');
 if(['issue','fixed'].includes(kind)&&!note.trim())throw new ApiError(400,'empty_note','Опишите ситуацию.');
}
