import {ApiError} from '../common/api';
import type {Queryable} from '../domain/repositories/UnitOfWork';

export async function recordAdminScheduleOverride(
  db: Queryable, orderId: string, cleanerId: string, actorId: string, reason: string,
) {
  if (reason.trim().length < 5 || reason.length > 2000) {
    throw new ApiError(400,'invalid_override_reason','Укажите причину назначения вне правил (от 5 символов).');
  }
  const operator=(await db.query("SELECT 1 FROM app_users WHERE id=$1 AND role IN ('admin','superadmin') AND deleted_at IS NULL AND status<>'blocked'",[actorId])).rows[0];
  if(!operator)throw new ApiError(403,'forbidden','Подтвердить исключение может только администратор.');
  await db.query(`UPDATE service_orders SET schedule_overrides=schedule_overrides || jsonb_build_object($2::text,
    jsonb_build_object('date',scheduled_date,'start',start_time,
      'endsAt',cleaning_end_at(scheduled_date,start_time,end_time,estimated_duration_minutes)))
    WHERE id=$1`,[orderId,cleanerId]);
  await db.query(`INSERT INTO audit_logs(actor_id,action,entity_type,entity_id,payload)
    VALUES($1,'order.schedule_override','order',$2,$3)`,[actorId,orderId,{cleanerId,reason:reason.trim()}]);
}

export async function adminScheduleOverrideApplies(
  db: Queryable, orderId: string, cleanerId: string, date: string,
  start: string, end: string, duration: number,
) {
  return Boolean((await db.query('SELECT domly_admin_schedule_exception_applies($1,$2,$3,$4,$5,$6) AS allowed',
    [cleanerId,date,start,end,duration,orderId])).rows[0]?.allowed);
}
