import { Router } from 'express';
import { ApiError, asyncHandler, ok } from '../../common/api';
import { auth } from '../../common/auth';
import { Database } from '../../infrastructure/db/Database';

const filters: Readonly<Record<string, string>> = {
  all: 'TRUE',
  unpaid: "source='purchase' AND payment_status IN ('draft', 'invoice_requested', 'pending')",
  paid: "source='purchase' AND payment_status = 'paid'",
  awaiting_activation: "(source='purchase' AND payment_status='paid' OR source='campaign') AND redeemed_at IS NULL",
  activated: 'redeemed_at IS NOT NULL',
  cancelled: "source='purchase' AND payment_status = 'cancelled'",
  rejected: "source='purchase' AND payment_status = 'rejected'",
  refunded: "source='purchase' AND payment_status = 'refunded'",
};

export function adminCertificatesRouter(db: Database) {
  const router = Router();
  router.get('/admin/certificates', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    res.set('Cache-Control', 'no-store');
    const { status = 'all', q = '', offset = '0' } = req.query;
    if (typeof status !== 'string' || !Object.hasOwn(filters, status) ||
        typeof q !== 'string' || q.length > 150 || typeof offset !== 'string' ||
        !/^\d+$/.test(offset) || Number(offset) > 2147483647) {
      throw new ApiError(400, 'invalid_certificate_filter', 'Проверьте параметры поиска сертификатов.');
    }
    const search = q.trim().toLowerCase();
    const digits = /^[+\d\s()-]+$/.test(search) ? search.replace(/\D/g, '') : '';
    const phone = digits.length === 11 && digits.startsWith('8') ? '7' + digits.slice(1) : digits;
    const { rows } = await db.query(`
      WITH certificates AS (
        SELECT g.id,g.amount,g.created_at,g.issued_at,g.sent_at,g.redeemed_at,
          p.id AS payment_id,p.numeric_id AS payment_number,p.status::text AS payment_status,
          p.provider::text AS provider,p.paid_at,buyer.id AS purchaser_id,buyer.full_name AS purchaser_name,
          buyer.phone AS purchaser_phone,g.recipient_phone,COALESCE(redeemer.id,receiver.id) AS recipient_id,
          CASE WHEN g.recipient_id IS NOT NULL THEN redeemer.full_name ELSE receiver.full_name END AS recipient_name,
          'purchase'::text AS source
        FROM gift_certificates g JOIN payments p ON p.id=g.payment_id
        JOIN app_users buyer ON buyer.id=g.purchaser_id
        LEFT JOIN app_users redeemer ON redeemer.id=g.recipient_id
        LEFT JOIN app_users receiver ON receiver.phone=g.recipient_phone AND receiver.role='customer'
          AND receiver.is_phone_verified AND receiver.deleted_at IS NULL AND NOT receiver.store_review_only
          AND g.recipient_id IS NULL
        UNION ALL
        SELECT a.id,a.amount,a.created_at,a.created_at,NULL,a.redeemed_at,
          NULL::uuid,NULL::bigint,'campaign'::text,'campaign'::text,a.created_at,
          NULL::uuid,'DomLY'::text,NULL::text,u.phone,u.id,u.full_name,'campaign'::text
        FROM gift_certificate_campaign_awards a JOIN app_users u ON u.id=a.user_id
      )
      SELECT * FROM certificates
      WHERE (${filters[status]}) AND ($1 = '' OR
        strpos(lower(concat_ws(' ', purchaser_name,purchaser_phone,recipient_phone,
          recipient_name,id,payment_id,payment_number)), $1) > 0 OR
        ($2 <> '' AND (strpos(purchaser_phone, $2) > 0 OR strpos(recipient_phone, $2) > 0)))
      ORDER BY created_at DESC,id DESC LIMIT 26 OFFSET $3
    `, [search, phone, Number(offset)]);
    ok(res, { items: rows.slice(0, 25), hasMore: rows.length > 25 });
  }));
  return router;
}
