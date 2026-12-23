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

import {createHash,randomUUID} from 'node:crypto';
import type {Request,Response} from 'express';

const cookie='__Host-domlyVisit';
const hash=(token:string)=>createHash('sha256').update(token).digest('hex');
const options={secure:true,httpOnly:true,sameSite:'lax' as const,path:'/'};

export async function campaignLink(db:Database,req:Request,res:Response){
  const campaign=String(req.params.campaign);
  if(!/^[a-z0-9_-]{1,64}$/.test(campaign)) return res.sendStatus(400);
  res.set({'Cache-Control':'private, no-store','Referrer-Policy':'no-referrer'});
  if(req.method==='GET' && !/bot|crawler|spider|facebookexternalhit|whatsapp|preview/i.test(req.get('user-agent')||'')
     && !/prefetch/i.test((req.get('purpose')||'')+(req.get('sec-purpose')||''))){
    const token=randomUUID();
    try{
      await db.query('INSERT INTO conversion_visits(campaign,token_hash) VALUES($1,$2)',[campaign,hash(token)]);
      res.cookie(cookie,token,{...options,maxAge:7*86400000});
    } catch { console.warn('Campaign visit unavailable'); }
  }
  res.redirect(302,'/customer/');
}

export function identifyVisit(db:Database,req:Request,res:Response,user:any,kind:'registration'|'login'|'session'){
  if(user?.role!=='customer') return;
  const token=req.headers.cookie?.split(';').map(part=>part.trim()).find(part=>part.startsWith(cookie+'='))?.slice(cookie.length+1);
  const digest=token && /^[a-f0-9-]{36}$/.test(token)?hash(token):null;
  if(!digest && kind==='session')return;
  if(digest)res.clearCookie(cookie,options);
  // Successful login must remain independent of analytics availability.
  void db.query(`WITH linked AS (
    UPDATE conversion_visits SET customer_id=$1,identified_at=now(),kind=$2,token_hash=NULL
    WHERE token_hash=$3 AND customer_id IS NULL AND visited_at>now()-interval '7 days' RETURNING id
  ) INSERT INTO conversion_visits(customer_id,identified_at,kind)
    SELECT $1,now(),$2 WHERE $2<>'session' AND NOT EXISTS(SELECT 1 FROM linked)`,
    [user.id,kind,digest]).catch(()=>console.warn('Conversion login unavailable'));
}

export async function campaignReport(db:Database){
  return (await db.query(`
    WITH visits AS (
      SELECT v.* FROM conversion_visits v LEFT JOIN app_users u ON u.id=v.customer_id
      WHERE v.campaign IS NOT NULL AND v.visited_at>=now()-interval '90 days'
        AND (u.id IS NULL OR (NOT u.store_review_only AND u.deleted_at IS NULL))
    ), sales AS (
      SELECT DISTINCT ON(p.id) v.id AS visit,p.amount,p.customer_id
      FROM payments p JOIN visits v ON v.customer_id=p.customer_id
        AND p.created_at>=v.identified_at AND p.created_at<v.visited_at+interval '30 days'
      WHERE p.amount>0 AND p.provider IN ('kaspi','bcc') AND p.status='paid'
        AND p.applied_at IS NOT NULL AND p.paid_at IS NOT NULL
      ORDER BY p.id,v.visited_at DESC,v.id
    ), totals AS (
      SELECT visit,count(*) AS payments,sum(amount) AS revenue FROM sales GROUP BY visit
    )
    SELECT v.campaign,count(*)::int AS visits,count(DISTINCT v.customer_id)::int AS customers,
      count(*) FILTER (WHERE v.kind='registration')::int AS registrations,
      count(DISTINCT v.customer_id) FILTER (WHERE t.visit IS NOT NULL)::int AS buyers,
      coalesce(sum(t.payments),0)::int AS payments,coalesce(sum(t.revenue),0)::text AS revenue_kzt
    FROM visits v LEFT JOIN totals t ON t.visit=v.id GROUP BY v.campaign ORDER BY visits DESC
  `)).rows;
}

export async function conversionHistory(db:Database,id:string){
  return (await db.query(`
    SELECT * FROM (
      SELECT visited_at AS at_time,'click' AS event,campaign,NULL::uuid AS reference,NULL::numeric AS amount
      FROM conversion_visits WHERE customer_id=$1 AND campaign IS NOT NULL
      UNION ALL SELECT identified_at,kind,campaign,NULL,NULL FROM conversion_visits WHERE customer_id=$1
      UNION ALL SELECT created_at,'profile_created',NULL,NULL,NULL FROM app_users WHERE id=$1 AND role='customer'
      UNION ALL SELECT created_at,'order',NULL,id,NULL FROM service_orders WHERE customer_id=$1 AND status<>'draft'
      UNION ALL SELECT paid_at,'payment',NULL,id,amount FROM payments WHERE customer_id=$1
        AND status='paid' AND applied_at IS NOT NULL AND paid_at IS NOT NULL AND amount>0 AND provider IN ('kaspi','bcc')
    ) history ORDER BY at_time DESC LIMIT 500`,[id])).rows;
}
