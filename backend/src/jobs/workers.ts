import {releaseDueCampaign} from '../modules/adminPushCampaigns';
import {morningVisits,refreshUpcomingPolicyNotices} from '../modules/visitCutoff';
import {processInvoiceRevocations} from '../modules/moonRevocation';
import {checkUnpaidOrders} from '../modules/unpaidOrders';
import {metaEnabled,processMeta} from "../modules/metaPurchase";
import {expireKaspiInvoices, expireBccSessions} from '../modules/kaspiCancellation';
import {recoverAddonCheckouts} from '../modules/addonCheckoutRecovery';
import {queuePackageRenewals} from '../modules/packageRenewal';
import {processPackageUsage} from '../modules/packageUsage';
import {cleanerSlotAllowedSql,orderAreaSql} from '../modules/cleanerCapacity';
import {anonymizeExpiredAccountDeletions} from '../modules/accountDeletion';
import {processNotificationDeliveries} from '../modules/notificationDelivery';
import {sendLocalizedPush} from '../localization';
import {technicalTick} from '../technical/runtime';
import {StorageService, PaymentGatewayService} from '../modules/integrations';
import {observeWorker} from '../technical/jobs';
import {processMoonOutbox,notifyMoonInvoiceFailures,notifyDelayedMoonInvoiceReviews} from '../modules/moonAi';
import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { env, validateEnvForRuntime } from '../common/env';
import { Database } from '../infrastructure/db/Database';
import { FcmService } from '../modules/integrations';
import { NotificationService, SchedulingService } from '../modules/domainServices';
import { closeRealtimeBus, configureRealtimeBus, publishToUser } from '../realtime/sse';

validateEnvForRuntime();

const db = new Database(env.databaseUrl);
if(metaEnabled) setInterval(()=>{void processMeta(db).catch(()=>console.warn("Meta purchase worker failed"));},30000).unref();
setInterval(()=>{
  void db.query(`DELETE FROM mobile_first_opens WHERE opened_at<now()-interval '90 days'`)
    .catch(()=>console.warn('Mobile history cleanup unavailable'));
},86400000).unref();
const fcm = new FcmService();
const scheduling = new SchedulingService(db);
const connection = new IORedis(env.redisUrl, { maxRetriesPerRequest: null });
const maintenanceQueue = new Queue('maintenance', { connection });
const moonQueue = new Queue('moon-ai', { connection });
configureRealtimeBus(env.redisUrl);
const workers: Worker[] = [];

async function readSettings() {
  return (await db.query<{ key: string; value: any }>(`SELECT key, value FROM app_settings`)).rows
    .reduce<Record<string, any>>((acc, row) => {
      acc[row.key] = row.value;
      return acc;
    }, {});
}

async function logOffer(orderId: string, event: string, details: Record<string, unknown> = {}) {
  await db.query(
    "INSERT INTO audit_logs(action,entity_type,entity_id,payload) VALUES($1,'order',$2,$3)",
    [event,orderId,details],
  );
}

workers.push(new Worker('notifications', async (job) => {
  const { userId, role, titleRu, bodyRu, targetType, targetId } = job.data;
  await sendLocalizedPush(db,fcm,{userId,role,titleRu,bodyRu},{targetType:targetType??'',targetId:targetId??''});
  if (userId) {
    await publishToUser(userId, {
      type: 'notification',
      notification: { user_id: userId, title_ru: titleRu, body_ru: bodyRu, target_type: targetType ?? null, target_id: targetId ?? null },
    });
  }
}, { connection }));

workers.push(new Worker('cleaner-alarms', async (job) => {
  const { cleanerId, orderId, titleRu, bodyRu, notificationId, offerExpiresAt } = job.data;
  const offer=(await db.query<{expires_at:Date}>(`SELECT f.expires_at FROM order_offers f JOIN service_orders o ON o.id=f.order_id
    WHERE f.order_id=$1 AND f.cleaner_id=$2 AND f.status='offered' AND f.expires_at>NOW()
    AND ($3::timestamptz IS NULL OR date_trunc('milliseconds',f.expires_at)=$3::timestamptz)
    AND o.status IN ('pending_assignment','waiting_cleaner') AND o.cleaner_id IS NULL
    AND ${cleanerSlotAllowedSql('f.cleaner_id','o.scheduled_date','o.start_time','o.end_time','o.estimated_duration_minutes',"domly_order_cleaner_area(o.id,f.cleaner_id)",'o.id')} LIMIT 1`,
    [orderId,cleanerId,offerExpiresAt??null])).rows[0];
  if(!offer){
    await logOffer(orderId,'order.offer_push_skipped',{cleanerId,notificationId,reason:'offer_inactive_or_cleaner_unavailable'});
    return;
  }

  try {
    await sendLocalizedPush(db,fcm,{userId:cleanerId,titleRu:titleRu ?? 'Новый заказ',bodyRu:bodyRu ?? 'Вам поступил новый заказ. Откройте приложение.'},{
      targetType:'order_offer',targetId:orderId,notificationId:notificationId??'',alarm:'true',
      offerExpiresAt:offer.expires_at.toISOString(),
    },{requireDelivery:true});
  } catch (error) {
    await logOffer(orderId,'order.offer_push_failed',{cleanerId,notificationId,attempt:job.attemptsMade+1});
    throw error;
  }
  const accepted=notificationId && (await db.query(
    'SELECT 1 FROM notification_push_acceptances WHERE notification_id=$1 AND user_id=$2',
    [notificationId,cleanerId],
  )).rows.length>0;
  await logOffer(orderId,accepted?'order.offer_push_accepted':'order.offer_push_unconfirmed',{cleanerId,notificationId});
  await publishToUser(cleanerId, {
    type: 'cleaner_alarm',
    orderId,
    notificationId: notificationId ?? '',
  });
}, { connection }));

workers.push(new Worker('payments', async (job) => {
  await db.query(
    `INSERT INTO audit_logs (action, entity_type, entity_id, payload) VALUES ($1,$2,$3,$4)`,
    [job.name, 'payment', job.data.paymentId ?? null, job.data],
  );
}, { connection }));

workers.push(new Worker('maintenance', async (job) => {
  if(job.name==='morning-visits'){await refreshUpcomingPolicyNotices(db);await morningVisits(db,notificationService);return;}
  if(job.name==='check-unpaid-orders'){await checkUnpaidOrders(db,notificationService);return;}
  if(job.name==='expire-bcc-sessions'){await expireBccSessions(db,notificationService,new PaymentGatewayService());return;}
  if(job.name==='expire-kaspi-invoices'){await expireKaspiInvoices(db,notificationService);return;}
  if(job.name==='package-month-expiry'){await processPackageUsage(db,notificationService);await queuePackageRenewals(db);return;}
  if(job.name==='anonymize-deleted-accounts'){await anonymizeExpiredAccountDeletions(db);return;}
  if (job.name === 'cleanup-expired-auth') {
    const otp = (await db.query<{ count: string }>(
      `WITH deleted AS (
         DELETE FROM auth_otp_codes
         WHERE expires_at < NOW() - INTERVAL '1 day'
            OR consumed_at < NOW() - INTERVAL '1 day'
         RETURNING id
       )
       SELECT COUNT(*)::text AS count FROM deleted`,
    )).rows[0]?.count ?? '0';
    const sessions = (await db.query<{ count: string }>(
      `WITH deleted AS (
         DELETE FROM refresh_sessions
         WHERE expires_at < NOW() - INTERVAL '30 days'
            OR revoked_at < NOW() - INTERVAL '30 days'
         RETURNING id
       )
       SELECT COUNT(*)::text AS count FROM deleted`,
    )).rows[0]?.count ?? '0';
    const tokens = (await db.query<{ count: string }>(
      `WITH deleted AS (
         DELETE FROM device_tokens
         WHERE enabled=FALSE AND updated_at < NOW() - INTERVAL '30 days'
         RETURNING id
       )
       SELECT COUNT(*)::text AS count FROM deleted`,
    )).rows[0]?.count ?? '0';
    await db.query(
      `INSERT INTO audit_logs (action, entity_type, payload) VALUES ($1,$2,$3)`,
      ['maintenance.cleanup_expired_auth', 'maintenance', { otp: Number(otp), refreshSessions: Number(sessions), deviceTokens: Number(tokens) }],
    );
    return;
  }

  if (job.name !== 'expire-order-offers') return;
  await db.query(`WITH expired AS (
    UPDATE order_offers SET status='expired' WHERE status='offered' AND expires_at<=NOW()
    RETURNING order_id,cleaner_id,expires_at
  )
  INSERT INTO audit_logs(action,entity_type,entity_id,payload)
  SELECT 'order.offer_expired','order',order_id::text,jsonb_build_object('cleanerId',cleaner_id,'expiresAt',expires_at)
  FROM expired`);
  const waiting=(await db.query<{id:string}>(`SELECT o.id FROM service_orders o
    WHERE o.status IN ('pending_assignment','waiting_cleaner') AND o.cleaner_id IS NULL AND o.payable_amount<=0 AND NOT o.manual_dispatch
    AND NOT EXISTS(SELECT 1 FROM app_users u WHERE u.id=o.customer_id AND u.store_review_only)
    AND (NOT EXISTS(SELECT 1 FROM order_offers f WHERE f.order_id=o.id AND f.status='offered' AND f.expires_at>NOW())
       OR EXISTS(SELECT 1 FROM order_team_members m WHERE m.order_id=o.id AND m.status IN ('reserved','offered')
         AND NOT EXISTS(SELECT 1 FROM order_offers f WHERE f.order_id=o.id AND f.cleaner_id=m.cleaner_id AND f.status='offered' AND f.expires_at>NOW())))
    ORDER BY o.updated_at,o.id LIMIT 100`)).rows;
  const settings = await readSettings();
  const ttlMinutes = Number(settings.cleanerOfferTtlMinutes ?? 2);
  for (const {id:orderId} of waiting) {
    try {
      await db.atomic(async()=>{
        const previous=(await db.query<{cleaner_id:string;status:string}>(
          'SELECT cleaner_id,status FROM order_offers WHERE order_id=$1',[orderId],
        )).rows;
        const excluded=previous.filter(row=>['declined','expired','accepted'].includes(row.status)).map(row=>row.cleaner_id);
        const offer=await scheduling.offerNextCleaner(orderId,excluded,ttlMinutes) as any;
        if(!offer){
          const waiting=(await db.query(
            "SELECT 1 FROM service_orders WHERE id=$1 AND status IN ('pending_assignment','waiting_cleaner') AND cleaner_id IS NULL AND payable_amount<=0 AND NOT manual_dispatch",
            [orderId],
          )).rows.length;
          if(!waiting)return;
          await db.query("UPDATE service_orders SET updated_at=NOW() WHERE id=$1 AND status IN ('pending_assignment','waiting_cleaner') AND cleaner_id IS NULL",[orderId]);
          await logOffer(orderId,'order.offer_no_eligible_cleaner',{previousCleanerIds:excluded});
          await notificationService.createAdminEvent({
            event:'new_order',titleRu:'Нет свободной уборщицы',bodyRu:'Заказ ожидает ручного назначения.',
            targetType:'order',targetId:orderId,dedupeKey:`order-no-cleaner-${orderId}`,
          });
          return;
        }
        for(const member of offer.teamOffers??[offer]){
          const expiresAt=new Date(member.expires_at).toISOString();
          const notification=await notificationService.create({
            userId:member.cleaner_id,titleRu:'Новый заказ',bodyRu:'Вам поступил новый заказ на подтверждение.',
            targetType:'order_offer',targetId:orderId,offerExpiresAt:expiresAt,
            dedupeKey:`order-offer-${orderId}-${member.cleaner_id}-${expiresAt}`,
          });
          if(notification)await logOffer(orderId,'order.offer_queued',{
            cleanerId:member.cleaner_id,expiresAt,notificationId:notification.id,
            repeated:previous.some(row=>row.cleaner_id===member.cleaner_id),
          });
        }
      });
    } catch(error) {
      await logOffer(orderId,'order.offer_retry_failed',{error:error instanceof Error?error.name:'unknown'});
    }
  }
}, { connection }));

void maintenanceQueue.add('morning-visits', {}, {jobId:'morning-visits',repeat:{every:60000},removeOnComplete:true});
void maintenanceQueue.add('check-unpaid-orders', {}, {jobId:'check-unpaid-orders',repeat:{every:60000},removeOnComplete:true});
void maintenanceQueue.add('expire-order-offers', {}, {
  jobId: 'expire-order-offers',
  repeat: { every: 60_000 },
  removeOnComplete: true,
});

workers.push(new Worker('moon-ai', async()=>{try{await recoverAddonCheckouts(db,notificationService);}catch{console.warn('[addon-checkout] Recovery deferred; normal invoice delivery continues');}await processMoonOutbox(db);await notifyMoonInvoiceFailures(db,notificationService);await notifyDelayedMoonInvoiceReviews(db,notificationService);await processInvoiceRevocations(db,notificationService);},{connection}));
void (async()=>{
  for(const job of await moonQueue.getRepeatableJobs())if(job.name==='moon-ai-outbox'&&Number(job.every)!==2000)await moonQueue.removeRepeatableByKey(job.key);
  await moonQueue.add('moon-ai-outbox', {}, {jobId:'moon-ai-outbox',repeat:{every:2000},removeOnComplete:true});
})();

void maintenanceQueue.add('anonymize-deleted-accounts', {}, {
  jobId:'anonymize-deleted-accounts',repeat:{every:300_000},removeOnComplete:true,
});

void maintenanceQueue.add('expire-bcc-sessions', {}, {
  jobId:'expire-bcc-sessions',repeat:{every:60_000},removeOnComplete:true,
});

void maintenanceQueue.add('expire-kaspi-invoices', {}, {
  jobId:'expire-kaspi-invoices',repeat:{every:60_000},removeOnComplete:true,
});

void maintenanceQueue.add('package-month-expiry', {}, {
  jobId:'package-month-expiry',repeat:{every:300_000},removeOnComplete:true,
});

void maintenanceQueue.add('cleanup-expired-auth', {}, {
  jobId: 'cleanup-expired-auth',
  repeat: { every: 3_600_000 },
  removeOnComplete: true,
});

// Delivery must never hold an HTTP response after its transaction has committed.
const deliveryAlarms=new Queue('cleaner-alarms',{connection});
const notificationService=new NotificationService(db,fcm,{cleanerAlarms:deliveryAlarms});
let scheduledRun:Promise<unknown>|undefined;
const scheduleTimer=setInterval(()=>{
  if(!scheduledRun)scheduledRun=releaseDueCampaign(db)
    .catch(error=>console.warn('[notifications] Scheduled broadcast failed',error instanceof Error?error.name:'unknown'))
    .finally(()=>{scheduledRun=undefined});
},2000);
let deliveryRun:Promise<unknown>|undefined;
const deliveryTimer=setInterval(()=>{
  if(deliveryRun)return;
  deliveryRun=processNotificationDeliveries(db,(row,input)=>notificationService.deliver(row,input,{throwOnError:true}))
    .catch(error=>console.warn('[notifications] Outbox processing failed',error instanceof Error?error.name:'unknown'))
    .finally(()=>{deliveryRun=undefined});
},250);

const technicalStorage=new StorageService();
const technicalTimer=setInterval(()=>void technicalTick(db,technicalStorage,{maintenance:maintenanceQueue,moon:moonQueue}),10000);
void technicalTick(db,technicalStorage,{maintenance:maintenanceQueue,moon:moonQueue});
for(const worker of workers)observeWorker(db,worker);
async function shutdown(signal: string) {
  clearInterval(technicalTimer);
  clearInterval(deliveryTimer);
  clearInterval(scheduleTimer);
  await scheduledRun;
  await deliveryRun;
  await deliveryAlarms.close();
  await Promise.all(workers.map((worker) => worker.close().catch(() => undefined)));
  await Promise.all([
    maintenanceQueue.close().catch(() => undefined),
    moonQueue.close().catch(() => undefined),
    closeRealtimeBus().catch(() => undefined),
    connection.quit().catch(() => undefined),
    db.close().catch(() => undefined),
  ]);
  process.exit(signal === 'SIGTERM' || signal === 'SIGINT' ? 0 : 1);
}

process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));
