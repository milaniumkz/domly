import { Database } from '../infrastructure/db/Database';
import { BonusService, NotificationService } from './domainServices';
import { PaymentGatewayService } from './integrations';
import { readBccPaymentStatus } from './bccPayments';
import { teamDurationAfterAddonChange } from './cleaningTeam';
import { activeDebtSql, addonDebtSql, pendingPackageSql } from './orderDebt';

const local = "($1::timestamptz AT TIME ZONE 'Asia/Almaty')";
const tomorrow = `o.scheduled_date=${local}::date+1 AND ${local}::time>=TIME '15:00'
  AND o.unpaid_admin_day IS DISTINCT FROM o.scheduled_date`;
const due = `COALESCE(o.unpaid_since,o.created_at)<=$1::timestamptz-interval '2 hours'
  AND (o.unpaid_warning_id IS NULL OR d.delivered_at<=$1::timestamptz-interval '2 hours')`;
const eligible = `${activeDebtSql} AND (o.scheduled_date>=${local}::date OR (o.scheduled_date IS NOT NULL AND o.unpaid_warning_id IS NOT NULL)) AND NOT u.store_review_only
  AND u.deleted_at IS NULL AND ((${tomorrow}) OR (${due}))`;
const source = `FROM service_orders o JOIN app_users u ON u.id=o.customer_id
  LEFT JOIN notification_deliveries d ON d.notification_id=o.unpaid_warning_id`;
const reason = 'Оплата не поступила в течение двух часов после предупреждения';
type Notifications = Pick<NotificationService,'create'|'createAdminEvent'>;

async function expire(db:Database,n:Notifications,o:any,payments:any[],now:Date){
  // A paid package is never cancelled for an outstanding extra.
  const addons=o.addon_debt && !o.pending_package;
  const active=payments.filter(p=>['pending','invoice_requested','draft'].includes(p.status));
  if(!addons && payments.some(p=>p.status==='paid'||p.paid_at))return;
  if(!addons && o.customer_package_id && !o.pending_package)return;
  if(o.pending_package){
    const other=(await db.query(`SELECT 1 FROM service_orders WHERE customer_package_id=$1
      AND id<>$2 AND status NOT IN ('cancelled','canceled','draft') LIMIT 1`,[o.customer_package_id,o.id])).rows;
    if(other.length)return;
    await db.query("UPDATE customer_packages SET status='cancelled',updated_at=now() WHERE id=$1 AND status='pending_payment'",[o.customer_package_id]);
    await db.query("UPDATE preorders SET status='cancelled',updated_at=now() WHERE customer_package_id=$1 AND status IN ('new','notified')",[o.customer_package_id]);
  }
  for(const p of active){
    const key=p.provider==='kaspi'?'kaspiCancellation':'bccCancellation';
    await db.query(`UPDATE payments SET status='cancelled',updated_at=now(),
      payload=payload||jsonb_build_object($2::text,$3::jsonb) WHERE id=$1`,
      [p.id,key,{source:'expiry',appliedAt:now.toISOString(),scope:addons?'addons':o.pending_package?'package':'order',cancelledOrderIds:addons?[]:[o.id]}]);
    await db.query(`UPDATE moon_ai_outbox SET state='cancelled',failure_code='payment_cancelled',finished_at=now()
      WHERE payment_id=$1 AND state='pending' AND kind IN ('invoice','abandoned_checkout')`,[p.id]);
  }
  for(const p of payments.filter(p=>!p.paid_at && !['paid','refunded'].includes(p.status))){
    const net=Number((await db.query(`SELECT COALESCE(-SUM(amount),0) AS n FROM bonus_transactions
      WHERE user_id=$1 AND payment_id=$2 AND type IN ('spend','refund')`,[o.customer_id,p.id])).rows[0].n);
    if(net>0){
      await new BonusService(db).refund(o.customer_id,net,reason,p.order_id??undefined,p.id,db);
      if(p.order_id)await db.query('UPDATE service_orders SET bonus_spent=GREATEST(0,bonus_spent-$2) WHERE id=$1',[o.id,net]);
    }
  }
  if(addons){
    const removed=(await db.query(`UPDATE order_addons SET payment_status='cancelled' WHERE order_id=$1
      AND payment_status IN ('pending','invoice_requested') AND NOT paid_separately
      AND requires_customer_approval IS DISTINCT FROM TRUE RETURNING duration_minutes,price,quantity`,[o.id])).rows;
    if(!removed.length)throw new Error('Addon balance changed');
    const minutes=removed.reduce((m,r)=>m+Number(r.duration_minutes),0);
    const timing=teamDurationAfterAddonChange(o,minutes,0);
    const amount=removed.reduce((sum,r)=>sum+Number(r.price)*Number(r.quantity),0);
    await db.query(`UPDATE service_orders SET payable_amount=0,addon_amount=GREATEST(0,addon_amount-$2),
      total_amount=GREATEST(0,total_amount-$2),estimated_duration_minutes=$3,labor_duration_minutes=$4,
      end_time=start_time+$3::int*INTERVAL '1 minute',
      status=CASE WHEN status='pending_payment' THEN CASE WHEN cleaner_id IS NULL THEN 'pending_assignment' ELSE 'assigned' END ELSE status END,
      updated_at=now() WHERE id=$1`,[o.id,amount,timing.duration,timing.labor]);
    await db.query('UPDATE checklist_reports SET requirements_initialized=FALSE WHERE order_id=$1',[o.id]);
  }else{
    await db.query("UPDATE service_orders SET status='cancelled',payable_amount=0,cancellation_reason=$2,updated_at=now() WHERE id=$1",[o.id,reason]);
    await db.query("INSERT INTO order_status_history(order_id,old_status,new_status,comment) VALUES($1,$2,'cancelled',$3)",[o.id,o.status,reason]);
    await db.query("UPDATE order_offers SET status='expired' WHERE order_id=$1 AND status='offered'",[o.id]);
    await db.query("UPDATE order_addons SET payment_status='cancelled' WHERE order_id=$1 AND payment_status IN ('draft','pending','invoice_requested')",[o.id]);
  }
  const action=addons?'order.unpaid_addons_removed':'order.unpaid_cancelled';
  await db.query("INSERT INTO audit_logs(action,entity_type,entity_id,payload) VALUES($1,'order',$2,$3)",[action,o.id,{warning:o.unpaid_warning_id,payments:active.map(p=>p.id)}]);
  const recipients=new Set([o.customer_id,o.cleaner_id,...(await db.query('SELECT cleaner_id FROM order_team_members WHERE order_id=$1',[o.id])).rows.map(m=>m.cleaner_id)]);
  for(const userId of recipients)if(userId)await n.create({
    userId,targetType:'order',targetId:o.id,dedupeKey:action+':'+o.unpaid_warning_id,
    titleRu:addons?'Неоплаченные допуслуги отменены':'Заказ отменён',
    bodyRu:addons?`Заказ №${o.numeric_id}. Уборка остаётся в расписании. Отменены только неоплаченные допуслуги.`:
      userId===o.customer_id?`Заказ №${o.numeric_id} отменён из-за неоплаты. Вы можете оформить его заново.`:`Заказ №${o.numeric_id} отменён из-за неоплаты. Выезжать на уборку не нужно.`,
    titleKk:addons?'Төленбеген қосымша қызметтер жойылды':'Тапсырыс жойылды',
    bodyKk:addons?`№${o.numeric_id}. Тазалау кестеде қалды. Тек төленбеген қосымша қызметтер жойылды.`:`№${o.numeric_id} тапсырыс төленбегендіктен жойылды. Тазалауға барудың қажеті жоқ.`
  });
}

export async function checkUnpaidOrders(db:Database,n:Notifications,now=new Date(),readStatus=readBccPaymentStatus){
  const candidates=(await db.query(`SELECT o.id,o.customer_id ${source} WHERE ${eligible}
    ORDER BY o.scheduled_date,o.start_time,o.id`,[now])).rows;
  for(const item of candidates){
    try{
      const checked=new Set<string>();
      const sessions=(await db.query(`SELECT p.* FROM payments p JOIN service_orders o ON o.id=$1
        WHERE (p.order_id=o.id OR (p.customer_package_id=o.customer_package_id AND ${pendingPackageSql}))
        AND p.provider='bcc' AND p.status='pending' AND p.external_id IS NOT NULL`,[item.id])).rows;
      for(const p of sessions){
        try{
          const bank=await readStatus(new PaymentGatewayService(),p);
          if(bank.status!=='paid')checked.add(p.id+':'+p.external_id);
        }catch{ /* An unverified bank status must never cancel a visit. */ }
      }
      await db.atomic(async()=>{
        await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',['order-payment:'+item.id]);
        await db.query('SELECT id FROM app_users WHERE id=$1 FOR UPDATE',[item.customer_id]);
        const o=(await db.query(`SELECT o.*,o.scheduled_date::text AS day,
          (${tomorrow}) AS admin_due,(${due}) AS customer_due,${pendingPackageSql} AS pending_package,
          ${addonDebtSql} AS addon_debt ${source} WHERE ${eligible} AND o.id=$2 FOR UPDATE OF o`,[now,item.id])).rows[0];
        if(!o)return;
        if(o.customer_package_id)await db.query('SELECT id FROM customer_packages WHERE id=$1 FOR UPDATE',[o.customer_package_id]);
        const payments=(await db.query(`SELECT p.*,EXISTS(SELECT 1 FROM moon_ai_payment_callbacks cb
          WHERE cb.payment_id=p.id AND cb.status='paid') AS paid_signal FROM payments p
          WHERE p.order_id=$1 OR p.customer_package_id=$2 ORDER BY p.id FOR UPDATE OF p`,
          [o.id,o.pending_package?o.customer_package_id:null])).rows;
        const uncertain=payments.some(p=>p.status!=='paid' && (p.paid_signal||p.paid_at||p.payload?.moonAiReview?.status==='paid'||
          (p.provider==='bcc' && p.status==='pending' && p.external_id && !checked.has(p.id+':'+p.external_id))));
        const time=String(o.start_time||'').slice(0,5);
        const target={targetType:'order',targetId:o.id};
        if(o.admin_due){
          await n.createAdminEvent({...target,event:'new_order',dedupeKey:`unpaid-tomorrow-${o.id}-${o.day}`,
            titleRu:`Завтра ${time} · №${o.numeric_id} · ${o.addon_debt?'Есть доплата':'Не оплачен'}`,
            bodyRu:uncertain?'Сверьте платёж с банком до выезда на уборку.':o.addon_debt?'Проверьте оплату допуслуг. Основная уборка сохраняется.':'До выезда проверьте поступление денег. Подтвердите оплату или отмените заказ.',
            titleKk:`Ертең ${time} · №${o.numeric_id} · ${o.addon_debt?'Қосымша төлем бар':'Төленбеген'}`,
            bodyKk:uncertain?'Тазалауға шықпас бұрын банк төлемін тексеріңіз.':o.addon_debt?'Қосымша қызметтердің төлемін тексеріңіз. Негізгі тазалау сақталады.':'Жолға шықпас бұрын төлемді тексеріңіз. Төлемді растаңыз немесе тапсырысты жойыңыз.'});
          await db.query('UPDATE service_orders SET unpaid_admin_day=scheduled_date WHERE id=$1',[o.id]);
        }
        if(!o.customer_due||uncertain)return;
        // Direct Kaspi has a payment-level warning, including packages without a booked date.
        if(payments.some(p=>p.provider==='kaspi_direct'&&p.status==='invoice_requested'))return;
        if(o.pending_package && (await db.query(`SELECT 1 FROM service_orders
          WHERE customer_package_id=$1 AND id<>$2 AND status NOT IN ('draft','cancelled','canceled') LIMIT 1`,
          [o.customer_package_id,o.id])).rows.length)return;
        if(payments.some(p=>p.status==='paid' && (!p.applied_at||!o.addon_debt)))return;
        if(o.customer_package_id&&!o.pending_package&&!o.addon_debt)return;
        if(!o.unpaid_warning_id){
          const message:any=await n.create({...target,userId:o.customer_id,
            dedupeKey:`order-unpaid-${o.id}-${now.getTime()}`,
            titleRu:o.addon_debt?'Не оплачены допуслуги':'У вас неоплаченная заявка',
            bodyRu:o.addon_debt?`Заказ №${o.numeric_id}. Оплатите допуслуги в течение 2 часов, иначе они будут отменены. Уборка сохранится.`:`Заказ №${o.numeric_id}. Если вы не оплатите уборку в течение 2 часов, заказ будет отменён.`,
            titleKk:o.addon_debt?'Қосымша қызметтер төленбеген':'Төленбеген өтініміңіз бар',
            bodyKk:o.addon_debt?`№${o.numeric_id}. Қосымша қызметтерді 2 сағат ішінде төлеңіз, әйтпесе олар жойылады. Тазалау сақталады.`:`№${o.numeric_id}. Тазалау ақысын 2 сағат ішінде төлемесеңіз, тапсырыс жойылады.`});
          if(message?.id)await db.query('UPDATE service_orders SET unpaid_warning_id=$2 WHERE id=$1',[o.id,message.id]);
          return;
        }
        await expire(db,n,o,payments,now);
      });
    }catch(error){console.warn('[unpaid-orders] check deferred',item.id,error instanceof Error?error.name:'unknown');}
  }
}
