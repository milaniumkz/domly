import {validateFeedback} from './quality';
import {ApiError} from '../common/api';
import {Database} from '../infrastructure/db/Database';
import {first} from '../common/sql';

export async function saveOrderReview(db:Database,actor:{id:string;role:string},input:any) {
  if(actor.role==='cleaner'){
    const answers=input.feedback??{};
    if(typeof answers!=='object'||Array.isArray(answers)||Object.entries(answers).some(([k,v])=>
      !['comfort','returnVisit'].includes(k)||!['yes','no',k==='comfort'?'partial':'conditional'].includes(v as string)))
      throw new ApiError(400,'invalid_feedback','Проверьте ответы.');
    if(Number(input.rating)<=2 && (typeof input.comment!=='string'||!input.comment.trim()))
      throw new ApiError(400,'comment_required','При оценке 1–2 звезды опишите ситуацию.');
  }else if(input.feedback!=null)validateFeedback(input.feedback);
  input={...input,photoUrl:null,comment:typeof input.comment==='string'?input.comment.trim().slice(0,2000):null};
  const rating=Number(input.rating);
  if(!Number.isInteger(rating)||rating<1||rating>5)throw new ApiError(400,'invalid_rating','Выберите оценку от 1 до 5.');
  if(!input.orderId)throw new ApiError(400,'order_required','Выберите заказ для оценки.');
  return db.transaction(async tx=>{
    const order=first<any>((await tx.query('SELECT * FROM service_orders WHERE id=$1 FOR UPDATE',[input.orderId])).rows);
    if(!order)throw new ApiError(404,'not_found','Заказ не найден.');
    const cleaner=actor.role==='cleaner';
    const crew=(await tx.query<any>("SELECT cleaner_id,status FROM order_team_members WHERE order_id=$1 AND cleaner_id IS NOT NULL",[order.id])).rows;
    const own=crew.find(m=>m.cleaner_id===actor.id);
    if(!['customer','cleaner'].includes(actor.role) || (cleaner ? crew.length ? !own : order.cleaner_id!==actor.id : order.customer_id!==actor.id))throw new ApiError(403,'forbidden','Оценить можно только участника своего заказа.');
    if(order.status!=='completed')throw new ApiError(409,'order_not_completed','Оценить можно после завершения уборки.');
    const participants=cleaner?[actor.id]:crew.length?crew.map(m=>m.cleaner_id):[order.cleaner_id].filter(Boolean);
    if(!participants.length)throw new ApiError(409,'cleaner_required','У заказа не назначена уборщица.');
    const positive=Array.isArray(input.positiveTraits)?input.positiveTraits.map(String).filter(Boolean):[];
    const negative=Array.isArray(input.negativeTraits)?input.negativeTraits.map(String).filter(Boolean):[];
    if(cleaner){
      await tx.query("INSERT INTO quality_events(order_id,actor_id,kind,details) VALUES($1,$2,'client_rating',$3)",[order.id,actor.id,JSON.stringify({rating,feedback:input.feedback??{},positive,negative,comment:input.comment})]);
    }
    if(!cleaner && input.feedback!=null){
      const last=(await tx.query("SELECT kind FROM quality_events WHERE order_id=$1 AND kind IN ('completed','accepted','absent','issue','fixed') ORDER BY id DESC LIMIT 1",[order.id])).rows[0];
      if(last&&!['accepted','absent'].includes(last.kind))throw new ApiError(409,'accept_first','Сначала проверьте результат.');
      if(last && (await tx.query("SELECT 1 FROM quality_events WHERE order_id=$1 AND kind='rating' LIMIT 1",[order.id])).rows.length)
        throw new ApiError(409,'already_rated','Оценка уже принята. Обновите статус.');
      if(rating<=3)await tx.query("INSERT INTO complaints(customer_id,cleaner_id,order_id,title,body) VALUES($1,$2,$3,$4,$5)",[actor.id,order.cleaner_id,order.id,(rating<=2?'Срочно • ':'')+'Проверка оценки '+rating+'/5',[...negative,input.comment].filter(Boolean).join('\n')]);
      await tx.query("INSERT INTO quality_events(order_id,actor_id,kind,details) VALUES($1,$2,'rating',$3)",[order.id,actor.id,JSON.stringify({rating,feedback:input.feedback,positive,negative,comment:input.comment,photo:input.photoUrl})]);
    }
    const results=[];
    for(const cleanerId of participants){
      const existing=first<any>((await tx.query('SELECT id FROM reviews WHERE order_id=$1 AND author_role=$2 AND cleaner_id=$3 ORDER BY created_at DESC LIMIT 1',[order.id,actor.role,cleanerId])).rows);
      const params=[order.customer_id,cleanerId,order.id,rating,input.comment??null,input.photoUrl??null,JSON.stringify(positive),JSON.stringify(negative),actor.role];
      const review=first<any>((await tx.query(existing?`UPDATE reviews SET rating=$1,comment=$2,photo_url=$3,positive_traits=$4,negative_traits=$5 WHERE id=$6 RETURNING *`:
        `INSERT INTO reviews(customer_id,cleaner_id,order_id,rating,comment,photo_url,positive_traits,negative_traits,author_role) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,existing?[rating,input.comment??null,input.photoUrl??null,JSON.stringify(positive),JSON.stringify(negative),existing.id]:params)).rows)!;
      const target=cleaner?order.customer_id:cleanerId,column=cleaner?'customer_id':'cleaner_id';
      await tx.query('SELECT id FROM app_users WHERE id=$1 FOR UPDATE',[target]);
      await tx.query(`UPDATE app_users SET rating=(SELECT ROUND(AVG(rating)::numeric,2) FROM reviews WHERE ${column}=$1 AND author_role=$2),updated_at=NOW() WHERE id=$1`,[target,actor.role]);
      results.push({review,created:!existing,target});
    }
    return {...results[0],results};
  });
}
