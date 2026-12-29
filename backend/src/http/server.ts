import {OtpWhatsApp} from '../modules/otpWhatsApp';
import {bookingLimit} from '../modules/bookingValidation';
import {healthHandler} from './health';
import {telemetryRouter} from '../technical/telemetry';
import {technicalRouter} from '../technical/router';
import {collectRequests,technicalErrorInfo} from '../technical/collector';
import {configureAuthDatabase} from '../common/auth';
import { appLinksRouter } from './appLinks';
import cors from 'cors';
import express from 'express';
import IORedis from 'ioredis';
import swaggerUi from 'swagger-ui-express';
import { SchedulerService } from '../application/use-cases/SchedulerService';
import { CalendarController } from '../calendar/http/CalendarController';
import { CalendarBookingService } from '../calendar/services/CalendarBookingService';
import { CustomPackageController } from '../custom-package/http/CustomPackageController';
import { PostgresCustomPackageRepository } from '../custom-package/repositories/PostgresCustomPackageRepository';
import { CustomPackageService } from '../custom-package/services/CustomPackageService';
import { PricingEngine } from '../custom-package/services/PricingEngine';
import { errorHandler, ok } from '../common/api';
import { env, otpDeliveryReady, validateEnvForRuntime } from '../common/env';
import { buildRealtimeRouter, closeRealtimeBus, configureRealtimeBus } from '../realtime/sse';
import { AuthService, BonusService, NotificationService, PaymentService, PricingService, SchedulingService } from '../modules/domainServices';
import { AddressSearchService, buildQueues, FcmService, PaymentGatewayService, StorageService, WapiOtpService } from '../modules/integrations';
import { PostgresCalendarRepository } from '../calendar/repositories/PostgresCalendarRepository';
import { Database } from '../infrastructure/db/Database';
import { ConsoleLogger } from '../infrastructure/logging/Logger';
import { PostgresAssignmentRepository } from '../infrastructure/repositories/PostgresAssignmentRepository';
import { PostgresCleanerRepository } from '../infrastructure/repositories/PostgresCleanerRepository';
import { PostgresOrderRepository } from '../infrastructure/repositories/PostgresOrderRepository';
import { CleanerController } from './controllers/CleanerController';
import { ScheduleController } from './controllers/ScheduleController';
import { SchedulerController } from './controllers/SchedulerController';
import { openApiSpec } from './openapi';
import { buildRouter } from './routes';
import { buildV1Runtime } from './routes/v1';

validateEnvForRuntime();

const db = new Database(env.databaseUrl);
configureAuthDatabase(db);
const logger = new ConsoleLogger();

const cleanerRepository = new PostgresCleanerRepository(db);
const orderRepository = new PostgresOrderRepository(db);
const assignmentRepository = new PostgresAssignmentRepository(db);
const calendarRepository = new PostgresCalendarRepository(db);
const customPackageRepository = new PostgresCustomPackageRepository(db);

const schedulerService = new SchedulerService(cleanerRepository, orderRepository, assignmentRepository, db, logger);
const calendarService = new CalendarBookingService(calendarRepository, db, async () =>
  bookingLimit((await db.query("SELECT value FROM app_settings WHERE key='bookingDaysAhead'")).rows[0]?.value));
const customPackageService = new CustomPackageService(customPackageRepository, new PricingEngine(), db);

const app = express();
app.disable('x-powered-by');
app.set('trust proxy',['loopback','linklocal','uniquelocal']);
app.use(cors());
app.use(collectRequests(db));
app.use(express.json({ limit: '10mb', verify(req, _res, body) {
  if (req.url?.split('?')[0]==='/api/v1/integrations/moon-ai/messages') {
    (req as express.Request).moonWebhookBody=body;
  }
} }));
app.use(appLinksRouter());

const wapi = new WapiOtpService();
const fcm = new FcmService();
const storage = new StorageService();
const readinessRedis = new IORedis(env.redisUrl, { maxRetriesPerRequest: null, lazyConnect: true });
const bonuses = new BonusService(db);
const queues = buildQueues();
configureRealtimeBus(env.redisUrl);

app.get('/health', healthHandler(db));

app.get('/ready', async (_req, res) => {
  const checks = {
    database: await db.query('SELECT 1').then(() => ({ ok: true })).catch(() => ({ ok: false })),
    redis: await readinessRedis.ping().then(() => ({ ok: true })).catch(() => ({ ok: false })),
    minio: await storage.client.bucketExists(env.minioBucket).then((exists) => ({ ok: exists, bucket: env.minioBucket, bucketExists: exists })).catch(() => ({ ok: false, bucket: env.minioBucket, bucketExists: false })),
    wapi: { ok: otpDeliveryReady(), configured: otpDeliveryReady() },
    fcm: { ok: Boolean(env.fcmProjectId && env.fcmClientEmail && env.fcmPrivateKey), configured: Boolean(env.fcmProjectId && env.fcmClientEmail && env.fcmPrivateKey) },
  };
  const ready = checks.database.ok && checks.redis.ok && checks.minio.ok;
  res.status(ready ? 200 : 503).json({ ok: ready, data: { status: ready ? 'ready' : 'not_ready', checks, time: new Date().toISOString() } });
});

app.use('/api/docs', swaggerUi.serve, swaggerUi.setup(openApiSpec));

app.use('/api/tech', technicalRouter(db,storage,readinessRedis));
const notifications = new NotificationService(db, fcm, queues);
if(process.env.DOMLY_OTP_SESSION_DIR && process.env.DOMLY_STANDBY!=='1'){
  const linked=new OtpWhatsApp(process.env.DOMLY_OTP_SESSION_DIR,async incident=>{
    for(const role of ['admin','superadmin'] as const){
      await notifications.create({role,titleRu:'WhatsApp для кодов входа отключён',
        bodyRu:'Проверьте раздел «SMS-коды» в админке. При необходимости привяжите WhatsApp заново.',
        dedupeKey:'otp-session-'+incident+'-'+role});
    }
  });
  try{linked.start();wapi.linked=linked;}catch{logger.error('otp_session_storage_unavailable');}
}
app.use('/api/v1', telemetryRouter(db, notifications));
const v1 = buildV1Runtime({
  db,
  authService: new AuthService(db, wapi),
  notifications,
  bonuses,
  payments: new PaymentService(db, bonuses),
  pricing: new PricingService(),
  scheduling: new SchedulingService(db),
  storage,
  paymentGateway: new PaymentGatewayService(),
  addressSearch: new AddressSearchService(),
  wapi,
});
app.use('/api/v1', v1.router);
app.use('/api/v1/realtime', buildRealtimeRouter());

app.use('/api/v1/legacy', buildRouter(
  new SchedulerController(schedulerService),
  new CleanerController(schedulerService),
  new ScheduleController(orderRepository),
  new CalendarController(calendarService),
  new CustomPackageController(customPackageService),
));

app.use(technicalErrorInfo);
app.use(errorHandler);

const server = app.listen(env.port, () => {
  logger.info('domly_backend_started', { port: env.port });
});

let onlinePaymentRecovery: Promise<void> | undefined;
const bccRecoveryTimer = setInterval(() => {
  if (onlinePaymentRecovery) return;
  onlinePaymentRecovery = v1.recoverOnlinePayments().then(({checked,errors}) => {
    if (Object.keys(errors).length) logger.warn('bcc_payment_recovery_retry', {checked,errors});
  }).catch(() => {
    logger.error('bcc_payment_recovery_unavailable');
  }).finally(() => { onlinePaymentRecovery = undefined; });
}, 60_000);
bccRecoveryTimer.unref();

let syncingDirect=false;
const directTimer=setInterval(async()=>{
  if(syncingDirect)return;
  syncingDirect=true;
  try{await v1.recoverDirect();}
  catch{logger.error('kaspi_direct_check_unavailable');}
  finally{syncingDirect=false;}
},12000);
directTimer.unref();
let checkingSwitches=false;
const kaspiSwitchTimer=setInterval(async()=>{
  if(checkingSwitches)return;
  checkingSwitches=true;
  try{await v1.reconcileKaspiSwitches();}
  catch{logger.error('kaspi_switch_check_unavailable');}
  finally{checkingSwitches=false;}
},60000);
kaspiSwitchTimer.unref();

if(process.env.DOMLY_STANDBY==='1'){
  clearInterval(directTimer);
  clearInterval(kaspiSwitchTimer);
  clearInterval(bccRecoveryTimer);
}

async function shutdown(signal: string) {
  wapi.linked?.stop();
  clearInterval(directTimer);
  clearInterval(kaspiSwitchTimer);
  clearInterval(bccRecoveryTimer);
  logger.info('domly_backend_stopping', { signal });
  server.close(async () => {
    await Promise.all([
      readinessRedis.quit().catch(() => undefined),
      queues.close().catch(() => undefined),
      closeRealtimeBus().catch(() => undefined),
      db.close().catch(() => undefined),
    ]);
    logger.info('domly_backend_stopped', { signal });
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));
