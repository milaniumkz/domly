import {Queryable} from '../domain/repositories/UnitOfWork';
import {isManuallyDispatchedCleaning} from './packageTerms';

export function specialService(pkg: any) {
  return isManuallyDispatchedCleaning(pkg) ||
    /^(генеральная уборка|уборка после ремонта)$/i.test(pkg?.name_ru?.trim() ?? '');
}

export async function requiresPersonalGift(db:Queryable, packageId?:string|null, orderId?:string|null, kind?:unknown) {
  // The package covers the visit. Charges billed separately on an order are extras.
  if (kind==='addon_request_payment' || kind==='addon_edit_checkout' ||
      kind==='order_payment' || (orderId && !packageId)) return true;
  if (!packageId && !orderId) return false;
  const row=(await db.query(`SELECT c.features,c.name_ru,cp.purchase_config->'packageSnapshot' snapshot
    FROM customer_packages cp JOIN catalog_packages c ON c.id=cp.package_id
    WHERE cp.id=coalesce($1::uuid,(SELECT customer_package_id FROM service_orders WHERE id=$2))`,
    [packageId??null,orderId??null])).rows[0];
  return !row || specialService(row.snapshot) || specialService(row);
}

// Campaign grants have no purchase payment. Spend them first on ordinary orders.
// Replay refunds against their own payment so they restore the original gift type.
export async function personalGiftBalance(db:Queryable,userId:string,total:number) {
  if (!(total>0)) return 0;
  const rows=(await db.query(`SELECT b.type,b.payment_id,b.gift_amount,
    p.payload->>'personalGiftOnly' AS personal_only
    FROM bonus_transactions b LEFT JOIN payments p ON p.id=b.payment_id
    WHERE b.user_id=$1 AND b.gift_amount<>0
    ORDER BY b.created_at,CASE b.type WHEN 'accrual' THEN 0 WHEN 'spend' THEN 1 ELSE 2 END,b.id`,[userId])).rows;
  let campaign=0, personal=0;
  const spent=new Map<string,number>();
  for(const row of rows){
    const amount=Math.abs(Number(row.gift_amount));
    if(row.type==='accrual'){
      if(row.payment_id) personal+=amount;
      else campaign+=amount;
    } else if(row.type==='spend'){
      const promo=row.personal_only==='true'?0:Math.min(campaign,amount);
      campaign-=promo;
      personal-=amount-promo;
      spent.set(row.payment_id,(spent.get(row.payment_id)??0)+promo);
    } else if(row.type==='refund'){
      const prior=spent.get(row.payment_id)??0;
      const promo=Math.min(prior,amount);
      campaign+=promo;
      personal+=amount-promo;
      spent.set(row.payment_id,prior-promo);
    }
  }
  return Math.max(0,Math.min(total,personal,total-campaign));
}
