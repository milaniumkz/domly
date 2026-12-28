import {Database} from '../infrastructure/db/Database';
import {NotificationService} from './domainServices';
import {cancelDirectInvoice} from './kaspiCancellation';

type Notices=Pick<NotificationService,'create'|'createAdminEvent'>;
const pending=`p.provider='kaspi_direct' AND p.status='invoice_requested' AND p.paid_at IS NULL AND p.applied_at IS NULL`;
export async function checkDeadlines(db:Database,n:Notices,sync:(id:string,user:string)=>Promise<string>,cancel:(id:string,user:string)=>Promise<void>,now=new Date()){
 const rows=(await db.query(`SELECT p.id,p.customer_id,w.state, d.delivered_at IS NOT NULL AS due FROM payments p JOIN kaspi_web_operations w ON w.payment_id=p.id
   LEFT JOIN notification_deliveries d ON d.notification_id=(p.payload->>'directWarning')::uuid
   WHERE ${pending} AND p.invoice_requested_at <= $1::timestamptz-interval '2 hours'
   AND (NOT(p.payload ? 'directWarning') OR d.delivered_at <= $1::timestamptz-interval '2 hours')
   ORDER BY p.invoice_requested_at LIMIT 100`,[now])).rows;
 for(const row of rows){
  try{
   let status=await sync(row.id,row.customer_id).catch(()=>'unknown');
   if(row.due && status==='pending' && row.state.provider==='kaspi_manual'){
     await cancel(row.id,row.customer_id).catch(()=>undefined);
     status=await sync(row.id,row.customer_id).catch(()=>'unknown');
   }
   if(status==='paid')continue;
   await db.atomic(async()=>{
    await db.query('SELECT id FROM app_users WHERE id=$1 FOR UPDATE',[row.customer_id]);
    const p=(await db.query(`SELECT p.*,w.state,d.delivered_at <= $2::timestamptz-interval '2 hours' AS due
     FROM payments p JOIN kaspi_web_operations w ON w.payment_id=p.id
     LEFT JOIN notification_deliveries d ON d.notification_id=(p.payload->>'directWarning')::uuid
     WHERE p.id=$1 AND ${pending} AND p.invoice_requested_at <= $2::timestamptz-interval '2 hours' FOR UPDATE OF p,w`,[row.id,now])).rows[0];
    if(!p || p.state.kaspiPosBankState==='paid'||p.state.previousLink?.kaspiPosBankState==='paid')return;
    const target={targetType:'payments',targetId:p.id};
    const alert=async()=>n.createAdminEvent({...target,event:'new_payment',dedupeKey:'direct-review-'+p.id,
      titleRu:'Проверьте счёт Kaspi №'+p.numeric_id,bodyRu:'Сверьте оплату и закройте неоплаченный счёт в Kaspi Pay. Автоматическая отмена в банке не подтверждена.'});
    if(['unknown','verifying','unverified'].includes(status)){await alert();return;}
    if(!p.payload.directWarning){
     const msg=await n.create({...target,userId:p.customer_id,dedupeKey:'direct-warning-'+p.id,
       titleRu:'Ожидаем оплату Kaspi',bodyRu:'Заявка №'+p.numeric_id+' не оплачена. Оплатите её в течение двух часов, иначе она будет отменена.'});
     if(msg?.id)await db.query("UPDATE payments SET payload=payload||jsonb_build_object('directWarning',$2::text) WHERE id=$1",[p.id,msg.id]);
     return;
    }
    if(!p.due)return;
    const st=p.state;
    if(st.kaspiPosBankState!==status || !st.kaspiPosOperationId ||
       (st.previousLink&&!['cancelled','expired','insufficient_funds'].includes(st.previousLink.kaspiPosBankState))){await alert();return;}
    if(!['cancelled','expired','insufficient_funds','pending'].includes(status)){await alert();return;}
    if(status==='pending'){await alert();return;}
    const cancelled=(await db.query(`UPDATE payments SET status='cancelled',updated_at=now(),
      payload=payload||jsonb_build_object('directTimeout',true) WHERE id=$1 RETURNING *`,[p.id])).rows[0];
    await cancelDirectInvoice(db,cancelled);
    await n.create({...target,userId:p.customer_id,dedupeKey:'direct-timeout-'+p.id,titleRu:'Заявка отменена в DomLY',
      bodyRu:'Срок оплаты истёк. Не оплачивайте старый счёт Kaspi. Для новой заявки откройте DomLY.'});
   });
  }catch{console.warn('direct_deadline_deferred');}
 }
}
