import { randomUUID } from 'node:crypto';
import { ApiError } from '../common/api';
import { Queryable } from '../domain/repositories/UnitOfWork';
import { areaQuote } from './botIntegration';
import { NotificationService } from './domainServices';

export async function createAreaTopups(tx: Queryable, userId: string, address: any, area: number, checkId?: string, purchaseNumber?: number) {
  if (!address) return [];
  const purchases = (await tx.query(`
    SELECT cp.id, cp.purchase_config AS quote, p.payload->'quote' AS payment_quote, p.id AS purchase_id
    FROM customer_packages cp
    JOIN payments p ON p.id=cp.purchase_payment_id AND p.status='paid'
    JOIN app_users u ON u.id=cp.customer_id AND NOT u.store_review_only
    WHERE cp.customer_id=$1 AND cp.address_id=$2
      AND ($3::bigint IS NULL OR p.numeric_id=$3)
      AND cp.status='active'
      AND (EXISTS (SELECT 1 FROM service_orders o WHERE o.customer_package_id=cp.id
                   AND o.status NOT IN ('cancelled','completed'))
           OR (cp.available_cleanings>0 AND COALESCE(cp.period_end,CURRENT_DATE)>=CURRENT_DATE))
    ORDER BY cp.id FOR UPDATE OF cp`, [userId, address.id, purchaseNumber ?? null])).rows;
  const topups = [];
  for (const purchase of purchases) {
    const quote = {...purchase.payment_quote,...purchase.quote};
    const originalAddress = quote.addressSnapshot;
    if (originalAddress && ['city','settlement','street','house','apartment'].some(
      key => String(originalAddress[key] ?? '').trim().toLowerCase() !== String(address[key] ?? '').trim().toLowerCase()
    )) continue;
    const baseline = quote.areaPricingBaseline ?? {
      area: Number(quote.area ?? originalAddress?.area),
      total: Number(quote.monthlyPrice),
      snapshot: quote.pricingSnapshot,
    };
    if (!baseline.snapshot || areaQuote(baseline.snapshot, baseline.area) !== baseline.total) {
      if (!(area > baseline.area)) continue;
      throw new ApiError(409,'pricing_snapshot_required','Для расчёта доплаты нужна исходная стоимость пакета. Проверьте покупку в разделе «Платежи».');
    }
    const adjustments = (await tx.query(`
      SELECT a.bonus_credit, p.id, p.amount, p.status
      FROM area_package_adjustments a LEFT JOIN payments p ON p.id=a.payment_id
      WHERE a.customer_package_id=$1 ORDER BY a.created_at`, [purchase.id])).rows;
    const settled = adjustments.reduce((sum: number, row: any) =>
      sum + (row.status==='paid' ? Number(row.amount) : 0) - Number(row.bonus_credit), baseline.total);
    const amount = Math.max(0, Math.round((areaQuote(baseline.snapshot,area)-settled)*100)/100);
    const pending = adjustments.filter(row => ['pending','invoice_requested'].includes(row.status));
    if (pending.length===1 && Number(pending[0].amount)===amount) {
      topups.push({id:pending[0].id, amount});
      continue;
    }
    for (const row of pending) {
      const cancelled = await tx.query(`
        UPDATE payments SET status='cancelled',updated_at=NOW()
        WHERE id=$1 AND status='pending' AND external_id IS NULL AND invoice_requested_at IS NULL
          AND NOT(payload ? 'providerPayload') AND NOT(payload ? 'paymentHtml') RETURNING id`, [row.id]);
      if (!cancelled.rows.length) throw new ApiError(409,'active_adjustment_invoice','По предыдущей доплате уже выставлен счёт. Завершите или отмените его перед новым расчётом.');
    }
    if (!amount) continue;
    const {rows:[payment]} = await tx.query(`
      INSERT INTO payments(customer_id,provider,status,amount,invoice_phone,payload)
      VALUES($1,'kaspi','pending',$2,(SELECT phone FROM app_users WHERE id=$1),$3) RETURNING id`,
      [userId,amount,{kind:'area_recalculation',customerPackageId:purchase.id,originalPaymentId:purchase.purchase_id,
        qualityCheckId:checkId,area,previousArea:baseline.area,
        mInfo:[address.city,address.settlement,address.street,address.house,address.apartment ? 'кв. '+address.apartment : null].filter(Boolean).join(', ')}]);
    await tx.query(`INSERT INTO area_package_adjustments(customer_package_id,event_id,payment_id,old_total,new_total)
      VALUES($1,$2,$3,$4,$5)`, [purchase.id,'admin-area:'+randomUUID(),payment.id,settled,settled+amount]);
    topups.push({id:payment.id,amount});
  }
  return topups;
}

export async function notifyAreaTopups(notifications: NotificationService, userId: string, area: number, topups: {id:string; amount:number}[]) {
  for (const payment of topups) await notifications.create({
    userId,titleRu:'Доплата за уборку',titleKk:'Тазалау үшін қосымша төлем',
    bodyRu:`Площадь подтверждена: ${area} м². Доплата составляет ${payment.amount} ₸. Откройте платежи и нажмите «Оплатить».`,
    bodyKk:`Аудан расталды: ${area} м². Қосымша төлем — ${payment.amount} ₸. Төлемдер бөлімін ашып, «Төлеу» батырмасын басыңыз.`,
    targetType:'area_recalculation_payment',targetId:payment.id,dedupeKey:'area-topup:'+payment.id,
  });
}
