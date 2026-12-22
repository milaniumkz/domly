import {personalGiftBalance,requiresPersonalGift} from './giftEligibility';
import { Database } from '../infrastructure/db/Database';

// Bonus limits are administrative policy, never a value supplied by the payer.
// Keep the existing 50% default; active eligible promotions can raise it.
export async function addonBonusPercent(db: Database, orderId: string): Promise<number> {
  const row = (await db.query(`SELECT GREATEST(50, COALESCE(MAX(p.max_bonus_spend_percent),50)) AS percent
    FROM promotions p
    WHERE p.active=TRUE AND (p.starts_at IS NULL OR p.starts_at<=NOW())
      AND (p.ends_at IS NULL OR p.ends_at>=NOW())
      AND COALESCE(p.presentation->>'rewardTarget','addons') IN ('addons','all')
      AND (p.package_id IS NULL OR p.package_id=(SELECT package_id FROM service_orders WHERE id=$1))`, [orderId])).rows[0];
  return Math.max(0, Math.min(100, Number(row?.percent ?? 50)));
}

/** Add bonuses to an unissued payment without spending the original bonuses twice. */
export async function topUpPendingBonus(db: Database, paymentId: string, requested: number, percent: number) {
  requested = Number.isFinite(requested) ? Math.max(0, requested) : 0;
  return db.transaction(async tx => {
    const owner=(await tx.query('SELECT customer_id FROM payments WHERE id=$1',[paymentId])).rows[0];
    if (!owner) return null;
    const user=(await tx.query('SELECT bonus_balance,gift_balance FROM app_users WHERE id=$1 FOR UPDATE',[owner.customer_id])).rows[0];
    const payment=(await tx.query("SELECT * FROM payments WHERE id=$1 AND status='pending' FOR UPDATE",[paymentId])).rows[0];
    if (!payment) return null;
    const remaining=Number(payment.amount),spent=Number(payment.bonus_amount);
    const cap=Math.max(0,Math.floor((remaining+spent)*percent/100)-spent);
    const totalGift=Number(user.gift_balance ?? 0);
    const personalOnly=totalGift>0 && await requiresPersonalGift(tx,payment.customer_package_id,payment.order_id,payment.payload?.kind);
    const gift=Math.min(remaining,personalOnly ? await personalGiftBalance(tx,owner.customer_id,totalGift) : totalGift);
    const additional=gift+Math.min(remaining-gift,cap,Math.floor(requested),Math.max(0,Number(user.bonus_balance)-totalGift));
    if (additional<=0) return payment;
    const balance=(await tx.query('UPDATE app_users SET bonus_balance=bonus_balance-$2,gift_balance=gift_balance-$3,updated_at=NOW() WHERE id=$1 RETURNING bonus_balance',[payment.customer_id,additional,gift])).rows[0];
    await tx.query(`INSERT INTO bonus_transactions(user_id,order_id,payment_id,type,amount,balance_after,reason_ru,gift_amount)
      VALUES($1,$2,$3,'spend',$4,$5,'Оплата бонусами',-$6::numeric)`,[payment.customer_id,payment.order_id,payment.id,-additional,balance.bonus_balance,gift]);
    if (personalOnly && gift>0) await tx.query("UPDATE payments SET payload=payload||'{\"personalGiftOnly\":true}'::jsonb WHERE id=$1",[payment.id]);
    const paid=remaining===additional;
    const updated=(await tx.query(`UPDATE payments SET amount=amount-$2,bonus_amount=bonus_amount+$2,
      status=CASE WHEN $3 THEN 'paid'::payment_status ELSE status END,
      provider=CASE WHEN $3 THEN 'bonus' ELSE provider END,
      approval_source=CASE WHEN $3 THEN 'bonus' ELSE approval_source END,
      approved_at=CASE WHEN $3 THEN NOW() ELSE approved_at END,paid_at=CASE WHEN $3 THEN NOW() ELSE paid_at END,updated_at=NOW()
      WHERE id=$1 RETURNING *`,[payment.id,additional,paid])).rows[0];
    await tx.query('UPDATE service_orders SET bonus_spent=bonus_spent+$2,payable_amount=$3,updated_at=NOW() WHERE id=$1',[payment.order_id,additional,remaining-additional]);
    return updated;
  });
}
