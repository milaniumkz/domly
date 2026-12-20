import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

import { Queryable } from '../domain/repositories/UnitOfWork';
import { ApiError } from '../common/api';
import { Database } from '../infrastructure/db/Database';
import { normalizePhone, NotificationService } from './domainServices';

export const giftSetting = 'giftCertificatesEnabled';

export async function giftsEnabled(db: Database) {
  return (await db.query('SELECT value FROM app_settings WHERE key=$1', [giftSetting])).rows[0]?.value === true;
}

const defaultGiftLimits = {minAmount: 1, maxAmount: 1_000_000};

export async function giftConfig(db: Database) {
  const rows = (await db.query(
    'SELECT key,value FROM app_settings WHERE key=ANY($1)',
    [[giftSetting, 'giftCertificatesPresentation']],
  )).rows;
  const settings = rows.find(row => row.key === 'giftCertificatesPresentation')?.value;
  const min = settings?.minAmount;
  const max = settings?.maxAmount;
  const limits = Number.isInteger(min) && Number.isInteger(max) && min >= 1 && min <= max && max <= 1_000_000
    ? {minAmount:min, maxAmount:max}
    : defaultGiftLimits;
  const wording = (value: unknown, fallback: string) =>
    typeof value === 'string' && value.trim() && value.trim().length <= 180 ? value.trim() : fallback;
  return {
    enabled: rows.find(row => row.key === giftSetting)?.value === true,
    ...limits,
    title: wording(settings?.title, 'Подарите уборку'),
    purchaseHint: wording(settings?.purchaseHint, 'После оплаты получателю автоматически отправится уведомление в DomLY или сообщение в WhatsApp.'),
  };
}

export function giftInput(body: Record<string, unknown>, limits = defaultGiftLimits) {
  const amount = body.amount;
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < limits.minAmount || amount > limits.maxAmount) {
    throw new ApiError(400, 'invalid_gift_amount', `Введите сумму от ${limits.minAmount} до ${limits.maxAmount} ₸.`);
  }
  const phone = normalizePhone(String(body.recipientPhone ?? ''));
  if (!/^\+7\d{10}$/.test(phone)) throw new ApiError(400, 'invalid_gift_phone', 'Укажите номер телефона получателя.');
  return { amount, phone };
}

export async function issueGift(db: Database, paymentId: string) {
  return (await db.query(`UPDATE gift_certificates g SET issued_at=NOW(),share_enabled=NOT EXISTS(
      SELECT 1 FROM app_users u WHERE u.phone=g.recipient_phone AND u.role='customer' AND u.is_phone_verified
        AND u.deleted_at IS NULL AND NOT u.store_review_only)
    WHERE payment_id=$1 AND issued_at IS NULL
      AND EXISTS (SELECT 1 FROM payments p WHERE p.id=g.payment_id AND p.status='paid') RETURNING g.id,g.share_enabled`, [paymentId])).rows[0];
}

export async function sendGift(db: Database, notifications: NotificationService, purchaserId: string, giftId: string) {
  return db.atomic(async () => {
    const gift = (await db.query(`SELECT g.id,u.id AS recipient_id FROM gift_certificates g
      JOIN payments p ON p.id=g.payment_id
      JOIN app_users u ON u.phone=g.recipient_phone AND u.role='customer' AND u.is_phone_verified
      AND u.deleted_at IS NULL AND NOT u.store_review_only
      WHERE g.id=$1 AND g.purchaser_id=$2 AND g.issued_at IS NOT NULL AND p.status='paid' FOR UPDATE OF u`,
      [giftId,purchaserId])).rows[0];
    if (!gift) throw new ApiError(404,'gift_recipient_unavailable','Получатель недоступен. Обновите список сертификатов.');
    await notifications.create({
      userId:gift.recipient_id,titleRu:'Вам подарили уборку!',titleKk:'Сізге тазалық қызметін сыйлады!',
      bodyRu:'Откройте подарочный сертификат DomLY.',bodyKk:'DomLY сыйлық сертификатын ашыңыз.',
      targetType:'gift_certificate',targetId:gift.id,dedupeKey:`gift-${gift.id}`,
    });
    await db.query('UPDATE gift_certificates SET sent_at=COALESCE(sent_at,NOW()) WHERE id=$1',[gift.id]);
    await activateGiftsForEligibleArea(db,gift.recipient_id);
    return {sent:true};
  });
}

export async function giftAccount(db: Queryable, userId: string) {
  return (await db.query(`SELECT id,phone,created_at,gift_balance FROM app_users
    WHERE id=$1 AND role='customer' AND is_phone_verified AND deleted_at IS NULL AND NOT store_review_only`, [userId])).rows[0];
}

export async function redeemGift(db: Database, userId: string, giftId: string) {
  return db.atomic(async () => {
    await db.query('SELECT id FROM app_users WHERE id=$1 FOR UPDATE', [userId]);
    const user = await giftAccount(db, userId);
    const gift = user && (await db.query(`SELECT g.* FROM gift_certificates g JOIN payments p ON p.id=g.payment_id
      WHERE g.id=$1 AND g.recipient_phone=$2 AND g.issued_at IS NOT NULL AND p.status='paid' AND (g.sent_at IS NOT NULL OR g.share_enabled) FOR UPDATE OF g`,
      [giftId, user.phone])).rows[0];
    const campaignGift = !gift && user && (await db.query(`SELECT a.* FROM gift_certificate_campaign_awards a
      WHERE a.id=$1 AND a.user_id=$2 FOR UPDATE`, [giftId,userId])).rows[0];
    if (!gift && !campaignGift) throw new ApiError(404, 'gift_not_found', 'Сертификат не найден.');
    const selectedGift = gift ?? campaignGift;
    if (selectedGift.redeemed_at) return { balance: Number(user.gift_balance) };
    if (!await hasGiftEligibleArea(db,userId)) throw new ApiError(409, 'gift_area_required', 'Добавьте адрес и подтвердите площадь, чтобы активировать сертификат.');
    if (campaignGift) return creditCampaignGift(db,user,campaignGift);
    return creditGift(db,user,gift);
  });
}

type GiftRecipient = { id:string; created_at:Date };
type RedeemableGift = { id:string; amount:number; payment_id:string; purchaser_id:string; created_at:Date };

async function creditGift(db: Queryable, user: GiftRecipient, gift: RedeemableGift) {
  const userId = user.id;
  const balance = (await db.query(`UPDATE app_users SET bonus_balance=bonus_balance+$2,gift_balance=gift_balance+$2,updated_at=NOW()
    WHERE id=$1 RETURNING bonus_balance,gift_balance`, [userId, gift.amount])).rows[0];
  await db.query(`INSERT INTO bonus_transactions(user_id,payment_id,type,amount,balance_after,reason_ru,gift_amount)
    VALUES($1,$2,'accrual',$3,$4,'Подарочный сертификат DomLY',$3)`, [userId, gift.payment_id, gift.amount, balance.bonus_balance]);
  await db.query('UPDATE gift_certificates SET recipient_id=$2,redeemed_at=NOW() WHERE id=$1', [gift.id, userId]);
  // The first package purchase qualifies a new referral under the standard DomLY rules.
  await db.query(`INSERT INTO user_referrals(customer_id,inviter_id)
    SELECT $1::uuid,$2::uuid WHERE $1::uuid<>$2::uuid AND $3::timestamptz>=$4::timestamptz ON CONFLICT DO NOTHING`,
    [userId, gift.purchaser_id, user.created_at, gift.created_at]);
  return { balance: Number(balance.gift_balance) };
}

type CampaignGift = { id:string; amount:number };

async function creditCampaignGift(db: Queryable, user: GiftRecipient, gift: CampaignGift) {
  const balance = (await db.query(`UPDATE app_users SET bonus_balance=bonus_balance+$2,gift_balance=gift_balance+$2,updated_at=NOW()
    WHERE id=$1 RETURNING bonus_balance,gift_balance`, [user.id,gift.amount])).rows[0];
  await db.query(`INSERT INTO bonus_transactions(user_id,type,amount,balance_after,reason_ru,gift_amount)
    VALUES($1,'accrual',$2,$3,'Новогодний подарочный сертификат DomLY',$2)`, [user.id,gift.amount,balance.bonus_balance]);
  await db.query('UPDATE gift_certificate_campaign_awards SET redeemed_at=NOW() WHERE id=$1 AND user_id=$2', [gift.id,user.id]);
  return {balance:Number(balance.gift_balance)};
}

// A completed cleaning at the same saved address is also sufficient for gifts:
// the customer has already been served there, so do not send them through area verification again.
export async function hasGiftEligibleArea(db: Queryable, userId: string) {
  return Boolean((await db.query(`SELECT 1 FROM customer_addresses a WHERE a.user_id=$1 AND (
    a.verified_area>0 OR EXISTS(SELECT 1 FROM service_orders o
      WHERE o.customer_id=a.user_id AND o.address_id=a.id AND o.status='completed'
        AND COALESCE(NULLIF(o.area,0),NULLIF(a.area,0))>0)
  ) LIMIT 1`,[userId])).rows.length);
}

// All callers hold the recipient account lock.
export async function activateGiftsForEligibleArea(db: Queryable, userId: string) {
  const user = await giftAccount(db,userId);
  if (!user || !await hasGiftEligibleArea(db,userId)) return;
  const gifts = (await db.query<RedeemableGift>(`SELECT g.* FROM gift_certificates g
    JOIN payments p ON p.id=g.payment_id
    WHERE g.recipient_phone=$1 AND g.issued_at IS NOT NULL AND g.redeemed_at IS NULL
      AND p.status='paid' AND (g.sent_at IS NOT NULL OR g.share_enabled)
    ORDER BY g.created_at,g.id FOR UPDATE OF g`, [user.phone])).rows;
  for (const gift of gifts) await creditGift(db,user,gift);
  const campaignGifts = (await db.query<CampaignGift>(`SELECT id,amount FROM gift_certificate_campaign_awards
    WHERE user_id=$1 AND redeemed_at IS NULL ORDER BY created_at,id FOR UPDATE`, [userId])).rows;
  for (const gift of campaignGifts) await creditCampaignGift(db,user,gift);
}

export async function renderGiftCertificate(amount: number, phone: string) {
  const source = await readFile(path.resolve(__dirname, '../../assets/gift-certificate.pdf'));
  const pdf = await PDFDocument.load(source);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const page = pdf.getPages()[0];
  const label = new Intl.NumberFormat('ru-KZ').format(amount).replace(/\s/g, ' ');
  const color = rgb(.51,.23,.15);
  const x = 55 + bold.widthOfTextAtSize(label, 23) + 8;
  page.drawText(label, {x:55,y:244,size:23,font:bold,color});
  for (const [x1,y1,x2,y2] of [[0,17,15,17],[0,13,15,13],[7.5,13,7.5,0]]) {
    page.drawLine({start:{x:x+x1,y:244+y1},end:{x:x+x2,y:244+y2},thickness:1.7,color});
  }
  page.drawText(phone, {x:50,y:49,size:12,font:bold,color:rgb(.10,.20,.17)});
  return pdf.save();
}
