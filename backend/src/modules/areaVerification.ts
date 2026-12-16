import {activateGiftsForVerifiedAddress} from './giftCertificates';
import {ApiError} from '../common/api';
import {first} from '../common/sql';
import {Queryable} from '../domain/repositories/UnitOfWork';

export async function confirmArea(client:Queryable,userId:string,addressId:string|null,area:number) {
  if (!Number.isFinite(area) || area<=0) throw new ApiError(400,'invalid_area','Укажите корректную площадь.');
  const user=first<{id:string}>((await client.query("SELECT id FROM app_users WHERE id=$1 AND role='customer' FOR UPDATE",[userId])).rows);
  if (!user) throw new ApiError(404,'not_found','Клиент не найден.');
  const address=first<any>((await client.query(`UPDATE customer_addresses SET area=$3,verified_area=$3,updated_at=NOW()
    WHERE user_id=$1 AND id=COALESCE($2::uuid,(SELECT id FROM customer_addresses WHERE user_id=$1 ORDER BY is_primary DESC,created_at DESC LIMIT 1)) RETURNING *`,[userId,addressId,area])).rows);
  if (addressId && !address) throw new ApiError(404,'address_not_found','Адрес клиента не найден.');
  const key='area-confirmation:'+userId+':'+(address?.id??'profile');
  const existing=(await client.query('SELECT id FROM bonus_transactions WHERE dedupe_key=$1',[key])).rows;
  if (!existing.length) {
    const balance=first<{bonus_balance:string}>((await client.query('UPDATE app_users SET bonus_balance=bonus_balance+2000,updated_at=NOW() WHERE id=$1 RETURNING bonus_balance',[userId])).rows)!;
    await client.query(`INSERT INTO bonus_transactions(user_id,type,amount,balance_after,reason_ru,reason_kk,dedupe_key)
      VALUES($1,'accrual',2000,$2,'Бонус за подтверждение площади','Ауданды растау бонусы',$3)`,[userId,balance.bonus_balance,key]);
  }
  if (address) await activateGiftsForVerifiedAddress(client,userId);
  return address;
}


/** Keep the exact cause on staff review screens when a previously uploaded file became stale. */
export async function explainAreaReviewError(client:Queryable,checkId:string,error:unknown):Promise<never>{
  if((error as {code?:string})?.code==='PZ002'){
    const stale=(await client.query(`SELECT 1 FROM quality_check_requests q
      JOIN customer_addresses a ON a.id=q.address_id AND a.user_id=q.customer_id
      JOIN files f ON f.id=q.document_file_id AND f.owner_id=q.customer_id
      WHERE q.id=$1 AND f.created_at<a.area_invalidated_at`,[checkId])).rows.length;
    if(stale)throw new ApiError(409,'area_address_changed_after_upload',
      'После отправки этого документа адрес был изменён. Попросите клиента отправить новый технический план или квитанцию за коммунальные услуги с текущим адресом.');
  }
  throw error;
}
