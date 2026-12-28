import {heldInvoiceSql} from './orderDebt';
import {Database} from '../infrastructure/db/Database';
import {PaymentGatewayService} from './integrations';
import {bccReady} from './bcc';
import {readBccPaymentStatus} from './bccPayments';
import {BonusService, NotificationService} from './domainServices';

/** Runs in the same ambient transaction as the authenticated provider callback. */
export async function applyKaspiCancellation(db:Database,payment:any,eventTime:string|null, source: 'kaspi' | 'expiry' = 'kaspi') {
 return applyUnpaidCancellation(db,payment,eventTime,'kaspi',source);
}

export async function cancelDirectInvoice(db:Database,payment:any) {
 return applyUnpaidCancellation(db,payment,null,'kaspi_direct','kaspi');
}

export async function applyAdminPaymentCancellation(db: Database, payment: any, actorId: string) {
 return applyUnpaidCancellation(db,payment,null,payment.provider,'admin',actorId);
}

async function applyUnpaidCancellation(db:Database,payment:any,eventTime:string|null,provider: string,source: 'kaspi' | 'expiry' | 'admin',actorId?: string) {
 const effectKey = source === 'admin' ? 'adminCancellation' : provider.startsWith('kaspi') ? 'kaspiCancellation' : 'bccCancellation';
 const reason = source === 'admin' ? 'Платёж отменён администратором' : provider.startsWith('kaspi') ? 'Счёт Kaspi отменён' : 'Истёк срок онлайн-оплаты BCC';
 await db.query('SELECT id FROM app_users WHERE id=$1 FOR UPDATE',[payment.customer_id]);
 payment=(await db.query('SELECT * FROM payments WHERE id=$1 FOR UPDATE',[payment.id])).rows[0];
 if(!payment||payment.provider!==provider||payment.status!=='cancelled'||payment.paid_at)return;
 if(payment.payload?.[effectKey]?.appliedAt || payment.payload?.adminCancellation?.appliedAt)return;
 const result:any={at:eventTime??new Date().toISOString(),appliedAt:new Date().toISOString(),source,scope:'payment',cancelledOrderIds:[],cancelledAddonIds:[],bonusReturned:0};
 const refund=async(p:any)=>{
  const net=Number((await db.query("SELECT COALESCE(-SUM(amount),0) AS n FROM bonus_transactions WHERE user_id=$1 AND payment_id=$2 AND type IN ('spend','refund')",[p.customer_id,p.id])).rows[0].n);
  if(net>0){await new BonusService(db).refund(p.customer_id,net,`Возврат бонусов: ${reason}`,p.order_id??undefined,p.id,db);result.bonusReturned+=net;
   if(p.order_id)await db.query('UPDATE service_orders SET bonus_spent=GREATEST(0,bonus_spent-$2) WHERE id=$1',[p.order_id,net]);}
 };
 const cancelOrder=async(order:any)=>{
  if(!['draft','pending_payment','pending_assignment','waiting_cleaner','assigned'].includes(order.status)){result.requiresReview=true;return false;}
  await db.query("UPDATE service_orders SET status='cancelled',cancellation_reason=$2,cancelled_by=$3,updated_at=NOW() WHERE id=$1",[order.id,reason,actorId??null]);
  await db.query("INSERT INTO order_status_history(order_id,old_status,new_status,comment,actor_id) VALUES($1,$2,'cancelled',$3,$4)",[order.id,order.status,reason,actorId??null]);
  await db.query("UPDATE order_offers SET status='expired' WHERE order_id=$1 AND status='offered'",[order.id]);
  await db.query("UPDATE order_addons SET payment_status='cancelled' WHERE order_id=$1 AND payment_status IN ('draft','pending','invoice_requested') AND paid_separately=FALSE",[order.id]);
  result.cancelledOrderIds.push(order.id);return true;
 };
 if(payment.customer_package_id){
  const pkg=(await db.query('SELECT * FROM customer_packages WHERE id=$1 FOR UPDATE',[payment.customer_package_id])).rows[0];
  const others=(await db.query("SELECT id,status FROM payments WHERE customer_package_id=$1 AND id<>$2 AND status IN ('paid','draft','pending','invoice_requested')",[payment.customer_package_id,payment.id])).rows;
  const started=(await db.query("SELECT 1 FROM service_orders WHERE customer_package_id=$1 AND status IN ('in_progress','completed') LIMIT 1",[payment.customer_package_id])).rows.length;
  if(pkg?.status==='pending_payment'&&!others.length&&!started){
   result.scope='package';
   await db.query("UPDATE preorders SET status='cancelled',updated_at=NOW() WHERE customer_package_id=$1 AND status IN ('new','notified')",[pkg.id]);
   await db.query("UPDATE customer_packages SET status='cancelled',updated_at=NOW() WHERE id=$1",[pkg.id]);
   for(const order of (await db.query("SELECT * FROM service_orders WHERE customer_package_id=$1 AND status NOT IN ('completed','cancelled') ORDER BY id FOR UPDATE",[pkg.id])).rows)await cancelOrder(order);
   for(const p of (await db.query('SELECT * FROM payments WHERE customer_package_id=$1 ORDER BY id FOR UPDATE',[pkg.id])).rows)await refund(p);
  }else{result.retainedReason=others.length?'other_payment_exists':started?'cleaning_started':'package_not_pending';if(started)result.requiresReview=true;}
 }else if(payment.order_id){
  const order=(await db.query('SELECT * FROM service_orders WHERE id=$1 FOR UPDATE',[payment.order_id])).rows[0];
  if(order){
   const otherPending=(await db.query("SELECT 1 FROM payments WHERE order_id=$1 AND id<>$2 AND status IN ('draft','pending','invoice_requested') LIMIT 1",[order.id,payment.id])).rows.length;
   const paidBase=(await db.query(`SELECT 1 FROM payments WHERE status='paid' AND
    (order_id=$1 OR customer_package_id=$2) LIMIT 1`,[order.id,order.customer_package_id])).rows.length;
   if(otherPending){result.retainedReason='other_payment_exists';}
   else if(paidBase||payment.payload?.kind==='addon_request_payment'){
    result.scope='addons';
    if(order.status==='pending_payment'&&!order.cleaner_id)result.readyOrderIds=[order.id];
    const removed=(await db.query(`UPDATE order_addons SET payment_status='cancelled' WHERE order_id=$1
     AND payment_status IN ('draft','pending','invoice_requested') AND paid_separately=FALSE
     AND requires_customer_approval IS DISTINCT FROM TRUE RETURNING id,price,quantity,duration_minutes`,[order.id])).rows;
    result.cancelledAddonIds=removed.map(r=>r.id);
    const minutes=removed.reduce((n,r)=>n+Number(r.duration_minutes),0);
    const totals=(await db.query(`SELECT COALESCE(SUM(price*quantity),0) total,
     COALESCE(SUM(price*quantity) FILTER(WHERE payment_status IN ('pending','invoice_requested')),0) pending
     FROM order_addons WHERE order_id=$1 AND paid_separately=FALSE AND requires_customer_approval IS DISTINCT FROM TRUE
     AND payment_status NOT IN ('cancelled','rejected','refunded')`,[order.id])).rows[0];
    await db.query(`UPDATE service_orders SET addon_amount=$2,total_amount=base_amount+$2,payable_amount=$3,
     estimated_duration_minutes=GREATEST(1,estimated_duration_minutes-$4),
     end_time=start_time+GREATEST(1,estimated_duration_minutes-$4)*INTERVAL '1 minute',
     status=CASE WHEN status='pending_payment' THEN CASE WHEN cleaner_id IS NULL THEN 'pending_assignment' ELSE 'assigned' END ELSE status END,
     updated_at=NOW() WHERE id=$1`,[order.id,totals.total,totals.pending,minutes]);
    await db.query('UPDATE checklist_reports SET requirements_initialized=FALSE WHERE order_id=$1',[order.id]);await refund(payment);
   }else{result.scope='order';if(await cancelOrder(order))await refund(payment);}
  }
 }else await refund(payment);
 if(provider!=='kaspi_direct')await db.query(`UPDATE moon_ai_outbox SET state='cancelled',failure_code='payment_cancelled',finished_at=NOW()
  WHERE payment_id=$1 AND state='pending' AND kind IN ('invoice','abandoned_checkout')`,[payment.id]);
 await db.query(`UPDATE payments SET payload=payload || jsonb_build_object($3::text,$2::jsonb) WHERE id=$1`,[payment.id,result,effectKey]);
 if(source!=='admin') await db.query(`INSERT INTO audit_logs(action,entity_type,entity_id,payload) VALUES($3,'payment',$1,$2)`,[payment.id,{...result,actorKind:source === 'expiry' ? 'system' : 'bot',actorName:provider==='kaspi_direct'?'DomLY Kaspi':source === 'expiry' ? 'DomLY' : 'MooonAI',customerId:payment.customer_id},`payment.${provider}_cancelled`]);
 return result;
}

const expiredKaspiInvoice = `
  ${heldInvoiceSql} AND p.provider='kaspi' AND p.status='invoice_requested' AND p.paid_at IS NULL
  AND p.invoice_requested_at IS NOT NULL
  AND GREATEST(p.invoice_requested_at, (
    SELECT min(cb.event_time) FROM moon_ai_payment_callbacks cb
    WHERE cb.payment_id=p.id AND cb.status='invoice_sent'
  )) <= $1::timestamptz - INTERVAL '36 hours'
  AND NOT EXISTS (SELECT 1 FROM moon_ai_payment_callbacks cb
    WHERE cb.payment_id=p.id AND cb.status='paid')
`;

export async function expireKaspiInvoices(
  db: Database,
  notifications: Pick<NotificationService, 'create'>,
  now = new Date(),
) {
  const candidates = (await db.query<{id: string; customer_id: string | null}>(`
    SELECT p.id,p.customer_id FROM payments p WHERE ${expiredKaspiInvoice}
    ORDER BY p.invoice_requested_at,p.id LIMIT 200`, [now])).rows;
  for (const candidate of candidates) {
    await db.atomic(async () => {
      await db.query('SELECT id FROM app_users WHERE id=$1 FOR UPDATE', [candidate.customer_id]);
      const payment = (await db.query(`
        UPDATE payments p SET status='cancelled',updated_at=NOW()
        WHERE ${expiredKaspiInvoice} AND p.id=$2 RETURNING p.*`, [now, candidate.id])).rows[0];
      if (!payment) return;
      await applyKaspiCancellation(db, payment, now.toISOString(), 'expiry');
      if (payment.customer_id) {
        await notifications.create({
          userId: payment.customer_id,
          titleRu: 'Срок оплаты счёта Kaspi истёк',
          bodyRu: 'Счёт отменён в DomLY. Если услуга ещё нужна, оформите её заново в приложении.',
          titleKk: 'Kaspi шотының төлеу мерзімі аяқталды',
          bodyKk: 'DomLY жүйесінде шот жойылды. Қызмет әлі қажет болса, қолданбада қайта рәсімдеңіз.',
          targetType: 'payments',
          targetId: payment.id,
          dedupeKey: `kaspi-expired:${payment.id}`,
        });
      }
    });
  }
}

const expiredBccSession = `
  ${heldInvoiceSql} AND p.provider='bcc' AND p.status='pending' AND p.paid_at IS NULL
  AND p.external_id IS NOT NULL AND p.payload->'providerPayload'->>'ORDER' IS NOT NULL
  AND COALESCE((p.payload->>'bccSessionOpenedAt')::timestamptz,p.updated_at) <= $1::timestamptz - INTERVAL '2 hours'

`;

export async function expireBccSessions(
  db: Database,
  notifications: Pick<NotificationService, 'create'>,
  gateway: PaymentGatewayService,
  now = new Date(),
  readStatus = readBccPaymentStatus,
) {
  if (!bccReady()) return;
  const candidates = (await db.query(`
    SELECT p.* FROM payments p WHERE ${expiredBccSession}
    ORDER BY p.updated_at,p.id LIMIT 30`, [now])).rows;
  for (const candidate of candidates) {
    let status;
    try {
      status = (await readStatus(gateway, candidate)).status;
    } catch {
      continue; // An unavailable bank cannot prove that the payment is unpaid.
    }
    if (status === 'paid') continue;
    await db.atomic(async () => {
      await db.query('SELECT id FROM app_users WHERE id=$1 FOR UPDATE', [candidate.customer_id]);
      const payment = (await db.query(`
        UPDATE payments p SET status='cancelled',updated_at=NOW()
        WHERE ${expiredBccSession} AND p.id=$2 AND p.external_id=$3 RETURNING p.*`,
        [now, candidate.id, candidate.external_id])).rows[0];
      if (!payment) return;
      const effects = await applyUnpaidCancellation(db, payment, now.toISOString(), 'bcc', 'expiry');
      const openedAt = candidate.payload?.bccSessionOpenedAt ?? candidate.updated_at;
      const newerCheckout = (await db.query(`
        SELECT 1 FROM payments WHERE customer_id=$1 AND id<>$2
          AND GREATEST(created_at,invoice_requested_at,paid_at,(payload->>'bccSessionOpenedAt')::timestamptz)>=$3::timestamptz
        LIMIT 1`, [payment.customer_id,payment.id,openedAt])).rows.length > 0;
      if (payment.customer_id && !newerCheckout) {
        const cancelledOrder = effects?.scope === 'package' || effects?.cancelledOrderIds.length > 0;
        await notifications.create({
          userId: payment.customer_id,
          titleRu: 'Онлайн-оплата отменена',
          bodyRu: cancelledOrder
            ? 'Заказ отменён: оплата не поступила за 2 часа. Оформите его заново и выберите онлайн-оплату или Kaspi.'
            : 'Оплата не поступила за 2 часа. Оформите заявку заново и выберите онлайн-оплату или Kaspi.',
          titleKk: 'Онлайн төлем жойылды',
          bodyKk: cancelledOrder
            ? 'Төлем 2 сағат ішінде түспегендіктен, тапсырыс жойылды. Қайта рәсімдеп, онлайн төлемді немесе Kaspi таңдаңыз.'
            : 'Төлем 2 сағат ішінде түспеді. Өтінімді қайта рәсімдеп, онлайн төлемді немесе Kaspi таңдаңыз.',
          targetType: 'payments',
          targetId: payment.id,
          dedupeKey: `bcc-expired:${payment.id}`,
        });
      }
    });
  }
}
