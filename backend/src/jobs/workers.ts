import {expireKaspiInvoices, expireBccSessions} from '../modules/kaspiCancellation';
import {recoverAddonCheckouts} from '../modules/addonCheckoutRecovery';
import {queuePackageRenewals} from '../modules/packageRenewal';
import {processPackageUsage} from '../modules/packageUsage';
import {cleanerSlotAllowedSql,orderAreaSql} from '../modules/cleanerCapacity';
import {anonymizeExpiredAccountDeletions} from '../modules/accountDeletion';
import {processNotificationDeliveries} from '../modules/notificationDelivery';
import {translateKazakh,sendLocalizedPush} from '../localization';
import {technicalTick} from '../technical/runtime';
import {StorageService, PaymentGatewayService} from '../modules/integrations';
import {observeWorker} from '../technical/jobs';
import {processMoonOutbox,notifyMoonInvoiceFailures} from '../modules/moonAi';
import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { env, validateEnvForRuntime } from '../common/env';
import { Database } from '../infrastructure/db/Database';
import { FcmService } from '../modules/integrations';
import { NotificationService, SchedulingService } from '../modules/domainServices';
import { closeRealtimeBus, configureRealtimeBus, publishToUser } from '../realtime/sse';

validateEnvForRuntime();

const db = new Database(env.databaseUrl);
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

async function notifyUser(userId: string, titleRu: string, bodyRu: string, targetType?: string, targetId?: string, dedupeKey?: string) {
  const row = (await db.query<{ id: string }>(
    `INSERT INTO notifications (user_id, title_ru, body_ru, target_type, target_id, dedupe_key, title_kk, body_kk)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
     ON CONFLICT (user_id, dedupe_key) DO NOTHING
     RETURNING id`,
    [userId, titleRu, bodyRu, targetType ?? null, targetId ?? null, dedupeKey ?? null,translateKazakh(titleRu),translateKazakh(bodyRu)],
  )).rows[0];
  await sendLocalizedPush(db,fcm,{userId,titleRu,bodyRu},{
    targetType: targetType ?? '', targetId: targetId ?? '', notificationId: row?.id ?? '',
  });
  if (row) {
    await publishToUser(userId, {
      type: 'notification',
      notification: {
        id: row.id,
        user_id: userId,
        title_ru: titleRu,
        body_ru: bodyRu,
        target_type: targetType ?? null,
        target_id: targetId ?? null,
      },
    });
  }
}

async function notifyRole(role: string, titleRu: string, bodyRu: string, targetType?: string, targetId?: string, dedupeKey?: string) {
  const users = (await db.query<{ id: string }>(`SELECT id FROM app_users WHERE role=$1 AND status <> 'blocked'`, [role])).rows;
  await Promise.all(users.map((user) => notifyUser(user.id, titleRu, bodyRu, targetType, targetId, dedupeKey ? `${dedupeKey}-${user.id}` : undefined)));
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
  const { cleanerId, orderId, titleRu, bodyRu, notificationId } = job.data;
  const active=(await db.query(`SELECT 1 FROM order_offers f JOIN service_orders o ON o.id=f.order_id
    WHERE f.order_id=$1 AND f.cleaner_id=$2 AND f.status='offered' AND f.expires_at>NOW()
    AND o.status IN ('pending_assignment','waiting_cleaner') AND o.cleaner_id IS NULL
    AND ${cleanerSlotAllowedSql('f.cleaner_id','o.scheduled_date','o.start_time','o.end_time','o.estimated_duration_minutes',"domly_order_cleaner_area(o.id,f.cleaner_id)",'o.id')} LIMIT 1`,[orderId,cleanerId])).rows.length;
  if(!active)return;

  await sendLocalizedPush(db,fcm,{userId:cleanerId,titleRu:titleRu ?? 'Новый заказ',bodyRu:bodyRu ?? 'Вам поступил новый заказ. Откройте приложение.'},{
    targetType:'order_offer',targetId:orderId,notificationId:notificationId??'',alarm:'true',
  },{requireDelivery:true});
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
  const expired = (await db.query<{ order_id: string; cleaner_id: string }>(
    `UPDATE order_offers
     SET status='expired'
     WHERE status='offered' AND expires_at <= NOW()
     RETURNING order_id, cleaner_id`,
  )).rows;
  const waiting=(await db.query<{id:string}>(`SELECT o.id FROM service_orders o
    WHERE o.status IN ('pending_assignment','waiting_cleaner') AND o.cleaner_id IS NULL AND o.payable_amount<=0 AND NOT o.manual_dispatch
    AND NOT EXISTS(SELECT 1 FROM app_users u WHERE u.id=o.customer_id AND u.store_review_only)
    AND NOT EXISTS(SELECT 1 FROM order_offers f WHERE f.order_id=o.id AND f.status='offered' AND f.expires_at>NOW())
    ORDER BY o.updated_at,o.id LIMIT 100`)).rows;
  const orderIds = [...new Set([...expired.map(row => row.order_id),...waiting.map(row => row.id)])];
  const settings = await readSettings();
  const ttlMinutes = Number(settings.cleanerOfferTtlMinutes ?? 2);
  for (const orderId of orderIds) {
    const order = (await db.query<{ status: string; cleaner_id: string | null }>(
      `SELECT status, cleaner_id FROM service_orders WHERE id=$1`,
      [orderId],
    )).rows[0];
    if (!order || order.cleaner_id || ['cancelled', 'completed', 'assigned', 'in_progress'].includes(order.status)) continue;
    const excluded = (await db.query<{ cleaner_id: string }>(
      `SELECT cleaner_id FROM order_offers WHERE order_id=$1 AND status IN ('declined','expired','accepted')`,
      [orderId],
    )).rows.map((row) => row.cleaner_id);
    const offer = await scheduling.offerNextCleaner(orderId, excluded, ttlMinutes) as any;
    if (offer) {
      for(const memberOffer of offer.teamOffers??[offer])await notifyUser(
        memberOffer.cleaner_id,
        'Новый заказ',
        'Вам поступил новый заказ на подтверждение.',
        'order_offer',
        orderId,
        `order-offer-${orderId}-${memberOffer.cleaner_id}-${new Date(memberOffer.expires_at).toISOString()}`,
      );
    } else {
      await notifyRole(
        'admin',
        'Нет свободной уборщицы',
        'Заказ ожидает ручного назначения.',
        'order',
        orderId,
        `order-no-cleaner-${orderId}`,
      );
      await notifyRole(
        'superadmin',
        'Нет свободной уборщицы',
        'Заказ ожидает ручного назначения.',
        'order',
        orderId,
        `order-no-cleaner-${orderId}`,
      );
    }
  }
}, { connection }));

void maintenanceQueue.add('expire-order-offers', {}, {
  jobId: 'expire-order-offers',
  repeat: { every: 60_000 },
  removeOnComplete: true,
});

workers.push(new Worker('moon-ai', async()=>{try{await recoverAddonCheckouts(db,notificationService);}catch{console.warn('[addon-checkout] Recovery deferred; normal invoice delivery continues');}await processMoonOutbox(db);await notifyMoonInvoiceFailures(db,notificationService);},{connection}));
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
