import {Router} from 'express';
import {ApiError,asyncHandler,ok} from '../../common/api';
import {auth} from '../../common/auth';
import {Database} from '../../infrastructure/db/Database';

const metrics = [
  'net','package_cash','addon_cash','packages','addons','bonus_addons',
  'bonus_spent','customers','new_customers','gross','refunds',
] as const;

// One fact definition serves the cards, chart and drill-down.
const facts = `
WITH bounds AS (
  SELECT $1::date::timestamp AT TIME ZONE 'Asia/Almaty' AS since,
         ($2::date+1)::timestamp AT TIME ZONE 'Asia/Almaty' AS until
), settled AS (
  SELECT p.id,p.numeric_id,p.customer_id,p.customer_package_id,p.order_id,
    p.amount,p.bonus_amount,p.provider,p.status,p.payload,p.updated_at,
    COALESCE(p.paid_at,p.approved_at,CASE WHEN p.status='paid' THEN p.created_at END) AS booked_at,
    CASE WHEN p.payload->>'kind' IN ('package_purchase','preorder_package_purchase','area_recalculation')
              OR (p.customer_package_id IS NOT NULL AND p.order_id IS NULL) THEN 'package'
         WHEN p.payload->>'kind' IN ('addon_request_payment','addon_edit_checkout')
              OR (p.order_id IS NOT NULL AND o.customer_package_id IS NOT NULL AND o.base_amount=0)
              OR (p.order_id IS NOT NULL AND o.base_amount=0 AND o.addon_amount>0) THEN 'addon'
         ELSE 'other' END AS category
  FROM payments p LEFT JOIN service_orders o ON o.id=p.order_id
  WHERE p.status IN ('paid','refunded')
), bundle_items AS (
  SELECT s.id,s.numeric_id,s.customer_id,s.booked_at,s.amount,s.bonus_amount,s.status,
    item.value->>'title' AS title,
    COALESCE((item.value->>'quantity')::numeric,1) AS quantity,
    (item.value->>'total')::numeric AS price,
    NULLIF(s.payload#>>'{quote,subtotal}','')::numeric
      - COALESCE(NULLIF(s.payload#>>'{quote,packageDiscountAmount}','')::numeric,0) AS subtotal
  FROM settled s
  CROSS JOIN LATERAL jsonb_array_elements(CASE
    WHEN jsonb_typeof(s.payload#>'{quote,addons}')='array' THEN s.payload#>'{quote,addons}'
    ELSE '[]'::jsonb END) item(value)
  WHERE s.category='package' AND s.booked_at IS NOT NULL
    AND item.value->>'separate' IS DISTINCT FROM 'true'
    AND item.value->>'total' ~ '^[0-9]+([.][0-9]+)?$'
    AND COALESCE(item.value->>'quantity','1') ~ '^[0-9]+([.][0-9]+)?$'
    AND s.payload#>>'{quote,subtotal}' ~ '^[0-9]+([.][0-9]+)?$'
    AND COALESCE(s.payload#>>'{quote,packageDiscountAmount}','0') ~ '^[0-9]+([.][0-9]+)?$'
), bundle_totals AS (
  SELECT id,SUM(price) AS addons,MAX(subtotal) AS subtotal FROM bundle_items GROUP BY id
), money AS (
  SELECT s.id,s.numeric_id,s.customer_id,s.booked_at AS occurred_at,s.amount AS value,
    s.category,false AS refund, s.provider::text AS provider,
    COALESCE(k.name_ru,CASE s.category WHEN 'addon' THEN 'Допуслуги' ELSE 'Оплата' END) AS title
  FROM settled s LEFT JOIN customer_packages cp ON cp.id=s.customer_package_id
  LEFT JOIN catalog_packages k ON k.id=cp.package_id
  WHERE s.booked_at IS NOT NULL AND s.amount>0
  UNION ALL
  SELECT s.id,s.numeric_id,s.customer_id,
    COALESCE(ev.created_at,s.updated_at),
    LEAST(s.amount,COALESCE(
      CASE WHEN reported.amount ~ '^[0-9]+([.][0-9]+)?$' THEN reported.amount::numeric END,s.amount)),
    s.category,true,s.provider::text,'Возврат по платежу'
  FROM settled s
  LEFT JOIN LATERAL (
    SELECT e.created_at FROM payment_events e
    WHERE e.payment_id=s.id AND e.event_type='refund_requested' AND e.status='refunded'
    ORDER BY e.created_at DESC LIMIT 1
  ) ev ON true
  CROSS JOIN LATERAL (SELECT COALESCE(s.payload->>'refundAmount',
    s.payload#>>'{refund,providerPayload,amount}',s.payload#>>'{refund,providerPayload,AMOUNT}') AS amount) reported
  WHERE s.status='refunded' AND s.amount>0 AND s.booked_at IS NOT NULL
), package_sales AS (
  SELECT DISTINCT ON (s.customer_package_id) s.id,s.numeric_id,s.customer_id,s.booked_at,
    COALESCE(k.name_ru,'Пакет') AS title
  FROM settled s
  JOIN customer_packages cp ON cp.id=s.customer_package_id
  LEFT JOIN catalog_packages k ON k.id=cp.package_id
  WHERE s.category='package' AND s.booked_at IS NOT NULL
    AND (s.payload->>'kind') IS DISTINCT FROM 'area_recalculation'
  ORDER BY s.customer_package_id,(s.id=cp.purchase_payment_id) DESC NULLS LAST,s.booked_at,s.id
), addon_sales AS (
  SELECT a.id,o.numeric_id,o.customer_id,a.quantity,a.created_at,k.title_ru,
    CASE WHEN a.price>0 AND a.payment_status='paid' AND NOT a.paid_separately
      AND p.category='addon' AND p.provider='bonus' AND p.amount=0 AND p.bonus_amount>0
      THEN p.booked_at END AS bonus_at
  FROM order_addons a JOIN catalog_addons k ON k.id=a.addon_id
  JOIN service_orders o ON o.id=a.order_id
  LEFT JOIN settled p ON p.id=a.settled_payment_id AND p.status='paid'
  WHERE a.requires_customer_approval IS DISTINCT FROM true
    AND (a.payment_status IN ('paid','pending') OR (a.paid_separately AND a.payment_status='draft'))
    AND o.status NOT IN ('draft','cancelled','canceled')
), historical_bonus AS (
  -- Older checkouts had no item link. Attribute items only when there is one
  -- unambiguous settlement and its bonus equals the complete paid item total.
  SELECT p.id,p.numeric_id,p.customer_id,p.booked_at,p.order_id
  FROM settled p
  WHERE p.status='paid' AND p.category='addon' AND p.provider='bonus'
    AND p.amount=0 AND p.bonus_amount>0 AND p.booked_at IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM settled other WHERE other.order_id=p.order_id AND other.id<>p.id)
    AND NOT EXISTS (SELECT 1 FROM order_addons a WHERE a.order_id=p.order_id AND a.settled_payment_id IS NOT NULL)
    AND p.bonus_amount=(SELECT SUM(a.price*a.quantity) FROM order_addons a
      WHERE a.order_id=p.order_id AND a.payment_status='paid' AND NOT a.paid_separately AND a.price>0
        AND a.requires_customer_approval IS DISTINCT FROM true)
    AND NOT EXISTS (SELECT 1 FROM order_addons a WHERE a.order_id=p.order_id AND a.payment_status='paid'
       AND NOT a.paid_separately AND a.price>0 AND a.created_at>p.booked_at)
), events AS (
  SELECT m.id,m.numeric_id,m.customer_id,m.occurred_at,m.title,m.provider,
    types.metric,CASE WHEN m.refund AND types.metric='net' THEN -m.value ELSE m.value END AS value
  FROM money m
  CROSS JOIN LATERAL unnest(CASE WHEN m.refund THEN ARRAY['refunds','net']
    WHEN m.category='package' THEN ARRAY['gross','net']
    WHEN m.category='addon' THEN ARRAY['gross','net','addon_cash']
    ELSE ARRAY['gross','net'] END) types(metric)
  UNION ALL
  SELECT m.id,m.numeric_id,m.customer_id,m.occurred_at,m.title,m.provider,split.metric,split.value
  FROM money m LEFT JOIN bundle_totals b ON b.id=m.id
  CROSS JOIN LATERAL (SELECT CASE WHEN b.subtotal>0 THEN ROUND(m.value*LEAST(1,b.addons/b.subtotal),2) ELSE 0 END AS addon_value) a
  CROSS JOIN LATERAL (VALUES ('addon_cash',a.addon_value),('package_cash',m.value-a.addon_value)) split(metric,value)
  WHERE NOT m.refund AND m.category='package' AND split.value>0
  UNION ALL SELECT id,numeric_id,customer_id,booked_at,title,NULL,'packages',1 FROM package_sales
  UNION ALL SELECT id,numeric_id,customer_id,created_at,title_ru,NULL,'addons',quantity FROM addon_sales
  UNION ALL SELECT id,numeric_id,customer_id,bonus_at,title_ru,NULL,'bonus_addons',quantity
    FROM addon_sales WHERE bonus_at IS NOT NULL
  UNION ALL SELECT a.id,a.numeric_id,a.customer_id,p.booked_at,a.title_ru,NULL,'bonus_addons',a.quantity
    FROM historical_bonus p JOIN order_addons item ON item.order_id=p.order_id
    JOIN addon_sales a ON a.id=item.id
    WHERE item.payment_status='paid' AND NOT item.paid_separately AND item.price>0
  UNION ALL SELECT id,numeric_id,customer_id,booked_at,COALESCE(title,'Допуслуга в пакете'),NULL,'bonus_addons',quantity
    FROM bundle_items WHERE status='paid' AND amount=0 AND bonus_amount>0 AND price>0
  UNION ALL SELECT i.id,MAX(i.numeric_id),MAX(i.customer_id::text)::uuid,MAX(i.booked_at),'Списание за допуслуги в пакете',NULL,'bonus_spent',
    ROUND(MAX(i.bonus_amount)*LEAST(1,MAX(b.addons)/NULLIF(MAX(b.subtotal),0)),2)
    FROM bundle_items i JOIN bundle_totals b ON b.id=i.id
    WHERE i.bonus_amount>0 AND b.subtotal>0 AND b.addons>0 GROUP BY i.id
  UNION ALL SELECT id,numeric_id,customer_id,booked_at,'Списание за допуслуги',provider::text,'bonus_spent',bonus_amount
    FROM settled WHERE category='addon' AND bonus_amount>0 AND booked_at IS NOT NULL
  UNION ALL SELECT u.id,u.numeric_id,u.id,u.created_at,'Регистрация',NULL,types.metric,1
    FROM app_users u CROSS JOIN (VALUES ('customers'),('new_customers')) AS types(metric)
    WHERE u.role='customer' AND u.deleted_at IS NULL AND NOT u.store_review_only
), period_events AS (
  SELECT e.* FROM events e LEFT JOIN app_users owner ON owner.id=e.customer_id CROSS JOIN bounds b
  WHERE owner.store_review_only IS NOT TRUE AND e.occurred_at IS NOT NULL AND (b.until IS NULL OR e.occurred_at<b.until)
    AND (e.metric='customers' OR b.since IS NULL OR e.occurred_at>=b.since)
)`;

function dateParam(value: unknown): string | null {
  if (value === undefined) return null;
  if (typeof value==='string' && /^[2][0-9]{3}-[0-9]{2}-[0-9]{2}$/.test(value)) {
    const parsed=new Date(value);
    if (Number.isFinite(+parsed) && parsed.toISOString().slice(0,10)===value) return value;
  }
  throw new ApiError(400,'invalid_finance_date','Укажите корректные даты отчёта.');
}

export function adminFinanceRouter(db: Database) {
  const router=Router();
  const root='/admin/finance';
  router.use(root, auth(['admin','superadmin']), (_req,res,next)=>{
    res.set('Cache-Control','no-store');
    next();
  });
  router.get(root,asyncHandler(async(req,res)=>{
    const from=dateParam(req.query.from), to=dateParam(req.query.to);
    if (from && to && from>to) throw new ApiError(400,'invalid_finance_date','Дата начала позже даты окончания.');
    const metric=req.query.metric;
    if (metric !== undefined) {
      if (!metrics.some(key=>key===metric)) throw new ApiError(400,'invalid_finance_metric','Неизвестный показатель.');
      const offset=Number(req.query.offset??0);
      if (!Number.isSafeInteger(offset) || offset<0) throw new ApiError(400,'invalid_offset','Некорректная страница.');
      const day=dateParam(req.query.day);
      const rows=(await db.query(facts+`
        SELECT e.id,e.numeric_id,e.occurred_at,e.title,e.provider,e.value,u.full_name AS customer_name
        FROM period_events e LEFT JOIN app_users u ON u.id=e.customer_id
        WHERE e.metric=$3 AND ($5::date IS NULL OR e.occurred_at >= $5::timestamp AT TIME ZONE 'Asia/Almaty')
          AND ($6::date IS NULL OR e.occurred_at < ($6::date+1)::timestamp AT TIME ZONE 'Asia/Almaty')
        ORDER BY e.occurred_at DESC,e.id DESC,e.title,e.value LIMIT 26 OFFSET $4
      `,[from,to,metric,offset,day,dateParam(req.query.through)??day])).rows;
      ok(res,{items:rows.slice(0,25),hasMore:rows.length>25});
      return;
    }
    const row=(await db.query(facts+`, groups AS (
      SELECT metric,SUM(value) AS value FROM period_events GROUP BY metric
    ), scale AS (
      SELECT CASE WHEN COALESCE($2::date,(NOW() AT TIME ZONE 'Asia/Almaty')::date)
        - COALESCE($1::date,MIN((occurred_at AT TIME ZONE 'Asia/Almaty')::date))<=45
        THEN 'day' WHEN $1::date IS NOT NULL AND $2::date-$1::date<=120 THEN 'week' ELSE 'month' END AS unit
      FROM period_events WHERE metric='gross'
    ), buckets AS (
      SELECT date_trunc(s.unit,e.occurred_at AT TIME ZONE 'Asia/Almaty')::date AS day,
        SUM(e.value) AS value, s.unit
      FROM period_events e CROSS JOIN scale s WHERE e.metric='gross' GROUP BY 1,s.unit
    )
    SELECT COALESCE((SELECT json_object_agg(metric,value) FROM groups),'{}'::json) AS metrics,
      COALESCE((SELECT json_agg(json_build_object('day',day,'value',value,'through',
        CASE unit WHEN 'week' THEN day+6 WHEN 'month' THEN (day+INTERVAL '1 month - 1 day')::date ELSE day END)
        ORDER BY day) FROM buckets),'[]'::json) AS series
    `,[from,to])).rows[0];
    ok(res,row);
  }));
  return router;
}
