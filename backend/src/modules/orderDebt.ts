// A reserved time slot can belong to a pending package even when its own balance is zero.
export const pendingPackageSql = `EXISTS (SELECT 1 FROM customer_packages debt_pkg
  WHERE debt_pkg.id=o.customer_package_id AND debt_pkg.status='pending_payment')`;
export const debtSql = `(o.status='pending_payment' OR o.payable_amount>0 OR ${pendingPackageSql})`;
export const activeDebtSql = `o.status IN ('pending_payment','pending_assignment','waiting_cleaner','assigned','confirmed')
  AND o.started_at IS NULL AND o.completed_at IS NULL AND ${debtSql}`;
export const addonDebtSql = `(o.payable_amount>0 AND NOT ${pendingPackageSql} AND EXISTS(
  SELECT 1 FROM order_addons a WHERE a.order_id=o.id AND a.payment_status IN ('pending','invoice_requested')
    AND NOT a.paid_separately AND a.requires_customer_approval IS DISTINCT FROM TRUE))`;
export const heldInvoiceSql = `NOT EXISTS (SELECT 1 FROM service_orders o
  WHERE (o.id=p.order_id OR (o.customer_package_id=p.customer_package_id AND ${pendingPackageSql}))
    AND o.scheduled_date IS NOT NULL AND ${activeDebtSql})`;
