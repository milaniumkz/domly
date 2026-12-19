import { Queryable } from '../domain/repositories/UnitOfWork';

export const newYearGiftCampaignKey = 'new_year_3000_2027';

/** Award the signup certificate only to a newly created customer during the live campaign. */
export async function issueNewYearGiftForSignup(db: Queryable, userId: string) {
  return (await db.query(`INSERT INTO gift_certificate_campaign_awards(campaign_key,user_id,amount)
    SELECT c.campaign_key,u.id,c.amount FROM gift_certificate_campaigns c
    JOIN app_users u ON u.id=$1 AND u.role='customer' AND u.is_phone_verified
      AND u.deleted_at IS NULL AND NOT u.store_review_only
    WHERE c.campaign_key=$2 AND c.active AND u.created_at>=c.starts_at AND u.created_at<c.ends_at
    ON CONFLICT(campaign_key,user_id) DO NOTHING RETURNING id`,
  [userId,newYearGiftCampaignKey])).rows[0] ?? null;
}
