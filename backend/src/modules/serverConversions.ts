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

export async function installReport(db: Database) {
  return (await db.query(`
    WITH opens AS (
      SELECT f.*,u.created_at BETWEEN opened_at-interval '1 minute' AND linked_at AS registered
      FROM mobile_first_opens f LEFT JOIN app_users u ON u.id=f.customer_id
      WHERE opened_at>=now()-interval '90 days' AND f.fresh
        AND (u.id IS NULL OR (NOT u.store_review_only AND u.deleted_at IS NULL))
    ), sales AS (
      SELECT DISTINCT ON(p.id) f.id,p.amount
      FROM payments p JOIN opens f ON f.customer_id=p.customer_id
        AND p.created_at>=f.linked_at AND p.created_at<f.opened_at+interval '30 days'
      WHERE p.amount>0 AND p.provider IN ('kaspi','bcc') AND p.status='paid'
        AND p.applied_at IS NOT NULL AND p.paid_at IS NOT NULL
      ORDER BY p.id,f.opened_at DESC,f.id
    ), totals AS (
      SELECT id,count(*) AS payments,sum(amount) AS revenue FROM sales GROUP BY id
    )
    SELECT f.platform,f.tags->>'utm_source' AS source,f.tags->>'utm_campaign' AS campaign,
      count(*)::int AS first_opens,count(DISTINCT f.customer_id)::int AS customers,
      count(DISTINCT f.customer_id) FILTER (WHERE f.registered)::int AS registrations,
      count(DISTINCT f.customer_id) FILTER (WHERE t.id IS NOT NULL)::int AS buyers,
      coalesce(sum(t.payments),0)::int AS payments,coalesce(sum(t.revenue),0)::text AS revenue_kzt
    FROM opens f LEFT JOIN totals t ON t.id=f.id GROUP BY 1,2,3 ORDER BY first_opens DESC
  `)).rows;
}

export async function conversionHistory(db:Database,id:string){
  return (await db.query(`
    SELECT * FROM (
      SELECT opened_at AS at_time,CASE WHEN fresh THEN 'first_open' ELSE 'existing_install' END AS event,
        tags->>'utm_campaign' AS campaign,NULL::uuid AS reference,NULL::numeric AS amount
      FROM mobile_first_opens WHERE customer_id=$1
      UNION ALL SELECT linked_at,'login',tags->>'utm_campaign',NULL,NULL FROM mobile_first_opens WHERE customer_id=$1
      UNION ALL SELECT created_at,'profile_created',NULL,NULL,NULL FROM app_users WHERE id=$1 AND role='customer'
      UNION ALL SELECT created_at,'order',NULL,id,NULL FROM service_orders WHERE customer_id=$1 AND status<>'draft'
      UNION ALL SELECT paid_at,'payment',NULL,id,amount FROM payments WHERE customer_id=$1
        AND status='paid' AND applied_at IS NOT NULL AND paid_at IS NOT NULL AND amount>0 AND provider IN ('kaspi','bcc')
    ) history ORDER BY at_time DESC LIMIT 500`,[id])).rows;
}
