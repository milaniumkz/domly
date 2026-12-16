import {packageAllowsAddons,isPostRenovation,isManuallyDispatchedCleaning} from './packageTerms';
import {customerTierDiscount} from './customerProgress';
import { referralDiscount } from './referrals';
import { ApiError } from '../common/api';
import { first } from '../common/sql';
import { Queryable } from '../domain/repositories/UnitOfWork';

export const firstQuarterlyDiscountPercent = 10;

export async function hasPurchasedQuarterly(db: Queryable, customerId: string) {
  const {rows} = await db.query(`
    SELECT EXISTS (
      SELECT 1 FROM customer_packages cp
      WHERE cp.customer_id=$1 AND cp.months=3 AND (
        cp.status IN ('active','expired') OR EXISTS (
          SELECT 1 FROM payments p WHERE p.customer_package_id=cp.id
            AND (p.status IN ('paid','refunded') OR p.paid_at IS NOT NULL)
        )
      )
    ) AS purchased`, [customerId]);
  return rows[0]?.purchased === true;
}

export async function lockQuarterlyCheckout(db: Queryable, customerId: string) {
  await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['quarterly-checkout:'+customerId]);
  const {rows} = await db.query(`
    SELECT 1 FROM payments p JOIN customer_packages cp ON cp.id=p.customer_package_id
    WHERE cp.customer_id=$1 AND cp.months=3
      AND p.status IN ('draft','pending','invoice_requested')
      AND cp.purchase_config->'pricingSnapshot'->>'firstQuarterlyPurchase'='true'
    LIMIT 1`, [customerId]);
  if (rows.length) throw new ApiError(409,'quarterly_invoice_pending','У вас уже есть счёт на первый квартальный пакет. Оплатите или отмените его перед новой покупкой.');
}

export async function packageQuote(db: Queryable, input: Record<string, any>) {
  const pkg = first<any>((await db.query('SELECT * FROM catalog_packages WHERE id=$1 AND active=TRUE', [input.packageId])).rows);
  if (!pkg) throw new ApiError(404, 'package_not_found', 'Пакет не найден.');
  if (Number(pkg.cleaning_count) <= 0 || Number(pkg.months) <= 0) throw new ApiError(400,'invalid_package','Проверьте настройки пакета.');
  const area = Number(input.area);
  if (!Number.isFinite(area) || area <= 0 || area > 10000) throw new ApiError(400, 'area_required', 'Укажите площадь квартиры.');
  let visits = Number(pkg.cleaning_count);
  const rate = Number(pkg.price_per_m2);
  if (pkg.features?.isQuarterly) {
    visits = Number(input.cleaningsPerMonth ?? pkg.cleaning_count);
    if (![2,4,8].includes(visits)) throw new ApiError(400,'invalid_frequency','Выберите 2, 4 или 8 уборок в месяц.');
    // Quarterly has its own administrator-controlled per-visit area rate.
    // Changing the number of visits must not substitute a monthly tariff.
  }
  const cleaningCount = visits * Number(pkg.months);
  const base = Math.round((Number(pkg.base_price) + rate * area) * cleaningCount);
  const selected = Array.isArray(input.addonsDetailed) ? input.addonsDetailed : [];
  if (!packageAllowsAddons(pkg) && selected.length) throw new ApiError(400, 'package_addons_unavailable', 'Для этого тарифа дополнительные услуги недоступны. Уберите их из расчёта.');
  if (selected.length > 100) throw new ApiError(400, 'invalid_addons', 'Слишком много дополнительных услуг.');
  const addons = [];
  const ids = new Set<string>();
  for (const item of selected) {
    const id = String(item.id ?? item.key ?? '');
    if (ids.has(id)) throw new ApiError(400, 'invalid_addons', 'Услуга указана дважды.');
    ids.add(id);
    const quantity = Number(item.quantity ?? 1);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) throw new ApiError(400, 'invalid_addons', 'Проверьте количество услуг.');
    const addon = first<any>((await db.query('SELECT * FROM catalog_addons WHERE id=$1 AND active=TRUE', [id])).rows);
    if (!addon) throw new ApiError(400, 'invalid_addons', 'Дополнительная услуга недоступна.');
    const unit = Number(addon.price) * (['per_m2','per_sqm'].includes(addon.pricing_type) ? area : 1);
    const total = Math.round(unit * quantity * (addon.pricing_type === 'per_visit' ? cleaningCount : 1));
    addons.push({id, durationMinutes: addon.paid_separately ? 0 : Number(addon.duration_minutes ?? 0) * quantity, pricingType: addon.pricing_type, title: addon.title_ru, quantity, unitPrice: Number(addon.price), price: unit, total, separate: addon.paid_separately});
  }
  const addonTotal = addons.filter(item=>!item.separate).reduce((sum, item) => sum + item.total, 0);
  const separateAddons=addons.filter(item=>item.separate);
  const quarterly = pkg.features?.isQuarterly === true;
  const firstQuarterlyPurchase = quarterly &&
    (!input.customerId || !await hasPurchasedQuarterly(db,input.customerId));
  const discountPercent = quarterly
    ? (firstQuarterlyPurchase ? firstQuarterlyDiscountPercent : 0)
    : Math.max(0, Math.min(100, Number(pkg.features?.discountPercent ?? 0)));
  const discountRate = discountPercent / 100;
  const discountAmount = Math.round(base * discountRate);
  const tierDiscountPercent=input.customerId&&!firstQuarterlyPurchase?await customerTierDiscount(db,input.customerId):0;
  const tierDiscountAmount=Math.round((base+addonTotal-discountAmount)*tierDiscountPercent/100);
  const referralPercent = input.customerId && !quarterly ? await referralDiscount(db, input.customerId) : 0;
  const referralAmount = Math.round((base + addonTotal - discountAmount-tierDiscountAmount) * referralPercent / 100);
  return {area, ...(isPostRenovation(pkg)?{estimatedDurationMinutes:Math.max(1,Math.round(area*25)),minimumBookingLeadHours:24}:{}), ...(isManuallyDispatchedCleaning(pkg)?{minimumBookingLeadDays:2}:{}), packageSnapshot:pkg, packageSnapshotSource:'purchase', pricingSnapshot:{basePrice:Number(pkg.base_price),pricePerM2:rate,cleaningCount,discountRate,firstQuarterlyPurchase,tierDiscountPercent,tierDiscountAmount,referralDiscountPercent:referralPercent,addons},referralDiscountPercent: referralPercent, referralDiscountAmount: referralAmount, packageId: pkg.id, perCleaningPrice: Math.round(base / cleaningCount), cleaningCount,
    cleaningsPerMonth: visits, billingPeriodMonths: Number(pkg.months), subtotal: base + addonTotal, monthlyPrice: base + addonTotal - discountAmount - tierDiscountAmount - referralAmount,
    discountRate, packageDiscountAmount:discountAmount,tierDiscountPercent,tierDiscountAmount, discountAmount:discountAmount+tierDiscountAmount, addonTotalPrice: addonTotal, addonsBillableTotal: addonTotal,
    addonsSeparatePaymentTotal: separateAddons.reduce((sum,item)=>sum+item.total,0), separatePaymentAddons: separateAddons, addons};
}
