import {ApiError} from '../common/api';
import type {Queryable} from '../domain/repositories/UnitOfWork';

const targets:Record<string,string> = {
  customer: `SELECT id,numeric_id,full_name,phone,email,status,rating,bonus_balance,created_at
    FROM app_users WHERE id=$1 AND role='customer'`,
  cleaner: `SELECT u.id,u.numeric_id,u.full_name,u.phone,u.status,u.rating,p.city,p.verification_status
    FROM app_users u LEFT JOIN cleaner_profiles p ON p.user_id=u.id
    WHERE u.id=$1 AND u.role='cleaner'`,
  work_schedule: `SELECT r.id,r.status,r.week_start,r.days,r.review_comment,u.full_name AS cleaner_name
    FROM cleaner_work_schedule_requests r JOIN app_users u ON u.id=r.cleaner_id WHERE r.id=$1`,
  profile_photo: `SELECT d.id,d.status,d.created_at,u.full_name AS cleaner_name,f.public_url AS photo_url
    FROM cleaner_documents d JOIN app_users u ON u.id=d.cleaner_id
    LEFT JOIN files f ON f.id=d.file_id WHERE d.id=$1 AND d.type IN ('selfie','selfieUrl','profile_photo')`,
  preorder: `SELECT r.id,r.status,r.desired_date,r.desired_time,r.area,u.full_name AS customer_name,k.name_ru AS package_name
    FROM preorders r JOIN app_users u ON u.id=r.customer_id LEFT JOIN catalog_packages k ON k.id=r.package_id WHERE r.id=$1`,
  address_request: `SELECT r.id,r.status,r.city,r.address,r.area,r.created_at,u.full_name AS customer_name
    FROM service_address_requests r LEFT JOIN app_users u ON u.id=r.customer_id WHERE r.id=$1`,
  area_verification: `SELECT a.id,a.city,concat_ws(' ',a.street,a.house) AS address,a.area,a.verified_area,u.full_name AS customer_name
    FROM customer_addresses a JOIN app_users u ON u.id=a.user_id WHERE a.id=$1`,
};

export async function adminNotificationTarget(db:Queryable,type:string,id:string) {
  if(!Object.hasOwn(targets,type)||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id))
    throw new ApiError(400,'invalid_notification_target','У уведомления нет ссылки на конкретную запись.');
  const row=(await db.query(targets[type],[id])).rows[0];
  if(!row)throw new ApiError(404,'notification_target_not_found','Связанная запись отсутствует.');
  return row;
}
