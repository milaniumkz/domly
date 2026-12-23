import { Database } from '../infrastructure/db/Database';

// Read-only report. Never join orders to payments by customer alone.
export async function serverConversions(db: Database) {
  return (await db.query(`
    WITH customers AS (
      SELECT id,created_at,is_phone_verified FROM app_users
      WHERE role='customer' AND NOT store_review_only
    ), paid AS (
      SELECT p.id,p.customer_id,p.customer_package_id,p.amount,
        (p.paid_at AT TIME ZONE 'Asia/Almaty')::date AS day,
        row_number() OVER (PARTITION BY p.customer_id ORDER BY p.paid_at,p.id) AS purchase_no
      FROM payments p JOIN customers c ON c.id=p.customer_id
      WHERE p.status='paid' AND p.paid_at IS NOT NULL AND p.applied_at IS NOT NULL
        AND p.amount>0 AND p.provider IN ('kaspi','bcc')
    ), sales AS (
      SELECT p.day,count(*)::int AS payments,sum(p.amount) AS revenue_kzt,
        count(DISTINCT p.customer_id)::int AS buyers,
        count(*) FILTER (WHERE p.purchase_no>1)::int AS repeat_payments,
        count(*) FILTER (WHERE cp.id IS NOT NULL)::int AS packages,
        count(*) FILTER (WHERE g.id IS NOT NULL)::int AS certificates
      FROM paid p
      LEFT JOIN customer_packages cp ON cp.id=p.customer_package_id AND cp.purchase_payment_id=p.id
      LEFT JOIN gift_certificates g ON g.payment_id=p.id AND g.issued_at IS NOT NULL
      GROUP BY p.day
    ), signups AS (
      SELECT (created_at AT TIME ZONE 'Asia/Almaty')::date AS day,count(*)::int AS registrations
      FROM customers WHERE is_phone_verified GROUP BY 1
    ), bookings AS (
      SELECT (o.created_at AT TIME ZONE 'Asia/Almaty')::date AS day,count(*)::int AS orders
      FROM service_orders o JOIN customers c ON c.id=o.customer_id WHERE o.status<>'draft' GROUP BY 1
    )
    SELECT day::text AS date,coalesce(registrations,0) AS registrations,
      coalesce(orders,0) AS orders,coalesce(payments,0) AS payments,
      coalesce(revenue_kzt,0)::text AS revenue_kzt,coalesce(buyers,0) AS buyers,
      coalesce(repeat_payments,0) AS repeat_payments,coalesce(packages,0) AS packages,
      coalesce(certificates,0) AS certificates
    FROM signups FULL JOIN bookings USING(day) FULL JOIN sales USING(day)
    ORDER BY day DESC LIMIT 365
  `)).rows;
}
