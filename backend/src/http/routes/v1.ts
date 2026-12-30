import {visitPolicy,notifyAssignmentTerms} from '../../modules/visitCutoff';
import {checkDeadlines} from '../../modules/directDeadline';
import {canCloseRemote,kaspiWeb} from '../../modules/kaspiWeb';
import {requirePreviousReview,qualityConfig,validateQuality,scopeFor,checkTransition} from '../../modules/quality';
import {debtSql,addonDebtSql} from '../../modules/orderDebt';
import {serverConversions,installReport,conversionHistory} from '../../modules/serverConversions';
import {attachPurchase,metaEnabled,mobileOpen} from '../../modules/metaPurchase';
import {companyPolicy,giftCategory,giftPolicyKey,validGiftPolicy,personalGiftBalance,specialService} from '../../modules/giftEligibility';
import { activateGiftsForEligibleArea, giftAccount, giftConfig, giftInput, issueGift, redeemGift, renderGiftCertificate, sendGift } from '../../modules/giftCertificates';
import {refreshPushRegistration,revokePushRegistration,pushRegistrationGrant} from '../../modules/pushRegistration';
import {adminNotificationTarget} from '../../modules/adminNotificationTarget';
import {adminScheduleOverrideApplies} from '../../modules/adminScheduleOverride';
import {adminCertificatesRouter} from './adminCertificates';
import {adminFinanceRouter} from './adminFinance';
import {applyAdminPaymentCancellation,cancelDirectInvoice} from '../../modules/kaspiCancellation';
import {adminPushCampaignRouter} from '../../modules/adminPushCampaigns';
import {cleanerWorkloadRouter} from './cleanerWorkload';
import {adminCalendarRouter} from './adminCalendar';
import {planCleaningTeam,reserveCleaningTeam,CleaningTeamPlan,teamDurationAfterAddonChange,assertTeamInterval,minimumTeamSize,expandTeamForAddons} from '../../modules/cleaningTeam';
import {assertCleanerCapacity} from '../../modules/cleanerCapacity';
import {saveCleanerVerificationDraft,cleanerVerificationFields} from '../../modules/cleanerVerificationDrafts';
import {customerCrmRouter} from './customerCrm';
import {appendGiftMonths,refreshPackageUsage,validatePackagePeriod,bookingPeriod,packageBookingCapacity,paidMonthBoundary} from '../../modules/packageUsage';
import {withNativeQuarterlyGift} from '../../modules/nativeQuarterlyGift';
import {publicCatalogPackage, acceptPackageTerms, validatePackageBody, isPostRenovation, isManuallyDispatchedCleaning, isSingleCleaning, packageAllowsAddons} from '../../modules/packageTerms';
import {apartmentNumber} from '../../modules/addressFields';
import {rejectAreaDocument} from '../../modules/areaRejection';
import {areaPlanEvidenceJoin,areaPlanEvidenceColumns} from '../../modules/areaPlanEvidence';
import {updateOrderAddons} from '../../modules/orderAddons';
import {submitCleanerPhoto,reviewCleanerPhoto} from '../../modules/cleanerProfilePhoto';
import {notifySpecialistAddons} from '../../modules/specialistAddons';
import {prepaidBookingAddons} from '../../modules/prepaidBookingAddons';
import {readWorkingSchedule,submitWorkingSchedule,reviewWorkingSchedule} from '../../modules/workingSchedule';
import {cleaningDurationMinutes,durationAfterAddonChange} from '../../modules/cleaningDuration';
import {cancelHomePurchase,resumeHomePurchase} from '../../modules/homePurchase';
import { formatAddonRecord, formatServiceDescription } from '../../modules/serviceDescription';
import {PublicTextCatalog} from '../../modules/publicTextCatalog';
import {withCatalogPriceTranslations} from '../../modules/catalogPriceTranslations';
import {freezePackage} from '../../modules/packageFreeze';
import {adminCancelledSales} from '../../modules/adminCancelledSales';
import {adminPaymentHistory} from '../../modules/adminPaymentHistory';
import { customerMonthlyProgress,normalizeCustomerTierRules,customerTierDiscount,discountedServicePrice } from '../../modules/customerProgress';
import {addonBonusPercent,topUpPendingBonus} from '../../modules/bonusPolicy';
import {idempotent,idempotentTransaction} from '../../common/idempotency';
import {ensureChecklistReport,saveChecklist} from '../../modules/checklists';
import {bookingLimit,checkBookingLimit,validBookingDays,validateBookingStart, fitsBookingHours, validateBookingHours, isBookableDate, isBookableStart, earliestBookingDate, earliestSpecialCleaningDate, fullSpecialCleaningDates, specialCleaningStartTimes, validateSpecialCleaningBooking} from '../../modules/bookingValidation';
import {revokeRealtimeSessions} from '../../realtime/sse';
import {inspectUpload,registerUploadedFile} from '../../technical/files';
import {ensureGuestSession, guestSession, bindGuestSession, matchMoonPaymentStatus, ensureAssistantChat, queueMoonInvoice, queueGiftWhatsApp, queueAssistantMessage, acceptMoonChatEvent, verifyMoonChatWebhook, verifyMoonToken, moonAiReady} from '../../modules/moonAi';
import {validatePromotionBody} from '../../modules/promotionValidation';
import {saveOrderReview} from '../../modules/orderReviews';
import {canonicalMediaUrl, httpsMediaUrl, mediaLinksMiddleware, verifyMediaLink, storageKey} from '../../modules/mediaLinks';
import { transitionOrder, releaseCleanerAssignment } from '../../modules/orderLifecycle';
import {createAreaTopups,notifyAreaTopups} from '../../modules/areaTopups';
import {confirmArea,explainAreaReviewError} from '../../modules/areaVerification';
import { verifyCleaner } from '../../modules/cleanerVerification';
import { qualifyReferral, referralDiscount } from '../../modules/referrals';
import { firstQuarterlyDiscountPercent, hasPurchasedQuarterly, lockQuarterlyCheckout, packageQuote } from '../../modules/packageQuote';
import { mobileRouter } from './mobile';
import {botRouter} from './bot';
import {botOrderingRouter} from './botOrdering';
import {bookingLock,checkBotBookingCapacity} from '../../modules/botBookingCapacity';
import { Router, urlencoded } from 'express';
import fs from 'fs/promises';
import multer from 'multer';
import path from 'path';
import { ok, asyncHandler, ApiError } from '../../common/api';
import { auth, signAccessToken, signRefreshToken, verifyRefreshToken } from '../../common/auth';
import { otpDeliveryReady, env, validateEnvConfig } from '../../common/env';
import { pageParams, first } from '../../common/sql';
import { Database } from '../../infrastructure/db/Database';
import { AuthService, BonusService, hashToken, normalizePhone, NotificationService, PaymentService, PricingService, SchedulingService } from '../../modules/domainServices';
import { defaultTranslations } from '../../modules/defaultTranslations';
import { AddressSearchService, normalizeText, PaymentGatewayService, StorageService, toLatin, WapiOtpService } from '../../modules/integrations';
import { createHash, randomUUID } from 'crypto';
import { bccConfig, bccReady, bccResultStatus, postBccFields } from '../../modules/bcc';
import { reconcileBccPayment } from '../../modules/bccPayments';
import { recoverBccPayments } from '../../modules/bccRecovery';

type V1Dependencies = {
  db: Database;
  authService: AuthService;
  notifications: NotificationService;
  bonuses: BonusService;
  payments: PaymentService;
  pricing: PricingService;
  scheduling: SchedulingService;
  storage: StorageService;
  paymentGateway: PaymentGatewayService;
  addressSearch: AddressSearchService;
  wapi: WapiOtpService;
};

export function buildV1Router(deps: V1Dependencies) {
  return buildV1Runtime(deps).router;
}

export function buildV1Runtime(deps: V1Dependencies, sendBccRecoveryStatus = postBccFields) {
  const router = Router();
  const technicalUpload=asyncHandler(async(req,res,next)=>{
    await inspectUpload(deps.db,deps.storage,req);
    next();
  });
  router.use('/payments/bcc', urlencoded({extended:false,limit:'32kb'}));
  router.use(mediaLinksMiddleware(deps.db));
  router.use(mobileRouter(deps.db,deps.notifications));
  router.use(botRouter(deps.db,deps.notifications));
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });
  const cashier=kaspiWeb(deps.db,{
    onFailure:(stage:string,code:string,id?:string)=>deps.db.outsideTransaction(()=>deps.db.atomic(async()=>{
      if(id)await deps.db.query("SELECT pg_advisory_xact_lock(hashtextextended('kaspi-failure:'||$1::text,0))",[id]);
      const number=id?(await deps.db.query('SELECT numeric_id FROM payments WHERE id=$1',[id])).rows[0]?.numeric_id:null;
      const statusCheck=stage==='Проверка статуса' && !!number;
      const prefix=stage+(number?' · платёж №'+number:'')+' ('+code+'). ';
      // Include alerts emitted before stable keys were introduced.
      if(id && (await deps.db.query(`SELECT 1 FROM notifications
        WHERE target_type='payment' AND target_id=$1 AND role IN ('admin','superadmin')
          AND title_ru='Сбой оплаты Kaspi' LIMIT 1`,[id])).rows.length)return;
      const hint=code==='ORGANIZATION_MISMATCH'?'Сверьте выбранную организацию.':
        /UNCERTAIN|UNLINKED|MISMATCH/.test(code)?'Сверьте операцию с Kaspi Pay до повторного выставления.':
        statusCheck && !['KASPI_NOT_CONNECTED','KASPI_AUTH_NOT_FINISHED'].includes(code)?
          'Не удалось подтвердить статус операции. Сверьте платёж в Kaspi Pay. До сверки не выставляйте повторный счёт.':
        'В разделе «Kaspi кассир» проверьте соединение, права и авторизацию кассира.';
      await deps.notifications.createAdminEvent({event:'new_payment',titleRu:'Сбой оплаты Kaspi',
        bodyRu:prefix+hint,
        ...(id?{targetType:'payment',targetId:id}:{}),
        dedupeKey:id?'kaspi-failure-'+id:'kaspi-error-'+stage+'-'+code+'-'+Math.floor(Date.now()/300000)});
    }))
  });
  router.use((req,_res,next)=>{
    if(req.body?.provider==='kaspi_direct')return next(new ApiError(400,'invalid_provider','Недопустимый способ оплаты.'));
    next();
  });
  router.post('/admin/kaspi-cashier/:action',auth(['superadmin']),asyncHandler(async(req,res)=>{
    res.set('Cache-Control','no-store');
    ok(res,await cashier.admin(String(req.params.action),req.body||{},req.user!.id));
  }));
  router.get('/kaspi-web/ready',auth(['customer']),asyncHandler(async(_req,res)=>{
    res.set('Cache-Control','no-store');
    const active=await cashier.active(_req.user!.id);
    ok(res,{active,ready:active && await cashier.ready()});
  }));
  router.post('/kaspi-web/:id/issue',auth(['customer']),asyncHandler(async(req,res)=>{
    res.set('Cache-Control','no-store');
    try { ok(res,await cashier.operate(String(req.params.id),req.user!.id)); }
    catch(e){
      if(e instanceof ApiError && e.code==='KASPI_INVOICE_UNCERTAIN'){
        ok(res,{paymentId:req.params.id,bankState:'unknown'});return;
      }
      throw e;
    }
  }));
  const initConfiguredPayment = async (gateway: PaymentGatewayService, result: {payment: unknown; payableAmount: number}, req: any, description: string) => {
    const payment=result.payment as any;
    if (payment?.provider==='bcc' && result.payableAmount>0) {
      const config=bccConfig();
      if (config.test && Number(payment.bonus_amount)>0) throw new ApiError(409,'bcc_test_bonus','В тестовой оплате бонусы не используются. Выберите Kaspi для оплаты бонусами.');
      const existing=payment.payload;
      if (existing?.paymentHtml && existing.bccTestMode===config.test && existing.providerPayload?.TERMINAL===config.terminalId
        && Date.now()-Date.parse(existing.bccSessionCreatedAt ?? '')<45*60000) {
        return {paymentHtml:existing.paymentHtml,actionUrl:existing.actionUrl,providerPayload:existing.providerPayload,
          externalOrderId:existing.externalOrderId,testMode:config.test,bccTestMode:config.test,orderId:payment.id};
      }
      const reference = payment.payload?.kind === 'gift_certificate' && payment.external_id
        ? payment.external_id
        : (await deps.db.query("SELECT nextval('bcc_order_reference_seq')::text AS reference")).rows[0].reference;
      return gateway.createBccPayment({paymentId:payment.id,externalOrderId:reference,amount:result.payableAmount,
        description,clientIp:req.ip,language:req.user?.language ?? req.body.language ?? 'ru',
        mInfo:payment.payload?.mInfo,customerPhone:req.user?.phone});
    }
    if(req.body.kaspiWebMode && payment?.provider==='kaspi' && result.payableAmount>0){
      const direct=await cashier.prepare(payment.id,req.user.id,req.body.kaspiWebMode,req.body.invoicePhone);
      Object.assign(payment,direct,{provider:'kaspi_direct',status:'invoice_requested'});
      return null;
    }
    if(env.moonAiEnabled && payment?.provider==='kaspi' && result.payableAmount>0) {
      if(!payment.invoice_phone) return null;
      return queueMoonInvoice(deps.db,payment,description);
    }
    return initProviderPayment(gateway,result,req,description);
  };
  const guestWrites=new Map<string,{at:number;count:number}>();
  const guestWriteLimit=(req:any) => {
    const key=String(req.ip ?? 'guest'),now=Date.now();
    let entry=guestWrites.get(key);
    if(!entry || now-entry.at>60000) {entry={at:now,count:0};guestWrites.set(key,entry);}
    if(guestWrites.size>2000)guestWrites.delete(guestWrites.keys().next().value!);
    if(++entry.count>120)throw new ApiError(429,'rate_limited','Слишком много запросов. Попробуйте позже.');
  };
  router.post('/assistant/guest-session',asyncHandler(async(req,res)=>{
    guestWriteLimit(req);
    ok(res,await ensureGuestSession(deps.db,String(req.body.installationKey ?? '')));
  }));
  router.get('/assistant/guest/messages',asyncHandler(async(req,res)=>{
    const guest=await guestSession(deps.db,String(req.headers['x-assistant-session'] ?? ''));
    ok(res,(await deps.db.query('SELECT id,message_ru,sender_kind,created_at FROM chat_messages WHERE chat_id=$1 ORDER BY created_at ASC LIMIT 200',[guest.chat_id])).rows);
  }));
  router.post('/assistant/guest/messages',asyncHandler(async(req,res)=>{
    guestWriteLimit(req);
    if(!moonAiReady()) throw new ApiError(503,'integration_not_configured','Помощник временно недоступен.');
    const guest=await guestSession(deps.db,String(req.headers['x-assistant-session'] ?? ''));
    const text=String(req.body.message ?? '').trim();
    if(!text || text.length>10000)throw new ApiError(400,'invalid_message','Введите сообщение до 10000 символов.');
    const message=await deps.db.transaction(async tx=>{
      const active=(await tx.query('SELECT customer_id FROM assistant_installations WHERE id=$1 FOR UPDATE',[guest.id])).rows[0];
      if(!active || active.customer_id) throw new ApiError(401,'invalid_session','Войдите в приложение.');
      const row=(await tx.query("INSERT INTO chat_messages(chat_id,sender_kind,message_ru) VALUES($1,'guest',$2) RETURNING *",[guest.chat_id,text])).rows[0];
      await tx.query(`INSERT INTO moon_ai_outbox(installation_id,chat_id,kind,dedupe_key,payload)
        VALUES($1,$2,'message',$3,$4)`,[guest.id,guest.chat_id,`message:${row.id}`,{text}]);
      await tx.query('UPDATE assistant_installations SET last_activity_at=NOW() WHERE id=$1',[guest.id]);
      return row;
    });
    ok(res,message,201);
  }));
  router.post('/assistant/guest/device-token',asyncHandler(async(req,res)=>{
    guestWriteLimit(req);
    const guest=await guestSession(deps.db,String(req.headers['x-assistant-session'] ?? ''));
    const token=String(req.body.token ?? '');
    if(token.length<20 || token.length>4096)throw new ApiError(400,'invalid_token','Некорректный токен уведомлений.');
    const saved = await deps.db.transaction(async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`push:${token}`]);
      const active = (await tx.query('SELECT customer_id FROM assistant_installations WHERE id=$1 FOR UPDATE', [guest.id])).rows[0];
      if (!active || active.customer_id) throw new ApiError(401,'invalid_session','Войдите в приложение.');
      if ((await tx.query('SELECT 1 FROM device_tokens WHERE token=$1 AND enabled=TRUE', [token])).rows.length) {
        // A browser can retain the account token after logout. Do not transfer it to a guest.
        return false;
      }
      await tx.query(`INSERT INTO assistant_installation_tokens(installation_id,token) VALUES($1,$2)
        ON CONFLICT(token) DO UPDATE SET installation_id=EXCLUDED.installation_id`,[guest.id,token]);
      return true;
    });
    ok(res,{saved});
  }));
  router.post('/assistant/guest/bind',auth(['customer']),asyncHandler(async(req,res)=>{
    if(!moonAiReady())throw new ApiError(503,'integration_not_configured','Помощник пока не подключён.');
    ok(res,await bindGuestSession(deps.db,String(req.body.installationKey ?? ''),req.user!.id));
  }));
  router.post('/assistant/chat', auth(['customer']), asyncHandler(async(req,res)=>{
    if(!moonAiReady()) throw new ApiError(503,'integration_not_configured','Помощник пока не подключён.');
    ok(res,await ensureAssistantChat(deps.db,req.user!.id));
  }));
  router.post('/integrations/moon-ai/messages',asyncHandler(async(req,res)=>{
    if (verifyMoonChatWebhook(req.headers,req.moonWebhookBody)==='staged') {
      const event=req.body;
      const isProbe=event?.source==='domly_preflight' && event.event_type==='agent_message'
        && typeof event.external_thread_id==='string'
        && /^[0-9a-f-]{36}$/i.test(event.external_thread_id)
        && event.thread_id===`api:domly_preflight:${event.external_thread_id}`;
      if (event?.event_type==='test' || isProbe) {
        ok(res,{accepted:true,staged:true});
        return;
      }
      throw new ApiError(403,'moon_staged_probe_only','Ключ MoonAI 1.1 принимает только тестовые события.');
    }
    ok(res,await acceptMoonChatEvent(deps.db,deps.notifications,req.body));
  }));



  const cleanText = (value: unknown) => {
    const text = String(value ?? '').trim();
    return text.length > 0 ? text : null;
  };

  const cleanNumber = (value: unknown) => {
    const text = String(value ?? '').replace(',', '.').trim();
    if (!text) return null;
    const parsed = Number(text);
    if (!Number.isFinite(parsed)) {
      throw new ApiError(400, 'invalid_number', 'Проверьте площадь и координаты.');
    }
    return parsed;
  };

  const addressPayload = (body: Record<string, unknown>) => {
    const city = cleanText(body.city) ?? 'Астана';
    const street = cleanText(body.street);
    const house = cleanText(body.house);
    if (!street || !house) {
      throw new ApiError(400, 'address_required', 'Укажите улицу и номер дома.');
    }
    return {
      city,
      settlement: cleanText(body.settlement),
      residentialComplex: cleanText(body.residentialComplex),
      street,
      house,
      apartment: apartmentNumber(body.apartment),
      entrance: cleanText(body.entrance),
      floor: cleanText(body.floor),
      intercom: cleanText(body.intercom),
      accessComment: cleanText(body.accessComment),
      area: cleanNumber(body.area),
      latitude: cleanNumber(body.latitude),
      longitude: cleanNumber(body.longitude),
    };
  };

  const recordAudit = async (
    action: string,
    entityType: string,
    entityId: string | null,
    payload: Record<string, unknown> = {},
    actorId?: string | null,
  ) => {
    await deps.db.query(
      `INSERT INTO audit_logs (actor_id, action, entity_type, entity_id, payload)
       VALUES ($1,$2,$3,$4,$5)`,
      [actorId ?? null, action, entityType, entityId, payload],
    );
  };

  router.post('/admin/otp-whatsapp/:action',auth(['superadmin']),asyncHandler(async(req,res)=>{
    res.set('Cache-Control','private, no-store');
    const link=deps.wapi.linked;
    if(!link)throw new ApiError(503,'otp_not_ready','Модуль WhatsApp временно недоступен.');
    const action=String(req.params.action);
    if(action==='status'){ok(res,link.status(req.user!.id));return;}
    if(!['qr','code','enable','disable','cancel'].includes(action))throw new ApiError(400,'invalid_action','Неверное действие.');
    await recordAudit('otp_whatsapp.request','otp_whatsapp',null,{action},req.user!.id);
    ok(res,link.action(req.user!.id,action,req.body?.phone));
  }));

  const normalizeKaspiPaymentStatus = (payload: Record<string, unknown>) => {
    const raw = String(payload.status ?? payload.paymentStatus ?? '').toLowerCase();
    if (['paid', 'approved', 'success', 'completed'].includes(raw)) return 'paid';
    if (['rejected', 'declined', 'failed', 'error'].includes(raw)) return 'rejected';
    if (['cancelled', 'canceled', 'expired'].includes(raw)) return 'cancelled';
    return 'pending';
  };

  const normalizeMoonAiKaspiStatus = (payload: Record<string, unknown>) => {
    const received = String(payload?.status ?? '').toLowerCase().trim();
    const raw = received==='cancel'?'cancelled':received;
    if (!['invoice_sent','paid','rejected','cancelled'].includes(raw)) throw new ApiError(400,'invalid_payment_status','Неизвестный статус Moon AI.');
    return raw as 'invoice_sent'|'paid'|'rejected'|'cancelled';
  };

  const verifyMoonAiWebhook = (req: any) => {
    if (!env.moonAiWebhookToken) {
      throw new ApiError(503, 'integration_not_configured', 'Webhook Moon AI не настроен.');
    }
    const authHeader = String(req.headers.authorization ?? '');
    const bearer = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
    const token = String(req.headers['x-moonai-token'] ?? bearer);
    if (token !== env.moonAiWebhookToken) {
      throw new ApiError(401, 'unauthorized', 'Неверный токен webhook.');
    }
  };

  const offerNextCleanerAndNotify = async (orderId: string, excludeCleanerIds: string[] = []) => {
    const settings = await readAppSettings(deps.db);
    const ttlMinutes = Number(settings.cleanerOfferTtlMinutes ?? 2);
    const offer = await deps.scheduling.offerNextCleaner(orderId, excludeCleanerIds, ttlMinutes) as any;
    if (!offer) return null;
    for(const memberOffer of offer.teamOffers??[offer])await deps.notifications.create({
      userId: memberOffer.cleaner_id,
      titleRu: 'Новый заказ',
      bodyRu: 'Вам поступил новый заказ на подтверждение.',
      targetType: 'order_offer',
      targetId: orderId,
      offerExpiresAt: new Date(memberOffer.expires_at).toISOString(),
      dedupeKey: `order-offer-${orderId}-${memberOffer.cleaner_id}-${new Date(memberOffer.expires_at).toISOString()}`,
    });
    return offer;
  };

  const applyPackagePromotions = async (payment: any) => {
    if (!payment?.customer_id || !payment?.customer_package_id) return [];
    const packagePurchase = first<{
      id: string;
      package_id: string;
      customer_id: string;
      total_cleanings: number;
      months: number;
      paid_at:string|null;
      amount: string;
      bonus_amount: string;
      purchase_config: any;
      features: any;
      name_ru: string;
    }>((await deps.db.query(
      `SELECT cp.purchase_config, c.features, c.name_ru, cp.id, cp.package_id, cp.customer_id, cp.total_cleanings, cp.months, p.paid_at, p.amount, p.bonus_amount
       FROM customer_packages cp
       JOIN payments p ON p.customer_package_id=cp.id
       JOIN catalog_packages c ON c.id=cp.package_id
       WHERE cp.id=$1 AND p.id=$2 AND cp.purchase_payment_id=p.id`,
      [payment.customer_package_id, payment.id],
    )).rows);
    if (!packagePurchase) return [];
    const quote = packagePurchase.purchase_config ?? {};
    const special = [quote.packageSnapshot, packagePurchase].some(specialService);
    const total = Number(packagePurchase.amount) + Number(packagePurchase.bonus_amount ?? 0);
    const extras = Number(quote.addonsBillableTotal ?? quote.addonTotalPrice ?? 0);
    // Allocate checkout-wide discounts proportionally after the base package discount.
    const subtotal = Number(quote.subtotal ?? total) - Number(quote.packageDiscountAmount ?? 0);
    const paidBaseAmount = extras > 0
      ? total * Math.max(0, subtotal - extras) / Math.max(1, subtotal)
      : total;
    const promotions = (await deps.db.query<{
      id: string;
      title_ru: string;
      title_kk: string | null;
      reward_type: string;
      reward_value: string;
      once_per_customer: boolean;
      presentation: {giftMonths?:number;giftMatchingMonthly?:boolean};
    }>(
      `SELECT id, title_ru, title_kk, reward_type, reward_value, once_per_customer, presentation
       FROM promotions
       WHERE active=TRUE AND deleted_at IS NULL
       AND (reward_type<>'gift_cleanings' OR (package_id=$1 AND EXISTS(
         SELECT 1 FROM customer_packages cp JOIN payments p ON p.id=cp.purchase_payment_id
         WHERE cp.id=$2 AND p.id=$3 AND p.amount>0)))
       AND (package_id IS NULL OR package_id=$1)
       AND (starts_at IS NULL OR starts_at<=CASE WHEN reward_type='gift_cleanings' THEN COALESCE($4::timestamptz,NOW()) ELSE NOW() END)
       AND (ends_at IS NULL OR ends_at>=CASE WHEN reward_type='gift_cleanings' THEN COALESCE($4::timestamptz,NOW()) ELSE NOW() END)
       ORDER BY created_at ASC`,
      [packagePurchase.package_id,packagePurchase.id,payment.id,packagePurchase.paid_at],
    )).rows;
    const applied = [];
    for (const promo of promotions) {
      if (promo.reward_type !== 'gift_cleanings' && (special || !(paidBaseAmount > 0))) continue;
      const giftMonths=Number(promo.presentation.giftMonths??1);
      const reward = promo.reward_type === 'percent'
        ? Math.round(paidBaseAmount * (Number(promo.reward_value) / 100))
        : promo.reward_type==='gift_cleanings'&&promo.presentation.giftMatchingMonthly
          ? Math.floor(packagePurchase.total_cleanings/Math.max(1,packagePurchase.months))*giftMonths
          : Math.round(Number(promo.reward_value));
      if (reward <= 0) continue;
      const onceKey = promo.once_per_customer ? `${promo.id}:${packagePurchase.customer_id}` : null;
      const row = await deps.db.transaction(async () => {
        const redemption = first((await deps.db.query(
          `INSERT INTO promotion_redemptions
           (promotion_id, customer_id, customer_package_id, payment_id, reward_amount, once_key)
           VALUES ($1,$2,$3,$4,$5,$6)
           ON CONFLICT DO NOTHING
           RETURNING *`,
          [promo.id, packagePurchase.customer_id, packagePurchase.id, payment.id, reward, onceKey],
        )).rows);
        if (!redemption) return null;
        if (promo.reward_type==='gift_cleanings') {
          await appendGiftMonths(deps.db,packagePurchase.id,(redemption as any).id,giftMonths,reward);
          return redemption;
        }
        const user = first<{ bonus_balance: string }>((await deps.db.query(
          `UPDATE app_users SET bonus_balance=bonus_balance+$2, updated_at=NOW()
           WHERE id=$1 RETURNING bonus_balance`,
          [packagePurchase.customer_id, reward],
        )).rows);
        await deps.db.query(
          `INSERT INTO bonus_transactions (user_id, payment_id, type, amount, balance_after, reason_ru, reason_kk)
           VALUES ($1,$2,'accrual',$3,$4,$5,$6)`,
          [
            packagePurchase.customer_id,
            payment.id,
            reward,
            user?.bonus_balance ?? reward,
            `Бонус по акции: ${promo.title_ru}`,
            promo.title_kk ? `Акция бойынша бонус: ${promo.title_kk}` : null,
          ],
        );
        return redemption;
      });
      if (!row) continue;
      if(promo.reward_type==='gift_cleanings'){
        applied.push({promotionId:promo.id,giftCleanings:reward});
        continue;
      }
      await deps.notifications.create({
        userId: packagePurchase.customer_id,
        titleRu: 'Начислены бонусы',
        titleKk: 'Бонустар есептелді',
        bodyRu: `По акции «${promo.title_ru}» начислено ${reward} бонусов.`,
        bodyKk: promo.title_kk ? `«${promo.title_kk}» акциясы бойынша ${reward} бонус есептелді.` : null,
        targetType: 'bonuses',
        targetId: String(payment.id),
        dedupeKey: `promotion-${promo.id}-${payment.id}`,
      });
      applied.push({ promotionId: promo.id, rewardAmount: reward });
    }
    return applied;
  };

  const applyPaidPayment = async (payment: any) => deps.db.atomic(async () => {
    if (!payment) return null;
    if (payment.status && payment.status !== 'paid') return payment;
    // Serialize with bonus debit/cancellation without acquiring a second pool connection.
    const isGift=payment.payload?.kind==='gift_certificate';
    const owner=isGift ? (await deps.db.query(`SELECT u.id,u.store_review_only FROM app_users u
      WHERE u.id=$1 OR (u.role='customer' AND u.is_phone_verified AND u.deleted_at IS NULL AND NOT u.store_review_only
        AND EXISTS(SELECT 1 FROM gift_certificates g WHERE g.payment_id=$2 AND g.recipient_phone=u.phone))
      ORDER BY u.id FOR UPDATE OF u`,[payment.customer_id,payment.id])).rows.find(row=>row.id===payment.customer_id) :
      first((await deps.db.query('SELECT id,store_review_only FROM app_users WHERE id=$1 FOR UPDATE',[payment.customer_id])).rows);
    if(owner?.store_review_only)return payment;
    if(payment.customer_package_id && (await deps.db.query(
      "SELECT 1 FROM customer_packages WHERE id=$1 AND purchase_config ? 'checkoutOrderId'",[payment.customer_package_id],
    )).rows.length)await deps.db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[bookingLock]);
    const acquiredPayment = await acquirePaymentApplication(deps.db, payment.id);
    if (!acquiredPayment) {
      return { ...payment, alreadyApplied: true };
    }
    payment = { ...payment, ...acquiredPayment };
    await recordAudit('payment.applied', 'payment', payment.id, {
      orderId: payment.order_id ?? null,
      customerPackageId: payment.customer_package_id ?? null,
      amount: payment.amount,
      bonusAmount: payment.bonus_amount,
      provider: payment.provider,
    });
    if (payment.payload?.kind === 'gift_certificate') {
      const gift = await issueGift(deps.db, payment.id);
      if (gift) {
        if (gift.share_enabled) {
          await queueGiftWhatsApp(deps.db,payment.customer_id,payment.id,gift.id);
        } else {
          await sendGift(deps.db,deps.notifications,payment.customer_id,gift.id);
        }
        await deps.notifications.create({
          userId: payment.customer_id, titleRu:'Сертификат готов',
          bodyRu:'Откройте DomLY, чтобы посмотреть сертификат или скачать PDF.',
          targetType:'gift_certificate_purchased', targetId:gift.id,
          dedupeKey:`gift-paid-${gift.id}`,
        });
        await deps.notifications.createAdminEvent({
          event:'new_payment', titleRu:'Оплачен подарочный сертификат',
          titleKk:'Сыйлық сертификаты төленді',
          bodyRu:`Платёж №${payment.numeric_id} на ${Number(payment.amount)} ₸. Откройте карточку сертификата.`,
          bodyKk:`№${payment.numeric_id} төлем, ${Number(payment.amount)} ₸. Сертификат карточкасын ашыңыз.`,
          targetType:'gift_certificate_purchased', targetId:gift.id,
          dedupeKey:`gift-paid-${gift.id}`,
        });
      }
      return payment;
    }
    let bookingExpired = false;
    if (payment.customer_package_id) {
      const activated = await deps.db.query(
        `UPDATE customer_packages
         SET status='active', purchase_payment_id=COALESCE(purchase_payment_id, $2), updated_at=NOW()
         WHERE id=$1 RETURNING purchase_config`,
        [payment.customer_package_id, payment.id],
      );
      const packageUsage = await refreshPackageUsage(deps.db,payment.customer_package_id);
      payment.appliedPromotions = await applyPackagePromotions(payment);
      await qualifyReferral(deps.db, payment);
      payment.qualityCheck = await ensurePackageQualityCheck(deps.db, deps.notifications, payment.customer_package_id);
      const configuration = activated.rows[0]?.purchase_config;
      const booking = configuration?.selectedBooking;
      const heldOrderId = configuration?.checkoutOrderId;
      if(heldOrderId && booking){
        bookingExpired = Date.parse(`${booking.date}T${booking.startTime}:00+05:00`) <= Date.now() ||
          (packageUsage.managed && !packageUsage.expiryPaused && !bookingPeriod(packageUsage.periods, booking.date, booking.startTime));
        if(bookingExpired){
          const cancelled=await deps.db.query("UPDATE service_orders SET status='cancelled',cancellation_reason='Оплата после времени уборки',updated_at=NOW() WHERE id=$1 AND customer_package_id=$2 AND status='pending_payment' RETURNING id",[heldOrderId,payment.customer_package_id]);
          if(cancelled.rows.length){
            await deps.db.query('UPDATE customer_packages SET available_cleanings=available_cleanings+1 WHERE id=$1',[payment.customer_package_id]);
            await refreshPackageUsage(deps.db,payment.customer_package_id);
          }
        }else{
          const held=(await deps.db.query("SELECT id FROM service_orders WHERE id=$1 AND customer_package_id=$2 AND status='pending_payment' FOR UPDATE",
            [heldOrderId,payment.customer_package_id])).rows[0];
          if(held)payment.order_id=held.id;
          else bookingExpired=true;
        }
      }else if (booking) {
        const full = fullSpecialCleaningDates.includes(booking.date) &&
          isManuallyDispatchedCleaning(await purchaseTariff(deps.db,payment.customer_package_id));
        bookingExpired = full || Date.parse(`${booking.date}T${booking.startTime}:00+05:00`) <= Date.now() ||
          (packageUsage.managed && !packageUsage.expiryPaused && !bookingPeriod(packageUsage.periods, booking.date, booking.startTime));
        if (!bookingExpired) {
          await createOrder({
            user: {id: payment.customer_id},
            body: {customerPackageId: payment.customer_package_id, date: booking.date, startTime: booking.startTime},
          }, booking.selectedAt);
        }
      }
    }
    const preorderId = payment.payload?.preorderId;
    if (preorderId) {
      await deps.db.query(
        `UPDATE preorders
         SET status='paid', customer_package_id=COALESCE(customer_package_id, $2), payment_id=COALESCE(payment_id, $3), updated_at=NOW()
         WHERE id=$1`,
        [preorderId, payment.customer_package_id ?? null, payment.id],
      );
    }
    if (payment.order_id) {
      await deps.db.query(`UPDATE service_orders SET status=CASE WHEN status='pending_payment' THEN CASE WHEN cleaner_id IS NULL THEN 'pending_assignment' ELSE 'assigned' END ELSE status END, payable_amount=0, updated_at=NOW() WHERE id=$1 AND status<>'cancelled'`, [payment.order_id]);
      await deps.db.query(`UPDATE checklist_reports SET requirements_initialized=FALSE WHERE order_id=$1 AND NOT EXISTS(SELECT 1 FROM order_team_members tm WHERE tm.order_id=$1 AND tm.cleaner_id=checklist_reports.cleaner_id AND tm.status='completed')`,[payment.order_id]);
      await deps.db.query(`UPDATE order_addons SET payment_status='paid',settled_payment_id=$2 WHERE order_id=$1 AND payment_status='pending' AND paid_separately=FALSE AND requires_customer_approval IS DISTINCT FROM TRUE`, [payment.order_id,payment.id]);
      const assigned = first<any>((await deps.db.query('SELECT cleaner_id FROM service_orders WHERE id=$1',[payment.order_id])).rows);
      if (!assigned?.cleaner_id) await offerNextCleanerAndNotify(payment.order_id);
      if(payment.customer_package_id){
        await notifySpecialistAddons(deps.db,deps.notifications,payment.order_id);
        await deps.notifications.createAdminEvent({event:'new_order',titleRu:'Новый заказ',bodyRu:'Клиент оплатил разовую уборку.',
          targetType:'order',targetId:payment.order_id,dedupeKey:`order-${payment.order_id}`});
      }
    }
    if (payment.customer_id) {
      await deps.notifications.create({
        userId: payment.customer_id,
        titleRu: 'Оплата подтверждена',
        bodyRu: bookingExpired ? 'Оплата подтверждена. Выбранное время недоступно. Выберите новую дату и время в приложении.' : 'Платёж подтверждён.',
        targetType: payment.order_id ? 'order' : 'package',
        targetId: payment.order_id ?? payment.customer_package_id ?? '',
        dedupeKey: `payment-paid-${payment.id}`,
      });
    }
    return payment;
  });

  router.post('/auth/otp/request', asyncHandler(async (req, res) => {
    ok(res, await deps.authService.requestOtp(String(req.body.phone ?? ''),req.body.role));
  }));

  router.post('/auth/otp/verify', asyncHandler(async (req, res) => {
    const result = await deps.authService.verifyOtp(String(req.body.phone ?? ''), String(req.body.code ?? ''), req.body.role ?? 'customer');
    if ((result as any).isNew) {
      await deps.notifications.createAdminEvent({
        event: (result.user as any).role === 'cleaner' ? 'new_cleaner' : 'new_user',
        titleRu: (result.user as any).role === 'cleaner' ? 'Новая уборщица' : 'Новый пользователь',
        bodyRu: `Зарегистрирован номер ${(result.user as any).phone}.`,
        targetType: 'user',
        targetId: (result.user as any).id,
        dedupeKey: `new-user-${(result.user as any).id}`,
      });
    }
    ok(res, result);
  }));

  router.post('/auth/password/login', asyncHandler(async (req, res) => {
    ok(res, await deps.authService.loginWithPassword(String(req.body.phone ?? ''), String(req.body.password ?? '')));
  }));

  router.post('/auth/password/change',auth(),asyncHandler(async(req,res)=>{
    const next=String(req.body.newPassword??''),current=String(req.body.currentPassword??'');
    if(next.length<12||next.length>128)throw new ApiError(400,'weak_password','Пароль должен содержать 12–128 символов.');
    const bcrypt=(await import('bcryptjs')).default;
    const row=(await deps.db.query('SELECT password_hash FROM app_users WHERE id=$1',[req.user!.id])).rows[0];
    if(!row?.password_hash||!await bcrypt.compare(current,row.password_hash))throw new ApiError(403,'reauth_failed','Текущий пароль не подтверждён.');
    if(await bcrypt.compare(next,row.password_hash))throw new ApiError(400,'password_reused','Выберите другой пароль.');
    await deps.db.transaction(async tx=>{
      await tx.query('UPDATE app_users SET password_hash=$2,password_change_required=FALSE,auth_version=auth_version+1 WHERE id=$1',[req.user!.id,await bcrypt.hash(next,12)]);
      await tx.query('UPDATE refresh_sessions SET revoked_at=NOW() WHERE user_id=$1',[req.user!.id]);
    });revokeRealtimeSessions(req.user!.id);ok(res,{changed:true,loginRequired:true});
  }));

  router.post('/auth/refresh', asyncHandler(async (req, res) => {
    const refreshToken = String(req.body.refreshToken ?? '');
    if (!refreshToken) throw new ApiError(401, 'unauthorized', 'Войдите в аккаунт заново.');
    const user = verifyRefreshToken(refreshToken);
    const account=(await deps.db.query('SELECT role,status,deleted_at,auth_version,password_change_required FROM app_users WHERE id=$1',[user.id])).rows[0];
    if(!account||account.deleted_at||account.status==='blocked'||account.role!==user.role||Number(account.auth_version)!==Number(user.authVersion??0))throw new ApiError(401,'unauthorized','Сессия завершена.');
    user.authVersion=account.auth_version;user.passwordChangeRequired=account.password_change_required;
    user.sessionId=crypto.randomUUID();
    const nextRefreshToken = signRefreshToken(user);
    const accessToken = signAccessToken(user);
    await deps.db.transaction(async (tx) => {
      const session = first((await tx.query(
        `SELECT id FROM refresh_sessions
         WHERE user_id=$1 AND token_hash=$2 AND revoked_at IS NULL AND expires_at > NOW()
         FOR UPDATE`,
        [user.id, hashToken(refreshToken)],
      )).rows);
      if (!session) throw new ApiError(401, 'unauthorized', 'Сессия истекла. Войдите заново.');
      await tx.query(`UPDATE refresh_sessions SET revoked_at=NOW() WHERE id=$1`, [(session as any).id]);
      await tx.query(
        `INSERT INTO refresh_sessions (user_id, token_hash, expires_at,id)
         VALUES ($1,$2,NOW() + ($3 || ' seconds')::interval,$4)`,
        [user.id, hashToken(nextRefreshToken), env.jwtRefreshTtlSeconds,user.sessionId],
      );
    });
    ok(res, { accessToken, refreshToken: nextRefreshToken, user });
  }));

  router.post('/auth/logout', auth(), asyncHandler(async (req, res) => {
    ok(res, await deps.authService.logout({
      userId: req.user!.id,
      refreshToken: req.body.refreshToken ? String(req.body.refreshToken) : null,
      allDevices: req.body.allDevices === true,
      deviceToken: req.body.deviceToken ? String(req.body.deviceToken) : null,
    }));
  }));

  router.get('/me', auth(), asyncHandler(async (req, res) => {
    const user = first((await deps.db.query(`SELECT * FROM app_users WHERE id=$1`, [req.user!.id])).rows);
    const addresses = (await deps.db.query(
      `SELECT a.*, (lower(regexp_replace(a.city,'[[:space:].-]','','g')) IN ('астана','astana','нурсултан','nursultan')) AS service_available, EXISTS (SELECT 1 FROM quality_check_requests q WHERE q.address_id=a.id AND q.document_file_id IS NOT NULL AND q.status IN ('pending','approved')) AS area_proof_submitted FROM customer_addresses a WHERE user_id=$1 ORDER BY is_primary DESC, created_at DESC`,
      [req.user!.id],
    )).rows;
    const safeUser = {...(user as any)};
    if(req.user!.role==='customer') safeUser.has_reviews=(await deps.db.query("SELECT 1 FROM reviews WHERE customer_id=$1 AND author_role='cleaner' LIMIT 1",[req.user!.id])).rows.length>0;
    delete safeUser.password_hash;
    if (req.user!.role === 'customer') {
      const tierRules = buildRuntimeConfig(await readAppSettings(deps.db)).rules.customerTierRules;
      Object.assign(safeUser, await customerMonthlyProgress(deps.db, req.user!.id, tierRules), {customer_tier_rules:tierRules});
      const stats = first<any>((await deps.db.query('SELECT COUNT(*)::int AS total FROM user_referrals WHERE inviter_id=$1 AND qualified_at IS NOT NULL', [req.user!.id])).rows);
      const own = first<any>((await deps.db.query("SELECT 'DOMLY-' || u.numeric_id AS code FROM user_referrals r JOIN app_users u ON u.id=r.inviter_id WHERE r.customer_id=$1", [req.user!.id])).rows);
      Object.assign(safeUser, {referralCode: `DOMLY-${safeUser.numeric_id}`, referredByCode: own?.code,
        referralQualifiedCount: stats.total, referralDiscountPercent: await referralDiscount(deps.db,req.user!.id)});
    }
    ok(res, { ...safeUser, addresses });
  }));

  router.patch('/me', auth(), asyncHandler(async (req, res) => {
    const row = first((await deps.db.query(
      `UPDATE app_users SET full_name=COALESCE($2, full_name), email=COALESCE($3, email), language=COALESCE($4, language), updated_at=NOW()
       WHERE id=$1 RETURNING *`,
      [req.user!.id, req.body.fullName ?? null, req.body.email ?? null, req.body.language ?? null],
    )).rows);
    ok(res, row);
  }));

  router.get('/me/settings', auth(), asyncHandler(async (req, res) => {
    const user = (await deps.db.query('SELECT language,settings FROM app_users WHERE id=$1',[req.user!.id])).rows[0];
    ok(res, {userId:req.user!.id, notificationsEnabled:true, bonusNotificationsEnabled:true,
      orderNotificationsEnabled:true, darkMode:false, animations:true, ...user?.settings, language:user?.language ?? 'ru'});
  }));

  router.patch('/me/settings', auth(), asyncHandler(async (req, res) => {
    const values: Record<string,any> = {};
    for (const key of ['darkMode','animations','vibration','notificationsEnabled','bonusNotificationsEnabled',
      'orderNotificationsEnabled','messagesNotificationsEnabled','tutorialCompleted_customer','tutorialCompleted_pro']) {
      if (typeof req.body[key] === 'boolean') values[key] = req.body[key];
    }
    const rawLanguage = String(req.body.language ?? '').toLowerCase();
    const language = rawLanguage ? (['kk','қазақша','казахский'].includes(rawLanguage) ? 'kk' : 'ru') : null;
    const user = (await deps.db.query(`UPDATE app_users SET settings=settings || $2::jsonb,
      language=COALESCE($3,language),updated_at=NOW() WHERE id=$1 RETURNING language,settings`,
      [req.user!.id,values,language])).rows[0];
    ok(res, {userId:req.user!.id,...user?.settings,language:user?.language ?? 'ru'});
  }));

  router.post('/push/device-token/refresh', asyncHandler(async (req,res)=>{
    ok(res,await refreshPushRegistration(deps.db,req.body));
  }));
  router.post('/push/device-token/revoke', asyncHandler(async (req,res)=>{
    ok(res,await revokePushRegistration(deps.db,req.body));
  }));

  router.post('/me/device-tokens', auth(), asyncHandler(async (req, res) => {
    const row = await deps.db.transaction(async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`push:${req.body.token}`]);
      await tx.query('DELETE FROM assistant_installation_tokens WHERE token=$1', [req.body.token]);
      return first((await tx.query(
      `INSERT INTO device_tokens (user_id, platform, token) VALUES ($1,$2,$3)
       ON CONFLICT (token) DO UPDATE SET user_id=$1, platform=$2, enabled=TRUE, registration_revoked_at=NULL, updated_at=NOW()
       RETURNING id,registration_version`,
      [req.user!.id, req.body.platform, req.body.token],
      )).rows);
    });
    const grant=['customer','cleaner'].includes(req.user!.role)
      ?pushRegistrationGrant((row as any).id,req.user!.id,req.user!.authVersion??0,(row as any).registration_version):{};
    ok(res, {...row,...grant}, 201);
  }));

  router.delete('/me/device-tokens/:token', auth(), asyncHandler(async (req, res) => {
    const decodedToken = decodeURIComponent(String(req.params.token));
    const row = first((await deps.db.query(
      `UPDATE device_tokens SET enabled=FALSE, registration_revoked_at=NOW(),registration_version=registration_version+1, updated_at=NOW()
       WHERE user_id=$1 AND token=$2
       RETURNING id`,
      [req.user!.id, decodedToken],
    )).rows);
    ok(res, { disabled: Boolean(row) });
  }));

  router.post('/admin/videos/upload',auth(['admin','superadmin']),upload.single('file'),asyncHandler(async(req,res)=>{
    if(!req.file)throw new ApiError(400,'file_required','Выберите видео.');
    const bytes=req.file.buffer;
    const mp4=bytes.length>12&&bytes.subarray(4,8).toString()==='ftyp';
    const webm=bytes.length>4&&bytes.subarray(0,4).equals(Buffer.from([0x1a,0x45,0xdf,0xa3]));
    if(!mp4&&!webm)throw new ApiError(400,'invalid_video','Загрузите видео MP4 или WebM.');
    const mime=mp4?'video/mp4':'video/webm';
    const objectKey=`training/${req.user!.id}/${randomUUID()}.${mp4?'mp4':'webm'}`;
    const url=await deps.storage.uploadBuffer(objectKey,bytes,mime);
    ok(res,(await deps.db.query(`INSERT INTO files(owner_id,bucket,object_key,mime_type,size_bytes,public_url) VALUES($1,$2,$3,$4,$5,$6) RETURNING *`,[req.user!.id,env.minioBucket,objectKey,mime,req.file.size,url])).rows[0],201);
  }));

  router.post('/files', auth(), upload.single('file'), technicalUpload, asyncHandler(async (req, res) => {
    if (!req.file) throw new ApiError(400, 'file_required', 'Выберите файл для загрузки.');
    const ext = extensionFromMime(req.file.mimetype);
    const rawFolder = String(req.body.folder ?? 'uploads');
    const folder = rawFolder
      .split('/')
      .map((part) => part.replace(/[^a-zA-Z0-9_-]/g, '').trim())
      .filter(Boolean)
      .join('/') || 'uploads';
    const objectKey = `${folder}/${req.user!.id}/${new Date().toISOString().slice(0, 10)}/${randomUUID()}${ext}`;
    const publicUrl = await deps.storage.uploadBuffer(objectKey, req.file.buffer, req.file.mimetype);
    const row = first((await deps.db.query(
      `INSERT INTO files (owner_id, bucket, object_key, mime_type, size_bytes, public_url)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [req.user!.id, env.minioBucket, objectKey, req.file.mimetype, req.file.size, publicUrl],
    )).rows);
    await registerUploadedFile(deps.db,req,row);
    if(req.user!.role==='cleaner' && /^cleaner_(verification|documents)(\/|$)/.test(rawFolder)) {
      await saveCleanerVerificationDraft(deps.db,req.user!.id,String(req.body.documentType??''),(row as any).id);
    }
    ok(res, row, 201);
  }));

  router.get('/files/media', asyncHandler(async (req,res)=>{
    const key=String(req.query.key??'');
    if(!verifyMediaLink(key,String(req.query.expires??''),String(req.query.signature??'')))throw new ApiError(403,'invalid_media_link','Ссылка на файл недействительна. Обновите страницу.');
    const file=first<any>((await deps.db.query('SELECT mime_type FROM files WHERE bucket=$1 AND object_key=$2 LIMIT 1',[env.minioBucket,key])).rows);
    const stream=await deps.storage.client.getObject(env.minioBucket,key);
    res.setHeader('Content-Type',file?.mime_type??'application/octet-stream');
    res.setHeader('Cache-Control','private, max-age=300');
    res.setHeader('X-Content-Type-Options','nosniff');
    res.setHeader('Content-Security-Policy',"sandbox");
    stream.on('error',()=>{if(!res.headersSent)res.status(404).end();else res.destroy();});
    res.on('close',()=>stream.destroy());
    stream.pipe(res);
  }));

  router.get('/admin/files/preview', auth(['admin','superadmin']), asyncHandler(async (req,res)=>{
    const url=canonicalMediaUrl(String(req.query.url??''));
    const file=first<any>((await deps.db.query('SELECT bucket,object_key,mime_type,size_bytes FROM files WHERE public_url=$1 LIMIT 1',[url])).rows);
    if (!file) throw new ApiError(404,'not_found','Файл не найден.');
    if (Number(file.size_bytes)>20*1024*1024) throw new ApiError(413,'file_too_large','Файл слишком большой для предпросмотра.');
    const stream=await deps.storage.client.getObject(file.bucket,file.object_key);
    const chunks:Buffer[]=[];
    let size=0;
    for await (const chunk of stream) {
      size+=chunk.length;
      if (size>20*1024*1024) {stream.destroy();throw new ApiError(413,'file_too_large','Файл слишком большой для предпросмотра.');}
      chunks.push(Buffer.from(chunk));
    }
    res.setHeader('Cache-Control','private, no-store');
    ok(res,{mimeType:file.mime_type??'application/octet-stream',base64:Buffer.concat(chunks).toString('base64')});
  }));

  router.get('/users', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const { limit, offset } = pageParams(req.query);
    const role = req.query.role ? String(req.query.role) : null;
    const rows = (await deps.db.query(
      `SELECT id, numeric_id, role, phone, full_name, email, status, rating, bonus_balance, created_at
       FROM app_users
       WHERE ($1::text IS NULL OR role::text=$1)
       ORDER BY created_at DESC LIMIT $2 OFFSET $3`,
      [role, limit, offset],
    )).rows;
    ok(res, rows);
  }));

  router.get('/users/:id', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const user = first((await deps.db.query(`SELECT * FROM app_users WHERE id=$1`, [req.params.id])).rows);
    if (!user) throw new ApiError(404, 'not_found', 'Пользователь не найден.');
    const addresses = (await deps.db.query(`SELECT * FROM customer_addresses WHERE user_id=$1 ORDER BY is_primary DESC`, [req.params.id])).rows;
    const orders = (await deps.db.query(`SELECT * FROM service_orders WHERE customer_id=$1 OR domly_order_has_cleaner(id,$1) ORDER BY created_at DESC LIMIT 50`, [req.params.id])).rows;
    const payments = (await deps.db.query(`SELECT * FROM payments WHERE customer_id=$1 ORDER BY created_at DESC LIMIT 50`, [req.params.id])).rows;
    const bonuses = (await deps.db.query(`SELECT * FROM bonus_transactions WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100`, [req.params.id])).rows;
    ok(res, { user, addresses, orders, payments, bonuses });
  }));

  router.patch('/admin/users/:id', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const allowedStatuses = new Set(['new', 'pending', 'approved', 'rejected', 'blocked']);
    if (req.body.status && !allowedStatuses.has(String(req.body.status))) {
      throw new ApiError(400, 'invalid_status', 'Укажите корректный статус пользователя.');
    }
    const row = first((await deps.db.query(
      `UPDATE app_users SET
         full_name=COALESCE($2, full_name),
         email=COALESCE($3, email),
         language=COALESCE($4, language),
         rating=COALESCE($5, rating),
         status=COALESCE($6, status),
         is_phone_verified=COALESCE($7, is_phone_verified),
         updated_at=NOW()
       WHERE id=$1
       RETURNING id, numeric_id, role, phone, full_name, email, language, rating, status, bonus_balance, is_phone_verified, created_at, updated_at`,
      [
        req.params.id,
        req.body.fullName ?? null,
        req.body.email ?? null,
        req.body.language ?? null,
        req.body.rating ?? null,
        req.body.status ?? null,
        typeof req.body.isPhoneVerified === 'boolean' ? req.body.isPhoneVerified : null,
      ],
    )).rows);
    if (!row) throw new ApiError(404, 'not_found', 'Пользователь не найден.');
    await recordAudit('user.updated', 'user', String(req.params.id), req.body, req.user?.id);
    ok(res, row);
  }));

  router.post('/admin/users/:id/confirm-area', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const area = Number(req.body.actualArea ?? req.body.approvedArea ?? req.body.area ?? 0);
    const skipRecalculation = req.body.skipRecalculation === true;
    if (!Number.isFinite(area) || area <= 0) throw new ApiError(400, 'invalid_area', 'Укажите корректную площадь.');
    const user = first((await deps.db.query(
      `SELECT id FROM app_users WHERE id=$1 AND role='customer'`,
      [req.params.id],
    )).rows);
    if (!user) throw new ApiError(404, 'not_found', 'Клиент не найден.');
    const {address,topups} = await deps.db.transaction(async client=>{
      const address=await confirmArea(client,String(req.params.id),null,area);
      if (!address) throw new ApiError(404,'address_not_found','У клиента не заполнен адрес.');
      return {address,topups:skipRecalculation ? [] : await createAreaTopups(client,String(req.params.id),address,area)};
    });
    await notifyAreaTopups(deps.notifications,String(req.params.id),area,topups);
    if (!topups.length) await deps.notifications.create({
      userId: String(req.params.id),
      titleRu: 'Площадь подтверждена',
      bodyRu: `Подтверждённая площадь квартиры: ${area} м².`,
      titleKk: 'Аудан расталды',
      bodyKk: `Пәтердің расталған ауданы: ${area} м².`,
      targetType: 'quality_check',
      targetId: String((address as any).id),
    });
    await recordAudit('user.area_confirmed', 'user', String(req.params.id), { area, skipRecalculation }, req.user?.id);
    ok(res, { address });
  }));

  router.post('/admin/users/:id/bonus-adjustment', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const amount = Number(req.body.amount);
    if (!Number.isFinite(amount) || amount === 0) throw new ApiError(400, 'invalid_amount', 'Укажите сумму бонусов.');
    const reasonRu = String(req.body.reasonRu ?? req.body.reason ?? 'Корректировка бонусов');
    const reasonKk = req.body.reasonKk ? String(req.body.reasonKk) : null;
    const transaction = await deps.db.transaction(async (tx) => {
      const user = first<{ bonus_balance: string; gift_balance: string }>((await tx.query(
        `SELECT bonus_balance,gift_balance FROM app_users WHERE id=$1 FOR UPDATE`,
        [req.params.id],
      )).rows);
      if (!user) throw new ApiError(404, 'not_found', 'Пользователь не найден.');
      const nextBalance = Number(user.bonus_balance) + amount;
      if (nextBalance < Number(user.gift_balance)) throw new ApiError(400, 'insufficient_balance', 'Недостаточно бонусов для списания.');
      const updated = first<{ bonus_balance: string }>((await tx.query(
        `UPDATE app_users SET bonus_balance=$2, updated_at=NOW() WHERE id=$1 RETURNING bonus_balance`,
        [req.params.id, nextBalance],
      )).rows);
      return first((await tx.query(
        `INSERT INTO bonus_transactions (user_id, type, amount, balance_after, reason_ru, reason_kk)
         VALUES ($1,'correction',$2,$3,$4,$5) RETURNING *`,
        [req.params.id, amount, updated?.bonus_balance ?? nextBalance, reasonRu, reasonKk],
      )).rows);
    });
    await recordAudit('user.bonus_adjusted', 'user', String(req.params.id), { amount, reasonRu, reasonKk }, req.user?.id);
    ok(res, transaction, 201);
  }));

  router.post('/addresses', auth(['customer']), asyncHandler(async (req, res) => {
    const address = addressPayload(req.body ?? {});
    const row = await deps.db.transaction(async tx => {
      await tx.query('SELECT id FROM app_users WHERE id=$1 FOR UPDATE', [req.user!.id]);
      const duplicate = first((await tx.query(`SELECT id FROM customer_addresses WHERE user_id=$1
        AND lower(trim(city))=lower(trim($2)) AND lower(trim(street))=lower(trim($3))
        AND lower(trim(house))=lower(trim($4)) AND lower(trim(COALESCE(apartment,'')))=lower(trim(COALESCE($5::text,'')))`,
        [req.user!.id, address.city, address.street, address.house, address.apartment])).rows);
      if (duplicate) throw new ApiError(409, 'apartment_exists', 'Эта квартира уже добавлена. Выберите её в профиле.');
      await tx.query('UPDATE customer_addresses SET is_primary=FALSE WHERE user_id=$1', [req.user!.id]);
      return first((await tx.query(
      `INSERT INTO customer_addresses
       (user_id, city, settlement, street, house, apartment, entrance, floor, intercom, access_comment, area, latitude, longitude, residential_complex, is_primary)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,TRUE)
       RETURNING *`,
      [
        req.user!.id,
        address.city,
        address.settlement,
        address.street,
        address.house,
        address.apartment,
        address.entrance,
        address.floor,
        address.intercom,
        address.accessComment,
        address.area,
        address.latitude,
        address.longitude,
        address.residentialComplex,
      ],
    )).rows);
    });
    ok(res, row, 201);
  }));

  router.get('/addresses', auth(['customer']), asyncHandler(async (req, res) => {
    ok(res, (await deps.db.query(
      `SELECT a.*, (lower(regexp_replace(a.city,'[[:space:].-]','','g')) IN ('астана','astana','нурсултан','nursultan')) AS service_available, EXISTS (SELECT 1 FROM quality_check_requests q WHERE q.address_id=a.id AND q.document_file_id IS NOT NULL AND q.status IN ('pending','approved')) AS area_proof_submitted FROM customer_addresses a WHERE user_id=$1 ORDER BY is_primary DESC, created_at DESC`,
      [req.user!.id],
    )).rows);
  }));

  // Selection is account-wide so all clients use the same apartment for new purchases.
  router.post('/addresses/:id/select', auth(['customer']), asyncHandler(async (req, res) => {
    const selected = await deps.db.transaction(async tx => {
      await tx.query('SELECT id FROM app_users WHERE id=$1 FOR UPDATE', [req.user!.id]);
      const address = first((await tx.query('SELECT id FROM customer_addresses WHERE id=$1 AND user_id=$2', [req.params.id, req.user!.id])).rows);
      if (!address) throw new ApiError(404, 'not_found', 'Квартира не найдена.');
      await tx.query('UPDATE customer_addresses SET is_primary=(id=$2::uuid) WHERE user_id=$1', [req.user!.id, req.params.id]);
      return address;
    });
    ok(res, selected);
  }));

  router.patch('/addresses/:id', auth(['customer']), asyncHandler(async (req, res) => {
    const address = addressPayload(req.body ?? {});
    const row = first((await deps.db.query(
      `UPDATE customer_addresses SET
       city=COALESCE($3,city), settlement=COALESCE($4,settlement), street=COALESCE($5,street), house=COALESCE($6,house),
       apartment=COALESCE($7,apartment), entrance=COALESCE($8,entrance), floor=COALESCE($9,floor),
       intercom=COALESCE($10,intercom), access_comment=COALESCE($11,access_comment),
       area=COALESCE($12,area), latitude=COALESCE($13,latitude), longitude=COALESCE($14,longitude), residential_complex=CASE WHEN $16::boolean THEN $15 ELSE residential_complex END, updated_at=NOW()
       WHERE id=$1 AND user_id=$2 RETURNING *`,
      [
        req.params.id,
        req.user!.id,
        address.city,
        address.settlement,
        address.street,
        address.house,
        address.apartment,
        address.entrance,
        address.floor,
        address.intercom,
        address.accessComment,
        address.area,
        address.latitude,
        address.longitude,
        address.residentialComplex,
        Object.prototype.hasOwnProperty.call(req.body,'residentialComplex'),
      ],
    )).rows);
    if (!row) throw new ApiError(404, 'not_found', 'Адрес не найден.');
    ok(res, row);
  }));

  router.get('/bonus/history', auth(['customer']), asyncHandler(async (req, res) => {
    ok(res, (await deps.db.query(
      `SELECT * FROM bonus_transactions WHERE user_id=$1 ORDER BY created_at DESC LIMIT 200`,
      [req.user!.id],
    )).rows);
  }));

  router.post('/bonus/transactions', auth(['admin','superadmin']), asyncHandler(async (req, res) => {
    const targetUserId = ['admin', 'superadmin'].includes(req.user!.role)
      ? String(req.body.userId ?? req.user!.id)
      : req.user!.id;
    const amount = Number(req.body.amount);
    if (!Number.isFinite(amount) || amount === 0) throw new ApiError(400, 'invalid_amount', 'Укажите сумму бонусов.');
    const type = amount < 0 ? 'spend' : 'accrual';
    const reasonRu = String(req.body.reasonRu ?? req.body.reason ?? (amount < 0 ? 'Списание бонусов' : 'Начисление бонусов'));
    const reasonKk = req.body.reasonKk ? String(req.body.reasonKk) : null;
    const tx = await deps.db.transaction(async (client) => {
      const user = first<{ bonus_balance: string; gift_balance: string }>((await client.query(
        `SELECT bonus_balance,gift_balance FROM app_users WHERE id=$1 FOR UPDATE`,
        [targetUserId],
      )).rows);
      if (!user) throw new ApiError(404, 'not_found', 'Пользователь не найден.');
      const nextBalance = Number(user.bonus_balance) + amount;
      if (nextBalance < Number(user.gift_balance)) throw new ApiError(400, 'insufficient_balance', 'Недостаточно бонусов.');
      const updated = first<{ bonus_balance: string }>((await client.query(
        `UPDATE app_users SET bonus_balance=$2, updated_at=NOW() WHERE id=$1 RETURNING bonus_balance`,
        [targetUserId, nextBalance],
      )).rows);
      return first((await client.query(
        `INSERT INTO bonus_transactions (user_id, order_id, payment_id, type, amount, balance_after, reason_ru, reason_kk)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [
          targetUserId,
          req.body.orderId || null,
          req.body.paymentId || null,
          type,
          amount,
          updated?.bonus_balance ?? nextBalance,
          reasonRu,
          reasonKk,
        ],
      )).rows);
    });
    ok(res, tx, 201);
  }));

  router.get('/packages/my', auth(['customer']), asyncHandler(async (req, res) => {
    const active=(await deps.db.query("SELECT id FROM customer_packages WHERE customer_id=$1 AND status='active'",[req.user!.id])).rows;
    const paused=new Set<string>();
    for(const pkg of active)if((await refreshPackageUsage(deps.db,pkg.id)).expiryPaused)paused.add(pkg.id);
    const legacyMobileCalendar = /^Dart\//i.test(req.get('user-agent') ?? '') && req.query.balance !== 'full';
    ok(res, (await deps.db.query(
      `SELECT cp.*, p.name_ru, p.name_kk, p.description_ru, p.description_kk, p.cleaning_count, p.months, p.features->>'systemKey' AS system_key, COALESCE(visits.completed,0) AS completed_visits, COALESCE(visits.scheduled,0) AS scheduled_visits,
              a.city, a.street, a.house, a.apartment, COALESCE(a.verified_area,a.area) AS address_area
       FROM customer_packages cp
       JOIN catalog_packages p ON p.id=cp.package_id
       LEFT JOIN customer_addresses a ON a.id=cp.address_id
       LEFT JOIN LATERAL (
         SELECT count(*) FILTER (WHERE o.status='completed')::int AS completed,
                count(*) FILTER (WHERE o.status NOT IN ('completed','cancelled','canceled','draft'))::int AS scheduled
         FROM service_orders o WHERE o.customer_package_id=cp.id
       ) visits ON TRUE
       WHERE cp.customer_id=$1
       ORDER BY cp.created_at DESC`,
      [req.user!.id],
    )).rows.map(row => {
      const expiry = paused.has(row.id) ? {period_end:null,expiry_paused:true} : {};
      // The old native calendar divides its display quota by this field.
      // Keep the actual contract and its dates intact in storage.
      if (legacyMobileCalendar && Number(row.months) === 3 && row.status === 'active') {
        return {...row,...expiry,billing_months:row.months,months:1};
      }
      return {...row,...expiry,billing_months:row.months};
    }));
  }));

  router.patch('/packages/my/:id', auth(['customer']), asyncHandler(async (req,res) => {
    if (!req.body.freezeUntil || Object.keys(req.body).some(key => key !== 'freezeUntil')) {
      throw new ApiError(400,'invalid_request','Остаток уборок и статус пакета рассчитываются сервером.');
    }
    ok(res, await freezePackage(deps.db,req.user!.id,String(req.params.id),{until:req.body.freezeUntil}));
  }));

  router.post('/order-requests', auth(['customer']), asyncHandler(async (req, res) => {
    const address = first((await deps.db.query(
      `SELECT id FROM customer_addresses WHERE user_id=$1 ORDER BY is_primary DESC, created_at DESC LIMIT 1`,
      [req.user!.id],
    )).rows);
    const row = first((await deps.db.query(
      `INSERT INTO preorders
       (customer_id, address_id, requested_date, preferred_time, area, status, payload)
       VALUES ($1,$2,CURRENT_DATE,'',COALESCE($3,0),'created',$4) RETURNING *`,
      [req.user!.id, (address as any)?.id ?? null, req.body.area ?? 0, req.body],
    )).rows);
    ok(res, row, 201);
  }));

  router.get('/cleaner/work-schedule',auth(['cleaner']),asyncHandler(async(req,res)=>{
    ok(res,await readWorkingSchedule(deps.db,req.user!.id));
  }));
  router.post('/cleaner/work-schedule',auth(['cleaner']),asyncHandler(async(req,res)=>{
    const saved=await deps.db.atomic(async()=>{
      const request=await submitWorkingSchedule(deps.db,req.user!.id,req.body);
      const reviewer=first((await deps.db.query('SELECT store_review_only FROM app_users WHERE id=$1',[req.user!.id])).rows);
      if(reviewer?.store_review_only)return request;
      for(const role of ['admin','superadmin'] as const)await deps.notifications.create({role,
        titleRu:'График уборщицы ожидает одобрения',bodyRu:'Проверьте режим работы на неделю и одобрите или отклоните заявку.',
        targetType:'work_schedule',targetId:request.id,dedupeKey:'work-schedule-'+request.id+'-'+role});
      return request;
    });
    ok(res,saved,201);
  }));
  router.get('/admin/work-schedules',auth(['admin','superadmin']),asyncHandler(async(req,res)=>{
    const {limit,offset}=pageParams(req.query);
    const filter=req.query.status?String(req.query.status):null;
    ok(res,(await deps.db.query(`SELECT r.*,u.full_name AS cleaner_name,u.phone AS cleaner_phone,
      reviewer.full_name AS reviewer_name,
      (SELECT prior.days FROM cleaner_work_schedule_requests prior WHERE prior.cleaner_id=r.cleaner_id AND prior.week_start=r.week_start AND prior.created_at<r.created_at ORDER BY prior.created_at DESC,prior.id DESC LIMIT 1) AS previous_days
      FROM cleaner_work_schedule_requests r JOIN app_users u ON u.id=r.cleaner_id
      LEFT JOIN app_users reviewer ON reviewer.id=r.reviewed_by WHERE u.deleted_at IS NULL AND NOT u.store_review_only AND ($1::text IS NULL OR r.status=$1)
      ORDER BY (r.status='pending') DESC,r.created_at DESC,r.id LIMIT $2 OFFSET $3`,[filter,limit,offset])).rows);
  }));
  router.post('/admin/work-schedules/:id/review',auth(['admin','superadmin']),asyncHandler(async(req,res)=>{
    const saved=await deps.db.atomic(async()=>{
      const request=await reviewWorkingSchedule(deps.db,String(req.params.id),req.user!.id,String(req.body.decision),String(req.body.comment??''));
      await deps.notifications.create({userId:request.cleaner_id,
        titleRu:request.status==='approved'?'График работы одобрен':'График работы отклонён',
        bodyRu:request.status==='approved'?'Новые заказы будут предлагаться в утверждённое время.':request.review_comment||'Измените график и отправьте на одобрение снова.',
        targetType:'work_schedule',targetId:request.id,dedupeKey:'work-review-'+request.id+'-'+request.status});
      return request;
    });
    ok(res,saved);
  }));

  router.get('/cleaner/profile', auth(['cleaner']), asyncHandler(async (req, res) => {
    const profile = first((await deps.db.query(
      `SELECT u.id, u.numeric_id, u.phone, u.full_name, u.email, u.status, u.rating, u.created_at AS registered_at,
              EXISTS(SELECT 1 FROM reviews r WHERE r.cleaner_id=u.id AND r.author_role='customer') AS has_reviews,
              cp.*,
              (SELECT f.public_url FROM cleaner_documents d JOIN files f ON f.id=d.file_id AND f.owner_id=d.cleaner_id
                WHERE d.cleaner_id=u.id AND d.type IN ('selfie','selfieUrl','profile_photo') AND d.status='approved'
                AND NOT EXISTS(SELECT 1 FROM banners b WHERE b.image_file_id=f.id OR b.image_url=f.public_url)
                AND NOT EXISTS(SELECT 1 FROM promotions p WHERE p.banner_file_id=f.id)
                ORDER BY d.created_at DESC LIMIT 1) AS profile_photo_url
       FROM app_users u
       LEFT JOIN cleaner_profiles cp ON cp.user_id=u.id
       WHERE u.id=$1`,
      [req.user!.id],
    )).rows);
    const documents = (await deps.db.query(`SELECT d.*,f.public_url FROM cleaner_documents d LEFT JOIN files f ON f.id=d.file_id WHERE d.cleaner_id=$1 ORDER BY d.created_at DESC`, [req.user!.id])).rows;
    const zones = (await deps.db.query(
      `SELECT z.* FROM cleaner_zones cz JOIN service_zones z ON z.id=cz.zone_id WHERE cz.cleaner_id=$1 ORDER BY z.city, z.name_ru`,
      [req.user!.id],
    )).rows;
    ok(res, { profile:profile?{...profile,...await cleanerVerificationFields(deps.db,req.user!.id)}:profile, documents, zones });
  }));

  router.patch('/cleaner/profile', auth(['cleaner']), asyncHandler(async (req, res) => {
    const profile = await deps.db.transaction(async client => {
    await client.query('SELECT id FROM app_users WHERE id=$1 FOR UPDATE',[req.user!.id]);
    const zoneIds = req.body.zoneIds;
    if (zoneIds !== undefined) {
      if (!Array.isArray(zoneIds) || zoneIds.some((id:unknown)=>typeof id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))) throw new ApiError(400,'invalid_zones','Выберите корректные районы.');
      const ids = [...new Set(zoneIds)];
      const zones = (await client.query('SELECT id FROM service_zones WHERE id=ANY($1::uuid[]) AND active=TRUE FOR SHARE',[ids])).rows;
      if (zones.length !== ids.length) throw new ApiError(400,'invalid_zones','Один из выбранных районов недоступен.');
      await client.query('DELETE FROM cleaner_zones WHERE cleaner_id=$1',[req.user!.id]);
      await client.query('INSERT INTO cleaner_zones(cleaner_id,zone_id) SELECT $1,unnest($2::uuid[])',[req.user!.id,ids]);
    }
    if (req.body.fullName || req.body.email) {
      await client.query(
        `UPDATE app_users SET full_name=COALESCE($2,full_name), email=COALESCE($3,email), updated_at=NOW() WHERE id=$1`,
        [req.user!.id, req.body.fullName ?? null, req.body.email ?? null],
      );
    }
    const profile = first((await client.query(
      `INSERT INTO cleaner_profiles
       (user_id, city, registration_status, verification_status, monthly_area_limit, daily_work_limit_minutes, sound_enabled, sound_volume, sound_key, home_address, emergency_contact_phone, emergency_contact_relation)
       VALUES ($1,COALESCE($2,'Астана'),'pending','pending',COALESCE($3,220),COALESCE($4,540),COALESCE($5,TRUE),COALESCE($6,100),COALESCE($7,'system'),$8,$9,$10)
       ON CONFLICT (user_id) DO UPDATE SET
         city=COALESCE($2,cleaner_profiles.city),
         monthly_area_limit=COALESCE($3,cleaner_profiles.monthly_area_limit),
         daily_work_limit_minutes=COALESCE($4,cleaner_profiles.daily_work_limit_minutes),
         sound_enabled=COALESCE($5,cleaner_profiles.sound_enabled),
         sound_volume=COALESCE($6,cleaner_profiles.sound_volume),
         sound_key=COALESCE($7,cleaner_profiles.sound_key),
         home_address=COALESCE($8,cleaner_profiles.home_address),
         emergency_contact_phone=COALESCE($9,cleaner_profiles.emergency_contact_phone),
         emergency_contact_relation=COALESCE($10,cleaner_profiles.emergency_contact_relation),
         updated_at=NOW()
       RETURNING *`,
      [
        req.user!.id,
        req.body.city ?? null,
        req.body.monthlyAreaLimit ?? null,
        req.body.dailyWorkLimitMinutes ?? null,
        req.body.soundEnabled ?? null,
        req.body.soundVolume ?? null,
        req.body.soundKey ?? null,
        req.body.homeAddress ?? null,
        req.body.emergencyContactPhone ?? null,
        req.body.emergencyContactRelation ?? null,
      ],
    )).rows);
    return profile;
    });
    ok(res, profile);
  }));

  router.post('/cleaner/profile-photo',auth(['cleaner']),asyncHandler(async(req,res)=>{
    ok(res,await submitCleanerPhoto(deps.db,deps.notifications,req.user!.id,String(req.body.url??'')),201);
  }));
  router.get('/admin/cleaner-photos',auth(['admin','superadmin']),asyncHandler(async(_req,res)=>{
    ok(res,(await deps.db.query(`SELECT d.*,f.public_url,u.full_name,u.phone FROM cleaner_documents d
      JOIN files f ON f.id=d.file_id JOIN app_users u ON u.id=d.cleaner_id
      WHERE d.type='profile_photo' AND d.status='pending' AND u.deleted_at IS NULL ORDER BY d.created_at DESC`)).rows);
  }));
  router.post('/admin/cleaner-photos/:id/review',auth(['admin','superadmin']),asyncHandler(async(req,res)=>{
    ok(res,await reviewCleanerPhoto(deps.db,deps.notifications,String(req.params.id),String(req.body.status??''),req.user!.id));
  }));

  router.post('/cleaner/documents', auth(['cleaner']), upload.single('file'), technicalUpload, asyncHandler(async (req, res) => {
    if (!req.file) throw new ApiError(400, 'file_required', 'Загрузите документ.');
    const ext = extensionFromMime(req.file.mimetype);
    const objectKey = `${req.user!.id}/documents/${randomUUID()}${ext}`;
    const publicUrl = await deps.storage.uploadBuffer(objectKey, req.file.buffer, req.file.mimetype);
    const file = first((await deps.db.query(
      `INSERT INTO files (owner_id, bucket, object_key, mime_type, size_bytes, public_url)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [req.user!.id, 'domly', objectKey, req.file.mimetype, req.file.size, publicUrl],
    )).rows);
    await registerUploadedFile(deps.db,req,file);
    const document = first((await deps.db.query(
      `INSERT INTO cleaner_documents (cleaner_id, type, file_id, status) VALUES ($1,$2,$3,'pending') RETURNING *`,
      [req.user!.id, req.body.type ?? 'document', (file as any).id],
    )).rows);
    await deps.db.query(
      `INSERT INTO cleaner_profiles (user_id, registration_status, verification_status)
       VALUES ($1,'pending','pending')
       ON CONFLICT (user_id) DO UPDATE SET registration_status='pending', verification_status='pending', updated_at=NOW()`,
      [req.user!.id],
    );
    await deps.notifications.createAdminEvent({
      event: 'new_cleaner',
      titleRu: 'Новая уборщица на проверку',
      bodyRu: 'Уборщица загрузила документы для верификации.',
      targetType: 'cleaner',
      targetId: req.user!.id,
      dedupeKey: `cleaner-documents-${req.user!.id}`,
    });
    ok(res, { file, document }, 201);
  }));

  router.post('/cleaner/verification', auth(['cleaner']), asyncHandler(async (req, res) => {
    const documents = Object.entries(req.body ?? {})
      .filter(([key, value]) => key !== 'expiresAt' && key !== 'expiryDate' && typeof value === 'string' && value.trim())
      .map(([type, url]) => ({ type, url: String(url).trim() }));
    if (documents.length === 0) {
      throw new ApiError(400, 'documents_required', 'Загрузите документы для проверки.');
    }
    if(!documents.some(d=>['selfie','selfieUrl'].includes(d.type)) && !(await deps.db.query("SELECT id FROM cleaner_documents WHERE cleaner_id=$1 AND type IN ('selfie','selfieUrl') LIMIT 1",[req.user!.id])).rows.length) throw new ApiError(400,'selfie_required','Сделайте селфи для фото профиля.');
    const ownedDocuments = [];
    for (const item of documents) {
      const key = storageKey(item.url);
      const file = key ? first<any>((await deps.db.query(
        `SELECT f.* FROM files f WHERE f.owner_id=$1 AND f.object_key=$2
         AND NOT EXISTS (SELECT 1 FROM banners b WHERE b.image_file_id=f.id OR b.image_url=f.public_url)
         AND NOT EXISTS (SELECT 1 FROM promotions p WHERE p.banner_file_id=f.id)`,
        [req.user!.id, key],
      )).rows) : null;
      if (!file) throw new ApiError(400, 'invalid_document', 'Загрузите собственное фото или документ через приложение.');
      ownedDocuments.push({item, file});
    }
    const submitted=await deps.db.transaction(async tx=>{
    const savedDocuments = [];
    for (const {item, file} of ownedDocuments) {
      const document = first((await tx.query(
        `INSERT INTO cleaner_documents (cleaner_id, type, file_id, status)
         VALUES ($1,$2,$3,'pending')
         RETURNING *`,
        [req.user!.id, item.type, (file as any).id],
      )).rows);
      savedDocuments.push({ file, document });
    }
    const profile = first((await tx.query(
      `INSERT INTO cleaner_profiles (user_id, registration_status, verification_status)
       VALUES ($1,'pending','pending')
       ON CONFLICT (user_id) DO UPDATE SET registration_status='pending', verification_status='pending', updated_at=NOW()
       RETURNING *`,
      [req.user!.id],
    )).rows);
    await tx.query('DELETE FROM cleaner_verification_drafts WHERE cleaner_id=$1 AND file_id=ANY($2::uuid[])',[req.user!.id,ownedDocuments.map(({file})=>file.id)]);
    return {profile,documents:savedDocuments};
    });
    await deps.notifications.createAdminEvent({
      event: 'new_cleaner',
      titleRu: 'Новая уборщица на проверку',
      bodyRu: 'Уборщица отправила документы для верификации.',
      targetType: 'cleaner',
      targetId: req.user!.id,
      dedupeKey: `cleaner-verification-${req.user!.id}`,
    });
    ok(res, { ok: true, cleanerId: req.user!.id, status: 'pending', ...submitted }, 201);
  }));

  router.get('/catalog/packages', (req,res,next)=>req.header('authorization')?auth()(req,res,next):next(), asyncHandler(async (req, res) => {
    const {rows} = await deps.db.query(`
      SELECT pkg.*, COALESCE(gifts.offers, '[]'::jsonb) AS gift_offers
      FROM catalog_packages pkg
      LEFT JOIN LATERAL (
        SELECT jsonb_agg(jsonb_build_object(
          'months', COALESCE(p.presentation->'giftMonths', '1'::jsonb),
          'matchingMonthly', p.presentation->'giftMatchingMonthly',
          'cleanings', p.reward_value
        )) AS offers
        FROM promotions p
        WHERE p.package_id=pkg.id AND p.reward_type='gift_cleanings'
          AND p.active AND p.deleted_at IS NULL
          AND (p.starts_at IS NULL OR p.starts_at<=NOW())
          AND (p.ends_at IS NULL OR p.ends_at>=NOW())
      ) gifts ON TRUE
      WHERE pkg.active ORDER BY pkg.cleaning_count, pkg.base_price`);
    res.set('Cache-Control', 'no-store');
    const nativeClient = /^Dart\//i.test(req.get('user-agent') ?? '');
    res.vary('User-Agent');
    const first = req.user?.role === 'customer' && !await hasPurchasedQuarterly(deps.db,req.user.id);
    ok(res, rows.map(row => {
      const pkg=publicCatalogPackage(row);
      if (row.features?.isQuarterly === true) {
        pkg.features.discountPercent=first ? firstQuarterlyDiscountPercent : 0;
      }
      return nativeClient ? withNativeQuarterlyGift(pkg) : pkg;
    }));
  }));

  router.get('/catalog/addons', asyncHandler(async (_req, res) => {
    ok(res, (await deps.db.query(
      `SELECT a.*, g.title_ru AS group_title_ru, g.title_kk AS group_title_kk
       FROM catalog_addons a LEFT JOIN addon_groups g ON g.id=a.group_id
       WHERE a.active=TRUE ORDER BY g.sort_order, a.sort_order, a.title_ru`,
    )).rows.map(formatAddonRecord));
  }));

  router.get('/catalog/banners', asyncHandler(async (req, res) => {
    ok(res, (await deps.db.query(
      `SELECT banners.*, COALESCE(banners.image_url,(SELECT public_url FROM files WHERE id=banners.image_file_id)) AS image_url FROM banners WHERE active=TRUE AND placement=$1 ORDER BY sort_order, created_at DESC`,
      [req.query.placement ?? 'home_top'],
    )).rows);
  }));

  router.get('/geo/zones', asyncHandler(async (req,res)=>{
    const {limit,offset}=pageParams(req.query);
    ok(res,(await deps.db.query('SELECT * FROM service_zones WHERE active=TRUE AND ($1::text IS NULL OR city=$1) ORDER BY city,name_ru,id LIMIT $2 OFFSET $3',[req.query.city?String(req.query.city):null,limit,offset])).rows);
  }));

  router.get('/geo/cities', asyncHandler(async (req, res) => {
    const search = `%${normalizeText(String(req.query.search ?? ''))}%`;
    const { limit, offset } = pageParams(req.query);
    ok(res, (await deps.db.query(
      `SELECT * FROM city_directory
       WHERE domly_normalize_address(concat_ws(' ',name_ru,name_kk,array_to_string(aliases,' '))) LIKE $1
       ORDER BY name_ru LIMIT $2 OFFSET $3`, [search,limit,offset],
    )).rows);
  }));

  router.get('/geo/connected-houses', asyncHandler(async (req, res) => {
    const { limit, offset } = pageParams(req.query);
    const city = req.query.city ? String(req.query.city) : null;
    const search = req.query.search ? `%${String(req.query.search)}%` : null;
    const houseId = req.query.id ? String(req.query.id) : null;
    if(houseId && !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(houseId)) throw new ApiError(400,'invalid_id','Некорректный адрес.');
    ok(res, (await deps.db.query(
      `SELECT h.*, concat_ws(', ',h.street_ru,h.house) AS address,
         h.residential_complex_ru AS "residentialComplex", h.latitude AS lat,h.longitude AS lng,
         CASE WHEN h.active OR lower(regexp_replace(h.city,'[[:space:].-]','','g')) IN ('астана','astana','нурсултан','nursultan') THEN 'ACTIVE' ELSE 'IN_PROGRESS' END AS status, z.name_ru AS zone_name_ru, z.name_kk AS zone_name_kk
       FROM connected_houses h
       LEFT JOIN service_zones z ON z.id=h.zone_id
       WHERE (h.active=TRUE OR lower(regexp_replace(h.city,'[[:space:].-]','','g')) IN ('астана','astana','нурсултан','nursultan'))
       AND ($5::text IS NULL OR h.id::text=$5)
       AND ($1::text IS NULL OR h.city ILIKE $1)
       AND (
         $2::text IS NULL
         OR h.street_ru ILIKE $2 OR h.street_kk ILIKE $2
         OR h.residential_complex_ru ILIKE $2 OR h.residential_complex_kk ILIKE $2
         OR h.house ILIKE $2
       )
       ORDER BY h.city, h.street_ru, h.house
       LIMIT $3 OFFSET $4`,
      [city, search, limit, offset,houseId],
    )).rows);
  }));

  router.get('/geo/address-suggestions', asyncHandler(async (req, res) => {
    const query = String(req.query.search ?? req.query.q ?? '').trim();
    if (query.length < 2) {
      ok(res, { suggestions: [], source: 'empty' });
      return;
    }
    const lang = String(req.query.lang ?? 'ru') === 'kk' ? 'kk' : 'ru';
    const city = req.query.city ? String(req.query.city) : null;
    const lat = req.query.lat ? Number(req.query.lat) : null;
    const lng = req.query.lng ? Number(req.query.lng) : null;
    const limit = Math.max(1, Math.min(100, Number(req.query.limit ?? 10) || 10));
    const offset = Math.max(0, Math.floor(Number(req.query.offset ?? 0) || 0));
    const radiusKm = Number(req.query.radiusKm ?? 50);
    const normalizedQuery = normalizeText(query);
    const rawRows = (await deps.db.query<any>(
      `SELECT h.*, (domly_normalize_address(h.residential_complex_ru)=$5 OR domly_normalize_address(h.residential_complex_kk)=$5) AS exact_complex, z.name_ru AS zone_name_ru, z.name_kk AS zone_name_kk
       FROM connected_houses h
       LEFT JOIN service_zones z ON z.id=h.zone_id
       WHERE ($1::text IS NULL OR h.city ILIKE $1)
       AND domly_normalize_address(concat_ws(' ',h.city,h.street_ru,h.street_kk,
           h.residential_complex_ru,h.residential_complex_kk,h.house)) LIKE ALL($2::text[])
       ORDER BY exact_complex DESC NULLS LAST, h.active DESC, h.city, h.street_ru, h.house, h.id
       LIMIT $3 OFFSET $4`,
      [city ? `%${city}%` : null, normalizedQuery.split(' ').filter(Boolean).map(token => `%${token}%`), limit + 1, offset, normalizedQuery],
    )).rows;
    const hasMore = rawRows.length > limit;
    const exactComplex = rawRows.some(row => row.exact_complex === true);
    const localRows = rawRows.slice(0, limit)
      .map((house: any) => {
        const haystack = normalizeText([
          house.city,
          house.street_ru,
          house.street_kk,
          house.residential_complex_ru,
          house.residential_complex_kk,
          house.house,
        ].filter(Boolean).join(' '));
        const score = scoreAddressMatch(normalizedQuery, haystack);
        return { house, score };
      })
      .filter((row: any) => row.score > 0)
      .sort((a: any, b: any) => b.score - a.score)
      .slice(0, limit)
      .map(({ house }: any) => ({
        source: house.active || ['астана','astana','нур-султан','nur-sultan'].includes(String(house.city).toLowerCase().trim()) ? 'connected_house' : 'address_directory',
        connected: house.active || ['астана','astana','нур-султан','nur-sultan'].includes(String(house.city).toLowerCase().trim()),
        id: house.id,
        label: formatHouseLabel(lang === 'kk' ? { ...house, street_ru: house.street_kk ?? house.street_ru, residential_complex_ru: house.residential_complex_kk ?? house.residential_complex_ru } : house),
        city: house.city,
        street: lang === 'kk' ? (house.street_kk ?? house.street_ru) : (house.street_ru ?? house.street_kk),
        house: house.house,
        residentialComplex: lang === 'kk' ? (house.residential_complex_kk ?? house.residential_complex_ru) : (house.residential_complex_ru ?? house.residential_complex_kk),
        entranceCount: house.entrance_count,
        zoneId: house.zone_id,
        zoneNameRu: house.zone_name_ru,
        zoneNameKk: house.zone_name_kk,
        lat: house.latitude,
        lng: house.longitude,
      }));
    if (offset > 0 || exactComplex || localRows.length >= Math.min(3, limit)) {
      ok(res, { suggestions: localRows, source: 'connected_houses', hasMore, exactComplex, nextOffset: hasMore ? offset + limit : null });
      return;
    }
    const externalRows = await deps.addressSearch.externalSuggestions({
      query,
      lang,
      city,
      lat,
      lng,
      radiusKm,
      limit: limit - localRows.length,
    });
    ok(res, { suggestions: [...localRows, ...externalRows].slice(0, limit), source: localRows.length ? 'mixed' : 'external' });
  }));

  router.get('/geo/reverse', asyncHandler(async (req, res) => {
    const lat = Number(req.query.lat), lng = Number(req.query.lng);
    if (!req.query.lat || !req.query.lng || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat)>90 || Math.abs(lng)>180) {
      throw new ApiError(400, 'invalid_coordinates', 'Проверьте координаты.');
    }
    ok(res, {suggestion: await deps.addressSearch.reverse(lat, lng)});
  }));

  router.post('/geo/service-address-requests', auth(['customer']), asyncHandler(async (req, res) => {
    const address = String(req.body.address ?? req.body.residentialComplex ?? '').trim();
    if (!address) throw new ApiError(400, 'address_required', 'Укажите адрес дома.');
    const residentialComplex = String(req.body.residentialComplex ?? address).trim();
    const row = first((await deps.db.query(
      `INSERT INTO service_address_requests
         (customer_id, city, residential_complex, address, address_place_id, entrance, apartment, area, latitude, longitude, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'waiting')
       RETURNING *`,
      [
        req.user!.id,
        req.body.city ?? null,
        residentialComplex,
        address,
        req.body.addressPlaceId ?? null,
        req.body.entrance ?? null,
        req.body.apartment ?? null,
        req.body.area ?? null,
        req.body.lat ?? req.body.latitude ?? null,
        req.body.lng ?? req.body.longitude ?? null,
      ],
    )).rows);
    await deps.notifications.createAdminEvent({
      event: 'address_request',
      titleRu: 'Новая заявка на подключение адреса',
      bodyRu: `Клиент отправил адрес: ${address}.`,
      targetType: 'address_request',
      targetId: String((row as any).id),
      dedupeKey: `address-request-${(row as any).id}`,
    });
    ok(res, {
      ok: true,
      houseId: (row as any).id,
      requestId: (row as any).id,
      status: 'IN_PROGRESS',
      address,
      residentialComplex,
      lat: (row as any).latitude,
      lng: (row as any).longitude,
    }, 201);
  }));

  const publicTexts = new PublicTextCatalog(async () => {
    const [translations, packages] = await Promise.all([
      deps.db.query('SELECT key, ru, kk, source, namespace, updated_at FROM translations ORDER BY namespace, key'),
      deps.db.query('SELECT * FROM catalog_packages WHERE active=TRUE ORDER BY cleaning_count, base_price'),
    ]);
    return withCatalogPriceTranslations(translations.rows, packages.rows);
  });
  router.get('/translations', asyncHandler(async (_req, res) => {
    const catalog = await publicTexts.get();
    res.set('ETag', catalog.etag).set('Cache-Control', 'no-cache').vary('Accept-Encoding').set('Content-Type', 'application/json; charset=utf-8');
    if (_req.acceptsEncodings('gzip')) res.set('Content-Encoding', 'gzip').send(catalog.gzip);
    else res.send(catalog.body);
  }));

  router.get('/content-pages', asyncHandler(async (req, res) => {
    const kind = req.query.kind ? String(req.query.kind) : null;
    ok(res, (await deps.db.query(
      `SELECT slug, title_ru, title_kk, body_ru, body_kk, kind, presentation, updated_at
       FROM content_pages
       WHERE active=TRUE AND ($1::text IS NULL OR kind=$1)
       ORDER BY kind, slug`,
      [kind],
    )).rows);
  }));

  router.get('/content-pages/:slug', asyncHandler(async (req, res) => {
    const page = first((await deps.db.query(
      `SELECT slug, title_ru, title_kk, body_ru, body_kk, kind, presentation, updated_at
       FROM content_pages
       WHERE slug=$1 AND active=TRUE`,
      [req.params.slug],
    )).rows);
    if (!page) throw new ApiError(404, 'not_found', 'Страница не найдена.');
    ok(res, page);
  }));

  router.get('/training/video-views', auth(), asyncHandler(async (req, res) => {
    ok(res, (await deps.db.query(
      `SELECT video_id, audience_type, completed, last_progress_seconds, viewed_at, updated_at
       FROM video_views
       WHERE user_id=$1
       ORDER BY updated_at DESC`,
      [req.user!.id],
    )).rows);
  }));

  router.post('/training/videos/:id/viewed', auth(), asyncHandler(async (req, res) => {
    const videoId = String(req.params.id ?? '').trim();
    if (!videoId) throw new ApiError(400, 'invalid_argument', 'Не указано видео.');
    const row = first((await deps.db.query(
      `INSERT INTO video_views (user_id, video_id, audience_type, completed, last_progress_seconds, viewed_at, updated_at)
       VALUES ($1,$2,$3,COALESCE($4,TRUE),COALESCE($5,0),NOW(),NOW())
       ON CONFLICT (user_id, video_id) DO UPDATE SET
         audience_type=EXCLUDED.audience_type,
         completed=EXCLUDED.completed,
         last_progress_seconds=EXCLUDED.last_progress_seconds,
         viewed_at=CASE WHEN EXCLUDED.completed THEN NOW() ELSE video_views.viewed_at END,
         updated_at=NOW()
       RETURNING *`,
      [
        req.user!.id,
        videoId,
        req.body.audienceType ?? req.user!.role,
        req.body.completed ?? true,
        req.body.lastProgressSeconds ?? 0,
      ],
    )).rows);
    ok(res, row, 201);
  }));

  router.get('/app/config', asyncHandler(async (req, res) => {
    const lang = String(req.query.lang ?? 'ru');
    const settings = await readAppSettings(deps.db);
    const translationRows = (await deps.db.query(`SELECT key, ru, kk, source, namespace, updated_at FROM translations ORDER BY namespace, key`)).rows;
    const packages = (await deps.db.query(`SELECT * FROM catalog_packages WHERE active=TRUE ORDER BY cleaning_count, base_price`)).rows.map(publicCatalogPackage);
    const translations = withCatalogPriceTranslations(translationRows, packages);
    const addonGroups = (await deps.db.query(`SELECT * FROM addon_groups WHERE active=TRUE ORDER BY sort_order`)).rows;
    const addons = (await deps.db.query(`SELECT * FROM catalog_addons WHERE active=TRUE ORDER BY sort_order, title_ru`)).rows.map(formatAddonRecord);
    const banners = (await deps.db.query(`SELECT banners.*, COALESCE(banners.image_url,(SELECT public_url FROM files WHERE id=banners.image_file_id)) AS image_url FROM banners WHERE active=TRUE ORDER BY placement, sort_order`)).rows;
    const promotions = (await deps.db.query(`SELECT * FROM promotions WHERE active=TRUE AND deleted_at IS NULL
      AND presentation->>'showOnHome' IS DISTINCT FROM 'false'
      AND (starts_at IS NULL OR starts_at<=NOW()) AND (ends_at IS NULL OR ends_at>=NOW()) ORDER BY created_at DESC`)).rows;
    const contentPages = (await deps.db.query(
      `SELECT slug, title_ru, title_kk, kind, updated_at FROM content_pages WHERE active=TRUE ORDER BY kind, slug`,
    )).rows;
    ok(res, {
      lang,
      settings,
      translations,
      catalog: { packages, addonGroups, addons, banners, promotions },
      contentPages,
      rules: buildRuntimeConfig(settings).rules,
      backendDriven: buildRuntimeConfig(settings).backendDriven,
    });
  }));

  router.get('/app/seasonal-theme', asyncHandler(async (_req, res) => {
    const row = first<{ value: unknown }>((await deps.db.query(
      "SELECT value FROM app_settings WHERE key='customerNewYearTheme'",
    )).rows);
    res.set('Cache-Control', 'no-store');
    ok(res, { enabled: row?.value === true });
  }));

  router.get('/app/bootstrap', asyncHandler(async (req, res) => {
    const lang = String(req.query.lang ?? 'ru');
    const settingsRows = (await deps.db.query<{ key: string; value: any; updated_at: Date }>(
      `SELECT key, value, updated_at FROM app_settings ORDER BY key`,
    )).rows;
    const settings = settingsRows.reduce((acc: Record<string, unknown>, row) => ({ ...acc, [row.key]: row.value }), {});
    const translationRows = (await deps.db.query(`SELECT key, ru, kk, source, namespace, updated_at FROM translations ORDER BY namespace, key`)).rows;
    const packages = (await deps.db.query(`SELECT * FROM catalog_packages WHERE active=TRUE ORDER BY cleaning_count, base_price`)).rows.map(publicCatalogPackage);
    const translations = withCatalogPriceTranslations(translationRows, packages);
    const addonGroups = (await deps.db.query(`SELECT * FROM addon_groups WHERE active=TRUE ORDER BY sort_order`)).rows;
    const addons = (await deps.db.query(
      `SELECT a.*, g.title_ru AS group_title_ru, g.title_kk AS group_title_kk
       FROM catalog_addons a LEFT JOIN addon_groups g ON g.id=a.group_id
       WHERE a.active=TRUE ORDER BY g.sort_order, a.sort_order, a.title_ru`,
    )).rows.map(formatAddonRecord);
    const banners = (await deps.db.query(`SELECT banners.*, COALESCE(banners.image_url,(SELECT public_url FROM files WHERE id=banners.image_file_id)) AS image_url FROM banners WHERE active=TRUE ORDER BY placement, sort_order, created_at DESC`)).rows;
    const promotions = (await deps.db.query(`SELECT * FROM promotions WHERE active=TRUE AND deleted_at IS NULL
      AND presentation->>'showOnHome' IS DISTINCT FROM 'false'
      AND (starts_at IS NULL OR starts_at<=NOW()) AND (ends_at IS NULL OR ends_at>=NOW()) ORDER BY created_at DESC`)).rows;
    const contentPages = (await deps.db.query(
      `SELECT slug, title_ru, title_kk, body_ru, body_kk, kind, presentation, updated_at
       FROM content_pages WHERE active=TRUE ORDER BY kind, slug`,
    )).rows;
    const updatedAt = [
      ...settingsRows.map((row) => row.updated_at?.toISOString?.() ?? String(row.updated_at ?? '')),
      ...translations.map((row: any) => row.updated_at?.toISOString?.() ?? String(row.updated_at ?? '')),
      ...packages.map((row: any) => row.updated_at?.toISOString?.() ?? String(row.updated_at ?? '')),
      ...addons.map((row: any) => row.updated_at?.toISOString?.() ?? String(row.updated_at ?? '')),
      ...banners.map((row: any) => row.updated_at?.toISOString?.() ?? String(row.updated_at ?? '')),
      ...promotions.map((row: any) => row.updated_at?.toISOString?.() ?? String(row.updated_at ?? '')),
      ...contentPages.map((row: any) => row.updated_at?.toISOString?.() ?? String(row.updated_at ?? '')),
    ].filter(Boolean).sort().at(-1) ?? 'initial';
    const runtime = buildRuntimeConfig(settings);
    const payload = {
      lang,
      version: createHash('sha256').update(JSON.stringify({ settings, translations, packages, addonGroups, addons, banners, promotions, contentPages })).digest('hex').slice(0, 16),
      updatedAt,
      ...runtime,
      settings,
      translations,
      catalog: { packages, addonGroups, addons, banners, promotions },
      contentPages,
    };
    const etag = `"bootstrap-${payload.version}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'no-cache');
    if (req.headers['if-none-match'] === etag) {
      res.status(304).end();
      return;
    }
    ok(res, payload);
  }));

  router.get('/app/versions', asyncHandler(async (_req, res) => {
    const versions = await buildAppVersions(deps.db);
    const etag = `"versions-${versions.version}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'no-cache');
    if (_req.headers['if-none-match'] === etag) {
      res.status(304).end();
      return;
    }
    ok(res, versions);
  }));

  router.get('/app/runtime-config', asyncHandler(async (req, res) => {
    const settingsRows = (await deps.db.query<{ key: string; value: any; updated_at: Date }>(
      `SELECT key, value, updated_at FROM app_settings ORDER BY key`,
    )).rows;
    const settings = settingsRows.reduce((acc: Record<string, unknown>, row) => ({ ...acc, [row.key]: row.value }), {});
    const updatedAt = settingsRows
      .map((row) => row.updated_at?.toISOString?.() ?? String(row.updated_at ?? ''))
      .sort()
      .at(-1) ?? 'initial';
    const payload = {
      lang: String(req.query.lang ?? 'ru'),
      version: createHash('sha256').update(JSON.stringify(settings)).digest('hex').slice(0, 16),
      updatedAt,
      ...buildRuntimeConfig(settings),
    };
    const etag = `"runtime-${payload.version}"`;
    res.setHeader('ETag', etag);
    res.setHeader('Cache-Control', 'no-cache');
    if (req.headers['if-none-match'] === etag) {
      res.status(304).end();
      return;
    }
    ok(res, payload);
  }));

  router.post('/packages/quote', (req,res,next)=>req.header('authorization')?auth()(req,res,next):next(), asyncHandler(async (req, res) => {
    ok(res, await packageQuote(deps.db, {...req.body, customerId: req.user?.id}));
  }));

  router.get('/payments/methods', asyncHandler(async (_req, res) => {
    ok(res, { kaspi: Boolean(env.moonAiEnabled && env.moonAiChannelUrl && env.moonAiChannelApiKey), online: bccReady(),onlineTest:bccConfig().test });
  }));

  router.get('/packages/:id/booking-options', auth(['customer']), asyncHandler(async (req,res) => {
    const {rows: [pkg]} = await deps.db.query('SELECT * FROM catalog_packages WHERE id=$1 AND active=TRUE',[req.params.id]);
    if (!isManuallyDispatchedCleaning(pkg) && !isSingleCleaning(pkg)) throw new ApiError(404,'not_found','Тариф не найден.');
    const now = new Date();
    const deadline = paidMonthBoundary(now, Number(pkg.months));
    const localDeadline = new Date(deadline.getTime() + 5 * 3600000).toISOString();
    if(isSingleCleaning(pkg)){
      const limit=await readBookingLimit(deps.db,now.getTime());
      const firstDate=earliestBookingDate(now.getTime()),lastDate=limit && limit<localDeadline.slice(0,10)?limit:localDeadline.slice(0,10);
      const date=typeof req.query.date==='string'?req.query.date:'';
      if(!date){ok(res,{firstDate,lastDate});return;}
      if(!isBookableDate(date,now.getTime()) || date>lastDate){ok(res,{firstDate,lastDate,startTimes:[]});return;}
      const address=(await deps.db.query(`SELECT id,COALESCE(verified_area,area) AS area,area AS entered_area FROM customer_addresses
        WHERE user_id=$1 AND ($2::uuid IS NULL OR id=$2) ORDER BY is_primary DESC,created_at DESC LIMIT 1`,
        [req.user!.id,req.query.addressId??null])).rows[0];
      if(!address?.area)throw new ApiError(400,'area_required','Выберите адрес и заполните площадь квартиры.');
      let addonsDetailed:unknown=[];
      if(req.query.addonsDetailed!==undefined){
        try{addonsDetailed=JSON.parse(String(req.query.addonsDetailed));}catch{throw new ApiError(400,'invalid_addons','Проверьте допуслуги.');}
        if(!Array.isArray(addonsDetailed))throw new ApiError(400,'invalid_addons','Проверьте допуслуги.');
      }
      const quote=await packageQuote(deps.db,{packageId:pkg.id,area:Number(address.entered_area),customerId:req.user!.id,addonsDetailed});
      const labor=await estimateCleaningDurationMinutes(deps.db,address.id,[],pkg)+quote.addons.reduce((sum,item)=>sum+(item.separate?0:item.durationMinutes),0);
      const settings=await readAppSettings(deps.db);
      const starts=Array.isArray(settings.slotStartTimes)?settings.slotStartTimes.map(String):['10:00','12:00','14:00','16:00','18:00'];
      const slots=await Promise.all(starts.filter(start=>isBookableStart(date,start,now.getTime()) &&
        Date.parse(`${date}T${start.slice(0,5)}:00+05:00`)<deadline.getTime()).map(async start=>{
        const plan=await planCleaningTeam(deps.db,{date,startTime:start,area:Number(address.area),laborMinutes:labor,hasAddons:quote.addons.length>0});
        return plan?{startTime:start,endTime:plan.endTime}:null;
      }));
      ok(res,{firstDate,lastDate,slots:slots.filter(Boolean)});
      return;
    }
    ok(res, {firstDate: earliestSpecialCleaningDate(now.getTime()), startTimes: specialCleaningStartTimes,
      unavailableDates: fullSpecialCleaningDates.filter(day=>day>=earliestBookingDate(now.getTime()) && day<=localDeadline.slice(0,10)),
      lastDate: localDeadline.slice(0,10), lastDateStartTimes: specialCleaningStartTimes.filter(time => `${time}:00.000` < localDeadline.slice(11,23))});
  }));

  const purchasePackage = async (req: any) => {
    await requirePreviousReview(deps.db,req.user!.id);
    if (req.body.paymentMethod === 'online' && !bccReady()) throw new ApiError(503, 'online_payment_unavailable', 'Онлайн-оплата пока недоступна. Выберите Kaspi.kz.');
    const pkg = first<{ id: string; base_price: string; price_per_m2: string; cleaning_count: number; months: number; name_ru: string; features: any }>((await deps.db.query(
      `SELECT * FROM catalog_packages WHERE id=$1 AND active=TRUE`,
      [req.body.packageId],
    )).rows);
    if (!pkg) throw new ApiError(404, 'not_found', 'Пакет не найден.');
    acceptPackageTerms(pkg, req.body.acceptedTermsVersion);
    let selectedBooking: {date: string; startTime: string; selectedAt: number} | undefined;
    const reserveBeforePayment=isSingleCleaning(pkg) && req.body.selectedBooking!=null;
    if (reserveBeforePayment || (isManuallyDispatchedCleaning(pkg) && (!req.botOrdering || req.body.selectedBooking != null))) {
      const selectedAt = Date.now();
      const booking = req.body.selectedBooking;
      if (!booking) throw new ApiError(400,'special_cleaning_booking_required','Выберите дату и время уборки перед оплатой. Если календарь не открылся, оформите заказ на domly.kz.');
      if(reserveBeforePayment){
        validateBookingStart(booking?.date, booking?.startTime, selectedAt);
        checkBookingLimit(booking.date,await readBookingLimit(deps.db,selectedAt));
      }
      else validateSpecialCleaningBooking(booking?.date, booking?.startTime, selectedAt);
      selectedBooking = {date: String(booking.date), startTime: String(booking.startTime).slice(0,5), selectedAt};
      if (Date.parse(`${selectedBooking.date}T${selectedBooking.startTime}:00+05:00`) >=
          paidMonthBoundary(new Date(selectedAt), Number(pkg.months)).getTime()) {
        throw new ApiError(400,'package_period_expired','Выберите дату в пределах срока пакета.');
      }
    }
    const address = first<{ id: string; area: string; verified_area: string | null; city: string; settlement: string | null; street: string; house: string; apartment: string | null }>((await deps.db.query(
      `SELECT * FROM customer_addresses WHERE id=$1 AND user_id=$2`,
      [req.body.addressId, req.user!.id],
    )).rows);
    if (!address?.area) throw new ApiError(400, 'area_required', 'Заполните площадь квартиры в профиле.');
    const quarterly = pkg.features?.isQuarterly === true;
    const persistPurchase=async()=>{
      if (quarterly) await lockQuarterlyCheckout(deps.db,req.user!.id);
      const quote = await packageQuote(deps.db, {...req.body, area: Number(address.area), customerId: req.user!.id});
      const termsAcceptance = acceptPackageTerms(quote.packageSnapshot, req.body.acceptedTermsVersion);
      const total = quote.monthlyPrice;
      if(reserveBeforePayment){
        await deps.db.query('SELECT id FROM app_users WHERE id=$1 FOR UPDATE',[req.user!.id]);
        await deps.db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[bookingLock]);
      }
      const customerPackage = first<{id:string}>((await deps.db.query(
        `INSERT INTO customer_packages (customer_id, package_id, address_id, total_cleanings, available_cleanings, months, status, purchase_config)
         VALUES ($1,$2,$3,$4,$4,$5,'pending_payment',$6) RETURNING *`,
        [req.user!.id, pkg.id, address.id, quote.cleaningCount, pkg.months, {...quote,addressSnapshot:address,termsAcceptance,selectedBooking}],
      )).rows)!;
      if(reserveBeforePayment && selectedBooking){
        const held=await createOrder({user:req.user!,body:{customerPackageId:customerPackage.id,
          date:selectedBooking.date,startTime:selectedBooking.startTime}},undefined,true);
        await deps.db.query("UPDATE customer_packages SET purchase_config=purchase_config||jsonb_build_object('checkoutOrderId',$2::text) WHERE id=$1",
          [customerPackage.id,held.order!.id]);
      }
      const payment=await deps.payments.createPayment({
        customerId:req.user!.id,
        customerPackageId:customerPackage.id,
        provider:req.body.provider??'kaspi',
        applyReferralDiscount:false,
        amount:total,
        useBonus:req.body.useBonus===true,
        useGiftCertificate:req.body.useGiftCertificate !== false,
        giftOnly:req.body.giftOnly === true,
        requestedBonus:Number(req.body.requestedBonus??0),
        invoicePhone:req.body.invoicePhone,
        payload:{kind:'package_purchase',mInfo:formatPaymentAddress(address),quote},
      });
      return {customerPackage,payment,total};
    };
    const {customerPackage,payment,total}=(reserveBeforePayment||quarterly||req.body.giftOnly===true)?await deps.db.atomic(persistPurchase):await persistPurchase();
    await deps.notifications.createAdminEvent({
      event: 'new_payment',
      titleRu: 'Новая заявка на оплату',
      bodyRu: `${req.botOrdering ? 'Бот MooonAI оформляет клиенту' : 'Клиент покупает'} пакет на сумму ${total} ₸.`,
      targetType: 'payment',
      targetId: (payment.payment as any).id,
      dedupeKey: `payment-${(payment.payment as any).id}`,
    });
    if (payment.payableAmount === 0) {
      await applyPaidPayment(payment.payment);
    } else {
      const provider = await initConfiguredPayment(deps.paymentGateway, payment, req, 'Покупка пакета DomLY');
      if (provider) await updatePaymentProviderPayload(deps.db, (payment.payment as any).id, provider);
    }
    if (!address.verified_area) {
      await deps.notifications.create({
        userId: req.user!.id, titleRu: 'Проверка площади', titleKk: 'Ауданды тексеру',
        bodyRu: 'Пакет можно оплатить сейчас. Для проверки площади загрузите в приложении техпаспорт квартиры, домовую книгу или квитанцию за коммунальные услуги с текущим адресом. Если площадь не подтверждена, после оплаты будет назначена проверка отделом контроля качества.',
        bodyKk: 'Пакетті қазір төлеуге болады. Ауданды тексеру үшін қолданбада мекенжайы көрсетілген пәтердің техникалық паспортын, үй кітабын немесе коммуналдық төлем түбіртегін жүктеңіз. Аудан расталмаса, төлемнен кейін сапаны бақылау бөлімі тексеру тағайындайды.',
        targetType: 'area_verification', targetId: address.id, dedupeKey: `area-reminder-${address.id}`,
      });
    }
    return { customerPackage, ...payment };
  };
  router.post('/packages/purchase', auth(['customer']), idempotent(deps.db,'package_purchase'), asyncHandler(async(req,res)=>{ok(res,await purchasePackage(req));}));

  const createOrder = async (req: any, selectedAt?: number, holdForPayment=false) => {
    const result = await idempotentTransaction(deps.db, req, async () => {
    // A paid special booking already holds its package lock and uses no cleaner capacity.
    if (selectedAt === undefined) await deps.db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[bookingLock]);
    if(selectedAt===undefined)await requirePreviousReview(deps.db,req.user!.id);
    // Same lock order as assignment: cleaner before order/package.
    if(req.botOrdering)await deps.db.query("SELECT id FROM app_users WHERE role='cleaner' ORDER BY id FOR UPDATE");
    const customerPackage = first<{ id: string; package_id: string; address_id: string; available_cleanings: number; total_cleanings: number; status: string; purchase_config: any; freeze_until?: string }>((await deps.db.query(
      `SELECT *,freeze_until::text AS freeze_until FROM customer_packages WHERE id=$1 AND customer_id=$2 FOR UPDATE`,
      [req.body.customerPackageId, req.user!.id],
    )).rows);
    const tariff = await purchaseTariff(deps.db,customerPackage?.id);
    const manualDispatch = isManuallyDispatchedCleaning(tariff);
    if (manualDispatch) validateSpecialCleaningBooking(req.body.date, req.body.startTime, selectedAt);
    else {
      validateBookingStart(req.body.date, req.body.startTime);
      if(selectedAt===undefined)checkBookingLimit(req.body.date,await readBookingLimit(deps.db));
    }
    if (!customerPackage || customerPackage.status !== (holdForPayment?'pending_payment':'active')) throw new ApiError(402, 'payment_required', 'Сначала подтвердите оплату пакета.');
    if (customerPackage.freeze_until && String(req.body.date) < String(customerPackage.freeze_until).slice(0,10)) throw new ApiError(409,'package_frozen','Пакет заморожен на выбранную дату.');
    if (customerPackage.available_cleanings <= 0) throw new ApiError(400, 'no_cleanings_left', 'В пакете не осталось доступных уборок.');
    await validatePackagePeriod(deps.db,customerPackage.id,String(req.body.date),String(req.body.startTime));
    const prepaid = await prepaidBookingAddons(deps.db,customerPackage);
    const prepaidIds = new Set((Array.isArray(req.body.addonsDetailed) && req.body.addonsDetailed.length ? prepaid : (customerPackage.purchase_config?.addons ?? [])).map((item:any)=>item.id));
    const requestedAddons = Array.isArray(req.body.addonsDetailed) && req.body.addonsDetailed.length
      ? req.body.addonsDetailed : (Array.isArray(req.body.addonIds) ? req.body.addonIds.map((id: string)=>({id})) : []);
    if(manualDispatch && !packageAllowsAddons(tariff) && requestedAddons.length)throw new ApiError(400,'addons_not_allowed','Для этого тарифа допуслуги не выбираются.');
    const tierPercent=await customerTierDiscount(deps.db,req.user!.id);
    const serviceAddress=(await deps.db.query('SELECT COALESCE(verified_area,area) AS area FROM customer_addresses WHERE id=$1',[customerPackage.address_id])).rows[0];
    const catalogAddons = requestedAddons.length
      ? (await deps.db.query<{ id: string; title_ru: string; title_kk: string | null; price: string; pricing_type:string; duration_minutes: number; paid_separately:boolean }>(
        'SELECT id,title_ru,title_kk,price,pricing_type,duration_minutes,paid_separately FROM catalog_addons WHERE active=TRUE')).rows : [];
    const addons = requestedAddons.map((item: any) => {
      const requestedId = String(item.id ?? item.addonId ?? item.key ?? '').trim();
      const label = normalizeText(String(item.label ?? item.title ?? '').trim());
      const addon = catalogAddons.find(row => row.id===requestedId || (label &&
        [row.title_ru,row.title_kk].some(title=>title && normalizeText(title)===label)));
      if (!addon) throw new ApiError(400,'unknown_addon','Доп. услуга не найдена в каталоге. Обновите страницу и выберите её снова.');
      const quantity = Number(item.quantity ?? 1);
      if (!Number.isInteger(quantity) || quantity<1 || quantity>50) throw new ApiError(400,'invalid_quantity','Проверьте количество доп. услуг.');
      const unit=Number(addon.price)*(['per_m2','per_sqm'].includes(addon.pricing_type)?Number(serviceAddress?.area??0):1);
      return {...addon,quantity,price:addon.paid_separately?unit:discountedServicePrice(unit,tierPercent)};
    }).filter(addon=>!prepaidIds.has(addon.id));
    const addonAmount = addons.reduce((sum: number, row) => sum + (row.paid_separately ? 0 : Number(row.price)*row.quantity), 0);
    const prepaidMinutes = prepaid.reduce((sum,item)=>sum+(item.separate?0:Number(item.durationMinutes ?? 0)),0);
    let duration = await estimateCleaningDurationMinutes(deps.db, customerPackage.address_id, addons, tariff) + prepaidMinutes;
    const area = Number(serviceAddress?.area??50);
    const hasAddons = addons.length>0 || prepaid.length>0;
    let teamPlan:CleaningTeamPlan|null=null;
    if(!manualDispatch && (holdForPayment || minimumTeamSize(area,hasAddons)>1)){
      const plan=await planCleaningTeam(deps.db,{date:String(req.body.date),startTime:String(req.body.startTime),
        area,laborMinutes:duration,hasAddons});
      if(!plan)throw new ApiError(409,'slot_unavailable','На выбранное время нет свободной команды. Выберите другую дату или время.');
      if(holdForPayment || plan.requiredCleaners>1)teamPlan=plan;
      duration=plan.durationMinutes;
    }
    if (!manualDispatch) validateBookingHours(String(req.body.startTime), duration);
    const end = addMinutes(String(req.body.startTime), duration);
    if(req.botOrdering && addonAmount>0)throw new ApiError(409,'addons_payment_required','Оплатите допуслуги в составе пакета до бронирования ботом.');
    const overlappingTeam=!manualDispatch && !teamPlan && (await deps.db.query(`SELECT 1 FROM order_team_members tm JOIN service_orders so ON so.id=tm.order_id
      WHERE so.status NOT IN ('cancelled','completed','draft') AND so.scheduled_date+so.start_time<$1::date+$2::time+$3::int*INTERVAL '1 minute'
      AND cleaning_end_at(so.scheduled_date,so.start_time,so.end_time,so.estimated_duration_minutes)>$1::date+$2::time LIMIT 1`,[req.body.date,req.body.startTime,duration])).rows.length>0;
    if(!manualDispatch && (req.botOrdering || overlappingTeam) && !teamPlan){
      const free=await deps.scheduling.availableCleaners(String(req.body.date),String(req.body.startTime),end,undefined,deps.db,true,duration,Number(serviceAddress?.area??50));
      await checkBotBookingCapacity(deps.db,req.user!.id,String(req.body.date),String(req.body.startTime),duration,free.length);
      if(addonAmount>0)throw new ApiError(409,'addons_payment_required','Оплатите допуслуги в составе пакета до бронирования ботом.');
    }
    const initialStatus = holdForPayment || addonAmount > 0 ? 'pending_payment' : 'pending_assignment';
    const row = await deps.db.transaction(async (tx) => {
      const reserved = first((await tx.query(
        `UPDATE customer_packages
         SET available_cleanings=available_cleanings-1, updated_at=NOW()
         WHERE id=$1 AND customer_id=$2 AND status=$3 AND available_cleanings > 0
         RETURNING id,available_cleanings,total_cleanings`,
        [customerPackage.id, req.user!.id,holdForPayment?'pending_payment':'active'],
      )).rows);
      if (!reserved) throw new ApiError(400, 'no_cleanings_left', 'В пакете не осталось доступных уборок.');
      const created = first<{ id: string }>((await tx.query(
        `INSERT INTO service_orders
         (customer_id, customer_package_id, address_id, package_id, scheduled_date, start_time, end_time, estimated_duration_minutes, addon_amount, total_amount, payable_amount, status, area, manual_dispatch)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9,$9,$10,$11,$12) RETURNING *`,
        [req.user!.id, customerPackage.id, customerPackage.address_id, customerPackage.package_id, req.body.date, req.body.startTime, end, duration, addonAmount, initialStatus,Number(serviceAddress?.area??50),manualDispatch],
      )).rows);
      if(teamPlan)await reserveCleaningTeam(tx,created!.id,teamPlan);
      for (const addon of addons) {
        await tx.query(
          `INSERT INTO order_addons (order_id, addon_id, quantity, price, duration_minutes, payment_status,paid_separately,requires_customer_approval) VALUES ($1,$2,$3,$4,$5,$6,$7,FALSE)`,
          [created!.id, addon.id, addon.quantity, addon.price, addon.paid_separately?0:Number(addon.duration_minutes ?? 0)*addon.quantity,addon.paid_separately?'draft':'pending',addon.paid_separately],
        );
      }
      for (const addon of prepaid) {
        await tx.query(`INSERT INTO order_addons (order_id,addon_id,price,duration_minutes,quantity,payment_status,paid_separately,requires_customer_approval)
          VALUES ($1,$2,$3,$4,$5,$6,$7,FALSE)`, [created!.id,addon.id,Number(addon.price),addon.separate?0:addon.durationMinutes ?? 0,addon.quantity,addon.separate?'draft':holdForPayment?'pending':'paid',addon.separate===true]);
      }
      await refreshPackageUsage(deps.db,customerPackage.id);
      return teamPlan ? (await tx.query<{id:string}>('SELECT * FROM service_orders WHERE id=$1',[created!.id])).rows[0] : created;
    });
    if(holdForPayment)return {order:row,offer:null};
    await deps.notifications.createAdminEvent({
      event: 'new_order',
      titleRu: manualDispatch ? 'Заявка на специальную уборку' : 'Новый заказ',
      bodyRu: manualDispatch
        ? `${tariff.name_ru} на ${req.body.date} в ${req.body.startTime}. Передайте контакт исполнителю вручную.`
        : `${req.botOrdering ? 'Бот MooonAI оформил клиенту' : 'Клиент оформил'} заказ на ${req.body.date} ${req.body.startTime}.`,
      targetType: 'order',
      targetId: row!.id,
      dedupeKey: `order-${row!.id}`,
    });
    await notifySpecialistAddons(deps.db,deps.notifications,row!.id);
    if (manualDispatch) await deps.notifications.create({
      userId: req.user!.id,
      titleRu: 'Запись на уборку принята',
      bodyRu: 'С вами свяжется специалист.',
      titleKk: 'Тазалауға жазылу қабылданды',
      bodyKk: 'Орындаушы тапсырыс мәліметтерін нақтылау үшін сізбен байланысады.',
      targetType: 'order',
      targetId: row!.id,
      dedupeKey: `special-cleaning-${row!.id}`,
    });
    const offer = manualDispatch || addonAmount > 0 ? null : await offerNextCleanerAndNotify(row!.id);
    return { order: row, offer };
    }, 201);
    return result;
  };
  router.post('/orders', auth(['customer']), idempotent(deps.db, 'order_create', {recoverPending: true}), asyncHandler(async(req,res)=>{ok(res,await createOrder(req),201);}));

  router.post('/orders/:id/pay', auth(['customer']), asyncHandler(async (req, res) => {
    if (req.body.provider === 'bcc' && !bccReady()) throw new ApiError(503, 'online_payment_unavailable', 'Онлайн-оплата пока недоступна. Выберите Kaspi.kz.');
    const paymentResult = await deps.db.atomic(async () => {
      await deps.db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`order-payment:${req.params.id}`]);
    const order = first<{
      id: string;
      customer_id: string;
      total_amount: string;
      payable_amount: string;
      city: string;
      settlement: string | null;
      street: string;
      house: string;
      apartment: string | null;
    }>((await deps.db.query(
      `SELECT so.*, ca.city, ca.settlement, ca.street, ca.house, ca.apartment
       FROM service_orders so
       LEFT JOIN customer_addresses ca ON ca.id=so.address_id
       WHERE so.id=$1 AND so.customer_id=$2`,
      [req.params.id, req.user!.id],
    )).rows);
    if (!order) throw new ApiError(404, 'not_found', 'Заказ не найден.');
    if (Number(order.payable_amount) <= 0) throw new ApiError(409,'already_paid','Нет услуг к оплате.');
    const previousPayment = (await deps.db.query('SELECT * FROM payments WHERE order_id=$1 ORDER BY created_at DESC LIMIT 1',[order.id])).rows[0];
    if (previousPayment?.status === 'invoice_requested') throw new ApiError(409,'invoice_active','Предыдущий счёт ещё активен. Отмените его в Kaspi перед повторной оплатой.');
    let resumed = previousPayment?.status === 'pending' ? (await deps.db.query(
      "UPDATE payments SET provider=$2,invoice_phone=$3,payload=CASE WHEN payload->>'kind'='addon_edit_checkout' THEN payload||jsonb_build_object('addonCheckoutSelected',true) ELSE payload END,updated_at=NOW() WHERE id=$1 AND status='pending' RETURNING *",
      [previousPayment.id, req.body.provider ?? 'kaspi', req.body.invoicePhone ?? null],
    )).rows[0] : null;
    if (resumed) resumed = await topUpPendingBonus(deps.db,resumed.id,req.body.useBonus === true ? Number(req.body.requestedBonus ?? 0) : 0,await addonBonusPercent(deps.db,order.id)) ?? resumed;
    const result = resumed ? {payment: resumed, payableAmount: Number(resumed.amount), bonusSpent: Number(resumed.bonus_amount)} : await deps.payments.createPayment({
      customerId: req.user!.id,
      orderId: order.id,
      provider: req.body.provider ?? 'kaspi',
      amount: Number(order.payable_amount),
      useBonus: req.body.useBonus === true,
      requestedBonus: Number(req.body.requestedBonus ?? 0),
      maxBonusPercent: await addonBonusPercent(deps.db, order.id),
      invoicePhone: req.body.invoicePhone,
      applyReferralDiscount: false,
      payload: { kind: 'order_payment', mInfo: formatPaymentAddress(order), ...(previousPayment && ['cancelled','rejected'].includes(previousPayment.status) ? {retryOfPaymentId: previousPayment.id} : {}) },
    });
    await deps.notifications.createAdminEvent({
      event: 'new_payment',
      titleRu: 'Новая заявка на оплату',
      bodyRu: `Клиент оплачивает заказ на сумму ${result.payableAmount} ₸.`,
      targetType: 'payment',
      targetId: (result.payment as any).id,
      dedupeKey: `payment-${(result.payment as any).id}`,
    });
    if (result.payableAmount === 0) {
      await applyPaidPayment(result.payment);
    } else {
      const provider = await initConfiguredPayment(deps.paymentGateway, result, req, 'Оплата заказа DomLY');
      if (provider) await updatePaymentProviderPayload(deps.db, (result.payment as any).id, provider);
    }
    return result;
    });
    ok(res, paymentResult);
  }));

  router.post('/orders/:id/offer-next-cleaner', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const offer = await offerNextCleanerAndNotify(String(req.params.id));
    ok(res, { offer });
  }));

  router.get('/cleaner/offers', auth(['cleaner']), asyncHandler(async (req, res) => {
    ok(res, await deps.scheduling.cleanerOffers(req.user!.id));
  }));

  const customerStarsSql=`CASE WHEN EXISTS(SELECT 1 FROM reviews cr WHERE cr.customer_id=o.customer_id AND cr.author_role='cleaner')
    THEN cu.rating END AS customer_stars`;
  const cleanerStarsSql=`CASE WHEN EXISTS(SELECT 1 FROM reviews rr WHERE rr.cleaner_id=o.cleaner_id AND rr.author_role='customer')
    THEN cl.rating END AS cleaner_stars`;
  // Client-facing projection intentionally contains no review text, tags or private answers.
  const visitStarsSql=`COALESCE((SELECT jsonb_agg(jsonb_build_object('name',au.full_name,'stars',r.rating)
    ORDER BY r.created_at,r.id) FROM reviews r JOIN app_users au ON au.id=r.cleaner_id
    WHERE r.order_id=o.id AND r.customer_id=o.customer_id AND r.author_role='cleaner' AND o.status='completed'),'[]'::jsonb) AS visit_stars`;
  router.get('/cleaner/orders', auth(['cleaner']), asyncHandler(async (req, res) => {
    const rows = (await deps.db.query(
      `SELECT o.*, ${customerStarsSql}, (SELECT r.rating FROM reviews r WHERE r.order_id=o.id AND r.cleaner_id=$1 AND r.author_role='customer' ORDER BY r.created_at DESC LIMIT 1) AS received_stars, COALESCE((SELECT jsonb_agg(jsonb_build_object('cleaner_id',tm.cleaner_id,'name',tu.full_name,
        'phone',tu.phone,'status',tm.status,'area',tm.allocated_area,'slot',tm.slot_number) ORDER BY tm.slot_number)
        FROM order_team_members tm LEFT JOIN app_users tu ON tu.id=tm.cleaner_id WHERE tm.order_id=o.id),'[]'::jsonb) AS team_members, o.id AS order_id, o.numeric_id AS order_number,
              cu.full_name AS customer_name, cu.phone AS customer_phone,
              ca.city, ca.settlement, ca.street, ca.house, ca.apartment, ca.entrance, ca.access_comment, COALESCE(ca.verified_area,ca.area,o.area) AS area, ca.verified_area,
              pkg.name_ru AS package_name_ru, pkg.name_kk AS package_name_kk,
              COALESCE((SELECT json_agg(json_build_object('id',a.id,'key',a.id,'label',a.title_ru,
                'quantity',oa.quantity,'price',oa.price,'durationMinutes',oa.duration_minutes,
                'paymentStatus',oa.payment_status,'separatePayment',oa.paid_separately,
                'requires_customer_approval',oa.requires_customer_approval) ORDER BY oa.created_at,oa.id)
                FROM order_addons oa JOIN catalog_addons a ON a.id=oa.addon_id WHERE oa.order_id=o.id
                AND oa.payment_status NOT IN ('rejected','cancelled','refunded')),'[]'::json) AS addons
       FROM service_orders o
       JOIN app_users cu ON cu.id=o.customer_id
       LEFT JOIN customer_addresses ca ON ca.id=o.address_id
       LEFT JOIN catalog_packages pkg ON pkg.id=o.package_id
       WHERE domly_order_has_cleaner(o.id,$1)
       ORDER BY o.scheduled_date DESC NULLS LAST, o.start_time DESC NULLS LAST, o.created_at DESC, o.id DESC`,
      [req.user!.id],
    )).rows;
    await personalizeTeamOrders(deps.db,rows,req.user!.id);
    ok(res, rows);
  }));

  router.post('/cleaner/offers/:id/accept', auth(['cleaner']), asyncHandler(async (req, res) => {
    const row = await deps.scheduling.acceptOfferById(String(req.params.id), req.user!.id);
    await deps.notifications.create({
      userId: (row as any).customer_id,
      titleRu: Number((row as any).required_cleaners)>1 ? (row as any).status==='assigned'?'Команда назначена':'Команда формируется' : 'Уборщица назначена',
      bodyRu: Number((row as any).required_cleaners)>1 ? (row as any).status==='assigned'?'Все участники команды приняли ваш заказ.':'Участник команды принял заказ. Ждём остальных участников.' : 'Уборщица приняла ваш заказ.',
      targetType: 'order',
      targetId: (row as any).id,
    });
    if((row as any).status==='assigned')await notifyAssignmentTerms(deps.db,deps.notifications,(row as any).id);
    ok(res, row);
  }));

  router.post('/cleaner/offers/:id/decline', auth(['cleaner']), asyncHandler(async (req, res) => {
    const currentOffer = first<{ order_id: string }>((await deps.db.query(
      `SELECT order_id FROM order_offers WHERE id=$1 AND cleaner_id=$2`,
      [req.params.id, req.user!.id],
    )).rows);
    const nextOffer = await deps.scheduling.declineOfferById(String(req.params.id), req.user!.id);
    if (nextOffer) {
      for(const memberOffer of (nextOffer as any).teamOffers??[nextOffer])await deps.notifications.create({
        userId: memberOffer.cleaner_id,
        titleRu: 'Новый заказ',
        bodyRu: 'Вам поступил новый заказ на подтверждение.',
        targetType: 'order_offer',
        targetId: (nextOffer as any).order_id,
        offerExpiresAt: new Date(memberOffer.expires_at).toISOString(),
        dedupeKey: `order-offer-${(nextOffer as any).order_id}-${memberOffer.cleaner_id}-${new Date(memberOffer.expires_at).toISOString()}`,
      });
    } else {
      await deps.notifications.createAdminEvent({
        event: 'new_order',
        titleRu: 'Нет свободной уборщицы',
        bodyRu: 'Все доступные уборщицы отказались или заняты.',
        targetType: 'order',
        targetId: currentOffer?.order_id,
        dedupeKey: `no-cleaner-${currentOffer?.order_id ?? req.params.id}`,
      });
    }
    ok(res, { nextOffer });
  }));

  router.post('/orders/:id/offers/accept', auth(['cleaner']), asyncHandler(async (req, res) => {
    const row = await deps.scheduling.acceptOffer(String(req.params.id), req.user!.id);
    await deps.notifications.create({
      userId: (row as any).customer_id,
      titleRu: Number((row as any).required_cleaners)>1 ? (row as any).status==='assigned'?'Команда назначена':'Команда формируется' : 'Уборщица назначена',
      bodyRu: Number((row as any).required_cleaners)>1 ? (row as any).status==='assigned'?'Все участники команды приняли ваш заказ.':'Участник команды принял заказ. Ждём остальных участников.' : 'Уборщица приняла ваш заказ.',
      targetType: 'order',
      targetId: String(req.params.id),
    });
    if((row as any).status==='assigned')await notifyAssignmentTerms(deps.db,deps.notifications,(row as any).id);
    ok(res, row);
  }));

  router.post('/orders/:id/offers/decline', auth(['cleaner']), asyncHandler(async (req, res) => {
    const nextOffer = await deps.scheduling.declineOffer(String(req.params.id), req.user!.id);
    if (nextOffer) {
      for(const memberOffer of (nextOffer as any).teamOffers??[nextOffer])await deps.notifications.create({
        userId: memberOffer.cleaner_id,
        titleRu: 'Новый заказ',
        bodyRu: 'Вам поступил новый заказ на подтверждение.',
        targetType: 'order_offer',
        targetId: String(req.params.id),
        offerExpiresAt: new Date(memberOffer.expires_at).toISOString(),
        dedupeKey: `order-offer-${String(req.params.id)}-${memberOffer.cleaner_id}-${new Date(memberOffer.expires_at).toISOString()}`,
      });
    } else {
      await deps.notifications.createAdminEvent({
        event: 'new_order',
        titleRu: 'Нет свободной уборщицы',
        bodyRu: 'Все доступные уборщицы отказались или заняты.',
        targetType: 'order',
        targetId: String(req.params.id),
        dedupeKey: `no-cleaner-${String(req.params.id)}`,
      });
    }
    ok(res, { nextOffer });
  }));

  router.get('/orders', auth(), asyncHandler(async (req, res) => {
    const where = req.user!.role === 'cleaner' ? 'domly_order_has_cleaner(o.id,$1)' :
      `o.customer_id=$1 AND NOT EXISTS(SELECT 1 FROM customer_packages cp WHERE cp.id=o.customer_package_id
        AND cp.status IN ('pending_payment','cancelled') AND cp.purchase_config->>'checkoutOrderId'=o.id::text)`;
    const orders = (await deps.db.query(
      `SELECT o.*, ${customerStarsSql}, ${cleanerStarsSql}, ${req.user!.role==='customer'?visitStarsSql:'NULL AS visit_stars'}, COALESCE((SELECT jsonb_agg(jsonb_build_object('cleaner_id',tm.cleaner_id,'name',tu.full_name,
        'stars',CASE WHEN EXISTS(SELECT 1 FROM reviews rr WHERE rr.cleaner_id=tu.id AND rr.author_role='customer') THEN tu.rating END,
        'phone',tu.phone,'status',tm.status,'area',tm.allocated_area,'slot',tm.slot_number) ORDER BY tm.slot_number)
        FROM order_team_members tm LEFT JOIN app_users tu ON tu.id=tm.cleaner_id WHERE tm.order_id=o.id),'[]'::jsonb) AS team_members, (SELECT status FROM payments WHERE order_id=o.id ORDER BY created_at DESC LIMIT 1) AS latest_payment_status, p.name_ru AS package_name_ru, p.name_kk AS package_name_kk,
              ca.city, ca.settlement, ca.street, ca.house, ca.apartment, ca.entrance, ca.area,
              cu.full_name AS customer_name, cu.phone AS customer_phone,
              cl.full_name AS cleaner_name, cl.phone AS cleaner_phone,
              (SELECT f.public_url FROM cleaner_documents d JOIN files f ON f.id=d.file_id AND f.owner_id=d.cleaner_id WHERE d.cleaner_id=o.cleaner_id AND d.type IN ('selfie','selfieUrl','profile_photo') AND d.status='approved'
                AND NOT EXISTS (SELECT 1 FROM banners b WHERE b.image_file_id=f.id OR b.image_url=f.public_url)
                AND NOT EXISTS (SELECT 1 FROM promotions pr WHERE pr.banner_file_id=f.id)
                ORDER BY d.created_at DESC LIMIT 1) AS cleaner_photo_url,
              COALESCE((SELECT json_agg(json_build_object('id',a.id,'key',a.id,'label',a.title_ru,'quantity',oa.quantity,
                'price',oa.price,'durationMinutes',oa.duration_minutes,'paymentStatus',oa.payment_status,'separatePayment',oa.paid_separately))
                FROM order_addons oa JOIN catalog_addons a ON a.id=oa.addon_id WHERE oa.order_id=o.id AND oa.requires_customer_approval IS DISTINCT FROM TRUE),'[]'::json) AS addons
       FROM service_orders o
       LEFT JOIN catalog_packages p ON p.id=o.package_id
       LEFT JOIN customer_addresses ca ON ca.id=o.address_id
       LEFT JOIN app_users cu ON cu.id=o.customer_id
       LEFT JOIN app_users cl ON cl.id=o.cleaner_id
       WHERE ${where}
       ORDER BY o.created_at DESC`,
      [req.user!.id],
    )).rows;
    if(req.user!.role==='cleaner')await personalizeTeamOrders(deps.db,orders,req.user!.id);
    if (req.user!.role === 'customer') {
      const purchases = (await deps.db.query(`SELECT pay.id, pay.customer_id, pay.customer_package_id, cp.address_id,
        pay.status AS latest_payment_status, CASE WHEN pay.status='paid' THEN 'pending_assignment' ELSE 'pending_payment' END AS status,
        pay.amount AS total_amount, pay.amount AS payable_amount, pay.created_at, pay.updated_at,
        pkg.name_ru AS package_name_ru, cp.total_cleanings, ca.city, ca.street, ca.house, ca.apartment, ca.area,
        'package_purchase' AS view_kind
        FROM customer_packages cp JOIN catalog_packages pkg ON pkg.id=cp.package_id
        JOIN LATERAL(SELECT * FROM payments WHERE customer_package_id=cp.id ORDER BY created_at DESC LIMIT 1) pay ON TRUE
        LEFT JOIN customer_addresses ca ON ca.id=cp.address_id
        WHERE cp.customer_id=$1 AND NOT EXISTS(SELECT 1 FROM service_orders WHERE customer_package_id=cp.id
          AND status<>'cancelled' AND (cp.status<>'pending_payment' OR cp.purchase_config->>'checkoutOrderId' IS DISTINCT FROM id::text))
        AND cp.status <> 'cancelled' AND pay.status <> 'refunded'
        AND (pay.status <> 'cancelled' OR cp.status='pending_payment') ORDER BY pay.created_at DESC`,[req.user!.id])).rows;
      orders.push(...purchases);
    }
    ok(res, orders);
  }));

  router.get('/orders/:id/details', auth(), asyncHandler(async (req, res) => {
    const isAdmin = req.user!.role === 'admin' || req.user!.role === 'superadmin';
    const order = first((await deps.db.query(
      `SELECT o.*, ${customerStarsSql}, ${cleanerStarsSql}, ${req.user!.role==='customer'?visitStarsSql:'NULL AS visit_stars'}, COALESCE((SELECT jsonb_agg(jsonb_build_object('cleaner_id',tm.cleaner_id,'name',tu.full_name,
        'stars',CASE WHEN EXISTS(SELECT 1 FROM reviews rr WHERE rr.cleaner_id=tu.id AND rr.author_role='customer') THEN tu.rating END,
        'phone',tu.phone,'status',tm.status,'area',tm.allocated_area,'slot',tm.slot_number) ORDER BY tm.slot_number)
        FROM order_team_members tm LEFT JOIN app_users tu ON tu.id=tm.cleaner_id WHERE tm.order_id=o.id),'[]'::jsonb) AS team_members, p.name_ru AS package_name_ru, p.name_kk AS package_name_kk,
              ca.city, ca.settlement, ca.street, ca.house, ca.apartment, ca.entrance, ca.area,
              cu.full_name AS customer_name, cu.phone AS customer_phone,
              cl.full_name AS cleaner_name, cl.phone AS cleaner_phone
       FROM service_orders o
       LEFT JOIN catalog_packages p ON p.id=o.package_id
       LEFT JOIN customer_addresses ca ON ca.id=o.address_id
       LEFT JOIN app_users cu ON cu.id=o.customer_id
       LEFT JOIN app_users cl ON cl.id=o.cleaner_id
       WHERE o.id=$1 AND ($2::boolean OR o.customer_id=$3 OR domly_order_has_cleaner(o.id,$3))`,
      [req.params.id, isAdmin, req.user!.id],
    )).rows);
    if (!order) throw new ApiError(404, 'not_found', 'Заказ не найден.');
    const addons = (await deps.db.query(
      `SELECT oa.*, a.title_ru, a.title_kk, a.description_ru, a.description_kk, oa.paid_separately
       FROM order_addons oa
       JOIN catalog_addons a ON a.id=oa.addon_id
       WHERE oa.order_id=$1
       ORDER BY oa.created_at ASC`,
      [req.params.id],
    )).rows;
    const payments = (await deps.db.query(
      `SELECT * FROM payments WHERE order_id=$1 ORDER BY created_at DESC`,
      [req.params.id],
    )).rows;
    if(req.user!.role==='cleaner')await personalizeTeamOrders(deps.db,[order],req.user!.id);
    ok(res, { order, addons, payments });
  }));

  router.get('/booking-cutoff',auth(['customer']),asyncHandler(async(req,res)=>{
    res.set('Cache-Control','no-store');
    ok(res,(await deps.db.query(`SELECT (local_now::date + CASE WHEN local_now::time>=time '17:00' THEN 1 ELSE 0 END)::text AS through
      FROM (SELECT now() AT TIME ZONE 'Asia/Almaty' AS local_now) t`)).rows[0]);
  }));

  router.get('/orders/:id/cancellation-policy',auth(['customer']),asyncHandler(async(req,res)=>{
    await getVisibleOrder(deps.db,String(req.params.id),req.user!);
    const p=await visitPolicy(deps.db,String(req.params.id));
    res.set('Cache-Control','no-store');
    ok(res,{late:p.late,revision:p.revision,day:p.day,time:p.at_time,deadline:p.deadline,reserved:p.reserved,oneOff:p.one_off,packageId:p.package_id});
  }));

  const cancelOrder = async (req: any, res: any) => {
    const previous = await getVisibleOrder(deps.db, String(req.params.id), req.user!);
    const keepVisit=req.body?.keepVisit===true;
    if(keepVisit && !['admin','superadmin'].includes(req.user!.role))
      throw new ApiError(403,'forbidden','Действие доступно только администратору.');
    const {order, refundedPayments, penaltyApplied} = await deps.db.atomic(async () => {
    const tx = deps.db;
    // Match payment creation: customer balance before order/payment locks.
    await tx.query('SELECT id FROM app_users WHERE id=$1 FOR UPDATE', [(previous as any).customer_id]);
    if((previous as any).customer_package_id)await refreshPackageUsage(deps.db,(previous as any).customer_package_id);
    const policy=await visitPolicy(tx,String(req.params.id),true);
    if(['cancelled','completed','canceled'].includes(policy.status))throw new ApiError(404,'not_found','Заказ уже закрыт.');
    if(policy.customer_package_id!==(previous as any).customer_package_id)throw new ApiError(409,'order_changed','Обновите заказ.');
    let beforeCredit=0;
    if(keepVisit){
      const pack=(await tx.query(`SELECT cp.available_cleanings FROM customer_packages cp
        JOIN service_orders o ON o.customer_package_id=cp.id AND o.customer_id=cp.customer_id
        WHERE o.id=$1 AND cp.id=$2 AND cp.status='active' AND cp.available_cleanings<cp.total_cleanings
        AND o.status IN ('assigned','confirmed','waiting_cleaner','pending_assignment','pending_payment')
        AND o.started_at IS NULL AND o.completed_at IS NULL AND o.visit_forfeited_at IS NULL
        AND NOT EXISTS(SELECT 1 FROM order_team_members m WHERE m.order_id=o.id AND (m.started_at IS NOT NULL OR m.status IN ('in_progress','completed')))
        FOR UPDATE OF cp`,[policy.id,policy.customer_package_id])).rows[0];
      if(!pack || req.body.packageId!==policy.customer_package_id)
        throw new ApiError(409,'visit_unavailable','Не удалось сохранить уборку. Проверьте статус заказа и пакет.');
      beforeCredit=Number(pack.available_cleanings);
    }
    const penaltyApplied=req.user!.role==='customer' && policy.late;
    if(req.user!.role==='customer'){
      if(['in_progress','start_pending'].includes(policy.status))throw new ApiError(409,'invalid_transition','Уборка уже началась. Обратитесь в поддержку.');
      if(req.body?.revision && req.body.revision!==policy.revision)
        throw new ApiError(409,'order_changed','Условия отмены изменились. Откройте заказ и подтвердите отмену заново.');
      if(penaltyApplied && (req.body?.confirmForfeit!==true || req.body.revision!==policy.revision))
        throw new ApiError(409,'late_confirmation_required','Срок бесплатной отмены истёк. При отмене услуга сгорает, оплаченная сумма не возвращается. Подтвердите отмену в обновлённом окне.');
    }
    await ensureCheckoutCanBeEdited(tx,previous);
    const reason=keepVisit?'Отмена администратором без потери уборки':penaltyApplied?'Клиент подтвердил позднюю отмену без возврата уборки':req.body?.reason??null;
    const order = first<{ id: string; customer_id: string; cleaner_id: string | null; customer_package_id: string | null; bonus_spent: string }>((await tx.query(
      `UPDATE service_orders SET status='cancelled', cancelled_by=$2, cancellation_reason=$3, visit_forfeited_at=CASE WHEN $4 THEN clock_timestamp() END, updated_at=NOW()
       WHERE id=$1 AND status NOT IN ('completed','cancelled') RETURNING *`,
      [req.params.id, req.user!.id, reason,penaltyApplied],
    )).rows);
    if (!order) throw new ApiError(404, 'not_found', 'Заказ не найден или уже отменён.');
    await tx.query(`INSERT INTO order_status_history(order_id,old_status,new_status,actor_id,comment) VALUES($1,$2,'cancelled',$3,$4)`, [order.id,policy.status,req.user!.id,reason]);
    if (order.customer_package_id) {
      if(!penaltyApplied)await tx.query(
        `UPDATE customer_packages SET available_cleanings=available_cleanings+1, updated_at=NOW() WHERE id=$1`,
        [order.customer_package_id],
      );
      await refreshPackageUsage(deps.db,order.customer_package_id);
      if(keepVisit){
        const after=(await tx.query("SELECT available_cleanings FROM customer_packages WHERE id=$1 AND status='active'",[order.customer_package_id])).rows[0];
        if(Number(after?.available_cleanings)!==beforeCredit+1)
          throw new ApiError(409,'visit_unavailable','Уборка не вернулась в пакет. Отмена не выполнена.');
      }
    }
    await tx.query(`UPDATE order_addons SET payment_status='cancelled' WHERE order_id=$1
      AND ($2::boolean=FALSE OR payment_status::text IS DISTINCT FROM 'paid')`, [order.id,penaltyApplied]);
    await tx.query(`UPDATE order_offers SET status='expired' WHERE order_id=$1 AND status='offered'`, [order.id]);
    const refundedPayments = await deps.payments.refundOrderPayments(order.id,
      penaltyApplied ? 'Поздняя отмена без возврата оплаты' : 'Возврат за отменённый заказ', tx,
      {preservePaid:penaltyApplied});
    await deps.notifications.create({
      userId: order.customer_id,
      titleRu: 'Заказ отменён',
      bodyRu: keepVisit?'Уборка возвращена в пакет. Вы можете выбрать другую дату без повторной оплаты уборки.':penaltyApplied?'Уборка отменена после срока бесплатной отмены. Услуга сгорает. Оплаченная сумма не возвращается и не переносится на другую дату.':'Заказ отменён. Бонусы и доп. услуги обновлены.',
      targetType: 'order',
      targetId: order.id,
      dedupeKey: `order-cancelled-${order.id}-customer`,
    });
    for(const recipient of new Set([order.cleaner_id,...(await tx.query<{cleaner_id:string}>('SELECT cleaner_id FROM order_team_members WHERE order_id=$1',[order.id])).rows.map(m=>m.cleaner_id)].filter(Boolean))) {
      await deps.notifications.create({
        userId: recipient,
        titleRu: 'Заказ отменён',
        bodyRu: 'Клиент или админ отменил заказ.',
        targetType: 'order',
        targetId: order.id,
        dedupeKey: `order-cancelled-${order.id}-cleaner-${recipient}`,
      });
    }
    await deps.notifications.createAdminEvent({
      event: 'new_order',
      titleRu: 'Заказ отменён',
      bodyRu: keepVisit?'Администратор отменил заказ без потери уборки. В пакет возвращена одна уборка.':penaltyApplied ? 'Клиент подтвердил позднюю отмену без возврата оплаты. Неоплаченные счета закрыты.' : 'Проверьте платежи и возвраты по отменённому заказу.',
      targetType: 'order',
      targetId: order.id,
      dedupeKey: `order-cancelled-${order.id}-admin`,
    });
    return {order, refundedPayments, penaltyApplied};
    });
    ok(res, { order, refundedPayments, penaltyApplied, visitReturned:keepVisit });
  };
  router.post('/orders/:id/cancel', auth(['customer','admin','superadmin']), asyncHandler(cancelOrder));

  router.post('/orders/:id/confirm-start', auth(['customer']), asyncHandler(async (req, res) => {
    const order = await transitionOrder(deps.db, deps.notifications, String(req.params.id), req.user!, req.body.confirmed === true ? 'confirm_start' : 'reject_start');
    ok(res, { ok: true, orderId: order.id, confirmed: req.body.confirmed === true, order });
  }));

  router.get('/orders/:id/checklist', auth(), asyncHandler(async (req, res) => {
    const order = await getVisibleOrder(deps.db, String(req.params.id), req.user!);
    const report = await ensureChecklistReport(deps.db, order);
    const items = (await deps.db.query(
      `SELECT * FROM checklist_report_items WHERE report_id=$1 ORDER BY created_at ASC, id ASC`,
      [(report as any).id],
    )).rows;
    ok(res, { report, items });
  }));

  router.post('/orders/:id/checklist', auth(['cleaner', 'admin', 'superadmin']), asyncHandler(async (req, res) => {
    const order = await getVisibleOrder(deps.db, String(req.params.id), req.user!);
    if(req.user!.role==='cleaner' && (order as any).team_member_status==='completed')throw new ApiError(409,'part_completed','Ваша часть уборки уже завершена.');
    if (req.user!.role === 'cleaner' && (order as any).cleaner_id !== req.user!.id) {
      throw new ApiError(403, 'forbidden', 'Нет доступа к этому заказу.');
    }
    const titles = [
      ...(Array.isArray(req.body.completedTasks) ? req.body.completedTasks.map(String) : []),
      ...(Array.isArray(req.body.addons) ? req.body.addons.map(String) : []),
    ].map((item) => item.trim()).filter(Boolean);
    const updated = await saveChecklist(deps.db,order,req.user!.id,titles,String(req.body.note??''));
    await deps.notifications.create({
      userId: (order as any).customer_id,
      titleRu: 'Чек-лист уборки заполнен',
      bodyRu: 'Уборщица отметила выполненные пункты по заказу.',
      targetType: 'checklist',
      targetId: String(req.params.id),
      dedupeKey: `checklist-saved-${req.params.id}-${Date.now()}`,
    });
    ok(res, { report: updated, items: titles });
  }));

  router.patch('/orders/:id/checklist/items/:itemId', auth(['cleaner', 'admin', 'superadmin']), asyncHandler(async (req, res) => {
    const order = await getVisibleOrder(deps.db, String(req.params.id), req.user!);
    if(req.user!.role==='cleaner' && (order as any).team_member_status==='completed')throw new ApiError(409,'part_completed','Ваша часть уборки уже завершена.');
    if (req.user!.role === 'cleaner' && (order as any).cleaner_id !== req.user!.id) {
      throw new ApiError(403, 'forbidden', 'Этот чек-лист доступен только назначенной уборщице.');
    }
    const row = first((await deps.db.query(
      `UPDATE checklist_report_items i SET checked=$3, checked_at=CASE WHEN $3 THEN NOW() ELSE NULL END
       FROM checklist_reports r
       WHERE i.report_id=r.id AND r.order_id=$1 AND i.id=$2 AND ($4::uuid IS NULL OR r.cleaner_id=$4)
       RETURNING i.*`,
      [req.params.id, req.params.itemId, req.body.checked === true,req.user!.role==='cleaner'?req.user!.id:null],
    )).rows);
    if (!row) throw new ApiError(404, 'not_found', 'Пункт чек-листа не найден.');
    await deps.notifications.create({
      userId: (order as any).customer_id,
      titleRu: 'Чек-лист обновлён',
      bodyRu: 'Уборщица обновила чек-лист по заказу.',
      targetType: 'checklist',
      targetId: String(req.params.id),
    });
    ok(res, row);
  }));

  router.get('/orders/:id/photo-report', auth(), asyncHandler(async (req, res) => {
    const order = await getVisibleOrder(deps.db, String(req.params.id), req.user!);
    const photoTable=Number((order as any).required_cleaners)>1?'team_photo_reports':'photo_reports';
    const reports = (await deps.db.query(
      `SELECT pr.*, u.full_name AS cleaner_name, u.phone AS cleaner_phone
       FROM ${photoTable} pr
       LEFT JOIN app_users u ON u.id=pr.cleaner_id
       WHERE pr.order_id=$1 AND ($2::uuid IS NULL OR pr.cleaner_id=$2) ORDER BY pr.created_at`,
      [req.params.id,req.user!.role==='cleaner'?req.user!.id:null],
    )).rows;
    const anyOrder = order as any;
    const canSubmit = anyOrder.status === 'in_progress'
      && (!anyOrder.start_requires_customer_confirmation || anyOrder.cleaning_start_confirmed === true);
    ok(res, { report: reports[0] ?? null, reports, canSubmit });
  }));

  router.post('/orders/:id/photo-report', auth(['cleaner', 'admin', 'superadmin']), asyncHandler(async (req, res) => {
    const order = await getVisibleOrder(deps.db, String(req.params.id), req.user!);
    const anyOrder = order as any;
    if (req.user!.role === 'cleaner' && anyOrder.cleaner_id !== req.user!.id) {
      throw new ApiError(403, 'forbidden', 'Фотоотчёт может отправить только назначенная уборщица.');
    }
    if (anyOrder.status !== 'in_progress') throw new ApiError(409, 'start_not_confirmed', 'Сначала клиент должен подтвердить начало уборки.');
    const photoUrls = Array.isArray(req.body.photoUrls)
      ? req.body.photoUrls.map(String).map((item: string) => item.trim()).filter(Boolean).slice(0, 10)
      : [];
    if (photoUrls.length < 3) {
      throw new ApiError(400, 'photos_required', 'Добавьте минимум 3 фото для отчёта.');
    }
    const keys = photoUrls.map(storageKey);
    if (keys.some((key: string | null) => !key)) throw new ApiError(400,'invalid_photos','Загрузите фотографии через приложение.');
    const uploaded = (await deps.db.query(`SELECT object_key FROM files WHERE bucket=$1 AND owner_id=$2 AND mime_type LIKE 'image/%' AND object_key=ANY($3::text[])`, [env.minioBucket,req.user!.id,[...new Set(keys)]])).rows;
    if (uploaded.length !== new Set(keys).size) throw new ApiError(400,'invalid_photos','Фото не найдены или принадлежат другому пользователю. Загрузите их повторно.');
    const teamPhotos=Number(anyOrder.required_cleaners)>1;
    const row = first((await deps.db.query(
      `INSERT INTO ${teamPhotos?'team_photo_reports':'photo_reports'} (order_id, cleaner_id, photo_urls)
       VALUES ($1,$2,$3)
       ON CONFLICT (${teamPhotos?'order_id,cleaner_id':'order_id'}) DO UPDATE SET
         cleaner_id=EXCLUDED.cleaner_id,
         photo_urls=EXCLUDED.photo_urls,
         updated_at=NOW()
       RETURNING *`,
      [req.params.id, anyOrder.cleaner_id ?? req.user!.id, JSON.stringify(photoUrls)],
    )).rows);
    await deps.notifications.create({
      userId: anyOrder.customer_id,
      titleRu: 'Фотоотчёт загружен',
      titleKk: 'Фотоесеп жүктелді',
      bodyRu: 'Уборщица отправила фотоотчёт по уборке.',
      bodyKk: 'Тазалаушы жинау бойынша фотоесеп жіберді.',
      targetType: 'photo_report',
      targetId: String(req.params.id),
      dedupeKey: `photo-report-${req.params.id}-${Date.now()}`,
    });
    ok(res, row, 201);
  }));

  const changeOrderStatus = async (req: any, res: any) => {
    const order = await getVisibleOrder(deps.db, String(req.params.id), req.user!);
    const nextStatus = req.body.status === 'canceled' ? 'cancelled' : String(req.body.status ?? '');
    const allowed = ['assigned', 'in_progress', 'completed', 'cancelled'];
    if (!allowed.includes(nextStatus)) throw new ApiError(400, 'invalid_status', 'Недопустимый статус заказа.');
    if (req.user!.role === 'cleaner' && (order as any).cleaner_id !== req.user!.id) {
      throw new ApiError(403, 'forbidden', 'Этот заказ назначен другой уборщице.');
    }
    if (nextStatus === 'assigned' && Number((order as any).payable_amount) > 0) throw new ApiError(409, 'payment_required', 'Сначала оплатите допуслуги.');
    if (nextStatus === 'assigned' && !['pending_assignment', 'waiting_cleaner', 'assigned'].includes((order as any).status)) throw new ApiError(409, 'invalid_transition', 'Этот заказ нельзя назначить повторно.');
    if (nextStatus === 'assigned') {
      if (req.body.override!==true && req.body.teamSlot===undefined && (order as any).status === 'assigned' && (!req.body.cleanerId || req.body.cleanerId === (order as any).cleaner_id)) { ok(res, order); return; }
      const cleanerId = req.body.cleanerId ?? (order as any).cleaner_id;
      if (req.user!.role === 'cleaner' && cleanerId !== req.user!.id) throw new ApiError(403,'forbidden','Нельзя назначить заказ другой уборщице.');
      if (!cleanerId) throw new ApiError(400, 'cleaner_required', 'Выберите уборщицу для назначения заказа.');
      const assignment = await deps.scheduling.assignOrder(String(req.params.id), cleanerId, req.user!.id, req.body.reason??req.body.comment,req.body.teamSlot===undefined?undefined:Number(req.body.teamSlot),req.body.override===true && ['admin','superadmin'].includes(req.user!.role));
      const row = assignment.order;
      if (!assignment.changed) { ok(res, row); return; }
      await deps.notifications.create({
        userId: cleanerId,
        titleRu: 'Назначен заказ',
        bodyRu: 'Вам назначен новый заказ.',
        targetType: 'order',
        targetId: String(req.params.id),
      });
      await deps.notifications.create({userId: (order as any).customer_id, titleRu:'Уборщица назначена', bodyRu:'Уборщица назначена на ваш заказ.', targetType:'order', targetId:String(req.params.id)});
      await notifyAssignmentTerms(deps.db,deps.notifications,String(req.params.id));
      ok(res, row);
      return;
    }
    if (nextStatus === 'cancelled' && req.user!.role === 'cleaner') {
      const released = await releaseCleanerAssignment(deps.db,deps.notifications,String(req.params.id),req.user!.id);
      const declined = (await deps.db.query<{cleaner_id:string}>(`SELECT cleaner_id FROM order_offers WHERE order_id=$1 AND status IN ('declined','expired')`,[req.params.id])).rows.map(row=>row.cleaner_id);
      const offer = await offerNextCleanerAndNotify(String(req.params.id),[...new Set([req.user!.id,...declined])]);
      if (!offer) await deps.notifications.createAdminEvent({event:'new_order',titleRu:'Требуется другая уборщица',bodyRu:'Уборщица отказалась от назначения. Подберите замену.',targetType:'order',targetId:String(req.params.id)});
      ok(res, {order:released,nextOffer:offer});
      return;
    }
    if (nextStatus === 'cancelled') {
      req.body.reason = req.body.reason ?? req.body.comment;
      await cancelOrder(req, res);
      return;
    }
    if (nextStatus === 'completed' && req.user!.role === 'cleaner') await ensureChecklistReport(deps.db, order);
    const row = await transitionOrder(deps.db, deps.notifications, String(req.params.id), req.user!, nextStatus);
    ok(res, row);
  };
  router.post('/orders/:id/status', auth(['cleaner', 'admin', 'superadmin']), asyncHandler(changeOrderStatus));

  router.post('/orders/:id/reschedule', auth(['customer', 'admin', 'superadmin']), asyncHandler(async (req, res) => {
    const admin = ['admin', 'superadmin'].includes(req.user!.role);
    const order = first<any>((await deps.db.query(
      `SELECT * FROM service_orders WHERE id=$1 AND ($2::boolean=TRUE OR customer_id=$3)`,
      [req.params.id, admin, req.user!.id],
    )).rows);
    if (!order) throw new ApiError(404, 'not_found', 'Заказ не найден.');
    const row = await deps.db.atomic(()=>deps.db.transaction(async tx => {
      await tx.query('SELECT id FROM app_users WHERE id=$1 FOR UPDATE',[order.customer_id]);
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[bookingLock]);
      // Lock the package before orders to serialize credit allocation with expiry.
      if(order.customer_package_id)await refreshPackageUsage(deps.db,order.customer_package_id);
      if (order.cleaner_id) await tx.query('SELECT id FROM app_users WHERE id=$1 FOR UPDATE',[order.cleaner_id]);
      const current = first<any>((await tx.query('SELECT * FROM service_orders WHERE id=$1 FOR UPDATE',[order.id])).rows);
      if (!current || current.cleaner_id !== order.cleaner_id) throw new ApiError(409,'order_changed','Назначение изменилось. Обновите страницу.');
      await ensureCheckoutCanBeEdited(tx,current);
      if (!(current.manual_dispatch && current.status === 'confirmed') && !['pending_assignment', 'waiting_cleaner', 'assigned', 'pending_payment'].includes(current.status)) throw new ApiError(409, 'invalid_transition', 'Этот заказ уже нельзя перенести.');
      const date = req.body.date ?? req.body.scheduledDate ?? (current.scheduled_date instanceof Date ? current.scheduled_date.toISOString().slice(0,10) : String(current.scheduled_date).slice(0,10));
      const startTime = req.body.time ?? req.body.startTime ?? current.start_time;
      let debit=false;
      const tariff=await purchaseTariff(tx,current.customer_package_id);
      const manualDispatch = current.manual_dispatch || isManuallyDispatchedCleaning(tariff);
      const recordedException=Object.values(current.schedule_overrides??{}).some((approval:any)=>
        approval.date===String(date).slice(0,10) && String(approval.start).slice(0,5)===String(startTime).slice(0,5));
      if (manualDispatch) validateSpecialCleaningBooking(date, startTime);
      else if(!recordedException){
        validateBookingStart(date, startTime);
        checkBookingLimit(String(date),await readBookingLimit(deps.db));
      }
      if(!admin){
        const policy=await visitPolicy(tx,current.id);
        if(req.body.revision && req.body.revision!==policy.revision)
          throw new ApiError(409,'order_changed','Условия изменились. Проверьте заказ заново.');
        debit=policy.late && (String(date).slice(0,10)!==policy.day || String(startTime).slice(0,5)!==policy.at_time);
        if(debit && policy.one_off)
          throw new ApiError(409,'one_off_repayment_required','После 17:00 накануне перенос разовой уборки требует повторной оплаты. Отмените текущую уборку без возврата оплаты и оформите новый заказ.');
        if(debit && (req.body.confirmExtraVisit!==true || req.body.revision!==policy.revision))
          throw new ApiError(409,'late_reschedule','Подтвердите списание ещё одной уборки за перенос.');
      }
      if (current.customer_package_id) {
        await validatePackagePeriod(deps.db,current.customer_package_id,String(date),String(startTime),debit?undefined:current.id);
        const pkg = (await tx.query('SELECT freeze_until::text AS freeze_until FROM customer_packages WHERE id=$1 FOR UPDATE',[current.customer_package_id])).rows[0];
        if (pkg?.freeze_until && String(date).slice(0,10)<pkg.freeze_until) throw new ApiError(409,'package_frozen','Пакет заморожен на выбранную дату.');
      }
      let addonsResult:any;
      if(req.body.addonsDetailed!==undefined){
        await tx.query('UPDATE service_orders SET scheduled_date=$2,start_time=$3 WHERE id=$1',[current.id,date,startTime]);
        addonsResult=await updateOrderAddons(deps.db,current.id,current.customer_id,req.body.addonsDetailed,deps.notifications);
        Object.assign(current,addonsResult.order);
      }
      let duration = await estimateOrderDuration(tx,current,tariff);
      const teamMembers=(await tx.query<any>('SELECT * FROM order_team_members WHERE order_id=$1 ORDER BY slot_number',[current.id])).rows;
      let fixedException=false;
      if(teamMembers.length){
        if(teamMembers.some(m=>!m.cleaner_id))throw new ApiError(409,'team_incomplete','Дождитесь назначения всей команды перед переносом.');
        const crew=teamMembers.map(m=>m.cleaner_id);
        const assignedDuration=Math.ceil(duration/crew.length);
        const checks=await Promise.all(crew.map(id=>adminScheduleOverrideApplies(tx,current.id,id,String(date),String(startTime),addMinutes(String(startTime),assignedDuration),assignedDuration)));
        fixedException=checks.every(Boolean);
        if(fixedException)duration=assignedDuration;
        else {
          const plan=await planCleaningTeam(tx,{date:String(date),startTime:String(startTime),area:Number(current.area),laborMinutes:duration,
            excludeOrderId:current.id,requiredCleanerIds:crew,expandForTime:isPostRenovation(tariff)});
          if(!plan || plan.requiredCleaners!==crew.length)throw new ApiError(409,'team_unavailable','Команда занята в это время. Выберите другую дату или время.');
          duration=plan.durationMinutes;
        }
      } else if(current.cleaner_id) {
        fixedException=await adminScheduleOverrideApplies(tx,current.id,current.cleaner_id,String(date),String(startTime),addMinutes(String(startTime),duration),duration);
      }
      if (!manualDispatch && !fixedException) validateBookingHours(String(startTime),duration);
      const endTime = addMinutes(String(startTime),duration);
      if (current.cleaner_id && !teamMembers.length) {
        await assertCleanerCapacity(tx,current.cleaner_id,date,String(startTime),endTime,duration,current.id);
        const overlap = first((await tx.query(`SELECT id FROM cleaner_order_workloads
          WHERE cleaner_id=$1 AND status NOT IN ('cancelled','completed')
          AND scheduled_date+start_time<cleaning_end_at($2::date,$3::time,$4::time,$6::int)
          AND cleaning_end_at(scheduled_date,start_time,end_time,estimated_duration_minutes)>$2::date+$3::time AND id<>$5 LIMIT 1`,
          [current.cleaner_id,date,startTime,endTime,current.id,duration])).rows);
        const exception=overlap&&await adminScheduleOverrideApplies(tx,current.id,current.cleaner_id,date,startTime,endTime,duration);
        if (overlap&&!exception) throw new ApiError(400,'cleaner_unavailable','Уборщица занята на это время. Выберите другое время.');
      }
      if(debit){
        const charged=await tx.query("UPDATE customer_packages SET available_cleanings=available_cleanings-1 WHERE id=$1 AND status='active' AND available_cleanings>0 RETURNING id",[current.customer_package_id]);
        if(!charged.rows.length)throw new ApiError(409,'package_cleanings_used','Для переноса нужна ещё одна доступная уборка. Заказ сохранён без изменений.');
        // Keep the original slot counted in its month when the order moves.
        await tx.query('UPDATE customer_package_periods SET legacy_used=legacy_used+1 WHERE id=$1',[current.usage_period_id]);
      }
      const updated = first((await tx.query(`UPDATE service_orders SET scheduled_date=$2,start_time=$3,end_time=$4,estimated_duration_minutes=$5,usage_period_id=NULL,updated_at=NOW() WHERE id=$1 RETURNING *`,[current.id,date,startTime,endTime,duration])).rows);
      if(current.customer_package_id)await refreshPackageUsage(deps.db,current.customer_package_id);
      await tx.query(`INSERT INTO order_status_history(order_id,old_status,new_status,actor_id,comment) VALUES($1,$2,$2,$3,$4)`,[current.id,current.status,req.user!.id,debit?'Клиент подтвердил поздний перенос со списанием ещё одной уборки':req.body.comment ?? 'Дата и время уборки изменены']);
      return req.body.addonsDetailed!==undefined?{order:updated,payableAmount:addonsResult.payableAmount}:updated;
    }));
    await deps.notifications.create({userId:order.customer_id,titleRu:'Время уборки изменено',bodyRu:'Дата или время вашего заказа изменены.',targetType:'order',targetId:String(req.params.id)});
    for(const recipient of new Set([order.cleaner_id,...(await deps.db.query<{cleaner_id:string}>('SELECT cleaner_id FROM order_team_members WHERE order_id=$1',[order.id])).rows.map(m=>m.cleaner_id)].filter(Boolean))) {
      await deps.notifications.create({
        userId: recipient,
        titleRu: 'Время уборки изменено',
        bodyRu: 'Клиент изменил дату или время уборки.',
        targetType: 'order',
        targetId: String(req.params.id),
        dedupeKey: `order-rescheduled-${req.params.id}-${Date.now()}`,
      });
    }
    if(req.body.addonsDetailed!==undefined && Number((row as any)?.order?.required_cleaners)>1 && Number((row as any)?.payableAmount)===0){
      await offerNextCleanerAndNotify(order.id);
    }
    ok(res, row);
  }));

  router.post('/orders/:id/notify', auth(['customer', 'cleaner', 'admin', 'superadmin']), asyncHandler(async (req, res) => {
    const target = String(req.body.target ?? '').trim();
    if (!['customer', 'cleaner'].includes(target)) throw new ApiError(400, 'invalid_target', 'Укажите получателя уведомления.');
    const order = first<{ id: string; customer_id: string; cleaner_id: string | null; numeric_id: number }>((await deps.db.query(
      `SELECT id, customer_id, cleaner_id, numeric_id FROM service_orders WHERE id=$1`,
      [req.params.id],
    )).rows);
    if (!order) throw new ApiError(404, 'not_found', 'Заказ не найден.');
    if (req.user!.role === 'customer' && order.customer_id !== req.user!.id) throw new ApiError(403, 'forbidden', 'Нет доступа к заказу.');
    if (req.user!.role === 'cleaner' && !(await deps.db.query('SELECT domly_order_has_cleaner($1,$2) allowed',[order.id,req.user!.id])).rows[0]?.allowed) throw new ApiError(403, 'forbidden', 'Нет доступа к заказу.');
    const recipients=target==='customer'?[order.customer_id]:[...new Set([order.cleaner_id,...(await deps.db.query<{cleaner_id:string}>("SELECT cleaner_id FROM order_team_members WHERE order_id=$1 AND status IN ('accepted','in_progress','completed')",[order.id])).rows.map(m=>m.cleaner_id)].filter((id):id is string=>Boolean(id)))];
    if (!recipients.length) throw new ApiError(400, 'target_not_assigned', 'Получатель ещё не назначен.');
    const type = String(req.body.type ?? 'order_update');
    const deliveries=[];
    for(const recipient of recipients)deliveries.push(await deps.notifications.create({
      userId: recipient,
      titleRu: String(req.body.titleRu ?? 'Изменение по заказу'),
      titleKk: req.body.titleKk ?? null,
      bodyRu: String(req.body.bodyRu ?? `Заказ №${order.numeric_id} обновлён.`),
      bodyKk: req.body.bodyKk ?? null,
      targetType: type,
      targetId: order.id,
      dedupeKey: req.body.dedupeKey ?? `${type}-${order.id}-${Date.now()}`,
    }));
    ok(res, { orderId: order.id, notification:deliveries[0], notifications:deliveries });
  }));

  router.post('/orders/:id/addon-requests', auth(['cleaner','admin','superadmin']), asyncHandler(async(req,res)=>{
    const saved=await deps.db.atomic(async()=>{
      const order=first<any>((await deps.db.query(`SELECT o.*, COALESCE((SELECT jsonb_agg(jsonb_build_object('cleaner_id',tm.cleaner_id,'name',tu.full_name,
        'phone',tu.phone,'status',tm.status,'area',tm.allocated_area,'slot',tm.slot_number) ORDER BY tm.slot_number)
        FROM order_team_members tm LEFT JOIN app_users tu ON tu.id=tm.cleaner_id WHERE tm.order_id=o.id),'[]'::jsonb) AS team_members,COALESCE(a.verified_area,a.area,o.area) AS service_area FROM service_orders o LEFT JOIN customer_addresses a ON a.id=o.address_id WHERE o.id=$1 FOR UPDATE OF o`,[req.params.id])).rows);
      if(!order)throw new ApiError(404,'not_found','Заказ не найден.');
      if(req.user!.role==='cleaner'&&!(await deps.db.query('SELECT domly_order_has_cleaner($1,$2) allowed',[order.id,req.user!.id])).rows[0]?.allowed)throw new ApiError(403,'forbidden','Нет доступа к заказу.');
      if(['completed','cancelled'].includes(order.status))throw new ApiError(409,'order_not_editable','Этот заказ нельзя изменить.');
      if (order.manual_dispatch) throw new ApiError(400,'package_addons_unavailable','Все услуги этого тарифа уже входят в стоимость.');
      const selected=req.body.addonsDetailed;
      if(!Array.isArray(selected)||!selected.length||selected.length>100)throw new ApiError(400,'invalid_addons','Выберите доп. услуги.');
      const catalog=(await deps.db.query<any>('SELECT * FROM catalog_addons WHERE active=TRUE')).rows;
      const tierPercent=await customerTierDiscount(deps.db,order.customer_id);
      const seen=new Set<string>(),rows=[];
      for(const item of selected){
        const id=String(item?.id??item?.addonId??item?.key??'');
        const label=normalizeText(String(item?.label??'').trim());
        const addon=catalog.find(a=>a.id===id||(label&&[a.title_ru,a.title_kk].some((t:any)=>t&&normalizeText(t)===label)));
        const quantity=Number(item?.quantity??1);
        if(!addon||!Number.isInteger(quantity)||quantity<1||quantity>50||seen.has(addon.id))throw new ApiError(400,'invalid_addons','Проверьте выбранные услуги и количество.');
        seen.add(addon.id);
        const unit=Number(addon.price)*(['per_m2','per_sqm'].includes(addon.pricing_type)?Number(order.service_area??0):1);
        const price=addon.paid_separately?unit:discountedServicePrice(unit,tierPercent);
        const existing=(await deps.db.query(`SELECT * FROM order_addons WHERE order_id=$1 AND addon_id=$2 AND quantity=$3 AND requires_customer_approval=TRUE AND payment_status IN ('pending','draft')`,[order.id,addon.id,quantity])).rows[0];
        const row=existing??(await deps.db.query(`INSERT INTO order_addons(order_id,addon_id,quantity,price,duration_minutes,payment_status,paid_separately,requires_customer_approval)
          VALUES($1,$2,$3,$4,$5,$6,$7,TRUE) RETURNING *`,[order.id,addon.id,quantity,price,addon.paid_separately?0:Number(addon.duration_minutes)*quantity,addon.paid_separately?'draft':'pending',addon.paid_separately])).rows[0];
        rows.push(row);
      }
      await deps.notifications.create({userId:order.customer_id,titleRu:'Уборщица предложила доп. услуги',
        bodyRu:`Заказ №${order.numeric_id}: ${rows.map(row=>catalog.find(a=>a.id===row.addon_id).title_ru+' × '+row.quantity).join('; ')}. Откройте предложение для согласования.`,
        targetType:'addon_request',targetId:order.id,dedupeKey:'addon-request-'+order.id+'-'+rows.map(row=>row.id).sort().join('-')});
      await notifySpecialistAddons(deps.db,deps.notifications,order.id);
      return {requestId:order.id,orderId:order.id,addons:rows};
    });
    ok(res,saved,201);
  }));

  router.post('/orders/:id/addon-requests/approve', auth(['customer', 'admin', 'superadmin']), asyncHandler(async (req, res) => {
    const result=await deps.db.atomic(async()=>{
    await deps.db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[bookingLock]);
    const admin = ['admin', 'superadmin'].includes(req.user!.role);
    const order = first<any>((await deps.db.query(
      `SELECT * FROM service_orders WHERE id=$1 AND ($2::boolean=TRUE OR customer_id=$3) FOR UPDATE`,
      [req.params.id, admin, req.user!.id],
    )).rows);
    if (!order) throw new ApiError(404, 'not_found', 'Заказ не найден.');
    if(['completed','cancelled'].includes(order.status))throw new ApiError(409,'order_not_editable','Этот заказ нельзя изменить.');
    const addonTotal = first<{ amount: string }>((await deps.db.query(
      `SELECT COALESCE(SUM(price * quantity),0)::text AS amount FROM order_addons WHERE order_id=$1 AND payment_status='pending' AND paid_separately=FALSE AND requires_customer_approval IS DISTINCT FROM FALSE`,
      [order.id],
    )).rows);
    const amount = Number(addonTotal?.amount ?? 0);
    const accepted=(await deps.db.query(`SELECT COUNT(*) AS addon_count,
      COALESCE(SUM(duration_minutes) FILTER (WHERE payment_status='pending' AND NOT paid_separately),0) AS minutes,
      COALESCE(SUM(price*quantity) FILTER (WHERE payment_status='pending' AND NOT paid_separately),0) AS amount
      FROM order_addons WHERE order_id=$1 AND requires_customer_approval=TRUE AND payment_status IN ('pending','draft')`,[order.id])).rows[0];
    const minutes=Number(accepted.minutes);
    const team=(await deps.db.query<any>('SELECT * FROM order_team_members WHERE order_id=$1',[order.id])).rows;
    const timing=team.length?teamDurationAfterAddonChange(order,0,minutes,team.filter(m=>m.status!=='completed').length):null;
    const labor=timing?.labor??durationAfterAddonChange(order,0,minutes);
    const expanded=Number(accepted.addon_count)>0 ? await expandTeamForAddons(deps.db,order,labor,team) : null;
    const duration=expanded?.durationMinutes??timing?.duration??labor;
    if(timing && minutes>0 && !expanded){
      await assertTeamInterval(deps.db,order,duration);
      await deps.db.query('UPDATE service_orders SET labor_duration_minutes=$2 WHERE id=$1',[order.id,timing.labor]);
    }
    if(!team.length&&!expanded&&minutes>0&&order.cleaner_id&&order.scheduled_date&&order.start_time){
      const conflict=(await deps.db.query(`SELECT id FROM cleaner_order_workloads WHERE cleaner_id=$1 AND id<>$2 AND status NOT IN ('cancelled','completed')
        AND scheduled_date+start_time<$3::date+$4::time+$5::int*INTERVAL '1 minute'
        AND cleaning_end_at(scheduled_date,start_time,end_time,estimated_duration_minutes)>$3::date+$4::time LIMIT 1`,[order.cleaner_id,order.id,order.scheduled_date,order.start_time,duration])).rows;
      if(conflict.length)throw new ApiError(409,'cleaner_unavailable','Для допуслуг недостаточно времени до следующего заказа уборщицы.');
    }
    if (amount===0) {
      const free=(await deps.db.query(`UPDATE order_addons SET requires_customer_approval=FALSE,
        payment_status=CASE WHEN paid_separately THEN payment_status ELSE 'paid'::payment_status END
        WHERE order_id=$1 AND requires_customer_approval=TRUE AND payment_status IN ('draft','pending') RETURNING id`,[order.id])).rows;
      if(free.length){
        if(minutes>0&&order.start_time)await deps.db.query(`UPDATE service_orders SET estimated_duration_minutes=$2,end_time=start_time+$2::int*INTERVAL '1 minute',updated_at=NOW() WHERE id=$1`,[order.id,duration]);
        await deps.db.query(`UPDATE checklist_reports SET requirements_initialized=FALSE WHERE order_id=$1 AND NOT EXISTS(SELECT 1 FROM order_team_members tm WHERE tm.order_id=$1 AND tm.cleaner_id=checklist_reports.cleaner_id AND tm.status='completed')`,[order.id]);
        if(expanded)await offerNextCleanerAndNotify(order.id);
        return {requestId:order.id,payableAmount:0,paymentId:null,approved:true};
      }
      const active=(await deps.db.query("SELECT * FROM payments WHERE order_id=$1 AND status IN ('pending','invoice_requested') AND payload->>'kind'='addon_request_payment' ORDER BY created_at DESC LIMIT 1",[order.id])).rows[0];
      if(active)return {requestId:order.id,paymentId:active.id,payment:active,payableAmount:Number(active.amount)};
    }
    if((await deps.db.query("SELECT id FROM payments WHERE order_id=$1 AND status IN ('pending','invoice_requested') LIMIT 1",[order.id])).rows.length)throw new ApiError(409,'pending_invoice','Сначала оплатите или отмените выставленный счёт.');
    if (!Number.isFinite(amount) || amount <= 0) throw new ApiError(400, 'invalid_amount', 'Нет доп. услуг к оплате.');
    if (req.body.paymentMethod === 'online' && !bccReady()) throw new ApiError(503, 'online_payment_unavailable', 'Онлайн-оплата пока недоступна. Выберите Kaspi.kz.');
    const payment = await deps.payments.createPayment({
      customerId: order.customer_id,
      orderId: order.id,
      provider: req.body.paymentMethod === 'online' ? 'bcc' : 'kaspi',
      amount,
      useBonus: Boolean(req.body.bonusToSpend && Number(req.body.bonusToSpend) > 0),
      requestedBonus: Number(req.body.bonusToSpend ?? 0),
      maxBonusPercent: await addonBonusPercent(deps.db, order.id),
      invoicePhone: req.body.kaspiPhone ?? null,
      payload: { kind: 'addon_request_payment' },
    });
    await deps.notifications.createAdminEvent({
      event: 'new_payment', titleRu: 'Новая заявка на оплату',
      bodyRu: `Клиент оплачивает допуслуги на сумму ${payment.payableAmount} ₸.`,
      targetType: 'payment', targetId: (payment.payment as any).id,
      dedupeKey: `payment-${(payment.payment as any).id}`,
    });
    await deps.db.query(`UPDATE order_addons SET requires_customer_approval=FALSE WHERE order_id=$1 AND requires_customer_approval=TRUE AND payment_status IN ('pending','draft')`,[order.id]);
    if(Number(accepted.amount)>0||minutes>0)await deps.db.query(`UPDATE service_orders SET addon_amount=addon_amount+$3,total_amount=total_amount+$3,
      payable_amount=CASE WHEN $5::boolean THEN $6 ELSE payable_amount END,
      estimated_duration_minutes=CASE WHEN $4::int>0 THEN $2 ELSE estimated_duration_minutes END,
      end_time=CASE WHEN $4::int>0 THEN start_time+$2::int*INTERVAL '1 minute' ELSE end_time END,updated_at=NOW() WHERE id=$1`,[order.id,duration,Number(accepted.amount),minutes,Boolean(expanded),payment.payableAmount]);
    if (payment.payableAmount === 0) {
      await applyPaidPayment(payment.payment);
    } else {
      const invoiceReq = {...req, body: {...req.body, invoicePhone: req.body.kaspiPhone}};
      const provider = await initConfiguredPayment(deps.paymentGateway, payment, invoiceReq, 'Оплата допуслуг DomLY');
      if (provider) await updatePaymentProviderPayload(deps.db, (payment.payment as any).id, provider);
    }
    return { requestId: req.params.id, paymentId: (payment as any).payment.id, ...payment };
    });
    ok(res,result);
  }));

  router.post('/orders/:id/addon-requests/reject', auth(['customer', 'admin', 'superadmin']), asyncHandler(async (req, res) => {
    const order = first((await deps.db.query(
      'SELECT id FROM service_orders WHERE id=$1 AND ($2::boolean OR customer_id=$3)',
      [req.params.id, ['admin', 'superadmin'].includes(req.user!.role), req.user!.id],
    )).rows);
    if (!order) throw new ApiError(404, 'not_found', 'Заказ не найден.');
    await deps.db.query(`DELETE FROM order_addons WHERE order_id=$1 AND payment_status IN ('pending','draft') AND requires_customer_approval IS DISTINCT FROM FALSE`, [req.params.id]);
    ok(res, { requestId: req.params.id, rejected: true });
  }));

  router.get('/addon-requests', auth(), asyncHandler(async (req, res) => {
    const values: unknown[] = [];
    const filters: string[] = [];
    if (req.user!.role === 'customer') {
      values.push(req.user!.id);
      filters.push(`o.customer_id=$${values.length}`);
    } else if (req.user!.role === 'cleaner') {
      values.push(req.user!.id);
      filters.push(`o.cleaner_id=$${values.length}`);
    } else if (req.query.orderId) {
      values.push(String(req.query.orderId));
      filters.push(`o.id=$${values.length}`);
    }
    if (req.query.status) {
      values.push(String(req.query.status));
      filters.push(`oa.payment_status=$${values.length}`);
    }
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    const rows = (await deps.db.query(
      `SELECT oa.*, oa.payment_status AS status, o.id AS order_id, o.customer_id, o.cleaner_id, o.scheduled_date, o.start_time, o.end_time, o.status AS order_status,
              ca.title_ru AS addon_title_ru, ca.title_kk AS addon_title_kk,
              cu.full_name AS customer_name, cu.phone AS customer_phone,
              cl.full_name AS cleaner_name, cl.phone AS cleaner_phone
       FROM order_addons oa
       JOIN service_orders o ON o.id=oa.order_id
       JOIN catalog_addons ca ON ca.id=oa.addon_id
       JOIN app_users cu ON cu.id=o.customer_id
       LEFT JOIN app_users cl ON cl.id=o.cleaner_id
       ${where}
       ORDER BY oa.created_at DESC`,
      values,
    )).rows;
    ok(res, rows);
  }));

  const availableSlots = async (req: any) => {
    const date = String(req.query.date);
    const now = Date.now();
    if (!isBookableDate(date,now)) return [];
    const settings = await readAppSettings(deps.db);
    const slots = Array.isArray(settings.slotStartTimes) ? settings.slotStartTimes.map(String) : ['10:00', '12:00', '14:00', '16:00', '18:00'];
    const addonIds = String(req.query.addonIds ?? '').split(',').map((id) => id.trim()).filter(Boolean);
    let detailed:any[]|null=null;
    if(req.query.addonsDetailed!==undefined){
      try { detailed=JSON.parse(String(req.query.addonsDetailed)); }
      catch {throw new ApiError(400,'invalid_addons','Проверьте список доп. услуг.');}
      if(!Array.isArray(detailed)||detailed.length>100)throw new ApiError(400,'invalid_addons','Проверьте список доп. услуг.');
    }
    const requested=detailed??addonIds.map(id=>({id}));
    const catalog=requested.length?(await deps.db.query<any>('SELECT id,title_ru,title_kk,duration_minutes,paid_separately FROM catalog_addons WHERE active=TRUE')).rows:[];
    const seen=new Set<string>();
    const addons=requested.map(item=>{
      if(!item||typeof item!=='object')throw new ApiError(400,'invalid_addons','Проверьте список доп. услуг.');
      const id=String(item.id??item.addonId??item.key??'');
      const label=normalizeText(String(item.label??item.title??'').trim());
      const addon=catalog.find(a=>a.id===id||(label&&[a.title_ru,a.title_kk].some((title:any)=>title&&normalizeText(title)===label)));
      const quantity=Number(item.quantity??1);
      if(!addon||!Number.isInteger(quantity)||quantity<1||quantity>50||seen.has(addon.id))throw new ApiError(400,'invalid_addons','Проверьте выбранные доп. услуги и количество.');
      seen.add(addon.id);return {...addon,quantity};
    });
    let hasAddons = addons.length>0;
    let duration = Number(req.query.durationMinutes ?? 0) > 0
      ? Number(req.query.durationMinutes)
      : await estimateCleaningDurationMinutes(deps.db, req.query.addressId ? String(req.query.addressId) : undefined, addons);
    let editedOrder:any;
    let slotAddressId=req.query.addressId?String(req.query.addressId):null;
    let tariff:any;
    let usage:any;
    if(req.query.orderId){
      editedOrder=first<any>((await deps.db.query('SELECT * FROM service_orders WHERE id=$1 AND customer_id=$2',[String(req.query.orderId),req.user!.id])).rows);
      if(!editedOrder)throw new ApiError(404,'not_found','Заказ не найден.');
      if(!(editedOrder.manual_dispatch && editedOrder.status==='confirmed') && !['assigned','waiting_cleaner','pending_assignment','pending_payment'].includes(editedOrder.status))throw new ApiError(409,'order_not_editable','Этот заказ нельзя перенести.');
      slotAddressId=editedOrder.address_id;
      tariff=await purchaseTariff(deps.db,editedOrder.customer_package_id);
      if(editedOrder.customer_package_id){
        usage=await refreshPackageUsage(deps.db,editedOrder.customer_package_id);
        if(usage.managed)editedOrder.usage_period_id=(await deps.db.query('SELECT usage_period_id FROM service_orders WHERE id=$1',[editedOrder.id])).rows[0]?.usage_period_id;
      }
      duration=await estimateOrderDuration(deps.db,editedOrder,tariff);
      if(detailed!==null){
        const previous=(await deps.db.query<any>(`SELECT * FROM order_addons WHERE order_id=$1 AND requires_customer_approval IS DISTINCT FROM TRUE AND payment_status::text NOT IN ('cancelled','refunded','rejected')`,[editedOrder.id])).rows;
        const oldMinutes=previous.reduce((sum,row)=>sum+Number(row.duration_minutes),0);
        let nextMinutes=0;
        for(const addon of addons){
          const paid=previous.filter(row=>row.addon_id===addon.id&&row.payment_status==='paid');
          const paidQuantity=paid.reduce((sum,row)=>sum+Number(row.quantity),0);
          if(addon.quantity<paidQuantity)throw new ApiError(409,'paid_addon','Оплаченные услуги нельзя удалить без возврата.');
          nextMinutes+=paid.reduce((sum,row)=>sum+Number(row.duration_minutes),0)+(addon.paid_separately?0:Number(addon.duration_minutes)*(addon.quantity-paidQuantity));
        }
        if(previous.some(row=>row.payment_status==='paid'&&!addons.some(a=>a.id===row.addon_id)))throw new ApiError(409,'paid_addon','Оплаченные услуги нельзя удалить без возврата.');
        duration=Math.max(1,duration-oldMinutes+nextMinutes);
      }
    }else if(req.query.customerPackageId){
      const purchase=first<any>((await deps.db.query('SELECT id,address_id,purchase_config FROM customer_packages WHERE id=$1 AND customer_id=$2',[String(req.query.customerPackageId),req.user!.id])).rows);
      if(!purchase)throw new ApiError(404,'not_found','Пакет не найден.');
      slotAddressId=purchase.address_id;
      tariff=await purchaseTariff(deps.db,purchase.id);
      usage=await refreshPackageUsage(deps.db,purchase.id);
      const prepaid=await prepaidBookingAddons(deps.db,purchase);
      const prepaidIds=new Set((detailed===null?(purchase.purchase_config?.addons??[]):prepaid).map((item:any)=>item.id));
      const extra=addons.filter(item=>!prepaidIds.has(item.id));
      const prepaidMinutes=prepaid.reduce((sum,item)=>sum+(item.separate?0:Number(item.durationMinutes??0)),0);
      hasAddons=extra.length>0 || prepaid.length>0;
      duration=await estimateCleaningDurationMinutes(deps.db,purchase.address_id,extra,tariff)+prepaidMinutes;
    }
    const manualDispatch = editedOrder?.manual_dispatch || isManuallyDispatchedCleaning(tariff);
    const limit=bookingLimit(settings.bookingDaysAhead,now);
    if(!manualDispatch && limit && date>limit)return [];
    if (manualDispatch && (date < earliestSpecialCleaningDate(now) || fullSpecialCleaningDates.includes(date))) return [];
    const intervals = (manualDispatch ? specialCleaningStartTimes : slots).filter((start: string) => {
      if (!manualDispatch && (!isBookableStart(date,start,now) || !fitsBookingHours(start,duration))) return false;
      if(!usage?.managed)return true;
      const period=bookingPeriod(usage.periods,date,start);
      if(!usage.expiryPaused&&(!period || new Date(period.ends_at).getTime()<=Date.now()))return false;
      return packageBookingCapacity(usage.periods,date,start,editedOrder?.usage_period_id,usage.expiryPaused)>0;
    }).map((start: string) => ({startTime: start, endTime: addMinutes(start, duration), durationMinutes: duration}));
    if (manualDispatch) return intervals.map(slot => ({...slot, manualDispatch: true}));
    const slotArea=editedOrder?.labor_duration_minutes?Number(editedOrder.area):slotAddressId?Number((await deps.db.query('SELECT COALESCE(verified_area,area) area FROM customer_addresses WHERE id=$1',[slotAddressId])).rows[0]?.area??50):50;
    if(minimumTeamSize(slotArea,hasAddons)>1 || Number(editedOrder?.required_cleaners)>1){
      const assigned=editedOrder?(await deps.db.query<{cleaner_id:string}>("SELECT cleaner_id FROM order_team_members WHERE order_id=$1 AND cleaner_id IS NOT NULL",[editedOrder.id])).rows.map(r=>r.cleaner_id):[];
      const required=assigned.length?assigned:editedOrder?.cleaner_id?[editedOrder.cleaner_id]:[];
      const planned=await Promise.all(intervals.map(async interval=>{
        const plan=await planCleaningTeam(deps.db,{date,startTime:interval.startTime,area:slotArea,laborMinutes:duration,
          excludeOrderId:editedOrder?.id,requiredCleanerIds:required,hasAddons,
          zoneId:req.query.zoneId?String(req.query.zoneId):undefined});
        return plan?{startTime:interval.startTime,endTime:plan.endTime,durationMinutes:plan.durationMinutes,
          laborDurationMinutes:plan.laborMinutes,requiredCleaners:plan.requiredCleaners,cleanersCount:plan.requiredCleaners}:null;
      }));
      return planned.filter(Boolean);
    }
    const counts = await deps.scheduling.availableSlotCounts(date, intervals, req.query.zoneId ? String(req.query.zoneId) : undefined,{excludeOrderId:editedOrder?.id,cleanerId:editedOrder?.cleaner_id,area:slotArea});
    const available = counts.filter(slot => slot.cleanersCount > 0).map(slot => ({...slot, durationMinutes: duration}));
    return available;
  };
  router.get('/scheduling/availability-revision',auth(),asyncHandler(async(req,res)=>{
    const month=String(req.query.month??'');
    if(!/^[1-9]\d{3}-(0[1-9]|1[0-2])$/.test(month))throw new ApiError(400,'invalid_month','Неверный месяц.');
    const {rows}=await deps.db.query(`
      SELECT (SELECT string_agg(concat_ws('/',w.request_id,w.work_date,w.start_time,w.end_time),',' ORDER BY w.work_date,w.cleaner_id)
        FROM cleaner_working_days w JOIN cleaner_work_schedule_requests r ON r.id=w.request_id
        WHERE r.status='approved' AND w.work_date >= $1::date AND w.work_date < $1::date+INTERVAL '1 month') AS shifts,
        (SELECT max(updated_at)::text FROM service_orders WHERE scheduled_date >= $1::date AND scheduled_date < $1::date+INTERVAL '1 month') AS orders,
        (SELECT max(updated_at)::text FROM app_settings WHERE key IN ('bookingDaysAhead','slotStartTimes','minutesPerM2','baseCleaningMinutes')) AS settings,
        (NOW() AT TIME ZONE 'Asia/Almaty')::date::text AS today`,[month+'-01']);
    res.setHeader('Cache-Control','no-store');
    ok(res,{revision:createHash('sha256').update(JSON.stringify(rows[0])).digest('hex')});
  }));
  router.get('/scheduling/available-slots', auth(), asyncHandler(async(req,res)=>{ok(res,await availableSlots(req));}));
  router.use(adminCalendarRouter(deps.db,deps.notifications));
  router.use(adminPushCampaignRouter(deps.db));
  router.use(cleanerWorkloadRouter(deps.db));
  router.use(customerCrmRouter(deps.db));
  router.use(adminFinanceRouter(deps.db));
  router.use(adminCertificatesRouter(deps.db));
  router.use(botOrderingRouter(deps.db,{purchasePackage,createOrder,availableSlots,verifyPayment:async(payment:any)=>{
    if(payment.provider==='bcc'){
      const result=await reconcileBccPayment(deps.db,deps.paymentGateway,payment);
      if(result.testMode)throw new ApiError(409,'test_payment','Тестовый платёж не активирует пакет.');
      payment=result.payment;
    }
    if(payment.status==='paid')await applyPaidPayment(payment);
    return payment;
  }}));

  router.get('/payouts', auth(['cleaner']), asyncHandler(async (req, res) => {
    ok(res, (await deps.db.query(`SELECT * FROM payouts WHERE cleaner_id=$1 ORDER BY created_at DESC`, [req.user!.id])).rows);
  }));

  router.post('/payouts', auth(['cleaner']), asyncHandler(async (req, res) => {
    const payoutType = String(req.body.payoutType ?? 'manual').trim() || 'manual';
    const balance = first<{ balance: string }>((await deps.db.query(
      `SELECT COALESCE(SUM(total_amount),0)::text AS balance
       FROM cleaner_order_workloads
       WHERE cleaner_id=$1 AND status='completed'`,
      [req.user!.id],
    )).rows);
    const pending = first<{ amount: string }>((await deps.db.query(
      `SELECT COALESCE(SUM(amount),0)::text AS amount FROM payouts WHERE cleaner_id=$1 AND status IN ('requested','approved')`,
      [req.user!.id],
    )).rows);
    const available = Number(balance?.balance ?? 0) - Number(pending?.amount ?? 0);
    const requested = req.body.amount == null || req.body.amount === '' ? available : Number(req.body.amount);
    const amount = Math.min(requested, available);
    if (!Number.isFinite(amount) || amount <= 0) throw new ApiError(400, 'invalid_amount', `Доступно к выводу ${Math.max(available, 0)} ₸.`);
    if (amount > available) throw new ApiError(400, 'insufficient_balance', `Доступно к выводу ${available} ₸.`);
    const row = first((await deps.db.query(
      `INSERT INTO payouts (cleaner_id, amount, payout_type, kaspi_phone, status) VALUES ($1,$2,$3,$4,'requested') RETURNING *`,
      [req.user!.id, amount, payoutType, req.body.kaspiPhone ?? null],
    )).rows);
    await deps.notifications.createAdminEvent({
      event: 'payout',
      titleRu: 'Новая заявка на выплату',
      bodyRu: `Уборщица запросила выплату ${amount} ₸.`,
      targetType: 'payout',
      targetId: (row as any).id,
      dedupeKey: `payout-${(row as any).id}`,
    });
    ok(res, row, 201);
  }));

  router.post('/admin/payouts', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const cleanerId = String(req.body.cleanerId ?? '').trim();
    if (!cleanerId) throw new ApiError(400, 'cleaner_required', 'Выберите уборщицу.');
    const amount = Number(req.body.amount ?? 0);
    const payoutType = String(req.body.payoutType ?? 'weekly');
    const row = first((await deps.db.query(
      `INSERT INTO payouts (cleaner_id, amount, payout_type, kaspi_phone, status)
       VALUES ($1,$2,$3,$4,'requested') RETURNING *`,
      [cleanerId, Number.isFinite(amount) ? amount : 0, payoutType, req.body.kaspiPhone ?? null],
    )).rows);
    await deps.notifications.createAdminEvent({
      event: 'payout',
      titleRu: 'Создана заявка на выплату',
      bodyRu: 'Админ создал заявку на выплату уборщице.',
      targetType: 'payout',
      targetId: (row as any).id,
      dedupeKey: `admin-payout-${(row as any).id}`,
    });
    ok(res, row, 201);
  }));

  router.patch('/admin/payouts/:id', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const status = String(req.body.status ?? '');
    if (!['requested', 'approved', 'paid', 'rejected'].includes(status)) {
      throw new ApiError(400, 'invalid_status', 'Недопустимый статус выплаты.');
    }
    const row = first((await deps.db.query(
      `UPDATE payouts SET status=$2, updated_at=NOW() WHERE id=$1 RETURNING *`,
      [req.params.id, status],
    )).rows);
    if (!row) throw new ApiError(404, 'not_found', 'Заявка на выплату не найдена.');
    ok(res, row);
  }));

  router.get('/admin/payouts/:id/details', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const payout = first((await deps.db.query(
      `SELECT p.*, u.numeric_id AS cleaner_number, u.full_name AS cleaner_name, u.phone AS cleaner_phone,
              u.email AS cleaner_email, u.rating AS cleaner_rating, cp.city, cp.registration_status,
              cp.verification_status, cp.monthly_area_limit, cp.daily_work_limit_minutes, cp.verified_at,
              cp.home_address, cp.emergency_contact_phone, cp.emergency_contact_relation
       FROM payouts p
       JOIN app_users u ON u.id=p.cleaner_id
       LEFT JOIN cleaner_profiles cp ON cp.user_id=u.id
       WHERE p.id=$1`,
      [req.params.id],
    )).rows);
    if (!payout) throw new ApiError(404, 'not_found', 'Заявка на выплату не найдена.');
    const zones = (await deps.db.query(
      `SELECT z.city, z.name_ru, z.name_kk
       FROM cleaner_zones cz
       JOIN service_zones z ON z.id=cz.zone_id
       WHERE cz.cleaner_id=$1
       ORDER BY z.city, z.name_ru`,
      [(payout as any).cleaner_id],
    )).rows;
    const orders = (await deps.db.query(
      `SELECT o.numeric_id, o.scheduled_date, o.start_time, o.end_time, o.status, o.total_amount,
              cu.full_name AS customer_name, cu.phone AS customer_phone
       FROM service_orders o
       LEFT JOIN app_users cu ON cu.id=o.customer_id
       WHERE domly_order_has_cleaner(o.id,$1)
       ORDER BY o.scheduled_date DESC, o.start_time DESC LIMIT 100`,
      [(payout as any).cleaner_id],
    )).rows;
    const payoutHistory = (await deps.db.query(
      `SELECT * FROM payouts WHERE cleaner_id=$1 ORDER BY created_at DESC LIMIT 50`,
      [(payout as any).cleaner_id],
    )).rows;
    ok(res, { payout, zones, orders, payoutHistory });
  }));

  router.patch('/admin/orders/:id/special-status', auth(['admin','superadmin']), asyncHandler(async (req,res) => {
    const states = ['pending_assignment','confirmed','completed'];
    const status = req.body.status;
    if (!states.includes(status)) throw new ApiError(400,'invalid_status','Недопустимый статус спецзаказа.');
    const order = await deps.db.atomic(async () => {
      const current = first<any>((await deps.db.query(
        'SELECT * FROM service_orders WHERE id=$1 AND manual_dispatch FOR UPDATE',[req.params.id],
      )).rows);
      if (!current) throw new ApiError(404,'not_found','Спецзаказ не найден.');
      if (!states.includes(current.status) || Number(current.payable_amount) > 0) {
        throw new ApiError(409,'invalid_transition','Этот спецзаказ нельзя изменить.');
      }
      if (current.status === status) return current;
      const updated = first((await deps.db.query(`
        UPDATE service_orders SET status=$2,completed_at=CASE WHEN $2='completed' THEN NOW() ELSE NULL END,updated_at=NOW()
        WHERE id=$1 RETURNING *`,[current.id,status])).rows);
      await deps.db.query(`INSERT INTO order_status_history(order_id,old_status,new_status,actor_id)
        VALUES($1,$2,$3,$4)`,[current.id,current.status,status,req.user!.id]);
      return updated;
    });
    ok(res,order);
  }));

  router.post('/admin/orders/:id/assign-cleaner', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    req.body.status = 'assigned';
    await changeOrderStatus(req, res);
  }));

  router.patch('/admin/orders/:id', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const status = req.body.status ?? req.body.orderStatus;
    if (status != null) {
      if (Object.keys(req.body).some(key => !['status','orderStatus','comment','reason','cleanerId','teamSlot','override'].includes(key))) throw new ApiError(400,'mixed_update','Изменяйте статус отдельно от других полей заказа.');
      req.body.status = status;
      await changeOrderStatus(req, res);
      return;
    }
    const allowed: Record<string, string> = {
      status: 'status',
      orderStatus: 'status',
      paymentStatus: 'payment_status',
      cleanerId: 'cleaner_id',
      scheduledDate: 'scheduled_date',
      startTime: 'start_time',
      endTime: 'end_time',
      totalAmount: 'total_amount',
      payableAmount: 'payable_amount',
    };
    const updates: string[] = [];
    const values: unknown[] = [req.params.id];
    for (const [key, column] of Object.entries(allowed)) {
      if (Object.prototype.hasOwnProperty.call(req.body, key)) {
        values.push(req.body[key]);
        updates.push(`${column}=$${values.length}`);
      }
    }
    if (!updates.length) throw new ApiError(400, 'empty_update', 'Нет данных для обновления заказа.');
    values.push(new Date());
    const row = await deps.db.transaction(async tx=>{
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[bookingLock]);
      const owner=(await tx.query('SELECT cleaner_id FROM service_orders WHERE id=$1',[req.params.id])).rows[0];
      if(owner?.cleaner_id)await tx.query('SELECT id FROM app_users WHERE id=$1 FOR UPDATE',[owner.cleaner_id]);
      const current=(await tx.query('SELECT * FROM service_orders WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];
      if(current && (await tx.query('SELECT id FROM order_team_members WHERE order_id=$1 LIMIT 1',[current.id])).rows.length && ['cleanerId','scheduledDate','startTime','endTime'].some(k=>Object.prototype.hasOwnProperty.call(req.body,k)))throw new ApiError(409,'team_update_route','Используйте назначение участника команды или перенос заказа: доступность должна проверяться для всей команды.');
      if(current&&current.cleaner_id!==owner?.cleaner_id)throw new ApiError(409,'order_changed','Назначение изменилось. Обновите заказ.');
      const updated=first<any>((await tx.query(`UPDATE service_orders SET ${updates.join(', ')},updated_at=$${values.length} WHERE id=$1 RETURNING *`,values)).rows);
      if(updated?.cleaner_id&&!['cancelled','completed'].includes(updated.status)&&['scheduledDate','startTime','endTime'].some(k=>Object.prototype.hasOwnProperty.call(req.body,k))){
        await assertCleanerCapacity(tx,updated.cleaner_id,updated.scheduled_date,updated.start_time,updated.end_time,Number(updated.estimated_duration_minutes),updated.id);
        const busy=(await tx.query(`SELECT id FROM cleaner_order_workloads o WHERE o.cleaner_id=$1 AND o.id<>$2 AND o.status NOT IN ('cancelled','completed')
          AND o.scheduled_date+o.start_time<cleaning_end_at($3::date,$4::time,$5::time,$6::int)
          AND cleaning_end_at(o.scheduled_date,o.start_time,o.end_time,o.estimated_duration_minutes)>$3::date+$4::time LIMIT 1`,[updated.cleaner_id,updated.id,updated.scheduled_date,updated.start_time,updated.end_time,updated.estimated_duration_minutes])).rows[0];
        if(busy)throw new ApiError(409,'cleaner_unavailable','Это время уже занято другим заказом.');
      }
      return updated;
    });
    if (!row) throw new ApiError(404, 'not_found', 'Заказ не найден. Обновите страницу.');
    await recordAudit('order.updated', 'order', String(req.params.id), { fields: Object.keys(req.body) }, req.user?.id);
    ok(res, row);
  }));

  const checkingDirect=new Map<string,Promise<string>>();
  async function syncDirect(id:string,user:string){
    const key=user+':'+id;
    const prior=checkingDirect.get(key);
    if(prior)return prior;
    const check=async()=>{
      const p=(await deps.db.query(`SELECT p.status,o.state FROM payments p JOIN kaspi_web_operations o ON p.id=o.payment_id
        WHERE p.id=$1 AND p.customer_id=$2 AND p.provider='kaspi_direct'`,[id,user])).rows[0];
      if(!p)throw new ApiError(404,'not_found','Платёж не найден.');
      if(p.status!=='invoice_requested')return p.status;
      const ref=p.state.kaspiPosOperationId;
      if(!ref&&!p.state.kaspiPosAttemptId)return 'unknown';
      const {bankState}=await cashier.operate(id,user,true);
      if(bankState!=='paid' && !['cancelled','failed','expired','insufficient_funds'].includes(bankState))return bankState;
      return deps.db.atomic(async()=>{
        await deps.db.query('SELECT id FROM app_users WHERE id=$1 FOR UPDATE',[user]);
        const row=(await deps.db.query(`SELECT p.*,o.state FROM payments p JOIN kaspi_web_operations o ON p.id=o.payment_id
          WHERE p.id=$1 AND p.customer_id=$2 AND p.provider='kaspi_direct' AND p.amount=(o.state->>'amount')::numeric
          FOR UPDATE OF p,o`,[id,user])).rows[0];
        if(!row||row.status!=='invoice_requested'||row.paid_at||row.applied_at)return row?.status||'unknown';
        const st=row.state;
        if((ref && st.kaspiPosOperationId!==ref)||st.provider!==p.state.provider)return 'unknown';
        if(bankState==='paid' && (st.kaspiPosBankState==='paid'||st.previousLink?.kaspiPosBankState==='paid')){
          const paid=(await deps.db.query(`UPDATE payments SET status='paid',paid_at=now(),approval_source='kaspi_direct',
            approved_at=now(),updated_at=now() WHERE id=$1 RETURNING *`,[id])).rows[0];
          await applyPaidPayment(paid);
          return 'paid';
        }
        // A closed QR can still be replaced with a remote invoice.
        if(st.provider!=='kaspi_manual'||!st.kaspiPosOperationId||st.kaspiPosBankState!==bankState||
          !['cancelled','failed','expired'].includes(bankState))return bankState;
        if(!canCloseRemote(st))return 'verifying';
        const cancelled=(await deps.db.query("UPDATE payments SET status='cancelled',updated_at=now() WHERE id=$1 RETURNING *",[id])).rows[0];
        await cancelDirectInvoice(deps.db,cancelled);
        if(cancelled.payload?.kind==='gift_certificate'){
          await deps.notifications.create({
            userId:user,targetType:'payments',targetId:id,dedupeKey:'direct-gift-cancelled-'+id,
            titleRu:'Счёт за сертификат отменён',
            bodyRu:'Счёт Kaspi №'+cancelled.numeric_id+' на '+Number(cancelled.amount)+' ₸ отменён. Сертификат не выпущен. Оформить новый можно в разделе «Сертификаты».',
            titleKk:'Сертификат шоты жойылды',
            bodyKk:Number(cancelled.amount)+' ₸ сомасына №'+cancelled.numeric_id+' Kaspi шоты жойылды. Сертификат берілген жоқ. Жаңасын «Сертификаттар» бөлімінде рәсімдей аласыз.'
          });
        }
        return 'cancelled';
      });
    };
    const running=check().finally(()=>checkingDirect.delete(key));
    checkingDirect.set(key,running);
    return running;
  }
  router.post('/kaspi-web/:id/status',auth(['customer']),asyncHandler(async(req,res)=>{
    res.set('Cache-Control','no-store');
    ok(res,{status:await syncDirect(String(req.params.id),req.user!.id)});
  }));
  async function recoverDirect(){
    const rows=(await deps.db.query(`SELECT p.id,p.customer_id FROM payments p JOIN kaspi_web_operations o ON p.id=o.payment_id
      WHERE p.provider='kaspi_direct' AND p.status='invoice_requested' AND p.paid_at IS NULL
      AND (o.state ? 'kaspiPosOperationId' OR (o.state->>'provider'='kaspi_manual' AND o.state ? 'kaspiPosAttemptId' AND o.updated_at<now()-interval '15 seconds'))
      AND NOT (o.state->>'provider'='kaspi_qr' AND coalesce(o.state->>'kaspiPosBankState','') IN ('cancelled','expired','insufficient_funds'))
      ORDER BY o.updated_at LIMIT 10`)).rows;
    for(const p of rows){
      try{await syncDirect(p.id,p.customer_id);}
      catch{console.warn('kaspi_direct_status_unavailable');}
    }
  }
  const directCheck=async(payment:any)=>{
    if(payment?.provider!=='kaspi_direct'||payment.status==='paid')return;
    const result=await cashier.operate(payment.id,payment.customer_id,true);
    if(result.bankState!=='paid')throw new ApiError(409,'kaspi_unconfirmed','Kaspi ещё не подтвердил оплату.');
  };
  const lockReviewOrder = async (id: string) => {
    const owner=first<any>((await deps.db.query('SELECT customer_id,order_id FROM payments WHERE id=$1',[id])).rows);
    if(!owner)throw new ApiError(404,'not_found','Платёж не найден.');
    if(owner.customer_id)await deps.db.query('SELECT id FROM app_users WHERE id=$1 FOR UPDATE',[owner.customer_id]);
    if((await deps.db.query("SELECT 1 FROM payments WHERE payload->>'retryOfPaymentId'=$1 LIMIT 1",[id])).rows.length){
      throw new ApiError(409,'payment_replaced','Уже выставлен новый счёт.');
    }
    if(owner.order_id){
      const order=first<any>((await deps.db.query('SELECT status FROM service_orders WHERE id=$1 FOR UPDATE',[owner.order_id])).rows);
      if(!order || order.status==='cancelled')throw new ApiError(409,'order_cancelled','Заказ отменён.');
    }
  };
  router.post('/payments/:id/confirm', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const id=String(req.params.id);
    const manual=req.body?.manualApproval===true;
    if(!manual)await directCheck((await deps.db.query('SELECT * FROM payments WHERE id=$1',[id])).rows[0]);
    const result=await deps.db.atomic(async()=>{
      await lockReviewOrder(id);
      const current=first<any>((await deps.db.query('SELECT * FROM payments WHERE id=$1 FOR UPDATE',[id])).rows);
      if(!current || ['cancelled','refunded'].includes(current.status) ||
          (current.provider==='kaspi_direct' && current.status!=='paid' && (manual && !['pending','invoice_requested','rejected'].includes(current.status)))){
        throw new ApiError(409,'payment_already_processed','Платёж уже обработан. Обновите список платежей.');
      }
      if(current.status==='paid')return applyPaidPayment(current);
      const payment=await deps.payments.markPaid(id,req.user!.id);
      if (!payment) throw new ApiError(404, 'not_found', 'Платёж не найден.');
      await recordAudit('payment.confirmed','payment',id,{source:'admin',manual,amount:current.amount,provider:current.provider},req.user?.id);
      return applyPaidPayment(payment);
    });
    ok(res,result);
  }));

  router.post('/payments/:id/reject', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const payment = await deps.db.atomic(async()=>{
      await lockReviewOrder(String(req.params.id));
      const existing=first<any>((await deps.db.query('SELECT * FROM payments WHERE id=$1 FOR UPDATE',[req.params.id])).rows);
      if(!existing)throw new ApiError(404,'not_found','Платёж не найден.');
      if(existing.status==='cancelled' && existing.payload?.adminCancellation)return existing;
      if(existing.paid_at || !['draft','pending','invoice_requested','rejected'].includes(existing.status)){
        throw new ApiError(409,'payment_already_processed','Платёж уже обработан. Обновите список платежей.');
      }
      const updated=first<any>((await deps.db.query(
        `UPDATE payments SET status='cancelled',payload=payload || $2::jsonb,updated_at=NOW() WHERE id=$1 RETURNING *`,
        [req.params.id,{note:req.body.note??null}],
      )).rows);
      await applyAdminPaymentCancellation(deps.db,updated,req.user!.id);
      await recordAudit('payment.rejected','payment',String(req.params.id),{note:req.body.note??null},req.user?.id);
      return first((await deps.db.query('SELECT * FROM payments WHERE id=$1',[req.params.id])).rows);
    });
    ok(res, payment);
  }));

  router.post('/payments/:id/resume-purchase', auth(['customer']), asyncHandler(async(req,res)=>{ok(res,await resumeHomePurchase(deps.db,req.user!.id,String(req.params.id)));}));
  router.post('/payments/:id/cancel-purchase', auth(['customer']), asyncHandler(async(req,res)=>{ok(res,await cancelHomePurchase(deps.db,deps.bonuses,req.user!.id,String(req.params.id)));}));

  router.get('/admin/reports/conversions', auth(['superadmin']), asyncHandler(async (_req,res)=>{
    res.set('Cache-Control','no-store');
    ok(res,{timezone:'Asia/Almaty',currency:'KZT',days:await serverConversions(deps.db)});
  }));
  router.get('/admin/reports/installs',auth(['superadmin']),asyncHandler(async(_req,res)=>{
    res.set('Cache-Control','no-store');
    ok(res,{days:90,campaigns:await installReport(deps.db)});
  }));
  router.get('/admin/users/:id/conversions',auth(['superadmin']),asyncHandler(async(req,res)=>{
    res.set('Cache-Control','no-store');
    ok(res,{history:await conversionHistory(deps.db,String(req.params.id))});
  }));
  const openCounts=new Map<string,number>();
  let openWindow=Date.now();
  router.post('/measurement/open',asyncHandler(async(req,res)=>{
    if(Date.now()-openWindow>60000){openCounts.clear();openWindow=Date.now();}
    const key=req.ip||'unknown';
    const count=openCounts.get(key)||0;
    if(count>=120 || openCounts.size>=10000){res.sendStatus(429);return;}
    openCounts.set(key,count+1);
    await mobileOpen(deps.db,req.body);
    ok(res,{});
  }));
  router.post('/measurement/link',auth(['customer']),asyncHandler(async(req,res)=>{
    await mobileOpen(deps.db,req.body,req.user!.id);
    ok(res,{});
  }));
  router.get('/measurement/config', asyncHandler(async (_req,res)=>{
    ok(res,{enabled:metaEnabled});
  }));
  router.post('/measurement/payment', auth(['customer']), asyncHandler(async (req,res)=>{
    await attachPurchase(deps.db,req.user!.id,req.body);
    ok(res,{});
  }));
  router.post('/measurement/disable', auth(['customer']), asyncHandler(async (req,res)=>{
    await deps.db.query(`UPDATE mobile_first_opens SET next_try=NULL,extinfo=NULL,result='revoked'
      WHERE customer_id=$1 AND next_try IS NOT NULL`,[req.user!.id]);
    await deps.db.query(`UPDATE meta_purchase_outbox o SET next_try=NULL,extinfo=NULL,result='revoked'
      FROM payments p WHERE p.id=o.payment_id AND p.customer_id=$1 AND o.next_try IS NOT NULL`,[req.user!.id]);
    ok(res,{});
  }));

  router.get('/gifts/config', asyncHandler(async (_req, res) => {
    res.set('Cache-Control', 'no-store');
    ok(res, { ...await giftConfig(deps.db), companyPolicy:await companyPolicy(deps.db), online: bccReady() });
  }));

  router.get('/gifts/my', auth(['customer']), asyncHandler(async (req, res) => {
    const user = await giftAccount(deps.db, req.user!.id);
    if (!user) { ok(res, { sent: [], received: [], balance: 0 }); return; }
    const sent = (await deps.db.query(`SELECT g.id,g.amount,g.issued_at,p.status,p.provider,(SELECT w.state->>'provider' FROM kaspi_web_operations w WHERE w.payment_id=p.id) AS direct_mode,g.payment_id,g.recipient_phone,g.sent_at,
      g.issued_at IS NOT NULL AND EXISTS (SELECT 1 FROM app_users u WHERE u.phone=g.recipient_phone AND u.role='customer'
        AND u.is_phone_verified AND u.deleted_at IS NULL AND NOT u.store_review_only) AS registered
      FROM gift_certificates g JOIN payments p ON p.id=g.payment_id WHERE g.purchaser_id=$1 ORDER BY g.created_at DESC`, [user.id])).rows;
    const received = (await deps.db.query(`SELECT id,amount,issued_at,redeemed_at,company FROM (
      SELECT g.id,g.amount,g.issued_at,g.redeemed_at,g.created_at,false AS company FROM gift_certificates g JOIN payments p ON p.id=g.payment_id
      WHERE g.recipient_phone=$1 AND g.issued_at IS NOT NULL AND p.status='paid'
        AND (g.sent_at IS NOT NULL OR g.share_enabled) AND (g.recipient_id IS NULL OR g.recipient_id=$2)
      UNION ALL
      SELECT a.id,a.amount,a.created_at AS issued_at,a.redeemed_at,a.created_at,true AS company
      FROM gift_certificate_campaign_awards a WHERE a.user_id=$2
    ) gifts ORDER BY created_at DESC,id`, [user.phone,user.id])).rows;
    ok(res, {sent, received, companyPolicy:await companyPolicy(deps.db), balance: Number(user.gift_balance)});
  }));

  router.post('/gifts/checkout-balance', auth(['customer']), asyncHandler(async(req,res) => {
    const userId=req.user!.id;
    const balance=await deps.db.atomic(async()=>{
      await deps.db.query('SELECT id FROM app_users WHERE id=$1 FOR UPDATE',[userId]);
      await activateGiftsForEligibleArea(deps.db,userId);
      const account=await giftAccount(deps.db,userId);
      const total=Number(account?.gift_balance ?? 0);
      const policy=await companyPolicy(deps.db);
      let allowed=req.body?.personalOnly!==true;
      if(req.body?.extras===true) allowed=policy.extras;
      else if(req.body?.packageId){
        const pkg=(await deps.db.query('SELECT name_ru,features,months,cleaning_count FROM catalog_packages WHERE id::text=$1',[req.body.packageId])).rows[0];
        allowed=!!pkg && policy[giftCategory(pkg)];
      }
      const personal=await personalGiftBalance(deps.db,userId,total);
      // Activation above consumes every eligible gift. Remaining issued gifts
      // need area confirmation and must not reduce the payable amount yet.
      const pending=account ? (await deps.db.query(`
        SELECT COALESCE(SUM(amount),0) AS amount,COUNT(*) AS count FROM (
          SELECT amount FROM gift_certificate_campaign_awards
          WHERE user_id=$1 AND redeemed_at IS NULL AND $3::boolean
          UNION ALL
          SELECT g.amount FROM gift_certificates g JOIN payments p ON p.id=g.payment_id
          WHERE g.recipient_phone=$2 AND g.issued_at IS NOT NULL AND g.redeemed_at IS NULL
            AND (g.recipient_id IS NULL OR g.recipient_id=$1)
            AND p.status='paid' AND (g.sent_at IS NOT NULL OR g.share_enabled)
        ) awaiting_area`,[userId,account.phone,allowed])).rows[0] : null;
      return {pendingAreaAmount:Number(pending?.amount ?? 0),pendingAreaCount:Number(pending?.count ?? 0),
        balance:allowed?total:personal,companyPolicy:policy,companyAllowed:allowed,hasCompany:total>personal};
    });
    ok(res,balance);
  }));

  router.post('/gifts', auth(['customer']), idempotent(deps.db, 'gift-purchase', {recoverPending:true}), asyncHandler(async(req,res) => {
    const result = await idempotentTransaction(deps.db,req,async () => {
      const config = await giftConfig(deps.db);
      if (!config.enabled || !await giftAccount(deps.db,req.user!.id)) {
        throw new ApiError(403,'gifts_disabled','Покупка сертификатов сейчас недоступна.');
      }
      const { amount, phone } = giftInput(req.body, config);
      const payment = (await deps.db.query(`INSERT INTO payments(customer_id,provider,status,amount,payload)
        VALUES($1,'kaspi','pending',$2,'{"kind":"gift_certificate"}') RETURNING id`, [req.user!.id, amount])).rows[0];
      const gift = (await deps.db.query(`INSERT INTO gift_certificates(payment_id,purchaser_id,recipient_phone,amount)
        VALUES($1,$2,$3,$4) RETURNING id`, [payment.id,req.user!.id,phone,amount])).rows[0];
      return {id:gift.id,payment_id:payment.id};
    },200);
    ok(res,result);
  }));

  router.post('/gifts/:id/send', auth(['customer']), asyncHandler(async(req,res) => {
    if (!await giftAccount(deps.db,req.user!.id)) throw new ApiError(403,'forbidden','Нет доступа к сертификату.');
    ok(res,await sendGift(deps.db,deps.notifications,req.user!.id,String(req.params.id)));
  }));

  router.post('/gifts/:id/redeem', auth(['customer']), asyncHandler(async(req,res) => {
    ok(res,await redeemGift(deps.db,req.user!.id,String(req.params.id)));
  }));

  router.post('/gifts/:id/refresh-payment', auth(['customer']), asyncHandler(async(req,res) => {
    const payment = (await deps.db.query(`SELECT p.* FROM gift_certificates g JOIN payments p ON p.id=g.payment_id
      WHERE g.id=$1 AND g.purchaser_id=$2`, [req.params.id,req.user!.id])).rows[0];
    if (!payment) throw new ApiError(404,'gift_not_found','Сертификат не найден.');
    if (payment.status==='paid') await applyPaidPayment(payment);
    else if (payment.provider==='bcc' && payment.external_id && payment.status==='pending') {
      const result = await reconcileBccPayment(deps.db,deps.paymentGateway,payment);
      if (!result.testMode && result.payment.status==='paid') await applyPaidPayment(result.payment);
    }
    ok(res,{ refreshed:true });
  }));

  router.get('/gifts/:id/pdf', auth(['customer']), asyncHandler(async(req,res) => {
    const user = await giftAccount(deps.db,req.user!.id);
    const gift = user && (await deps.db.query(`SELECT g.amount,g.recipient_phone FROM gift_certificates g JOIN payments p ON p.id=g.payment_id
      WHERE g.id=$1 AND g.issued_at IS NOT NULL AND p.status='paid'
      AND (g.purchaser_id=$2 OR (g.recipient_phone=$3 AND (g.sent_at IS NOT NULL OR g.share_enabled) AND (g.recipient_id IS NULL OR g.recipient_id=$2)))`,
      [req.params.id,user.id,user.phone])).rows[0];
    const campaignGift = !gift && user && (await deps.db.query(`SELECT a.amount,u.phone AS recipient_phone
      FROM gift_certificate_campaign_awards a JOIN app_users u ON u.id=a.user_id
      WHERE a.id=$1 AND a.user_id=$2`, [req.params.id,user.id])).rows[0];
    const certificate = gift ?? campaignGift;
    if (!certificate) throw new ApiError(404,'gift_not_found','Сертификат не найден.');
    res.set({'Content-Type':'application/pdf','Content-Disposition':'attachment; filename="DomLY-certificate.pdf"','Cache-Control':'private, no-store'});
    res.send(Buffer.from(await renderGiftCertificate(certificate.amount,certificate.recipient_phone)));
  }));

  router.get('/gifts/open/:id', asyncHandler(async(req,res) => {
    const id=String(req.params.id);
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new ApiError(404,'gift_not_found','Сертификат не найден.');
    res.set({'Cache-Control':'no-store','Content-Type':'text/html; charset=utf-8'});
    res.send(`<!doctype html><html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
      <title>Подарок DomLY</title><style>body{font:17px system-ui;background:#eff7f1;color:#183b31;max-width:32rem;margin:12vh auto;padding:24px}a{display:block;margin:14px 0;color:#205740}</style>
      <h1>Вам подарили сертификат DomLY</h1><p>DomLY — сервис уборки дома. Сертификатом можно оплатить уборку и дополнительные услуги.</p>
      <p>Откройте DomLY и войдите или зарегистрируйтесь по номеру, который указал отправитель. Вы увидите сумму подарка и сможете его активировать.</p>
      <a href="https://domly.kz/customer/#/client/gifts?gift=${id}">Открыть в браузере</a>
      <a href="domly://customer/#/client/gifts?gift=${id}">Открыть в приложении</a><a href="https://apps.apple.com/kz/app/domly-kz/id6789061543">App Store</a>
      <a href="https://play.google.com/store/apps/details?id=com.domly.customer">Google Play</a></html>`);
  }));

  router.post('/payments/:id/kaspi-invoice', auth(['customer', 'admin', 'superadmin']), asyncHandler(async (req, res) => {
    const payment = first((await deps.db.query(
      `SELECT * FROM payments WHERE id=$1 AND (customer_id=$2 OR $3::boolean)
       AND NOT EXISTS (SELECT 1 FROM app_users u WHERE u.id=payments.customer_id AND u.store_review_only)`,
      [req.params.id, req.user!.id, ['admin','superadmin'].includes(req.user!.role)],
    )).rows);
    if (!payment) throw new ApiError(404, 'not_found', 'Платёж не найден.');
    if ((payment as any).status === 'paid') {
      ok(res, { payment, alreadyPaid: true });
      return;
    }
    const phone = String(req.body.invoicePhone ?? req.body.kaspiPhone ?? '').trim();
    if(req.body.kaspiWebMode && req.user!.role==='customer'){
      const direct=await cashier.prepare(String(req.params.id),req.user!.id,req.body.kaspiWebMode,phone);
      ok(res,{...direct,payment:{...payment,provider:'kaspi_direct',status:'invoice_requested'}});
      return;
    }
    if (!phone) throw new ApiError(400, 'phone_required', 'Укажите номер KASPI.KZ.');
    const updated = first((await deps.db.query(
      `UPDATE payments
       SET provider='kaspi', invoice_phone=$2, status='invoice_requested', invoice_requested_at=COALESCE(invoice_requested_at,NOW()), updated_at=NOW()
       WHERE id=$1 AND status IN ('pending','invoice_requested')
       AND provider<>'kaspi_direct' AND (payload->>'kind' IS DISTINCT FROM 'gift_certificate' OR provider<>'bcc')
       AND ($3=FALSE OR status='pending' OR regexp_replace(invoice_phone,'[^0-9]','','g')=regexp_replace($2,'[^0-9]','','g'))
       RETURNING *`,
      [req.params.id, phone, env.moonAiEnabled],
    )).rows);
    if (!updated) throw new ApiError(400, 'invalid_payment_status', 'По этому платежу нельзя выставить счёт.');
    const provider = await initConfiguredPayment(deps.paymentGateway, { payment: updated, payableAmount: Number((updated as any).amount) }, req, 'Оплата DomLY');
    if (provider) await updatePaymentProviderPayload(deps.db, String(req.params.id), provider);
    await deps.notifications.createAdminEvent({
      event: 'new_payment',
      titleRu: 'Заявка KASPI.KZ',
      bodyRu: `Клиент запросил счёт KASPI.KZ на сумму ${(updated as any).amount} ₸.`,
      targetType: 'payment',
      targetId: String(req.params.id),
      dedupeKey: `kaspi-invoice-${req.params.id}`,
    });
    if (['admin','superadmin'].includes(req.user!.role)) await recordAudit('payment.invoice_requested', 'payment', String(req.params.id), {source: 'admin'}, req.user!.id);
    ok(res, { payment: updated, kaspiPhone: phone, provider });
  }));

  router.post('/payments/:id/bcc-session', auth(['customer']), asyncHandler(async (req, res) => {
    if (!bccReady()) throw new ApiError(503, 'online_payment_unavailable', 'Онлайн-оплата пока недоступна. Выберите Kaspi.kz.');
    const data = await deps.db.atomic(async () => {
      const payment = first((await deps.db.query(
        `SELECT * FROM payments WHERE id=$1 AND customer_id=$2
         AND NOT EXISTS (SELECT 1 FROM app_users u WHERE u.id=payments.customer_id AND u.store_review_only)`,
        [req.params.id, req.user!.id],
      )).rows);
      if (!payment) throw new ApiError(404, 'not_found', 'Платёж не найден.');
      if ((payment as any).status === 'paid') {
        return { payment, alreadyPaid: true };
      }
      const updated = first((await deps.db.query(
        `UPDATE payments SET provider='bcc',
           payload=CASE WHEN payload->>'kind'='addon_edit_checkout' THEN payload||jsonb_build_object('addonCheckoutSelected',true) ELSE payload END,
           updated_at=NOW()
         WHERE id=$1 AND status IN ('pending','invoice_requested')
           AND provider<>'kaspi_direct' AND (provider<>'kaspi' OR status<>'invoice_requested')
         RETURNING *`,
        [req.params.id],
      )).rows);
      if (!updated) throw new ApiError(400, 'invalid_payment_status', 'По этому платежу нельзя открыть онлайн-оплату.');
      const provider = await initConfiguredPayment(deps.paymentGateway, { payment: updated, payableAmount: Number((updated as any).amount) }, req, 'Оплата DomLY');
      if (provider) await updatePaymentProviderPayload(deps.db, String(req.params.id), provider);
      return { payment: updated, ...provider };
    });
    ok(res, data);
  }));

  router.post('/payments/:id/status-check', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const payment = first((await deps.db.query(`SELECT * FROM payments WHERE id=$1`, [req.params.id])).rows);
    if (!payment) throw new ApiError(404, 'not_found', 'Платёж не найден.');
    if ((payment as any).provider==='kaspi_direct'){
      await directCheck(payment);
      const paid=await deps.payments.markPaid(String(req.params.id),req.user!.id);
      ok(res,{payment:await applyPaidPayment(paid)});
      return;
    }
    if ((payment as any).provider==='bcc') {
      const result=await reconcileBccPayment(deps.db,deps.paymentGateway,payment);
      if (!result.testMode && result.payment.status==='paid') await applyPaidPayment(result.payment);
      ok(res,result);
      return;
    }
    const provider = (payment as any).provider === 'bcc'
      ? await deps.paymentGateway.createBccStatusCheck({
        paymentId: String(req.params.id),
        originalTrType: req.body.originalTrType ?? '1',
        language: req.body.language ?? 'ru',
      })
      : { providerPayload: { provider: (payment as any).provider, paymentId: req.params.id }, providerResponse: null, paymentUrl: null };
    await updatePaymentProviderPayload(deps.db, String(req.params.id), { statusCheck: provider });
    await recordPaymentEvent(deps.db, {
      paymentId: String(req.params.id),
      provider: (payment as any).provider,
      eventType: 'status_check',
      payload: provider,
    });
    ok(res, { payment, statusCheck: provider });
  }));

  router.post('/payments/:id/refund', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const payment = first<{
      id: string;
      customer_id: string;
      order_id: string | null;
      provider: string;
      status: string;
      amount: string;
      bonus_amount: string;
      external_id: string | null;
      payload: any;
    }>((await deps.db.query(`SELECT * FROM payments WHERE id=$1`, [req.params.id])).rows);
    if (!payment) throw new ApiError(404, 'not_found', 'Платёж не найден.');
    if (payment.payload?.kind === 'gift_certificate') {
      throw new ApiError(409,'gift_refund_unavailable','Возврат подарочного сертификата требует проверки остатка подарка.');
    }
    if (!['paid', 'pending', 'invoice_requested'].includes(payment.status)) {
      throw new ApiError(400, 'invalid_payment_status', 'Этот платёж нельзя вернуть в текущем статусе.');
    }
    const amount = Math.min(Number(req.body.amount ?? payment.amount), Number(payment.amount));
    if (!Number.isFinite(amount) || amount<=0) throw new ApiError(400,'invalid_amount','Укажите корректную сумму возврата.');
    if (payment.provider==='bcc' && (payment.status!=='paid' || !payment.payload?.bccBankResult?.RRN || !payment.payload?.bccBankResult?.INT_REF))
      throw new ApiError(409,'bcc_refund_reference_missing','Банк ещё не подтвердил платёж или не передал реквизиты возврата.');
    const provider = payment.provider === 'bcc' && amount > 0
      ? await deps.paymentGateway.createBccRefund({
        paymentId: payment.id,
        amount,
        referenceId: payment.payload?.bccBankResult?.RRN,
        intRef: payment.payload?.bccBankResult?.INT_REF,
        externalOrderId: payment.payload?.providerPayload?.ORDER,
        merchRnId: payment.payload?.providerPayload?.MERCH_RN_ID,
        originalAmount: Number(payment.amount),
        language: req.body.language ?? 'ru',
      })
      : { providerPayload: { provider: payment.provider, paymentId: payment.id, amount }, providerResponse: null, paymentUrl: null };
    if (payment.provider==='bcc') {
      const result=await postBccFields(provider.providerPayload);
      if (bccResultStatus(result)!=='paid') throw new ApiError(502,'bcc_refund_failed','Банк не подтвердил возврат. Платёж сохранён без изменений.');
      (provider as any).providerResponse=result;
    }
    if (Number(payment.bonus_amount) > 0) {
      await deps.bonuses.refund(payment.customer_id, Number(payment.bonus_amount), 'Возврат по платежу', payment.order_id ?? undefined, payment.id);
    }
    const updated = first((await deps.db.query(
      `UPDATE payments SET status='refunded', payload=payload || $2::jsonb, updated_at=NOW() WHERE id=$1 RETURNING *`,
      [payment.id, { refund: provider, refundAmount: amount, refundReason: req.body.reason ?? null, refundedBy: req.user?.id }],
    )).rows);
    await recordPaymentEvent(deps.db, {
      paymentId: payment.id,
      provider: payment.provider,
      eventType: 'refund_requested',
      status: 'refunded',
      externalId: payment.external_id,
      payload: provider,
    });
    await recordAudit('payment.refund_requested', 'payment', payment.id, { amount, provider, reason: req.body.reason ?? null }, req.user?.id);
    ok(res, { payment: updated, refund: provider });
  }));

  router.post('/payments/bcc/connection-check', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    ok(res, await deps.paymentGateway.createBccConnectionCheck({ language: req.body.language ?? 'ru' }));
  }));

  router.post('/payments/kaspi/webhook', asyncHandler(async (req, res) => {
    if(env.moonAiEnabled) throw new ApiError(409,'use_signed_callback','Используйте защищённый callback MooonAI для оплаты Kaspi.');
    const provided=String(req.header('X-Kaspi-Token')??req.header('Authorization')?.replace(/^Bearer /i,'')??'');
    if(!env.kaspiWebhookToken||!provided||hashToken(provided)!==hashToken(env.kaspiWebhookToken))throw new ApiError(401,'unauthorized','Недействительная подпись платёжного уведомления.');
    const status = normalizeKaspiPaymentStatus(req.body);
    const paymentId = req.body.paymentId ?? req.body.orderId ?? req.body.id;
    const payment = first((await deps.db.query(
      `UPDATE payments
       SET status=CASE WHEN status IN ('paid','cancelled','refunded') THEN status ELSE $2 END,
           approval_source=CASE WHEN status NOT IN ('paid','cancelled','refunded') AND $2='paid' THEN 'kaspi' ELSE approval_source END,
           approved_at=CASE WHEN status NOT IN ('paid','cancelled','refunded') AND $2='paid' THEN NOW() ELSE approved_at END,
           external_id=COALESCE($3, external_id),
           payload=payload || $4::jsonb,
           updated_at=NOW()
       WHERE id::text=$1 OR external_id=$1 RETURNING *`,
      [paymentId, status, req.body.externalId ?? req.body.providerPaymentId ?? null, req.body],
    )).rows);
    await recordPaymentEvent(deps.db, {
      paymentId: payment?.id ?? null,
      provider: 'kaspi',
      eventType: 'webhook',
      status,
      externalId: req.body.externalId ?? req.body.providerPaymentId ?? null,
      idempotencyKey: req.body.eventId ?? req.body.id ?? req.body.paymentId ?? null,
      payload: req.body,
    });
    await recordAudit('payment.webhook.kaspi', 'payment', payment?.id ?? paymentId ?? null, { status, payload: req.body });
    if (payment?.status === 'paid') await applyPaidPayment(payment);
    ok(res, { accepted: true, payment });
  }));

  router.post('/payments/moon-ai/kaspi-status', asyncHandler(async (req, res) => {
    verifyMoonToken(req.headers);
    let status: ReturnType<typeof normalizeMoonAiKaspiStatus>;
    try {
      status = normalizeMoonAiKaspiStatus(req.body);
    } catch (error) {
      const value=req.body?.status;
      const knownFields=['status','paymentStatus','data','payload','phone','amount','dateTime','paymentId'];
      await recordAudit('payment.webhook.moon_ai_invalid_status','payment',null,{
        fields:knownFields.filter(field=>Object.hasOwn(req.body??{},field)),
        statusType:value===null?'null':Array.isArray(value)?'array':typeof value,
        statusLength:typeof value==='string'?value.length:undefined,
      });
      throw error;
    }
    const result = await matchMoonPaymentStatus(deps.db, {
      phone: String(req.body.phone ?? ''), amount: Number(req.body.amount), status,
      dateTime: String(req.body.dateTime ?? ''),
      paymentId: req.body.paymentId ?? undefined,
    });
    await recordAudit('payment.webhook.moon_ai_kaspi', 'payment', result.payment?.id ?? null, {
      actorKind:'bot',actorName:'MooonAI',customerId:result.payment?.customer_id,
      status, resolution: result.resolution, reviewReason: result.reviewReason, duplicate: result.duplicate,
    });
    const deferReview=status==='invoice_sent' && result.reviewReason==='outside_invoice_window';
    if (!deferReview && result.resolution !== 'matched' && result.reviewReason!=='superseded_kaspi_status') {
      const issues: Record<string,string> = {
        amount_mismatch: 'Сумма из MooonAI отличается от суммы счёта.',
        phone_mismatch: 'Номер из MooonAI отличается от номера, указанного в счёте.',
        provider_conflict: 'MooonAI сообщил о событии Kaspi для платежа, оформленного другим способом.',
        outside_invoice_window: 'Время события не совпадает с периодом выставления счёта.',
        ambiguous: 'Номер, сумма и время подходят нескольким счетам.',
      };
      const amount=Number(req.body.amount);
      const details=issues[result.reviewReason??result.resolution]??'Счёт с такими реквизитами отсутствует в DomLY.';
      await deps.notifications.createAdminEvent({
        event: 'new_payment', titleRu: 'Kaspi: требуется сверка платежа',
        bodyRu: `${details} Сумма события: ${amount} ₸. Автоматическое подтверждение не выполнено.`,
        targetType: 'payment', targetId: result.candidateIds[0] ?? null,
        dedupeKey: `moon-match:${result.callbackId}`,
      });
    }
    const actualStatus = status === 'invoice_sent' ? 'invoice_requested' : status;
    if (result.payment?.customer_id && result.payment.status === actualStatus && status !== 'paid' &&
        !(status === 'cancelled' && result.payment.payload?.kaspiCancellation?.source === 'expiry')) {
      const labels = {
        invoice_sent: ['Счёт Kaspi выставлен', 'Счёт выставлен на указанный номер. Оплатите его в приложении Kaspi.'],
        rejected: ['Счёт Kaspi: отказ или ошибка', 'Не удалось провести счёт. Проверьте платёж в истории или обратитесь в поддержку.'],
        cancelled: ['Счёт Kaspi отменён', 'Счёт отменён или истёк. Оплата не подтверждена.'],
      } as const;
      await deps.notifications.create({
        userId: result.payment.customer_id, titleRu: labels[status][0], bodyRu: labels[status][1],
        targetType: 'payments', targetId: result.payment.id, dedupeKey: `moon-status:${result.callbackId}`,
      });
    }
    if(status==='cancelled'&&result.payment?.status==='cancelled'){
      await deps.notifications.createAdminEvent({event:'new_payment',titleRu:'Отменён счёт Kaspi',
        bodyRu:`Счёт на ${result.payment.amount} ₸ отменён. Подробности в разделе «Отменённые счета и заказы».`,
        targetType:'payment',targetId:result.payment.id,dedupeKey:`kaspi-cancelled:${result.payment.id}`});
      const effects=(await deps.db.query("SELECT payload->'kaspiCancellation' effects FROM payments WHERE id=$1",[result.payment.id])).rows[0]?.effects;
      for(const id of effects?.readyOrderIds??[])await offerNextCleanerAndNotify(id);
      for(const id of effects?.cancelledOrderIds??[]){
        const cleaner=(await deps.db.query('SELECT cleaner_id FROM service_orders WHERE id=$1',[id])).rows[0]?.cleaner_id;
        if(cleaner)await deps.notifications.create({userId:cleaner,titleRu:'Заказ отменён',bodyRu:'Счёт Kaspi отменён, уборка снята с расписания.',targetType:'order',targetId:id,dedupeKey:`kaspi-order-cancelled:${id}`});
      }
    }
    if (result.payment?.status === 'paid') await applyPaidPayment(result.payment);
    ok(res, {accepted: true, resolution: result.resolution, duplicate: result.duplicate, status});
  }));

  const checkBccAndNotify = async (payment:any) => {
    const result=await reconcileBccPayment(deps.db,deps.paymentGateway,payment);
    if (!result.testMode && result.payment.status==='paid') await applyPaidPayment(result.payment);
    if (result.changed && result.bankStatus!=='pending') await deps.notifications.create({
      userId:payment.customer_id,
      titleRu:result.testMode ? 'Результат тестовой оплаты BCC' : result.bankStatus==='paid' ? 'Оплата подтверждена' : 'Онлайн-оплата не завершена',
      bodyRu:result.testMode ? `Тест BCC: ${result.bankStatus==='paid' ? 'успешно' : 'отказ или отмена'}. Покупка не оплачена настоящими деньгами.`
        : result.bankStatus==='paid' ? 'Банк подтвердил платёж.' : 'Попробуйте оплатить снова или выберите Kaspi.',
      targetType:'payments',targetId:payment.id,dedupeKey:`bcc:${payment.id}:${result.testMode}:${result.bankStatus}`,
    });
    return result;
  };
  router.post('/payments/bcc/webhook', asyncHandler(async (req,res)=>{
    guestWriteLimit(req);
    if (!bccReady()) throw new ApiError(503,'bcc_not_configured','BCC не настроен.');
    const credentials=Buffer.from(`${env.bccNotifyUser}:${env.bccNotifyPassword}`).toString('base64');
    if ((!env.bccNotifyUser || !env.bccNotifyPassword) && !bccConfig().test)
      throw new ApiError(503,'bcc_callback_not_configured','Не настроена авторизация уведомлений BCC.');
    if (env.bccNotifyUser && env.bccNotifyPassword && hashToken(String(req.headers.authorization ?? '').replace(/^Basic /i,''))!==hashToken(credentials))
      throw new ApiError(401,'unauthorized','Неверная авторизация BCC.');
    const payment=first<any>((await deps.db.query("SELECT * FROM payments WHERE provider='bcc' AND external_id=$1",[String(req.body.ORDER ?? '')])).rows);
    if (!payment) throw new ApiError(404,'not_found','Платёж не найден.');
    const result=await checkBccAndNotify(payment);
    await recordPaymentEvent(deps.db,{paymentId:payment.id,provider:'bcc',eventType:'verified_status',status:result.bankStatus,
      idempotencyKey:`bcc:${payment.id}:${result.bankStatus}`,payload:{testMode:result.testMode}});
    ok(res,{accepted:true,testMode:result.testMode,bankStatus:result.bankStatus});
  }));
  const returnFromBcc=asyncHandler(async (req,res)=>{
    guestWriteLimit(req);
    const id=String(req.query.paymentId ?? req.body?.paymentId ?? '');
    let giftPayment = false;
    if (/^[a-f0-9-]{36}$/i.test(id)) {
      const payment=first<any>((await deps.db.query("SELECT * FROM payments WHERE id=$1 AND provider='bcc'",[id])).rows);
      if (payment) {
        giftPayment = payment.payload?.kind === 'gift_certificate';
        try { await checkBccAndNotify(payment); }
        catch (_) { await recordAudit('payment.bcc.return_check_failed','payment',payment.id,{testMode:bccConfig().test}); }
      }
    }
    const target=new URL(env.bccReturnUrl || 'https://domly.kz/customer/#/client/payment-history');
    target.searchParams.set('bcc_return','1');
    if (giftPayment) target.hash='/client/gifts';
    res.redirect(303,target.toString());
  });
  router.get('/payments/bcc/return',returnFromBcc);
  router.post('/payments/bcc/return',returnFromBcc);

  router.get('/payments/my', auth(['customer']), asyncHandler(async (req, res) => {
    const { limit, offset } = pageParams(req.query);
    ok(res, (await deps.db.query(
      `SELECT p.*, o.numeric_id AS order_number, o.scheduled_date, o.start_time, o.end_time,
              cp.id AS package_purchase_id, cp.total_cleanings, cp.available_cleanings,
              pkg.name_ru AS package_name_ru, pkg.name_kk AS package_name_kk
       FROM payments p
       LEFT JOIN service_orders o ON o.id=p.order_id
       LEFT JOIN customer_packages cp ON cp.id=p.customer_package_id
       LEFT JOIN catalog_packages pkg ON pkg.id=COALESCE(cp.package_id, o.package_id)
       WHERE p.customer_id=$1
       ORDER BY p.created_at DESC
       LIMIT $2 OFFSET $3`,
      [req.user!.id, limit, offset],
    )).rows);
  }));

  router.get('/payments', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const { limit, offset } = pageParams(req.query);
    ok(res, (await deps.db.query(
      `SELECT p.*, u.full_name, u.phone, o.numeric_id AS order_number, cp.id AS package_purchase_id
       FROM payments p
       LEFT JOIN app_users u ON u.id=p.customer_id
       LEFT JOIN service_orders o ON o.id=p.order_id
       LEFT JOIN customer_packages cp ON cp.id=p.customer_package_id
       WHERE u.store_review_only IS NOT TRUE
       ORDER BY p.created_at DESC LIMIT $1 OFFSET $2`,
      [limit, offset],
    )).rows);
  }));

  router.get('/admin/users/:id/purchases',auth(['admin','superadmin']),asyncHandler(async(req,res)=>{
    const owner=first((await deps.db.query("SELECT id,deleted_at FROM app_users WHERE id=$1 AND role='customer'",[req.params.id])).rows);
    if(!owner)throw new ApiError(404,'not_found','Клиент не найден.');
    const purchases=(await deps.db.query(`SELECT cp.*,COALESCE(cp.purchase_config->'addressSnapshot',to_jsonb(ca)) AS purchased_address,
      CASE WHEN ca.user_id=cp.customer_id
        AND (cp.purchase_config->'addressSnapshot' IS NULL OR
          (cp.purchase_config#>>'{addressSnapshot,city}' IS NOT DISTINCT FROM ca.city
           AND cp.purchase_config#>>'{addressSnapshot,settlement}' IS NOT DISTINCT FROM ca.settlement
           AND cp.purchase_config#>>'{addressSnapshot,street}' IS NOT DISTINCT FROM ca.street
           AND cp.purchase_config#>>'{addressSnapshot,house}' IS NOT DISTINCT FROM ca.house
           AND cp.purchase_config#>>'{addressSnapshot,apartment}' IS NOT DISTINCT FROM ca.apartment))
        THEN ca.verified_area END AS current_verified_area,
      COALESCE(cp.purchase_config#>>'{packageSnapshot,name_ru}',pkg.name_ru,'Пакет') AS package_name,
      COALESCE(cp.purchase_config#>>'{packageSnapshot,name_kk}',pkg.name_kk) AS package_name_kk,
      (SELECT COUNT(*)::int FROM service_orders o WHERE o.customer_package_id=cp.id AND o.status='completed') AS completed_cleanings,
      (SELECT COUNT(*)::int FROM service_orders o WHERE o.customer_package_id=cp.id AND o.status NOT IN ('completed','cancelled','canceled')) AS booked_cleanings,
      COALESCE((SELECT jsonb_agg(to_jsonb(p) ORDER BY p.created_at DESC,p.id) FROM payments p WHERE p.customer_package_id=cp.id OR EXISTS(SELECT 1 FROM service_orders related WHERE related.id=p.order_id AND related.customer_package_id=cp.id)),'[]'::jsonb) AS payments,
      COALESCE((SELECT jsonb_agg(jsonb_build_object('id',o.id,'number',o.numeric_id,'date',o.scheduled_date,'startTime',o.start_time,'status',o.status) ORDER BY o.scheduled_date DESC,o.id)
        FROM service_orders o WHERE o.customer_package_id=cp.id),'[]'::jsonb) AS orders
      FROM customer_packages cp LEFT JOIN catalog_packages pkg ON pkg.id=cp.package_id
      LEFT JOIN customer_addresses ca ON ca.id=cp.address_id
      WHERE cp.customer_id=$1 ORDER BY cp.created_at DESC,cp.id`,[req.params.id])).rows;
    ok(res,{customer:owner,purchases});
  }));

  router.get('/admin/packagePurchases/:id/details', auth(['admin','superadmin']), asyncHandler(async(req,res)=>{
    const order = first((await deps.db.query(`SELECT cp.*, cp.id AS customer_package_id,'package_purchase' AS view_kind,
      cu.full_name AS customer_name,cu.phone AS customer_phone,pkg.name_ru AS package_name_ru,
      ca.city,ca.street,ca.house,ca.apartment,ca.area,ca.entrance,ca.floor,ca.intercom,ca.access_comment,
      pay.numeric_id,pay.id AS payment_id,pay.status AS latest_payment_status,COALESCE(pay.amount,0) AS total_amount,COALESCE(pay.bonus_amount,0) AS bonus_spent,
      CASE WHEN pay.status='paid' THEN 0 ELSE COALESCE(pay.amount,0) END AS payable_amount
      FROM customer_packages cp JOIN app_users cu ON cu.id=cp.customer_id
      LEFT JOIN catalog_packages pkg ON pkg.id=cp.package_id
      LEFT JOIN customer_addresses ca ON ca.id=cp.address_id
      LEFT JOIN LATERAL (SELECT * FROM payments p WHERE p.customer_package_id=cp.id ORDER BY p.created_at DESC,p.id DESC LIMIT 1) pay ON TRUE
      WHERE cp.id=$1`,[req.params.id])).rows);
    if(!order)throw new ApiError(404,'not_found','Покупка не найдена.');
    const payments=(await deps.db.query('SELECT * FROM payments WHERE customer_package_id=$1 ORDER BY created_at DESC',[req.params.id])).rows;
    ok(res,{order,addons:[],payments,offers:[],history:[]});
  }));

  router.get('/admin/orders/:id/details', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const order = first((await deps.db.query(
      `SELECT o.*, ${debtSql} AS is_unpaid, ${addonDebtSql} AS addon_debt, COALESCE((SELECT jsonb_agg(jsonb_build_object('cleaner_id',tm.cleaner_id,'name',tu.full_name,
        'phone',tu.phone,'status',tm.status,'area',tm.allocated_area,'slot',tm.slot_number) ORDER BY tm.slot_number)
        FROM order_team_members tm LEFT JOIN app_users tu ON tu.id=tm.cleaner_id WHERE tm.order_id=o.id),'[]'::jsonb) AS team_members, LEFT(o.start_time::text,5) AS start_time, LEFT(o.end_time::text,5) AS end_time,
              cu.full_name AS customer_name, cu.phone AS customer_phone, cu.email AS customer_email,
              cl.full_name AS cleaner_name, cl.phone AS cleaner_phone,
              ca.city, ca.settlement, ca.street, ca.house, ca.apartment, ca.entrance, ca.floor, ca.intercom, ca.access_comment, ca.area AS profile_area, ca.verified_area,
              cp.total_cleanings, cp.available_cleanings, p.name_ru AS package_name_ru, p.name_kk AS package_name_kk,
              COALESCE((SELECT p.status FROM payments p WHERE p.order_id=o.id ORDER BY p.created_at DESC LIMIT 1),
                (SELECT p.status FROM payments p WHERE p.id=cp.purchase_payment_id)) AS latest_payment_status
       FROM service_orders o
       JOIN app_users cu ON cu.id=o.customer_id
       LEFT JOIN app_users cl ON cl.id=o.cleaner_id
       LEFT JOIN customer_addresses ca ON ca.id=o.address_id
       LEFT JOIN customer_packages cp ON cp.id=o.customer_package_id
       LEFT JOIN catalog_packages p ON p.id=o.package_id
       WHERE o.id=$1`,
      [req.params.id],
    )).rows);
    if (!order) throw new ApiError(404, 'not_found', 'Заказ не найден.');
    const addons = (await deps.db.query(
      `SELECT oa.*, a.title_ru, a.title_kk, a.description_ru, a.description_kk, oa.paid_separately
       FROM order_addons oa
       JOIN catalog_addons a ON a.id=oa.addon_id
       WHERE oa.order_id=$1
       ORDER BY oa.created_at ASC`,
      [req.params.id],
    )).rows;
    const payments = (await deps.db.query(`SELECT * FROM payments WHERE order_id=$1 OR id=(SELECT purchase_payment_id FROM customer_packages WHERE id=$2) ORDER BY created_at DESC`, [req.params.id,(order as any).customer_package_id])).rows;
    const offers = (await deps.db.query(
      `SELECT oo.*, u.full_name AS cleaner_name, u.phone AS cleaner_phone
       FROM order_offers oo JOIN app_users u ON u.id=oo.cleaner_id
       WHERE oo.order_id=$1 ORDER BY oo.created_at DESC`,
      [req.params.id],
    )).rows;
    const history = (await deps.db.query(`SELECT h.*,u.full_name AS actor_name FROM order_status_history h
      LEFT JOIN app_users u ON u.id=h.actor_id WHERE h.order_id=$1 ORDER BY h.created_at,h.id`,[req.params.id])).rows;
    const photoReports=(await deps.db.query(`SELECT * FROM photo_reports WHERE order_id=$1 UNION ALL SELECT * FROM team_photo_reports WHERE order_id=$1`,[req.params.id])).rows;
    ok(res, { order, addons, payments, offers, history, photoReports });
  }));

  router.get('/admin/payments/:id/details', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const payment = first((await deps.db.query(
      `SELECT p.*, g.id AS gift_certificate_id, g.recipient_phone AS gift_recipient_phone, u.full_name AS customer_name, u.phone AS customer_phone, u.email AS customer_email,
              o.numeric_id AS order_number, o.scheduled_date, o.start_time, o.end_time,
              cp.total_cleanings, cp.available_cleanings, pkg.name_ru AS package_name_ru
       FROM payments p
       LEFT JOIN app_users u ON u.id=p.customer_id
       LEFT JOIN gift_certificates g ON g.payment_id=p.id
       LEFT JOIN service_orders o ON o.id=p.order_id
       LEFT JOIN customer_packages cp ON cp.id=p.customer_package_id
       LEFT JOIN catalog_packages pkg ON pkg.id=cp.package_id
       WHERE p.id=$1`,
      [req.params.id],
    )).rows);
    if (!payment) throw new ApiError(404, 'not_found', 'Платёж не найден.');
    const orderAddons = (await deps.db.query(
      `SELECT oa.*, a.title_ru, a.title_kk FROM order_addons oa JOIN catalog_addons a ON a.id=oa.addon_id WHERE oa.order_id=$1`,
      [(payment as any).order_id],
    )).rows;
    const audit = (await deps.db.query(
      `SELECT al.*, CASE WHEN al.payload->>'actorKind'='bot' THEN 'Бот MooonAI' ELSE actor.full_name END AS actor_name, actor.phone AS actor_phone
       FROM audit_logs al
       LEFT JOIN app_users actor ON actor.id=al.actor_id
       WHERE al.entity_type='payment' AND al.entity_id=$1
       ORDER BY al.created_at DESC`,
      [req.params.id],
    )).rows;
    const events = (await deps.db.query(
      `SELECT * FROM payment_events WHERE payment_id=$1 ORDER BY created_at DESC`,
      [req.params.id],
    )).rows;
    ok(res, { payment, orderAddons, events, audit });
  }));

  router.get('/admin/cleaners/:id/details', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const cleaner = first((await deps.db.query(
      `SELECT u.*, cp.city, cp.registration_status, cp.verification_status, cp.work_start_date,
              cp.monthly_area_limit, cp.daily_work_limit_minutes, cp.verified_at,
              cp.home_address, cp.emergency_contact_phone, cp.emergency_contact_relation
       FROM app_users u
       LEFT JOIN cleaner_profiles cp ON cp.user_id=u.id
       WHERE u.id=$1 AND u.role='cleaner'`,
      [req.params.id],
    )).rows);
    if (!cleaner) throw new ApiError(404, 'not_found', 'Уборщица не найдена.');
    const documents = (await deps.db.query(`SELECT d.*,f.public_url FROM cleaner_documents d LEFT JOIN files f ON f.id=d.file_id WHERE d.cleaner_id=$1 ORDER BY d.created_at DESC`, [req.params.id])).rows;
    const zones = (await deps.db.query(
      `SELECT z.* FROM cleaner_zones cz JOIN service_zones z ON z.id=cz.zone_id WHERE cz.cleaner_id=$1 ORDER BY z.city, z.name_ru`,
      [req.params.id],
    )).rows;
    const orders = (await deps.db.query(
      `SELECT id, numeric_id, scheduled_date, start_time, end_time, status, area, total_amount
       FROM service_orders WHERE domly_order_has_cleaner(id,$1) ORDER BY scheduled_date DESC, start_time DESC LIMIT 100`,
      [req.params.id],
    )).rows;
    await personalizeTeamOrders(deps.db,orders,String(req.params.id));
    ok(res, { cleaner, documents, zones, orders });
  }));

  router.post('/admin/cleaners', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    if (!req.body.phone) throw new ApiError(400, 'invalid_request', 'Укажите телефон уборщицы.');
    const phone = normalizePhone(String(req.body.phone));
    const cleaner = first((await deps.db.query(
      `INSERT INTO app_users (role, phone, full_name, email, language, status, is_phone_verified)
       VALUES ('cleaner',$1,$2,$3,COALESCE($4,'ru'),COALESCE($5,'pending'),TRUE)
       ON CONFLICT (phone,role) DO UPDATE SET
         role='cleaner',
         full_name=COALESCE(EXCLUDED.full_name, app_users.full_name),
         email=COALESCE(EXCLUDED.email, app_users.email),
         status=EXCLUDED.status,
         updated_at=NOW()
       RETURNING id, numeric_id, role, phone, full_name, email, status, created_at`,
      [phone, req.body.fullName ?? null, req.body.email ?? null, req.body.language ?? 'ru', req.body.status ?? 'pending'],
    )).rows);
    const profile = first((await deps.db.query(
      `INSERT INTO cleaner_profiles
         (user_id, city, registration_status, verification_status, work_start_date, monthly_area_limit, daily_work_limit_minutes, sound_enabled, sound_volume, sound_key)
       VALUES ($1,COALESCE($2,'Астана'),COALESCE($3,'pending'),COALESCE($4,'pending'),$5,COALESCE($6,220),COALESCE($7,540),COALESCE($8,TRUE),COALESCE($9,100),COALESCE($10,'system'))
       ON CONFLICT (user_id) DO UPDATE SET
         city=EXCLUDED.city,
         registration_status=EXCLUDED.registration_status,
         verification_status=EXCLUDED.verification_status,
         work_start_date=COALESCE(EXCLUDED.work_start_date, cleaner_profiles.work_start_date),
         monthly_area_limit=EXCLUDED.monthly_area_limit,
         daily_work_limit_minutes=EXCLUDED.daily_work_limit_minutes,
         sound_enabled=EXCLUDED.sound_enabled,
         sound_volume=EXCLUDED.sound_volume,
         sound_key=EXCLUDED.sound_key,
         updated_at=NOW()
       RETURNING *`,
      [
        (cleaner as any).id,
        req.body.city,
        req.body.registrationStatus ?? req.body.status ?? 'pending',
        req.body.verificationStatus ?? req.body.status ?? 'pending',
        req.body.workStartDate ?? null,
        req.body.monthlyAreaLimit,
        req.body.dailyWorkLimitMinutes,
        typeof req.body.soundEnabled === 'boolean' ? req.body.soundEnabled : true,
        req.body.soundVolume,
        req.body.soundKey,
      ],
    )).rows);
    await recordAudit('cleaner.created', 'cleaner', String((cleaner as any).id), { cleaner, profile }, req.user?.id);
    await deps.notifications.createAdminEvent({
      event: 'new_cleaner',
      titleRu: 'Уборщица добавлена',
      bodyRu: `Добавлена уборщица ${phone}.`,
      targetType: 'cleaner',
      targetId: String((cleaner as any).id),
      dedupeKey: `cleaner-created-${(cleaner as any).id}`,
    });
    ok(res, { cleaner, profile }, 201);
  }));

  router.patch('/admin/cleaners/:id', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const allowedStatuses = new Set(['new', 'pending', 'approved', 'rejected', 'blocked']);
    if (req.body.status && !allowedStatuses.has(String(req.body.status))) {
      throw new ApiError(400, 'invalid_status', 'Укажите корректный статус уборщицы.');
    }
    const cleaner = first((await deps.db.query(
      `UPDATE app_users SET
         full_name=COALESCE($2, full_name),
         email=COALESCE($3, email),
         language=COALESCE($4, language),
         rating=COALESCE($5, rating),
         status=COALESCE($6, status),
         updated_at=NOW()
       WHERE id=$1 AND role='cleaner'
       RETURNING id, numeric_id, role, phone, full_name, email, language, rating, status, created_at, updated_at`,
      [req.params.id, req.body.fullName ?? null, req.body.email ?? null, req.body.language ?? null, req.body.rating ?? null, req.body.status ?? null],
    )).rows);
    if (!cleaner) throw new ApiError(404, 'not_found', 'Уборщица не найдена.');
    const profile = first((await deps.db.query(
      `INSERT INTO cleaner_profiles
         (user_id, city, registration_status, verification_status, work_start_date, monthly_area_limit, daily_work_limit_minutes, sound_enabled, sound_volume, sound_key)
       VALUES ($1,COALESCE($2,'Астана'),COALESCE($3,'pending'),COALESCE($4,'pending'),$5,COALESCE($6,220),COALESCE($7,540),COALESCE($8,TRUE),COALESCE($9,100),COALESCE($10,'system'))
       ON CONFLICT (user_id) DO UPDATE SET
         city=COALESCE($2, cleaner_profiles.city),
         registration_status=COALESCE($3, cleaner_profiles.registration_status),
         verification_status=COALESCE($4, cleaner_profiles.verification_status),
         work_start_date=COALESCE($5, cleaner_profiles.work_start_date),
         monthly_area_limit=COALESCE($6, cleaner_profiles.monthly_area_limit),
         daily_work_limit_minutes=COALESCE($7, cleaner_profiles.daily_work_limit_minutes),
         sound_enabled=COALESCE($8, cleaner_profiles.sound_enabled),
         sound_volume=COALESCE($9, cleaner_profiles.sound_volume),
         sound_key=COALESCE($10, cleaner_profiles.sound_key),
         updated_at=NOW()
       RETURNING *`,
      [
        req.params.id,
        req.body.city ?? null,
        req.body.registrationStatus ?? null,
        req.body.verificationStatus ?? null,
        req.body.workStartDate ?? null,
        req.body.monthlyAreaLimit ?? null,
        req.body.dailyWorkLimitMinutes ?? null,
        typeof req.body.soundEnabled === 'boolean' ? req.body.soundEnabled : null,
        req.body.soundVolume ?? null,
        req.body.soundKey ?? null,
      ],
    )).rows);
    await recordAudit('cleaner.updated', 'cleaner', String(req.params.id), req.body, req.user?.id);
    ok(res, { cleaner, profile });
  }));

  router.delete('/admin/cleaners/:id', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const cleaner = await deps.db.transaction(async tx => {
      const existing = first((await tx.query(`SELECT id FROM app_users WHERE id=$1 AND role='cleaner' FOR UPDATE`, [req.params.id])).rows);
      if (!existing) throw new ApiError(404, 'not_found', 'Уборщица не найдена.');
      const busy = first((await tx.query(`SELECT id FROM cleaner_order_workloads WHERE cleaner_id=$1 AND status NOT IN ('completed','cancelled') LIMIT 1`, [req.params.id])).rows);
      if (busy) throw new ApiError(409, 'cleaner_has_active_orders', 'У клинера есть незавершённые заказы. Сначала переназначьте или завершите их.');
      const row = first((await tx.query(
        `UPDATE app_users SET status='blocked', deleted_at=COALESCE(deleted_at,NOW()), updated_at=NOW()
         WHERE id=$1 RETURNING id, numeric_id, phone, full_name, status`, [req.params.id],
      )).rows);
      await tx.query(`UPDATE cleaner_profiles SET registration_status='blocked', verification_status='blocked', updated_at=NOW() WHERE user_id=$1`, [req.params.id]);
      await tx.query(`UPDATE refresh_sessions SET revoked_at=NOW() WHERE user_id=$1 AND revoked_at IS NULL`, [req.params.id]);
      return row;
    });
    await recordAudit('cleaner.deactivated', 'cleaner', String(req.params.id), { reason: req.body?.reason ?? null }, req.user?.id);
    ok(res, { cleaner });
  }));

  router.patch('/admin/cleaners/:id/verification', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    ok(res, await verifyCleaner(deps.db,deps.notifications,String(req.params.id),String(req.body.status ?? ''),req.user!.id));
  }));

  router.put('/admin/cleaners/:id/zones', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const cleaner = first((await deps.db.query(`SELECT id FROM app_users WHERE id=$1 AND role='cleaner'`, [req.params.id])).rows);
    if (!cleaner) throw new ApiError(404, 'not_found', 'Уборщица не найдена.');
    const zoneIds = Array.isArray(req.body.zoneIds) ? req.body.zoneIds : [];
    await deps.db.transaction(async (tx) => {
      await tx.query(`DELETE FROM cleaner_zones WHERE cleaner_id=$1`, [req.params.id]);
      for (const zoneId of zoneIds) {
        await tx.query(
          `INSERT INTO cleaner_zones (cleaner_id, zone_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`,
          [req.params.id, zoneId],
        );
      }
    });
    const zones = (await deps.db.query(
      `SELECT z.* FROM cleaner_zones cz JOIN service_zones z ON z.id=cz.zone_id WHERE cz.cleaner_id=$1 ORDER BY z.city, z.name_ru`,
      [req.params.id],
    )).rows;
    ok(res, { zones });
  }));

  router.get('/admin/quality-checks/:id/details', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const qualityCheck = first((await deps.db.query(
      `SELECT q.*,
              to_char(q.scheduled_at AT TIME ZONE 'Asia/Almaty','DD.MM.YYYY') AS "preferredDate",
              to_char(q.scheduled_at AT TIME ZONE 'Asia/Almaty','HH24:MI') AS "preferredTime",
              u.full_name AS customer_name, u.phone AS customer_phone, u.email AS customer_email,
              ca.city, ca.settlement, ca.street, ca.house, ca.apartment, ca.area, ca.verified_area,
              ${areaPlanEvidenceColumns}
       FROM quality_check_requests q
       JOIN app_users u ON u.id=q.customer_id
       LEFT JOIN customer_addresses ca ON ca.id=q.address_id
       LEFT JOIN files f ON f.id=q.document_file_id
       ${areaPlanEvidenceJoin}
       WHERE q.id=$1`,
      [req.params.id],
    )).rows);
    if (!qualityCheck) throw new ApiError(404, 'not_found', 'Заявка проверки площади не найдена.');
    const payments = (await deps.db.query(
      `SELECT * FROM payments
       WHERE customer_id=$1 AND (payload->>'qualityCheckId'=$2 OR created_at >= $3)
       ORDER BY created_at DESC LIMIT 20`,
      [(qualityCheck as any).customer_id, req.params.id, (qualityCheck as any).created_at],
    )).rows;
    const orders = (await deps.db.query(
      `SELECT o.numeric_id, o.status, o.scheduled_date, o.start_time, o.end_time, o.total_amount, o.payable_amount,
              pkg.name_ru AS package_name_ru, cl.full_name AS cleaner_name, cl.phone AS cleaner_phone
       FROM service_orders o
       LEFT JOIN catalog_packages pkg ON pkg.id=o.package_id
       LEFT JOIN app_users cl ON cl.id=o.cleaner_id
       WHERE o.customer_id=$1
       ORDER BY o.created_at DESC LIMIT 20`,
      [(qualityCheck as any).customer_id],
    )).rows;
    ok(res, { qualityCheck, payments, orders });
  }));

  router.get('/admin/complaints/:id/details', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const complaint = first((await deps.db.query(
      `SELECT c.*, cu.full_name AS customer_name, cu.phone AS customer_phone,
              cu.email AS customer_email, cu.rating AS customer_rating, cu.bonus_balance AS customer_bonus_balance,
              cl.full_name AS cleaner_name, cl.phone AS cleaner_phone, cl.email AS cleaner_email, cl.rating AS cleaner_rating,
              o.numeric_id AS order_number, o.scheduled_date, o.start_time, o.end_time, o.status AS order_status, o.estimated_duration_minutes,
              ca.city, ca.settlement, ca.street, ca.house, ca.apartment, ca.entrance, ca.area, ca.verified_area
       FROM complaints c
       LEFT JOIN app_users cu ON cu.id=c.customer_id
       LEFT JOIN service_orders o ON o.id=c.order_id
       LEFT JOIN app_users cl ON cl.id=COALESCE(c.cleaner_id,o.cleaner_id)
       LEFT JOIN customer_addresses ca ON ca.id=o.address_id
       WHERE c.id=$1`,
      [req.params.id],
    )).rows);
    if (!complaint) throw new ApiError(404, 'not_found', 'Жалоба не найдена.');
    const chats = (await deps.db.query(
      `SELECT ch.*,
              COALESCE(json_agg(json_build_object(
                'id', m.id,
                'senderId', m.sender_id,
                'senderName', s.full_name,
                'senderPhone', s.phone,
                'messageRu', m.message_ru,
                'messageKk', m.message_kk,
                'fileId', m.file_id,
                'fileUrl', f.public_url,
                'fileMimeType', f.mime_type,
                'createdAt', m.created_at
              ) ORDER BY m.created_at) FILTER (WHERE m.id IS NOT NULL), '[]') AS messages
       FROM chats ch
       LEFT JOIN chat_messages m ON m.chat_id=ch.id
       LEFT JOIN app_users s ON s.id=m.sender_id
       LEFT JOIN files f ON f.id=m.file_id
       WHERE ch.complaint_id=$1 OR ch.order_id=$2
       GROUP BY ch.id
       ORDER BY ch.created_at DESC`,
      [req.params.id, (complaint as any).order_id],
    )).rows;
    ok(res, { complaint, chats });
  }));

  router.get('/admin/reviews/:id/details', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const review = first((await deps.db.query(
      `SELECT r.*, cu.full_name AS customer_name, cu.phone AS customer_phone,
              cu.email AS customer_email, cu.rating AS customer_rating,
              cl.full_name AS cleaner_name, cl.phone AS cleaner_phone, cl.email AS cleaner_email, cl.rating AS cleaner_rating,
              o.numeric_id AS order_number, o.scheduled_date, o.start_time, o.end_time, o.status AS order_status,
              ca.city, ca.settlement, ca.street, ca.house, ca.apartment, ca.area, ca.verified_area
       FROM reviews r
       LEFT JOIN app_users cu ON cu.id=r.customer_id
       LEFT JOIN app_users cl ON cl.id=r.cleaner_id
       LEFT JOIN service_orders o ON o.id=r.order_id
       LEFT JOIN customer_addresses ca ON ca.id=o.address_id
       WHERE r.id=$1`,
      [req.params.id],
    )).rows);
    if (!review) throw new ApiError(404, 'not_found', 'Отзыв не найден.');
    const cleanerRecentReviews = (await deps.db.query(
      `SELECT r.rating, r.comment, r.created_at, cu.full_name AS customer_name, o.numeric_id AS order_number
       FROM reviews r
       LEFT JOIN app_users cu ON cu.id=r.customer_id
       LEFT JOIN service_orders o ON o.id=r.order_id
       WHERE r.cleaner_id=$1 AND r.author_role='customer'
       ORDER BY r.created_at DESC LIMIT 20`,
      [(review as any).cleaner_id],
    )).rows;
    ok(res, { review, cleanerRecentReviews });
  }));

  router.get('/admin/checklist-reports/:id/details', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const report = first((await deps.db.query(
      `SELECT cr.*, o.numeric_id AS order_number, o.scheduled_date, o.start_time, o.end_time, o.status AS order_status,
              cu.full_name AS customer_name, cu.phone AS customer_phone, cu.email AS customer_email,
              cl.full_name AS cleaner_name, cl.phone AS cleaner_phone, cl.email AS cleaner_email,
              ca.city, ca.settlement, ca.street, ca.house, ca.apartment, ca.entrance, ca.area, ca.verified_area,
              pkg.name_ru AS package_name_ru, pkg.name_kk AS package_name_kk
       FROM checklist_reports cr
       JOIN service_orders o ON o.id=cr.order_id
       JOIN app_users cu ON cu.id=o.customer_id
       LEFT JOIN app_users cl ON cl.id=cr.cleaner_id
       LEFT JOIN customer_addresses ca ON ca.id=o.address_id
       LEFT JOIN catalog_packages pkg ON pkg.id=o.package_id
       WHERE cr.id=$1`,
      [req.params.id],
    )).rows);
    if (!report) throw new ApiError(404, 'not_found', 'Чек-лист не найден.');
    const items = (await deps.db.query(
      `SELECT * FROM checklist_report_items WHERE report_id=$1 ORDER BY created_at ASC, id ASC`,
      [req.params.id],
    )).rows;
    const orderAddons = (await deps.db.query(
      `SELECT oa.*, a.title_ru, a.title_kk, oa.paid_separately
       FROM order_addons oa
       JOIN catalog_addons a ON a.id=oa.addon_id
       WHERE oa.order_id=$1
       ORDER BY oa.created_at ASC`,
      [(report as any).order_id],
    )).rows;
    ok(res, { report, items, orderAddons });
  }));

  router.post('/quality-checks', auth(['customer']), upload.single('document'), technicalUpload, asyncHandler(async (req, res) => {
    const area = Number(req.body.area);
    if (!Number.isFinite(area) || area <= 0 || !req.file) throw new ApiError(400, 'invalid_request', 'Укажите площадь и загрузите документ.');
    const result = await deps.db.transaction(async tx => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
        [`quality-check:${req.user!.id}:${req.body.addressId ?? ''}`]);
      const approved = await currentAreaApproval(tx, req.user!.id, req.body.addressId, area);
      if (approved) return {row:approved,file:null,notify:false};
      const existing = first<any>((await tx.query(
        `SELECT * FROM quality_check_requests WHERE customer_id=$1 AND address_id IS NOT DISTINCT FROM $2::uuid
         AND status IN ('pending','scheduled') ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
        [req.user!.id,req.body.addressId ?? null],
      )).rows);
      if (existing?.document_file_id) return {row:existing,file:null,notify:false};
      const ext = extensionFromMime(req.file!.mimetype);
      const objectKey = `quality_checks/${req.user!.id}/${new Date().toISOString().slice(0, 10)}/${randomUUID()}${ext}`;
      const publicUrl = await deps.storage.uploadBuffer(objectKey,req.file!.buffer,req.file!.mimetype);
      const file = first<any>((await tx.query(
        `INSERT INTO files (owner_id,bucket,object_key,mime_type,size_bytes,public_url)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
        [req.user!.id,env.minioBucket,objectKey,req.file!.mimetype,req.file!.size,publicUrl],
      )).rows);
      const row = existing
        ? first((await tx.query(`UPDATE quality_check_requests SET requested_area=$2,document_file_id=$3,updated_at=NOW() WHERE id=$1 RETURNING *`,
          [existing.id,area,file.id])).rows)
        : first((await tx.query(`INSERT INTO quality_check_requests (customer_id,address_id,requested_area,status,document_file_id)
          VALUES ($1,$2,$3,'pending',$4) RETURNING *`,[req.user!.id,req.body.addressId ?? null,area,file.id])).rows);
      return {row,file,notify:true};
    });
    if(result.file)await registerUploadedFile(deps.db,req,result.file);
    if (result.notify) await deps.notifications.createAdminEvent({
      event: 'quality_check',
      titleRu: 'Проверка площади',
      bodyRu: 'Клиент отправил документы на проверку площади.',
      targetType: 'quality_check',
      targetId: (result.row as { id: string }).id,
      dedupeKey: `quality-check-documents-${(result.row as { id: string }).id}-${(result.row as any).document_file_id}`,
    });
    ok(res, { request: result.row, file: result.file }, 201);
  }));

  router.post('/quality-checks/from-file', auth(['customer']), asyncHandler(async (req, res) => {
    const area = Number(req.body.area ?? req.body.actualArea ?? req.body.requestedArea ?? 0);
    if (!Number.isFinite(area) || area <= 0) throw new ApiError(400, 'invalid_area', 'Укажите площадь.');
    if (!req.body.fileId && !req.body.fileUrl) {
      // Older installed clients call this before opening payment, passing the
      // package payment id as orderId. Acknowledge that preflight only: a real
      // document submission still requires an owned plan and creates its own row.
      const paymentId = String(req.body.orderId ?? '');
      if (/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(paymentId)) {
        const pending = first((await deps.db.query(`SELECT p.id FROM payments p
          JOIN customer_packages cp ON cp.id=p.customer_package_id
          WHERE p.id=$1 AND p.customer_id=$2 AND cp.customer_id=$2
            AND p.status IN ('pending','invoice_requested') AND cp.status='pending_payment'
            AND ($3::text IS NULL OR cp.address_id::text=$3)`,
          [paymentId, req.user!.id, req.body.addressId ?? null])).rows);
        if (pending) {
          ok(res, {request: {id: null, status: 'awaiting_document'}, deferred: true});
          return;
        }
      }
      throw new ApiError(400, 'document_required', 'Загрузите фото плана квартиры перед отправкой заявки.');
    }
    const result = await deps.db.transaction(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',
        [`quality-check:${req.user!.id}:${req.body.addressId ?? ''}`]);
      const approved = await currentAreaApproval(tx, req.user!.id, req.body.addressId, area);
      const existing = first<any>((await tx.query(
        `SELECT * FROM quality_check_requests WHERE customer_id=$1 AND address_id IS NOT DISTINCT FROM $2::uuid
         AND status IN ('pending','scheduled') ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
        [req.user!.id, req.body.addressId ?? null],
      )).rows);
      const file = first((await tx.query<{id:string;current_document:boolean}>(
        `SELECT f.id,(a.area_invalidated_at IS NULL OR f.created_at>=a.area_invalidated_at) AS current_document
         FROM files f LEFT JOIN customer_addresses a ON a.id=$3::uuid
         WHERE ${req.body.fileId ? 'f.id=$1' : 'f.public_url=$1'} AND f.owner_id=$2
           AND (f.mime_type LIKE 'image/%' OR f.mime_type='application/pdf') AND f.size_bytes>0`,
        [req.body.fileId ?? req.body.fileUrl, req.user!.id, req.body.addressId ?? null],
      )).rows);
      if (!file) throw new ApiError(404, 'file_not_found', 'Загрузите фото повторно.');
      if (!file.current_document) throw new ApiError(409,'address_area_reverification_required',
        'Загрузите документ для текущего адреса.');
      if (approved) return {row:approved,notify:false};
      const fileId = file.id;
      if (existing?.document_file_id===fileId) return {row: existing, notify: false};
      const rejected=(await tx.query(`SELECT 1 FROM quality_check_requests WHERE customer_id=$1
        AND address_id IS NOT DISTINCT FROM $2::uuid AND status='rejected' AND document_file_id=$3 LIMIT 1`,
        [req.user!.id,req.body.addressId??null,fileId])).rows.length;
      if(rejected)throw new ApiError(400,'new_document_required','Этот документ уже отклонён. Загрузите новое фото плана квартиры.');
      const row = existing
        ? first((await tx.query(
          `UPDATE quality_check_requests SET requested_area=$2, document_file_id=COALESCE($3,document_file_id), updated_at=NOW()
           WHERE id=$1 RETURNING *`, [existing.id,area,fileId])).rows)
        : first((await tx.query(
          `INSERT INTO quality_check_requests
           (customer_id, address_id, requested_area, status, document_file_id)
           VALUES ($1,$2,$3,'pending',$4) RETURNING *`,
          [req.user!.id, req.body.addressId ?? null, area, fileId])).rows);
      return {row, notify: Boolean(fileId) || !existing};
    });
    const row = result.row;
    if (result.notify) await deps.notifications.createAdminEvent({
      event: 'quality_check',
      titleRu: 'Проверка площади',
      bodyRu: (row as any).document_file_id
        ? 'Клиент отправил документы на проверку площади.'
        : 'Клиент запросил проверку площади.',
      bodyKk: (row as any).document_file_id
        ? 'Клиент ауданды тексеруге құжаттарды жіберді.'
        : 'Клиент ауданды тексеруді сұрады.',
      targetType: 'quality_check',
      targetId: (row as any).id,
      dedupeKey: (row as any).document_file_id
        ? `quality-check-documents-${(row as any).id}-${(row as any).document_file_id}`
        : `quality-check-${(row as any).id}`,
    });
    ok(res, { request: row }, 201);
  }));

  router.post('/admin/quality-checks/:id/reject', auth(['admin','superadmin']), asyncHandler(async(req,res)=>{
    ok(res,await rejectAreaDocument(deps.db,deps.notifications,String(req.params.id),req.user!.id,req.body.reason??req.body.adminComment));
  }));

  router.patch('/admin/quality-checks/:id', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    if(req.body.status==='rejected'||req.body.reviewStatus==='rejected') {
      ok(res,await rejectAreaDocument(deps.db,deps.notifications,String(req.params.id),req.user!.id,req.body.reason??req.body.adminComment));
      return;
    }
    const allowed: Record<string, string> = {
      status: 'status',
      reviewStatus: 'status',
      approvedArea: 'approved_area',
      actualArea: 'approved_area',
      adminComment: 'admin_comment',
      recalculationAmount: 'recalculation_amount',
    };
    const updates: string[] = [];
    const values: unknown[] = [req.params.id];
    for (const [key, column] of Object.entries(allowed)) {
      if (Object.prototype.hasOwnProperty.call(req.body, key)) {
        const value = column === 'status'
          ? ({ verified: 'approved', resolved: 'approved', call_required: 'scheduled', open: 'pending' } as Record<string, string>)[req.body[key]] ?? req.body[key]
          : req.body[key];
        if (column === 'status' && !['pending','scheduled','approved','rejected','cancelled'].includes(value)) {
          throw new ApiError(400, 'invalid_status', 'Некорректный статус проверки площади.');
        }
        values.push(value);
        updates.push(`${column}=$${values.length}`);
      }
    }
    if (!updates.length) throw new ApiError(400, 'empty_update', 'Нет данных для обновления проверки площади.');
    values.push(req.user!.id);
    const adminParam = values.length;
    const {row,topups} = await deps.db.transaction(async client=>{
    const previous=(await client.query('SELECT * FROM quality_check_requests WHERE id=$1 FOR UPDATE',[req.params.id])).rows[0];
    if(previous && ['rejected','cancelled'].includes(previous.status) && (req.body.status||req.body.reviewStatus)) {
      throw new ApiError(409,'quality_check_closed','Заявка закрыта. Клиент должен загрузить новый документ.');
    }
    const updated = first<any>((await client.query(
      `UPDATE quality_check_requests
       SET ${updates.join(', ')}, admin_id=$${adminParam}, updated_at=NOW()
       WHERE id=$1 RETURNING *`,
      values,
    )).rows);
    if (!updated) throw new ApiError(404, 'not_found', 'Заявка проверки площади не найдена.');
    if (updated.status==='approved' && updates.some(field=>/^(status|approved_area)=/.test(field))) {
      const area=Number(updated.approved_area??updated.requested_area);
      const address=await confirmArea(client,updated.customer_id,updated.address_id,area);
      const topups=await createAreaTopups(client,updated.customer_id,address,area,updated.id);
      updated.recalculation_amount=topups.reduce((sum,p)=>sum+p.amount,0);
      await client.query('UPDATE quality_check_requests SET approved_area=$2,recalculation_amount=$3 WHERE id=$1',[updated.id,area,updated.recalculation_amount]);
      updated.approved_area=area;
      return {row:updated,topups};
    }
    return {row:updated,topups:[]};
    }).catch(error=>explainAreaReviewError(deps.db,String(req.params.id),error));
    await notifyAreaTopups(deps.notifications,row.customer_id,Number(row.approved_area),topups);
    await recordAudit('quality_check.updated', 'quality_check', String(req.params.id), { fields: Object.keys(req.body) }, req.user?.id);
    ok(res, row);
  }));

  router.post('/admin/quality-checks/:id/approve', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const {row,topups,changed} = await deps.db.transaction(async client=>{
      const current=first<any>((await client.query('SELECT * FROM quality_check_requests WHERE id=$1 FOR UPDATE',[req.params.id])).rows);
      if (!current) throw new ApiError(404,'not_found','Заявка проверки площади не найдена.');
      if (['rejected','cancelled'].includes(current.status)) throw new ApiError(409,'quality_check_closed','Заявка закрыта. Клиент должен загрузить новый документ.');
      const area=Number(req.body.approvedArea??current.approved_area??current.requested_area);
      const changed=current.status!=='approved'||Number(current.approved_area)!==area;
      const address=changed
        ? await confirmArea(client,current.customer_id,current.address_id,area)
        : first<any>((await client.query(`SELECT a.* FROM customer_addresses a
           JOIN app_users u ON u.id=a.user_id WHERE a.id=$1 AND a.user_id=$2 AND a.verified_area=$3
           FOR UPDATE OF u,a`,[current.address_id,current.customer_id,area])).rows);
      const topups=await createAreaTopups(client,current.customer_id,address,area,current.id);
      const amount=topups.reduce((sum,p)=>sum+p.amount,0);
      if (!changed && (!amount || Number(current.recalculation_amount)===amount)) return {row:current,topups,changed};
      const row=first<any>((await client.query(`UPDATE quality_check_requests
        SET status='approved',approved_area=$2,admin_id=$3,recalculation_amount=$4,updated_at=NOW()
        WHERE id=$1 RETURNING *`,[req.params.id,area,req.user!.id,amount])).rows)!;
      return {row,topups,changed};
    }).catch(error=>explainAreaReviewError(deps.db,String(req.params.id),error));
    await notifyAreaTopups(deps.notifications,row.customer_id,Number(row.approved_area),topups);
    if (changed && !topups.length) await deps.notifications.create({
      userId: row.customer_id,
      titleRu: 'Площадь подтверждена',
      bodyRu: 'Площадь квартиры подтверждена.',
      targetType: 'quality_check',
      targetId: row.id,
    });
    ok(res,row);
  }));

  router.get('/notifications', auth(), asyncHandler(async (req, res) => {
    ok(res, (await deps.db.query(
      `SELECT n.*, COALESCE(n.read_at, nr.read_at) AS read_at
       FROM notifications n
       LEFT JOIN notification_reads nr ON nr.notification_id=n.id AND nr.user_id=$1
       WHERE n.user_id=$1 OR (n.user_id IS NULL AND n.role=$2)
       ORDER BY n.created_at DESC, n.id DESC`,
      [req.user!.id, req.user!.role],
    )).rows);
  }));

  router.get('/notifications/page', auth(), asyncHandler(async (req, res) => {
    const limit = req.query.limit === undefined ? 50 : Number(req.query.limit);
    if (!Number.isInteger(limit) || limit < 1 || limit > 2147483647) {
      throw new ApiError(400, 'invalid_request', 'Некорректный размер страницы.');
    }
    const rows = (await deps.db.query(
      `SELECT n.*, COALESCE(n.read_at, nr.read_at) AS read_at, COUNT(*) OVER()::int AS history_total,
              BOOL_OR(COALESCE(n.read_at, nr.read_at) IS NULL) OVER() AS history_unread
       FROM notifications n
       LEFT JOIN notification_reads nr ON nr.notification_id=n.id AND nr.user_id=$1
       WHERE n.user_id=$1 OR (n.user_id IS NULL AND n.role=$2)
       ORDER BY n.created_at DESC, n.id DESC
       LIMIT $3`, [req.user!.id, req.user!.role, limit],
    )).rows;
    ok(res, { total: rows[0]?.history_total ?? 0,
      hasUnread: rows[0]?.history_unread ?? false,
      items: rows.map(({ history_total, history_unread, ...item }) => item) });
  }));

  router.get('/notifications/unread-count', auth(), asyncHandler(async (req, res) => {
    res.set('Cache-Control','no-store');
    const row = first<{ count: string }>((await deps.db.query(
      `SELECT COUNT(*)::text AS count
       FROM notifications n
       LEFT JOIN notification_reads nr ON nr.notification_id=n.id AND nr.user_id=$1
       WHERE (n.user_id=$1 OR (n.user_id IS NULL AND n.role=$2)) AND COALESCE(n.read_at, nr.read_at) IS NULL`,
      [req.user!.id, req.user!.role],
    )).rows);
    ok(res, { count: Number(row?.count ?? 0) });
  }));

  router.get('/admin/notification-target/:type/:id', auth(['admin','superadmin']), asyncHandler(async(req,res)=>{
    res.set('Cache-Control','no-store');
    ok(res,await adminNotificationTarget(deps.db,String(req.params.type),String(req.params.id)));
  }));

  router.get('/admin/notifications', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const { limit, offset } = pageParams(req.query);
    ok(res, (await deps.db.query(
      `SELECT n.*, COALESCE(n.read_at, nr.read_at) AS read_at
       FROM notifications n
       LEFT JOIN notification_reads nr ON nr.notification_id=n.id AND nr.user_id=$1
       WHERE n.dedupe_key IS NULL OR NOT starts_with(n.dedupe_key,'admin-push:')
       ORDER BY CASE WHEN ((n.user_id IS NULL AND n.role IN ('admin','superadmin')) OR n.user_id=$1)
         AND COALESCE(n.read_at, nr.read_at) IS NULL THEN 0 ELSE 1 END,
         n.created_at DESC,n.id DESC
       LIMIT $2 OFFSET $3`,
      [req.user!.id, limit, offset],
    )).rows);
  }));

  router.post('/admin/notifications', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const targetRole = req.body.role ? String(req.body.role) as any : undefined;
    const targetUserId = req.body.userId ? String(req.body.userId) : undefined;
    if (!targetRole && !targetUserId) throw new ApiError(400, 'invalid_request', 'Выберите получателя уведомления.');
    ok(res, await deps.notifications.create({
      userId: targetUserId,
      role: targetRole,
      titleRu: String(req.body.titleRu ?? 'Уведомление'),
      titleKk: req.body.titleKk ?? null,
      bodyRu: String(req.body.bodyRu ?? ''),
      bodyKk: req.body.bodyKk ?? null,
      targetType: req.body.targetType ?? null,
      targetId: req.body.targetId ?? null,
      dedupeKey: req.body.dedupeKey ?? null,
    }), 201);
  }));

  router.post('/notifications', auth(), asyncHandler(async (req, res) => {
    const targetUserId = req.user!.role === 'admin' || req.user!.role === 'superadmin'
      ? (req.body.userId ? String(req.body.userId) : req.user!.id)
      : req.user!.id;
    ok(res, await deps.notifications.create({
      userId: targetUserId,
      titleRu: String(req.body.titleRu ?? req.body.title ?? 'Уведомление'),
      titleKk: req.body.titleKk ?? null,
      bodyRu: String(req.body.bodyRu ?? req.body.body ?? ''),
      bodyKk: req.body.bodyKk ?? null,
      targetType: req.body.targetType ?? req.body.type ?? null,
      targetId: req.body.targetId ?? null,
      dedupeKey: req.body.dedupeKey ?? null,
    }), 201);
  }));

  router.post('/admin/integrations/wapi/test-otp', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    if (!otpDeliveryReady()) throw new ApiError(400, 'integration_not_configured', 'Сервис кодов не настроен.');
    const phone = normalizePhone(String(req.body.phone ?? ''));
    const code = String(req.body.code ?? Math.floor(100000 + Math.random() * 900000));
    if (!/^\d{6}$/.test(code)) throw new ApiError(400, 'invalid_code', 'Код должен содержать 6 цифр.');
    await deps.wapi.sendOtp(phone, code);
    const profileId=env.otpProvider==='moonai'?env.moonAiOtpChannelId:env.otpProvider==='greenapi'?env.greenApiInstanceId:env.wapiProfileId;
    await recordAudit('integration.otp_test', 'integration', null, {phone,provider:env.otpProvider}, req.user?.id);
    ok(res, { sent: true, phone, provider:env.otpProvider, profileId: maskValue(profileId) });
  }));

  router.post('/notifications/:id/read', auth(), asyncHandler(async (req, res) => {
    const notificationRows = await deps.db.query(
      `SELECT * FROM notifications WHERE id=$1 AND (user_id=$2 OR (user_id IS NULL AND role=$3))`,
      [req.params.id, req.user!.id, req.user!.role],
    );
    const notification = first<any>(notificationRows.rows);
    if (!notification) throw new ApiError(404, 'not_found', 'Уведомление не найдено.');
    if (notification.user_id) {
      const updatedRows = await deps.db.query(
        `UPDATE notifications SET read_at=NOW() WHERE id=$1 AND user_id=$2 RETURNING *`,
        [req.params.id, req.user!.id],
      );
      void deps.notifications.syncIosBadge(req.user!.id);
      ok(res, first(updatedRows.rows));
      return;
    }
    const readRows = await deps.db.query(
      `INSERT INTO notification_reads (notification_id, user_id, read_at)
       VALUES ($1,$2,NOW())
       ON CONFLICT (notification_id, user_id) DO UPDATE SET read_at=NOW()
       RETURNING *`,
      [req.params.id, req.user!.id],
    );
    const read = first(readRows.rows);
    void deps.notifications.syncIosBadge(req.user!.id);
    ok(res, { ...notification, read_at: (read as any)?.read_at ?? new Date().toISOString() });
  }));

  router.post('/notifications/read-all', auth(), asyncHandler(async (req, res) => {
    const userRows = (await deps.db.query(
      `UPDATE notifications SET read_at=NOW()
       WHERE user_id=$1 AND read_at IS NULL
       RETURNING id`,
      [req.user!.id],
    )).rows;
    const roleRows = (await deps.db.query(
      `INSERT INTO notification_reads (notification_id, user_id, read_at)
       SELECT n.id, $1, NOW()
       FROM notifications n
       LEFT JOIN notification_reads nr ON nr.notification_id=n.id AND nr.user_id=$1
       WHERE n.user_id IS NULL AND n.role=$2 AND nr.notification_id IS NULL
       ON CONFLICT (notification_id, user_id) DO UPDATE SET read_at=NOW()
       RETURNING notification_id`,
      [req.user!.id, req.user!.role],
    )).rows;
    void deps.notifications.syncIosBadge(req.user!.id);
    ok(res, { updated: userRows.length + roleRows.length });
  }));

  router.get('/chats', auth(), asyncHandler(async (req, res) => {
    const { limit, offset } = pageParams(req.query);
    const admin = ['admin', 'superadmin'].includes(req.user!.role);
    const rows = (await deps.db.query(
      admin
        ? `SELECT c.*,
             COUNT(cm.id)::int AS message_count,
             MAX(cm.created_at) AS last_message_at
           FROM chats c
           LEFT JOIN chat_messages cm ON cm.chat_id=c.id
           GROUP BY c.id
           ORDER BY COALESCE(MAX(cm.created_at), c.created_at) DESC
           LIMIT $1 OFFSET $2`
        : `SELECT c.*,
             cp.last_read_at,
             COUNT(cm.id)::int AS message_count,
             MAX(cm.created_at) AS last_message_at,
             COUNT(cm.id) FILTER (WHERE cm.sender_id IS DISTINCT FROM $1 AND (cp.last_read_at IS NULL OR cm.created_at>cp.last_read_at))::int AS unread_count
           FROM chats c
           JOIN chat_participants cp ON cp.chat_id=c.id AND cp.user_id=$1
           LEFT JOIN chat_messages cm ON cm.chat_id=c.id
           GROUP BY c.id, cp.last_read_at
           ORDER BY COALESCE(MAX(cm.created_at), c.created_at) DESC
           LIMIT $2 OFFSET $3`,
      admin ? [limit, offset] : [req.user!.id, limit, offset],
    )).rows;
    ok(res, rows);
  }));

  router.get('/chats/:id/messages', auth(), asyncHandler(async (req, res) => {
    const admin = ['admin', 'superadmin'].includes(req.user!.role);
    if (!admin) {
      const participant = first((await deps.db.query(
        `SELECT 1 FROM chat_participants WHERE chat_id=$1 AND user_id=$2`,
        [req.params.id, req.user!.id],
      )).rows);
      if (!participant) throw new ApiError(403, 'forbidden', 'Нет доступа к этому чату.');
    }
    await deps.db.query(
      `UPDATE chat_participants SET last_read_at=NOW() WHERE chat_id=$1 AND user_id=$2`,
      [req.params.id, req.user!.id],
    );
    ok(res, (await deps.db.query(
      `SELECT cm.*, COALESCE(u.full_name,'Помощник DomLY') AS sender_name, u.phone AS sender_phone, COALESCE(u.role::text,cm.sender_kind) AS sender_role,
              f.public_url AS file_url, f.mime_type AS file_mime_type, f.size_bytes AS file_size_bytes
       FROM chat_messages cm
       LEFT JOIN app_users u ON u.id=cm.sender_id
       LEFT JOIN files f ON f.id=cm.file_id
       WHERE cm.chat_id=$1
       ORDER BY cm.created_at ASC`,
      [req.params.id],
    )).rows);
  }));

  router.post('/chats', auth(), asyncHandler(async (req, res) => {
    const type = String(req.body.type ?? 'order');
    const row = first((await deps.db.query(
      `INSERT INTO chats (type, order_id, complaint_id) VALUES ($1,$2,$3) RETURNING *`,
      [type, req.body.orderId ?? null, req.body.complaintId ?? null],
    )).rows);
    const participantIds = new Set<string>([
      req.user!.id,
      ...(Array.isArray(req.body.participantIds) ? req.body.participantIds.map(String) : []),
    ]);
    if (req.body.orderId) {
      const order = first<any>((await deps.db.query(
        `SELECT customer_id, cleaner_id FROM service_orders WHERE id=$1`,
        [req.body.orderId],
      )).rows);
      if (order?.customer_id) participantIds.add(String(order.customer_id));
      if (order?.cleaner_id) participantIds.add(String(order.cleaner_id));
      for(const member of (await deps.db.query<{cleaner_id:string}>("SELECT cleaner_id FROM order_team_members WHERE order_id=$1 AND status IN ('accepted','in_progress','completed')",[req.body.orderId])).rows)if(member.cleaner_id)participantIds.add(member.cleaner_id);
    }
    if (req.body.complaintId) {
      const complaint = first<any>((await deps.db.query(
        `SELECT customer_id, cleaner_id FROM complaints WHERE id=$1`,
        [req.body.complaintId],
      )).rows);
      if (complaint?.customer_id) participantIds.add(String(complaint.customer_id));
      if (complaint?.cleaner_id) participantIds.add(String(complaint.cleaner_id));
      const admins = (await deps.db.query<{ id: string }>(
        `SELECT id FROM app_users WHERE role IN ('admin','superadmin') AND status <> 'blocked'`,
      )).rows;
      for (const admin of admins) participantIds.add(admin.id);
    }
    for (const userId of participantIds) {
      await deps.db.query(`INSERT INTO chat_participants (chat_id, user_id) VALUES ($1,$2) ON CONFLICT DO NOTHING`, [(row as any).id, userId]);
    }
    ok(res, row, 201);
  }));

  router.post('/chats/:id/messages', auth(), upload.single('file'), technicalUpload, asyncHandler(async (req, res) => {
    const admin = ['admin', 'superadmin'].includes(req.user!.role);
    if (!admin) {
      const participant = first((await deps.db.query(
        `SELECT 1 FROM chat_participants WHERE chat_id=$1 AND user_id=$2`,
        [req.params.id, req.user!.id],
      )).rows);
      if (!participant) throw new ApiError(403, 'forbidden', 'Нет доступа к этому чату.');
    }
    const currentChat=first<any>((await deps.db.query('SELECT * FROM chats WHERE id=$1',[req.params.id])).rows);
    if(currentChat?.type==='assistant' && (!moonAiReady() || currentChat.customer_id!==req.user!.id)) throw new ApiError(503,'integration_not_configured','Помощник временно недоступен.');
    const messageRu = String(req.body.messageRu ?? req.body.message ?? '').trim();
    const messageKk = req.body.messageKk ? String(req.body.messageKk).trim() : null;
    let fileId: string | null = req.body.fileId ? String(req.body.fileId) : null;
    if (req.file) {
      const ext = extensionFromMime(req.file.mimetype);
      const objectKey = `chat/${req.params.id}/${req.user!.id}/${new Date().toISOString().slice(0, 10)}/${randomUUID()}${ext}`;
      const publicUrl = await deps.storage.uploadBuffer(objectKey, req.file.buffer, req.file.mimetype);
      const file = first<{ id: string }>((await deps.db.query(
        `INSERT INTO files (owner_id, bucket, object_key, mime_type, size_bytes, public_url)
         VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [req.user!.id, env.minioBucket, objectKey, req.file.mimetype, req.file.size, publicUrl],
      )).rows);
      fileId = file?.id ?? null;
      if(fileId)await registerUploadedFile(deps.db,req,(await deps.db.query('SELECT * FROM files WHERE id=$1',[fileId])).rows[0]);
    }
    if (fileId) {
      const file = first((await deps.db.query(
        `SELECT 1 FROM files WHERE id=$1 AND (owner_id=$2 OR $3=TRUE)`,
        [fileId, req.user!.id, admin],
      )).rows);
      if (!file) throw new ApiError(404, 'file_not_found', 'Файл не найден или недоступен.');
    }
    if (!messageRu && !fileId) {
      throw new ApiError(400, 'message_required', 'Введите сообщение или прикрепите файл.');
    }
    const row = await deps.db.transaction(async tx => {
      const message = first<any>((await tx.query(
        `INSERT INTO chat_messages (chat_id, sender_id, message_ru, message_kk, file_id)
         VALUES ($1,$2,$3,$4,$5) RETURNING *`,
        [req.params.id, req.user!.id, messageRu || null, messageKk, fileId],
      )).rows);
      if (currentChat?.type === 'assistant') {
        const fileUrl = fileId ? first<any>((await tx.query('SELECT public_url FROM files WHERE id=$1', [fileId])).rows)?.public_url : undefined;
        await queueAssistantMessage(tx, String(req.params.id), req.user!.id, message.id, messageRu, fileUrl ? httpsMediaUrl(fileUrl) : undefined);
      }
      return message;
    });
    await deps.db.query(
      `UPDATE chat_participants SET last_read_at=NOW() WHERE chat_id=$1 AND user_id=$2`,
      [req.params.id, req.user!.id],
    );
    const recipients = (await deps.db.query<{ user_id: string }>(
      `SELECT user_id FROM chat_participants WHERE chat_id=$1 AND user_id<>$2`,
      [req.params.id, req.user!.id],
    )).rows;
    for (const recipient of recipients) {
      await deps.notifications.create({
        userId: recipient.user_id,
        titleRu: 'Новое сообщение',
        bodyRu: 'Вам пришло сообщение в чате.',
        targetType: 'chat',
        targetId: String(req.params.id),
        dedupeKey: `chat-${req.params.id}-${(row as any).id}-${recipient.user_id}`,
      });
    }
    ok(res, row, 201);
  }));

  router.post('/chats/:id/read', auth(), asyncHandler(async (req, res) => {
    const row = first((await deps.db.query(
      `UPDATE chat_participants SET last_read_at=NOW()
       WHERE chat_id=$1 AND user_id=$2
       RETURNING chat_id, user_id, last_read_at`,
      [req.params.id, req.user!.id],
    )).rows);
    if (!row && !['admin', 'superadmin'].includes(req.user!.role)) {
      throw new ApiError(403, 'forbidden', 'Нет доступа к этому чату.');
    }
    ok(res, row ?? { chat_id: req.params.id, user_id: req.user!.id, last_read_at: new Date().toISOString() });
  }));

  router.get('/complaints', auth(['customer']), asyncHandler(async (req, res) => {
    ok(res, (await deps.db.query(
      `SELECT c.*, o.numeric_id AS order_number, cl.full_name AS cleaner_name, cl.phone AS cleaner_phone
       FROM complaints c
       LEFT JOIN service_orders o ON o.id=c.order_id
       LEFT JOIN app_users cl ON cl.id=c.cleaner_id
       WHERE c.customer_id=$1
       ORDER BY c.created_at DESC`,
      [req.user!.id],
    )).rows);
  }));

  router.post('/complaints', auth(['customer']), asyncHandler(async (req, res) => {
    const photoUrls = Array.isArray(req.body.photoUrls)
      ? req.body.photoUrls.map(String).map((item: string) => item.trim()).filter(Boolean).slice(0, 5)
      : [];
    if (req.body.photoUrl && photoUrls.length === 0) {
      photoUrls.push(String(req.body.photoUrl).trim());
    }
    const row = first((await deps.db.query(
      `INSERT INTO complaints (customer_id, cleaner_id, order_id, title, body, photo_urls)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
      [req.user!.id, req.body.cleanerId ?? null, req.body.orderId ?? null, req.body.title, req.body.body ?? null, JSON.stringify(photoUrls)],
    )).rows);
    const chat = first((await deps.db.query(
      `INSERT INTO chats (type, order_id, complaint_id)
       VALUES ('complaint',$1,$2)
       RETURNING *`,
      [req.body.orderId ?? null, (row as any).id],
    )).rows);
    await deps.db.query(
      `INSERT INTO chat_participants (chat_id, user_id)
       VALUES ($1,$2)
       ON CONFLICT DO NOTHING`,
      [(chat as any).id, req.user!.id],
    );
    const admins = (await deps.db.query<{ id: string }>(
      `SELECT id FROM app_users WHERE role IN ('admin','superadmin') AND status <> 'blocked'`,
    )).rows;
    for (const admin of admins) {
      await deps.db.query(
        `INSERT INTO chat_participants (chat_id, user_id)
         VALUES ($1,$2)
         ON CONFLICT DO NOTHING`,
        [(chat as any).id, admin.id],
      );
    }
    await deps.notifications.createAdminEvent({
      event: 'complaint',
      titleRu: 'Новая жалоба',
      bodyRu: `Клиент отправил жалобу №${(row as any).numeric_id}.`,
      targetType: 'complaint',
      targetId: (row as any).id,
      dedupeKey: `complaint-${(row as any).id}`,
    });
    ok(res, { complaint: row, chat }, 201);
  }));

  router.patch('/admin/complaints/:id', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const row = first((await deps.db.query(
      `UPDATE complaints SET status=COALESCE($2,status), updated_at=NOW() WHERE id=$1 RETURNING *`,
      [req.params.id, req.body.status ?? null],
    )).rows);
    if (!row) throw new ApiError(404, 'not_found', 'Жалоба не найдена.');
    ok(res, row);
  }));

  router.get('/quality',auth(),asyncHandler(async(req,res)=>{
    const u=req.user!;
    const config=await qualityConfig(deps.db);
    if(req.query.settings==='1')return ok(res,{config});
    if(['admin','superadmin'].includes(u.role)){
      if(req.query.number&&!/^\d{1,15}$/.test(String(req.query.number)))throw new ApiError(400,'invalid_order','Введите номер заказа.');
      const rows=(await deps.db.query(`SELECT q.*,o.numeric_id FROM quality_events q LEFT JOIN service_orders o ON o.id=q.order_id
       WHERE ($1::bigint IS NULL OR o.numeric_id=$1) ORDER BY q.id DESC LIMIT 250`,[req.query.number||null])).rows;
      if(req.query.number){
        const history=(await deps.db.query(`SELECT o.numeric_id,h.* FROM service_orders o CROSS JOIN LATERAL (
         SELECT actor_id,created_at,'status' kind,jsonb_build_object('note',new_status) details FROM order_status_history WHERE order_id=o.id
         UNION ALL SELECT r.cleaner_id,coalesce(i.checked_at,i.created_at),'task',jsonb_build_object('note',concat(CASE WHEN i.checked THEN '✓ ' ELSE '— ' END,i.title_ru)) FROM checklist_reports r JOIN checklist_report_items i ON i.report_id=r.id WHERE r.order_id=o.id
         UNION ALL SELECT cleaner_id,updated_at,'photos',jsonb_build_object('photos',photo_urls) FROM photo_reports WHERE order_id=o.id
         UNION ALL SELECT cleaner_id,updated_at,'photos',jsonb_build_object('photos',photo_urls) FROM team_photo_reports WHERE order_id=o.id
         ) h WHERE o.numeric_id=$1`,[req.query.number])).rows;
        rows.push(...history);
        rows.sort((a,b)=>Number(b.created_at)-Number(a.created_at));
      }
      return ok(res,{config,rows});
    }
    let pending=(await deps.db.query(`SELECT o.id,o.numeric_id,q.kind,q.details,q.id AS revision FROM service_orders o
      JOIN LATERAL (SELECT id,kind,details FROM quality_events WHERE order_id=o.id AND kind IN ('inspection','completed','accepted','absent','issue','fixed') ORDER BY id DESC LIMIT 1) q ON true
      WHERE o.status IN ('in_progress','completed') AND ($2<>'customer' OR o.customer_id=$1) AND (o.cleaner_id IS NOT NULL OR EXISTS(SELECT 1 FROM order_team_members m WHERE m.order_id=o.id AND m.cleaner_id IS NOT NULL))
      AND (CASE WHEN $2='customer' THEN o.customer_id=$1 AND q.kind!='issue' AND
       (q.kind='fixed' OR NOT EXISTS(SELECT 1 FROM reviews r WHERE r.order_id=o.id AND r.author_role='customer'))
       ELSE $2='cleaner' AND q.kind='issue' AND domly_order_has_cleaner(o.id,$1) END)
      ORDER BY q.id LIMIT 1`,[u.id,u.role])).rows[0];
    if(!pending && u.role==='cleaner' && req.query.bidirectional==='1'){
      pending=(await deps.db.query(`SELECT o.id,o.numeric_id,'client_rating' kind FROM service_orders o
        WHERE o.status='completed' AND domly_order_has_cleaner(o.id,$1)
        AND EXISTS(SELECT 1 FROM quality_events q WHERE q.order_id=o.id AND q.kind='inspection')
        AND NOT EXISTS(SELECT 1 FROM reviews r WHERE r.order_id=o.id AND r.cleaner_id=$1 AND r.author_role='cleaner')
        ORDER BY o.completed_at DESC LIMIT 1`,[u.id])).rows[0];
    }
    if(pending && u.role==='customer' && ['inspection','fixed','completed'].includes(pending.kind)){
      const o=(await deps.db.query('SELECT * FROM service_orders WHERE id=$1',[pending.id])).rows[0];
      if(o)pending.scope=await scopeFor(deps.db,u.id,{},o);
    }
    ok(res,{config,pending:pending??null});
  }));

  router.post('/quality',auth(['customer','cleaner']),asyncHandler(async(req,res)=>{
    const b=req.body,u=req.user!, kind=String(b.kind), note=String(b.note??'').trim().slice(0,2000);
    const order:any=b.orderId?await getVisibleOrder(deps.db,b.orderId,u):null;
    const booking=kind==='booking'&&!order&&u.role==='customer';
    if(booking)await requirePreviousReview(deps.db,u.id);
    if(!booking&&!order)throw new ApiError(400,'order_required','Укажите заказ.');
    const ack=booking||(kind==='change'&&u.role==='customer')||kind===(u.role==='cleaner'?'cleaner_start':'customer_start');
    if(ack&&order&&u.role==='customer'&&order.customer_id!==u.id)throw new ApiError(403,'forbidden','Чужой заказ.');
    const scope=ack?await scopeFor(deps.db,u.id,b,order):null;
    if(ack&&b.preview)return ok(res,{scope});
    if(ack&&JSON.stringify(scope)!==JSON.stringify(b.scope))throw new ApiError(409,'scope_changed','Состав заказа изменился. Откройте описание повторно.');
    const photo=typeof b.photo==='string'?b.photo.slice(0,2048):null;
    const details=ack?{scope,date:String(b.date??'').slice(0,10),time:String(b.time??'').slice(0,8),note,photo}:{note,photo};
    const event=await deps.db.atomic(async()=>{
      const tx=deps.db;
      if(!ack)await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[bookingLock]);
      if(order){
        const current=(await tx.query('SELECT * FROM service_orders WHERE id=$1 FOR UPDATE',[order.id])).rows[0];
        if(!current||current.customer_id!==order.customer_id||
           (u.role==='cleaner'&&!(await tx.query('SELECT domly_order_has_cleaner($1,$2) allowed',[order.id,u.id])).rows[0].allowed))
          throw new ApiError(409,'changed','Обновите заказ.');
        if(ack&&JSON.stringify(await scopeFor(tx,u.id,b,current))!==JSON.stringify(scope))
          throw new ApiError(409,'scope_changed','Состав заказа изменился. Откройте описание повторно.');
        if(!ack){
          const last=(await tx.query("SELECT id,kind FROM quality_events WHERE order_id=$1 AND kind IN ('inspection','completed','accepted','absent','issue','fixed') ORDER BY id DESC LIMIT 1",[order.id])).rows[0];
          if(!['completed','in_progress'].includes(current.status)||!last||last.id!==b.revision)throw new ApiError(409,'changed','Обновите заказ.');
          checkTransition(u.role,kind,last.kind,note);
          if(u.role==='customer'&&current.customer_id!==u.id)throw new ApiError(403,'forbidden','Чужой заказ.');
          if(kind==='accepted'&&current.status==='in_progress')
            await transitionOrder(deps.db,deps.notifications,order.id,u,'accept_result');
        }else if(['completed','cancelled'].includes(current.status))throw new ApiError(409,'closed','Заказ закрыт.');
      }
      return (await tx.query('INSERT INTO quality_events(order_id,actor_id,kind,details) VALUES($1,$2,$3,$4) RETURNING id',[order?.id??null,u.id,kind,JSON.stringify(details)])).rows[0];
    });
    if(!ack){
      const target=kind==='issue'?order.cleaner_id:kind==='fixed'?order.customer_id:null;
      const title=kind==='issue'?'Замечания по уборке':'Проверьте исправления';
      const recipients=new Set<string>(target?[target]:[]);
      if(kind==='issue')for(const m of (await deps.db.query("SELECT cleaner_id FROM order_team_members WHERE order_id=$1 AND status IN ('completed','in_progress')",[order.id])).rows)if(m.cleaner_id)recipients.add(m.cleaner_id);
      for(const recipient of recipients)await deps.notifications.create({userId:recipient,titleRu:title,bodyRu:'Откройте заказ №'+order.numeric_id,targetType:'order',targetId:order.id,dedupeKey:'quality-'+event.id+'-'+recipient});
      if(kind==='issue')await deps.notifications.createAdminEvent({event:'review',titleRu:title,bodyRu:'Заказ №'+order.numeric_id,targetType:'order',targetId:order.id,dedupeKey:'quality-admin-'+event.id});
    }
    ok(res,event);
  }));

  router.get('/reviews', auth(), asyncHandler(async (req, res) => {
    const filters: string[] = [];
    const values: unknown[] = [];
    if (req.user!.role === 'customer') {
      values.push(req.user!.id);
      filters.push(`r.customer_id=$${values.length} AND r.author_role='customer'`);
    } else if (req.user!.role === 'cleaner') {
      values.push(req.user!.id);
      filters.push(`r.cleaner_id=$${values.length}`);
    }
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    ok(res, (await deps.db.query(
      `SELECT r.*, cu.full_name AS customer_name, cu.phone AS customer_phone,
              cl.full_name AS cleaner_name, cl.phone AS cleaner_phone,
              o.numeric_id AS order_number, o.scheduled_date, o.start_time, o.end_time
       FROM reviews r
       LEFT JOIN app_users cu ON cu.id=r.customer_id
       LEFT JOIN app_users cl ON cl.id=r.cleaner_id
       LEFT JOIN service_orders o ON o.id=r.order_id
       ${where}
       ORDER BY r.created_at DESC`,
      values,
    )).rows);
  }));

  router.post('/reviews', auth(['customer','cleaner']), asyncHandler(async (req,res)=>{
    const saved=await saveOrderReview(deps.db,req.user!,req.body);
    for(const result of saved.results)if(result.created || (req.user!.role==='cleaner' && result.review.rating<=2)) {
      const toCleaner=req.user!.role==='customer';
      const comment=String(result.review.comment??'').trim().slice(0,600);
      // Older Pro apps already understand user -> profile. New apps recognize
      // the review: reference and open the received review directly.
      if(toCleaner)await deps.notifications.create({userId:result.target,titleRu:'Новая оценка по заказу',
        bodyRu:`Оценка: ${result.review.rating} из 5.${comment?'\n'+comment:''}${toCleaner?'\nОтзывы: Профиль → Рейтинг.':''}`,
        bodyKk:`Баға: 5 ішінен ${result.review.rating}.${comment?'\n'+comment:''}${toCleaner?'\nПікірлер: Профиль → Рейтинг.':''}`,
        targetType:toCleaner?'user':'order',targetId:toCleaner?'review:'+result.review.id:String(req.body.orderId),dedupeKey:'received-review:'+result.review.id});
      await deps.notifications.createAdminEvent({event:'review',titleRu:!toCleaner?(result.review.rating<=2?'Проверить замечание клинера':'Оценка клиента'):result.review.rating<=2?'Срочно • проверить уборку':result.review.rating===3?'Проверить уборку':'Новый отзыв',bodyRu:`Участник заказа оставил оценку ${result.review.rating}.`,targetType:'review',targetId:result.review.id,dedupeKey:`review-${result.review.id}-${!toCleaner&&result.review.rating<=2?'urgent':'normal'}`});
    }
    ok(res,saved.review,saved.created?201:200);
  }));

  router.get('/preorders', auth(['customer']), asyncHandler(async (req, res) => {
    const rows = (await deps.db.query(
      `SELECT pr.*, ca.city, ca.settlement, ca.street, ca.house, ca.apartment,
              pkg.name_ru AS package_name_ru, pkg.name_kk AS package_name_kk,
              pay.status AS payment_status, pay.amount AS payment_amount
       FROM preorders pr
       LEFT JOIN customer_addresses ca ON ca.id=pr.address_id
       LEFT JOIN catalog_packages pkg ON pkg.id=pr.package_id
       LEFT JOIN payments pay ON pay.id=pr.payment_id
       WHERE pr.customer_id=$1 AND pr.status <> 'cancelled'
       ORDER BY pr.created_at DESC`,
      [req.user!.id],
    )).rows;
    ok(res, rows);
  }));

  router.post('/preorders', auth(['customer']), asyncHandler(async (req, res) => {
    await requirePreviousReview(deps.db,req.user!.id);
    const row = first((await deps.db.query(
      `INSERT INTO preorders (customer_id, address_id, package_id, desired_date, desired_time, area, status)
       VALUES ($1,$2,$3,$4,$5,$6,'new') RETURNING *`,
      [req.user!.id, req.body.addressId ?? null, req.body.packageId ?? null, req.body.desiredDate, req.body.desiredTime ?? null, req.body.area ?? null],
    )).rows);
    await deps.notifications.createAdminEvent({
      event: 'preorder',
      titleRu: 'Новая предварительная запись',
      bodyRu: 'Клиент оставил предварительную запись.',
      targetType: 'preorder',
      targetId: (row as { id: string }).id,
      dedupeKey: `preorder-${(row as { id: string }).id}`,
    });
    ok(res, row, 201);
  }));

  router.post('/preorders/:id/pay', auth(['customer']), asyncHandler(async (req, res) => {
    const preorder = first<{
      id: string;
      customer_id: string;
      address_id: string | null;
      package_id: string | null;
      area: string | null;
      status: string;
    }>((await deps.db.query(
      `SELECT * FROM preorders WHERE id=$1 AND customer_id=$2`,
      [req.params.id, req.user!.id],
    )).rows);
    if (!preorder) throw new ApiError(404, 'not_found', 'Предварительная запись не найдена.');
    if (!['new', 'notified'].includes(preorder.status)) {
      throw new ApiError(400, 'invalid_preorder_status', 'Эту предварительную запись уже нельзя оплатить.');
    }
    if (!preorder.package_id) throw new ApiError(400, 'package_required', 'Выберите пакет для предварительной записи.');
    const pkg = first<{ id: string; base_price: string; price_per_m2: string; cleaning_count: number; months: number; features?: { isQuarterly?: boolean } }>((await deps.db.query(
      `SELECT * FROM catalog_packages WHERE id=$1 AND active=TRUE`,
      [preorder.package_id],
    )).rows);
    if (!pkg) throw new ApiError(404, 'not_found', 'Пакет не найден.');
    const address = preorder.address_id
      ? first<{
        id: string;
        area: string | null;
        verified_area: string | null;
        city: string;
        settlement: string | null;
        street: string;
        house: string;
        apartment: string | null;
      }>((await deps.db.query(
        `SELECT * FROM customer_addresses WHERE id=$1 AND user_id=$2`,
        [preorder.address_id, req.user!.id],
      )).rows)
      : null;
    const area = Number(address?.verified_area ?? address?.area ?? preorder.area ?? 0);
    if (!area || area <= 0) throw new ApiError(400, 'area_required', 'Укажите площадь квартиры.');
    const quarterly = pkg.features?.isQuarterly === true;
    const createPreorderPayment=async()=>{
      if (quarterly) await lockQuarterlyCheckout(deps.db,req.user!.id);
      const quote = quarterly ? await packageQuote(deps.db,{packageId:pkg.id,area,customerId:req.user!.id}) : null;
      const total = quote?.monthlyPrice ?? deps.pricing.calculatePackage(Number(pkg.base_price), Number(pkg.price_per_m2), area, pkg.cleaning_count, pkg.months);
      const customerPackage = first<{ id: string }>((await deps.db.query(
        `INSERT INTO customer_packages (customer_id, package_id, address_id, total_cleanings, available_cleanings, months, status, purchase_config)
         VALUES ($1,$2,$3,$4,$4,$5,'pending_payment',$6) RETURNING *`,
        [req.user!.id, pkg.id, preorder.address_id, quote?.cleaningCount ?? pkg.cleaning_count, pkg.months,{...quote,packageSnapshot:pkg,addressSnapshot:address,area,monthlyPrice:total}],
      )).rows);
      const payment = await deps.payments.createPayment({
        customerId: req.user!.id,
        customerPackageId: customerPackage!.id,
        provider: req.body.provider ?? 'kaspi',
        applyReferralDiscount: false,
        amount: total,
        useBonus: req.body.useBonus === true,
        requestedBonus: Number(req.body.requestedBonus ?? 0),
        invoicePhone: req.body.invoicePhone,
        payload: { kind: 'preorder_package_purchase', preorderId: preorder.id, mInfo: formatPaymentAddress(address) },
      });
      return {total,customerPackage,payment};
    };
    const {total,customerPackage,payment}=quarterly?await deps.db.atomic(createPreorderPayment):await createPreorderPayment();
    await deps.notifications.createAdminEvent({
      event: 'new_payment',
      titleRu: 'Новая заявка на оплату',
      bodyRu: `Клиент оплачивает предварительную запись на сумму ${total} ₸.`,
      targetType: 'payment',
      targetId: (payment.payment as any).id,
      dedupeKey: `payment-${(payment.payment as any).id}`,
    });
    await deps.db.query(
      `UPDATE preorders SET customer_package_id=$2, payment_id=$3, updated_at=NOW() WHERE id=$1`,
      [preorder.id, customerPackage!.id, (payment.payment as any).id],
    );
    if (payment.payableAmount === 0) {
      await applyPaidPayment(payment.payment);
    } else {
      const provider = await initConfiguredPayment(deps.paymentGateway, payment, req, 'Оплата предварительной записи DomLY');
      if (provider) await updatePaymentProviderPayload(deps.db, (payment.payment as any).id, provider);
    }
    ok(res, { preorderId: preorder.id, customerPackage, ...payment });
  }));

  router.post('/preorders/:id/cancel', auth(['customer']), asyncHandler(async (req, res) => {
    const row = first((await deps.db.query(
      `UPDATE preorders
       SET status='cancelled', admin_comment=COALESCE($3, admin_comment), updated_at=NOW()
       WHERE id=$1 AND customer_id=$2 AND status IN ('new','notified')
       RETURNING *`,
      [req.params.id, req.user!.id, req.body.reason ?? null],
    )).rows);
    if (!row) throw new ApiError(404, 'not_found', 'Активная предварительная запись не найдена.');
    await deps.notifications.createAdminEvent({
      event: 'preorder',
      titleRu: 'Предварительная запись отменена',
      bodyRu: 'Клиент отменил предварительную запись.',
      targetType: 'preorder',
      targetId: String(req.params.id),
      dedupeKey: `preorder-cancelled-${req.params.id}`,
    });
    ok(res, row);
  }));

  router.post('/admin/preorders/start', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const rows = (await deps.db.query<{ id: string; customer_id: string }>(
      `UPDATE preorders SET status='notified', updated_at=NOW()
       WHERE status='new' RETURNING id, customer_id`,
    )).rows;
    for (const preorder of rows) {
      await deps.notifications.create({
        userId: preorder.customer_id,
        titleRu: 'DomLY запущен',
        bodyRu: `Старт уборок назначен на ${req.body.startDate}. Оплатите предварительную запись в приложении.`,
        targetType: 'preorder',
        targetId: preorder.id,
        dedupeKey: `preorder-start-${preorder.id}`,
      });
    }
    ok(res, { notified: rows.length });
  }));

  router.patch('/admin/preorders/:id', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const allowed = new Set(['new', 'notified', 'paid', 'worked', 'cancelled']);
    const status = req.body.status ? String(req.body.status) : null;
    if (status && !allowed.has(status)) throw new ApiError(400, 'invalid_status', 'Недопустимый статус предварительной записи.');
    const row = first((await deps.db.query(
      `UPDATE preorders
       SET status=COALESCE($2,status), admin_comment=COALESCE($3,admin_comment), updated_at=NOW()
       WHERE id=$1
       RETURNING *`,
      [req.params.id, status, req.body.adminComment ?? null],
    )).rows);
    if (!row) throw new ApiError(404, 'not_found', 'Предварительная запись не найдена.');
    await recordAudit('preorder.updated', 'preorder', String(req.params.id), { status, adminComment: req.body.adminComment ?? null }, req.user?.id);
    ok(res, row);
  }));

  router.post('/admin/settings', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const changes=req.body.settings && typeof req.body.settings==='object' && !Array.isArray(req.body.settings)
      ? req.body.settings : {[req.body.key]:req.body.value};
    if(Object.prototype.hasOwnProperty.call(changes,'qualityRules'))validateQuality(changes.qualityRules);
    if(Object.prototype.hasOwnProperty.call(changes,'bookingDaysAhead') && !validBookingDays(changes.bookingDaysAhead))
      throw new ApiError(400,'invalid_booking_days','Укажите целое число дней от 0 до 3650.');
    if(Object.prototype.hasOwnProperty.call(changes,giftPolicyKey) && !validGiftPolicy(changes[giftPolicyKey]))
      throw new ApiError(400,'invalid_gift_policy','Проверьте условия сертификатов DomLY.');
    if (req.body.settings && typeof req.body.settings === 'object' && !Array.isArray(req.body.settings)) {
      const rows = [];
      for (const [key, value] of Object.entries(req.body.settings)) {
        rows.push(first((await deps.db.query(
          `INSERT INTO app_settings (key, value, updated_at) VALUES ($1,$2,NOW())
           ON CONFLICT (key) DO UPDATE SET value=$2, updated_at=NOW()
           RETURNING *`,
          [key, JSON.stringify(value)],
        )).rows));
      }
      await recordAudit('settings.bulk_updated', 'settings', null, { keys: Object.keys(req.body.settings) }, req.user?.id);
      ok(res, rows);
      return;
    }
    if (!req.body.key) throw new ApiError(400, 'invalid_request', 'Укажите ключ настройки.');
    const row = first((await deps.db.query(
      `INSERT INTO app_settings (key, value, updated_at) VALUES ($1,$2,NOW())
       ON CONFLICT (key) DO UPDATE SET value=$2, updated_at=NOW()
       RETURNING *`,
      [req.body.key, JSON.stringify(req.body.value)],
    )).rows);
    await recordAudit('settings.updated', 'settings', String(req.body.key), { value: req.body.value }, req.user?.id);
    ok(res, row);
  }));

  router.get('/admin/settings/meta', auth(['admin', 'superadmin']), asyncHandler(async (_req, res) => {
    const settings = await readAppSettings(deps.db);
    ok(res, buildRuntimeSettingsMeta(settings));
  }));

  router.get('/admin/settings', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    ok(res, (await deps.db.query(`SELECT key, value, updated_at FROM app_settings ORDER BY key`)).rows);
  }));

  router.post('/admin/audit', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    await recordAudit(
      String(req.body.action ?? 'admin.action'),
      req.body.entityType ? String(req.body.entityType) : null,
      req.body.entityId ? String(req.body.entityId) : null,
      req.body.payload ?? req.body,
      req.user?.id,
    );
    ok(res, { logged: true });
  }));

  router.get('/admin/integrations/status', auth(['admin', 'superadmin']), asyncHandler(async (_req, res) => {
    const minioBucketAvailable = await deps.storage.client.bucketExists(env.minioBucket).catch(() => false);
    const envReport = validateEnvConfig(env);
    const backup = await readBackupStatus();
    ok(res, {
      env: {
        ok: envReport.ok,
        issues: envReport.issues,
        warnings: envReport.warnings,
      },
      database: { configured: Boolean(env.databaseUrl) },
      redis: { configured: Boolean(env.redisUrl) },
      storage: {
        provider: 'minio',
        configured: Boolean(env.minioEndpoint && env.minioAccessKey && env.minioSecretKey),
        bucket: env.minioBucket,
        bucketAvailable: minioBucketAvailable,
      },
      wapi: {
        provider: env.otpProvider,
        configured: otpDeliveryReady(),
        profileId: maskValue(env.otpProvider==='moonai'?env.moonAiOtpChannelId:env.otpProvider==='greenapi'?env.greenApiInstanceId:env.wapiProfileId),
      },
      fcm: {
        configured: Boolean(env.fcmProjectId && env.fcmClientEmail && env.fcmPrivateKey),
        projectId: env.fcmProjectId || null,
      },
      payments: {
        kaspiConfigured: env.moonAiEnabled ? moonAiReady() : Boolean(env.kaspiMerchantId && env.kaspiApiKey && env.kaspiBaseUrl),
        moonAiConfigured: moonAiReady(),
        bccConfigured: bccReady(),
        bccTestMode: bccConfig().test,
      },
      geo: {
        osmConfigured: Boolean(env.osmNominatimUrl),
        yandexGeocoderConfigured: Boolean(env.yandexGeocoderApiKey),
        yandexGeosuggestConfigured: Boolean(env.yandexGeosuggestApiKey),
      },
      backup,
    });
  }));

  router.get('/admin/translations', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const namespace = req.query.namespace ? String(req.query.namespace) : null;
    const missing = req.query.missing ? String(req.query.missing) : null;
    const search = req.query.search ? `%${String(req.query.search)}%` : null;
    const { limit, offset } = pageParams(req.query);
    ok(res, (await deps.db.query(
      `SELECT key, ru, kk, source, locations, namespace, updated_at,
              (kk IS NULL OR btrim(kk)='') AS missing_kk
       FROM translations
       WHERE ($1::text IS NULL OR namespace=$1)
       AND (
         $2::text IS NULL
         OR ($2='kk' AND (kk IS NULL OR btrim(kk)=''))
         OR ($2='any' AND (ru IS NULL OR btrim(ru)='' OR kk IS NULL OR btrim(kk)=''))
       )
       AND ($3::text IS NULL OR key ILIKE $3 OR ru ILIKE $3 OR kk ILIKE $3 OR source ILIKE $3)
       ORDER BY namespace, key
       LIMIT $4 OFFSET $5`,
      [namespace, missing, search, limit, offset],
    )).rows);
  }));

  router.get('/admin/translations/stats', auth(['admin', 'superadmin']), asyncHandler(async (_req, res) => {
    const rows = (await deps.db.query(
      `SELECT namespace,
              COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE ru IS NOT NULL AND btrim(ru)<>'')::int AS ru_filled,
              COUNT(*) FILTER (WHERE kk IS NOT NULL AND btrim(kk)<>'')::int AS kk_filled,
              COUNT(*) FILTER (WHERE kk IS NULL OR btrim(kk)='')::int AS kk_missing
       FROM translations
       GROUP BY namespace
       ORDER BY namespace`,
    )).rows;
    ok(res, rows);
  }));

  function validateTextParameters(source: string, value: unknown) {
    if (value == null || value === '') return;
    const parameters = (s: string) => [...new Set(s.match(/\{[A-Za-z][A-Za-z0-9_]*\}/g) ?? [])].sort().join('|');
    if (typeof value !== 'string' || parameters(source) !== parameters(value)) {
      throw new ApiError(400, 'invalid_translation_parameters', 'Сохраните все параметры исходного текста в фигурных скобках.');
    }
  }
  router.post('/admin/translations', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const existing = first((await deps.db.query('SELECT source FROM translations WHERE key=$1', [req.body.key])).rows);
    const source = existing?.source ?? req.body.source ?? req.body.ru;
    if (typeof source !== 'string' || !source.trim() || typeof req.body.ru !== 'string' || !req.body.ru.trim())
      throw new ApiError(400, 'invalid_request', 'Заполните исходный и русский текст.');
    validateTextParameters(source, req.body.ru);
    validateTextParameters(source, req.body.kk);
    const row = first((await deps.db.query(
      `INSERT INTO translations (key, ru, kk, namespace, source, updated_at) VALUES ($1,$2,$3,$4,$5,NOW())
       ON CONFLICT (key) DO UPDATE SET ru=$2, kk=$3, namespace=$4, source=COALESCE(translations.source,$5), updated_at=NOW()
       RETURNING *`,
      [req.body.key, req.body.ru, req.body.kk ?? null, req.body.namespace ?? 'app', source],
    )).rows);
    publicTexts.invalidate();
    ok(res, row);
  }));

  router.post('/admin/translations/bulk', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const items = Array.isArray(req.body.items) ? req.body.items : [];
    if (items.length === 0) throw new ApiError(400, 'invalid_request', 'Передайте список переводов.');
    const sources = new Map((await deps.db.query('SELECT key, source FROM translations WHERE key=ANY($1::text[])', [items.map((item: any) => item.key)])).rows.map((row: any) => [row.key, row.source]));
    for (const item of items) {
      const source = sources.get(item.key) ?? item.source ?? item.ru;
      if (typeof source !== 'string') throw new ApiError(400, 'invalid_request', 'Заполните исходный текст.');
      validateTextParameters(source, item.ru);
      validateTextParameters(source, item.kk);
    }
    const rows = [];
    for (const item of items) {
      if (!item.key || !item.ru) throw new ApiError(400, 'invalid_request', 'У каждого перевода должны быть key и ru.');
      rows.push(first((await deps.db.query(
        `INSERT INTO translations (key, ru, kk, namespace, updated_at) VALUES ($1,$2,$3,$4,NOW())
         ON CONFLICT (key) DO UPDATE SET
           ru=CASE WHEN $5::boolean THEN translations.ru ELSE EXCLUDED.ru END,
           kk=CASE WHEN $5::boolean AND NULLIF(btrim(translations.kk),'') IS NOT NULL THEN translations.kk ELSE EXCLUDED.kk END,
           namespace=EXCLUDED.namespace, updated_at=NOW()
         RETURNING *`,
        [item.key, item.ru, item.kk ?? null, item.namespace ?? 'app', req.body.preserveExisting === true],
      )).rows));
    }
    publicTexts.invalidate();
    ok(res, { updated: rows.length, rows });
  }));

  router.post('/admin/translations/sync-defaults', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const overwrite = req.body.overwrite === true;
    let inserted = 0;
    let updated = 0;
    for (const item of defaultTranslations) {
      const result = await deps.db.query<{ inserted: boolean }>(
        `INSERT INTO translations (key, ru, kk, namespace, updated_at)
         VALUES ($1,$2,$3,$4,NOW())
         ON CONFLICT (key) DO UPDATE SET
           ru=CASE WHEN $5::boolean THEN EXCLUDED.ru ELSE translations.ru END,
           kk=CASE
             WHEN $5::boolean THEN EXCLUDED.kk
             WHEN translations.kk IS NULL OR btrim(translations.kk)='' THEN EXCLUDED.kk
             ELSE translations.kk
           END,
           namespace=EXCLUDED.namespace,
           updated_at=NOW()
         RETURNING (xmax = 0) AS inserted`,
        [item.key, item.ru, item.kk, item.namespace ?? 'app', overwrite],
      );
      if (result.rows[0]?.inserted) inserted += 1;
      else updated += 1;
    }
    publicTexts.invalidate();
    ok(res, { inserted, updated, total: defaultTranslations.length, overwrite });
  }));

  router.post('/admin/catalog/packages', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    validatePackageBody(req.body);
    const row = first((await deps.db.query(
      `INSERT INTO catalog_packages
       (name_ru, name_kk, description_ru, description_kk, cleaning_count, months, base_price, price_per_m2, active, features)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,COALESCE($9,TRUE),COALESCE($10,'{}'::jsonb))
       ON CONFLICT (name_ru, cleaning_count, months) DO UPDATE SET
         name_kk=EXCLUDED.name_kk,
         description_ru=EXCLUDED.description_ru,
         description_kk=EXCLUDED.description_kk,
         base_price=EXCLUDED.base_price,
         price_per_m2=EXCLUDED.price_per_m2,
         active=EXCLUDED.active,
         features=EXCLUDED.features,
         updated_at=NOW()
       RETURNING *`,
      [req.body.nameRu, req.body.nameKk ?? null, req.body.descriptionRu ?? null, req.body.descriptionKk ?? null, req.body.cleaningCount, req.body.months ?? 1, req.body.basePrice, req.body.pricePerM2 ?? 0, req.body.active, JSON.stringify(req.body.features ?? {})],
    )).rows);
    publicTexts.invalidate();
    ok(res, row, 201);
  }));

  router.patch('/admin/catalog/packages/:id', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const current = first((await deps.db.query('SELECT * FROM catalog_packages WHERE id=$1', [req.params.id])).rows);
    if (!current) throw new ApiError(404, 'not_found', 'Пакет не найден.');
    validatePackageBody(req.body, current);
    const row = first((await deps.db.query(
      `UPDATE catalog_packages SET
       name_ru=COALESCE($2,name_ru), name_kk=COALESCE($3,name_kk),
       description_ru=COALESCE($4,description_ru), description_kk=COALESCE($5,description_kk),
       cleaning_count=COALESCE($6,cleaning_count), months=COALESCE($7,months),
       base_price=COALESCE($8,base_price), price_per_m2=COALESCE($9,price_per_m2),
       active=COALESCE($10,active), features=CASE
         WHEN jsonb_typeof(features)='object' AND jsonb_typeof($11::jsonb)='object' THEN features||$11::jsonb
         ELSE COALESCE($11,features) END, updated_at=NOW()
       WHERE id=$1 RETURNING *`,
      [req.params.id, req.body.nameRu ?? null, req.body.nameKk ?? null, req.body.descriptionRu ?? null, req.body.descriptionKk ?? null, req.body.cleaningCount ?? null, req.body.months ?? null, req.body.basePrice ?? null, req.body.pricePerM2 ?? null, req.body.active ?? null, req.body.features == null ? null : JSON.stringify(req.body.features)],
    )).rows);
    if (!row) throw new ApiError(404, 'not_found', 'Пакет не найден.');
    publicTexts.invalidate();
    ok(res, row);
  }));

  router.post('/admin/catalog/addon-groups', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const row = first((await deps.db.query(
      `WITH existing AS (
         SELECT id FROM addon_groups WHERE title_ru=$1 LIMIT 1
       ), updated AS (
         UPDATE addon_groups SET title_kk=$2, sort_order=COALESCE($3, sort_order), active=COALESCE($4, active), updated_at=NOW()
         WHERE id=(SELECT id FROM existing) RETURNING *
       ), inserted AS (
         INSERT INTO addon_groups (title_ru, title_kk, sort_order, active)
         SELECT $1,$2,COALESCE($3,0),COALESCE($4,TRUE)
         WHERE NOT EXISTS (SELECT 1 FROM existing)
         RETURNING *
       )
       SELECT * FROM updated UNION ALL SELECT * FROM inserted`,
      [req.body.titleRu, req.body.titleKk ?? null, req.body.sortOrder ?? 0, req.body.active ?? true],
    )).rows);
    ok(res, row, 201);
  }));

  router.patch('/admin/catalog/addon-groups/:id', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const row = first((await deps.db.query(
      `UPDATE addon_groups SET
       title_ru=COALESCE($2,title_ru), title_kk=COALESCE($3,title_kk),
       sort_order=COALESCE($4,sort_order), active=COALESCE($5,active), updated_at=NOW()
       WHERE id=$1 RETURNING *`,
      [req.params.id, req.body.titleRu ?? null, req.body.titleKk ?? null, req.body.sortOrder ?? null, req.body.active ?? null],
    )).rows);
    if (!row) throw new ApiError(404, 'not_found', 'Группа доп. услуг не найдена.');
    ok(res, row);
  }));

  router.post('/admin/catalog/addons', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    if (req.body.supportsQuantity !== undefined && typeof req.body.supportsQuantity !== 'boolean') throw new ApiError(400,'invalid_request','Проверьте настройку количества.');
    if (req.body.features !== undefined && (!Array.isArray(req.body.features) || !req.body.features.every((item:any)=>typeof item==='string'))) throw new ApiError(400,'invalid_request','Проверьте список того, что входит в услугу.');
    const row = first((await deps.db.query(
      `WITH existing AS (
         SELECT id FROM catalog_addons WHERE (($1::uuid IS NULL AND group_id IS NULL) OR group_id=$1::uuid) AND title_ru=$2 AND deleted_at IS NULL LIMIT 1
       ), updated AS (
         UPDATE catalog_addons SET
           full_description_ru=COALESCE($14,full_description_ru), full_description_kk=COALESCE($15,full_description_kk),
           title_kk=$3, description_ru=$4, description_kk=$5, hint_ru=$6, hint_kk=$7,
           pricing_type=COALESCE($8, pricing_type), price=COALESCE($9, price),
           duration_minutes=COALESCE($10, duration_minutes), paid_separately=COALESCE($11, paid_separately),
           active=COALESCE($12, active), sort_order=COALESCE($13, sort_order),
           supports_quantity=COALESCE($16,supports_quantity), features=COALESCE($17::jsonb,features), updated_at=NOW()
         WHERE id=(SELECT id FROM existing) RETURNING *
       ), inserted AS (
         INSERT INTO catalog_addons
         (group_id, title_ru, title_kk, description_ru, description_kk, hint_ru, hint_kk, pricing_type, price, duration_minutes, paid_separately, active, sort_order, full_description_ru, full_description_kk, supports_quantity, features)
         SELECT $1,$2,$3,$4,$5,$6,$7,COALESCE($8,'fixed'),COALESCE($9,0),COALESCE($10,0),COALESCE($11,FALSE),COALESCE($12,TRUE),COALESCE($13,0),$14,$15,$16,COALESCE($17::jsonb,'[]'::jsonb)
         WHERE NOT EXISTS (SELECT 1 FROM existing)
         RETURNING *
       )
       SELECT * FROM updated UNION ALL SELECT * FROM inserted`,
      [req.body.groupId ?? null, req.body.titleRu, req.body.titleKk ?? null, formatServiceDescription(req.body.descriptionRu) ?? null, formatServiceDescription(req.body.descriptionKk) ?? null, formatServiceDescription(req.body.hintRu) ?? null, formatServiceDescription(req.body.hintKk) ?? null, req.body.pricingType ?? 'fixed', req.body.price ?? 0, req.body.durationMinutes ?? 0, req.body.paidSeparately ?? false, req.body.active ?? true, req.body.sortOrder ?? 0, req.body.fullDescriptionRu ?? null, req.body.fullDescriptionKk ?? null, req.body.supportsQuantity ?? null, req.body.features === undefined ? null : JSON.stringify(req.body.features)],
    )).rows);
    ok(res, row, 201);
  }));

  router.patch('/admin/catalog/addons/:id', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    if (req.body.supportsQuantity !== undefined && typeof req.body.supportsQuantity !== 'boolean') throw new ApiError(400,'invalid_request','Проверьте настройку количества.');
    if (req.body.features !== undefined && (!Array.isArray(req.body.features) || !req.body.features.every((item:any)=>typeof item==='string'))) throw new ApiError(400,'invalid_request','Проверьте список того, что входит в услугу.');
    const row = first((await deps.db.query(
      `UPDATE catalog_addons SET
       full_description_ru=COALESCE($15,full_description_ru), full_description_kk=COALESCE($16,full_description_kk),
       group_id=COALESCE($2,group_id), title_ru=COALESCE($3,title_ru), title_kk=COALESCE($4,title_kk),
       description_ru=COALESCE($5,description_ru), description_kk=COALESCE($6,description_kk),
       hint_ru=COALESCE($7,hint_ru), hint_kk=COALESCE($8,hint_kk),
       pricing_type=COALESCE($9,pricing_type), price=COALESCE($10,price), duration_minutes=COALESCE($11,duration_minutes),
       paid_separately=COALESCE($12,paid_separately), active=COALESCE($13,active), sort_order=COALESCE($14,sort_order),
       supports_quantity=COALESCE($17,supports_quantity), features=COALESCE($18::jsonb,features), updated_at=NOW()
       WHERE id=$1 AND deleted_at IS NULL RETURNING *`,
      [req.params.id, req.body.groupId ?? null, req.body.titleRu ?? null, req.body.titleKk ?? null, formatServiceDescription(req.body.descriptionRu) ?? null, formatServiceDescription(req.body.descriptionKk) ?? null, formatServiceDescription(req.body.hintRu) ?? null, formatServiceDescription(req.body.hintKk) ?? null, req.body.pricingType ?? null, req.body.price ?? null, req.body.durationMinutes ?? null, req.body.paidSeparately ?? null, req.body.active ?? null, req.body.sortOrder ?? null, req.body.fullDescriptionRu ?? null, req.body.fullDescriptionKk ?? null, req.body.supportsQuantity ?? null, req.body.features === undefined ? null : JSON.stringify(req.body.features)],
    )).rows);
    if (!row) throw new ApiError(404, 'not_found', 'Доп. услуга не найдена.');
    ok(res, row);
  }));

  router.delete('/admin/catalog/addons/:id', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const row = first((await deps.db.query(
      `UPDATE catalog_addons SET active=FALSE, deleted_at=COALESCE(deleted_at,NOW()), updated_at=NOW()
       WHERE id=$1 RETURNING *`, [req.params.id],
    )).rows);
    if (!row) throw new ApiError(404, 'not_found', 'Доп. услуга не найдена.');
    await recordAudit('addon.deleted', 'addon', String(req.params.id), {}, req.user?.id);
    ok(res, row);
  }));

  router.post('/admin/service-zones', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const row = first((await deps.db.query(
      `INSERT INTO service_zones (name_ru, name_kk, city, polygon, active)
       VALUES ($1,$2,$3,$4,COALESCE($5,TRUE))
       ON CONFLICT (city, name_ru) DO UPDATE SET
         name_kk=EXCLUDED.name_kk, polygon=EXCLUDED.polygon, active=EXCLUDED.active
       RETURNING *`,
      [req.body.nameRu, req.body.nameKk ?? null, req.body.city, req.body.polygon == null ? null : JSON.stringify(req.body.polygon), req.body.active ?? true],
    )).rows);
    ok(res, row, 201);
  }));

  router.patch('/admin/service-zones/:id', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const row = first((await deps.db.query(
      `UPDATE service_zones SET
       name_ru=COALESCE($2,name_ru), name_kk=COALESCE($3,name_kk), city=COALESCE($4,city),
       polygon=COALESCE($5,polygon), active=COALESCE($6,active)
       WHERE id=$1 RETURNING *`,
      [req.params.id, req.body.nameRu ?? null, req.body.nameKk ?? null, req.body.city ?? null, req.body.polygon == null ? null : JSON.stringify(req.body.polygon), req.body.active ?? null],
    )).rows);
    if (!row) throw new ApiError(404, 'not_found', 'Зона не найдена.');
    ok(res, row);
  }));

  router.post('/admin/connected-houses', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const row = first((await deps.db.query(
      `INSERT INTO connected_houses
       (city, street_ru, street_kk, house, residential_complex_ru, residential_complex_kk, zone_id, latitude, longitude, active)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,COALESCE($10,TRUE))
       ON CONFLICT (city, street_ru, house) DO UPDATE SET
         street_kk=EXCLUDED.street_kk,
         residential_complex_ru=EXCLUDED.residential_complex_ru,
         residential_complex_kk=EXCLUDED.residential_complex_kk,
         zone_id=EXCLUDED.zone_id,
         latitude=EXCLUDED.latitude,
         longitude=EXCLUDED.longitude,
         active=EXCLUDED.active
       RETURNING *`,
      [req.body.city, req.body.streetRu, req.body.streetKk ?? null, req.body.house, req.body.residentialComplexRu ?? null, req.body.residentialComplexKk ?? null, req.body.zoneId ?? null, req.body.latitude ?? null, req.body.longitude ?? null, req.body.active ?? true],
    )).rows);
    ok(res, row, 201);
  }));

  router.patch('/admin/connected-houses/:id', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const row = first((await deps.db.query(
      `UPDATE connected_houses SET
       city=COALESCE($2,city), street_ru=COALESCE($3,street_ru), street_kk=COALESCE($4,street_kk),
       house=COALESCE($5,house), residential_complex_ru=COALESCE($6,residential_complex_ru),
       residential_complex_kk=COALESCE($7,residential_complex_kk), zone_id=COALESCE($8,zone_id),
       latitude=COALESCE($9,latitude), longitude=COALESCE($10,longitude), active=COALESCE($11,active)
       WHERE id=$1 RETURNING *`,
      [req.params.id, req.body.city ?? null, req.body.streetRu ?? null, req.body.streetKk ?? null, req.body.house ?? null, req.body.residentialComplexRu ?? null, req.body.residentialComplexKk ?? null, req.body.zoneId ?? null, req.body.latitude ?? null, req.body.longitude ?? null, req.body.active ?? null],
    )).rows);
    if (!row) throw new ApiError(404, 'not_found', 'Дом не найден.');
    ok(res, row);
  }));

  router.post('/admin/checklist-templates', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const row = first((await deps.db.query(
      `INSERT INTO checklist_templates (package_id, title_ru, title_kk, active)
       VALUES ($1,$2,$3,COALESCE($4,TRUE)) RETURNING *`,
      [req.body.packageId ?? null, req.body.titleRu, req.body.titleKk ?? null, req.body.active ?? true],
    )).rows);
    ok(res, row, 201);
  }));

  router.patch('/admin/checklist-templates/:id', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const row = first((await deps.db.query(
      `UPDATE checklist_templates SET
       package_id=COALESCE($2,package_id), title_ru=COALESCE($3,title_ru), title_kk=COALESCE($4,title_kk), active=COALESCE($5,active)
       WHERE id=$1 RETURNING *`,
      [req.params.id, req.body.packageId ?? null, req.body.titleRu ?? null, req.body.titleKk ?? null, req.body.active ?? null],
    )).rows);
    if (!row) throw new ApiError(404, 'not_found', 'Шаблон чек-листа не найден.');
    ok(res, row);
  }));

  router.post('/admin/checklist-templates/:id/items', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const row = first((await deps.db.query(
      `INSERT INTO checklist_template_items (template_id, title_ru, title_kk, sort_order)
       VALUES ($1,$2,$3,COALESCE($4,0)) RETURNING *`,
      [req.params.id, req.body.titleRu, req.body.titleKk ?? null, req.body.sortOrder ?? 0],
    )).rows);
    ok(res, row, 201);
  }));

  router.patch('/admin/checklist-template-items/:id', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const row = first((await deps.db.query(
      `UPDATE checklist_template_items SET
       title_ru=COALESCE($2,title_ru), title_kk=COALESCE($3,title_kk), sort_order=COALESCE($4,sort_order)
       WHERE id=$1 RETURNING *`,
      [req.params.id, req.body.titleRu ?? null, req.body.titleKk ?? null, req.body.sortOrder ?? null],
    )).rows);
    if (!row) throw new ApiError(404, 'not_found', 'Пункт шаблона не найден.');
    ok(res, row);
  }));

  router.post('/admin/banners', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    if (typeof req.body.titleRu !== 'string' || !req.body.titleRu.trim()) throw new ApiError(400, 'invalid_request', 'Укажите заголовок баннера.');
    const row = first((await deps.db.query(
      `INSERT INTO banners
       (title_ru, title_kk, description_ru, description_kk, image_file_id, target_type, target_value, placement, sort_order, active, image_url, subtitle_ru, subtitle_kk, cta_label_ru, cta_label_kk)
       VALUES ($1,$2,$3,$4,$5,COALESCE($6,'modal'),$7,COALESCE($8,'home_top'),COALESCE($9,0),COALESCE($10,TRUE),$11,$12,$13,$14,$15)
       RETURNING *`,
      [req.body.titleRu, req.body.titleKk ?? null, req.body.descriptionRu ?? null, req.body.descriptionKk ?? null, req.body.imageFileId ?? null, req.body.targetType ?? 'modal', req.body.targetValue ?? null, req.body.placement ?? 'home_top', req.body.sortOrder ?? 0, req.body.active ?? true, req.body.imageUrl ?? null, req.body.subtitleRu ?? null, req.body.subtitleKk ?? null, req.body.ctaLabelRu ?? null, req.body.ctaLabelKk ?? null],
    )).rows);
    ok(res, row, 201);
  }));

  router.patch('/admin/banners/:id', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    if (req.body.titleRu !== undefined && (typeof req.body.titleRu !== 'string' || !req.body.titleRu.trim())) throw new ApiError(400, 'invalid_request', 'Укажите заголовок баннера.');
    const row = first((await deps.db.query(
      `UPDATE banners SET
       title_ru=COALESCE($2,title_ru), title_kk=COALESCE($3,title_kk),
       description_ru=COALESCE($4,description_ru), description_kk=COALESCE($5,description_kk),
       image_file_id=COALESCE($6,image_file_id), target_type=COALESCE($7,target_type), target_value=COALESCE($8,target_value),
       placement=COALESCE($9,placement), sort_order=COALESCE($10,sort_order), active=COALESCE($11,active),
       image_url=COALESCE($12,image_url), subtitle_ru=COALESCE($13,subtitle_ru), subtitle_kk=COALESCE($14,subtitle_kk), cta_label_ru=COALESCE($15,cta_label_ru), cta_label_kk=COALESCE($16,cta_label_kk), updated_at=NOW()
       WHERE id=$1 RETURNING *`,
      [req.params.id, req.body.titleRu ?? null, req.body.titleKk ?? null, req.body.descriptionRu ?? null, req.body.descriptionKk ?? null, req.body.imageFileId ?? null, req.body.targetType ?? null, req.body.targetValue ?? null, req.body.placement ?? null, req.body.sortOrder ?? null, req.body.active ?? null, req.body.imageUrl ?? null, req.body.subtitleRu ?? null, req.body.subtitleKk ?? null, req.body.ctaLabelRu ?? null, req.body.ctaLabelKk ?? null],
    )).rows);
    if (!row) throw new ApiError(404, 'not_found', 'Баннер не найден.');
    ok(res, row);
  }));

  router.delete('/admin/banners/:id', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const result = await deps.db.query('DELETE FROM banners WHERE id=$1 RETURNING id', [req.params.id]);
    if (!result.rowCount) throw new ApiError(404, 'not_found', 'Баннер не найден.');
    ok(res, {deleted: true});
  }));

  router.post('/admin/promotions', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    validatePromotionBody(req.body);
    const row = first((await deps.db.query(
      `INSERT INTO promotions
       (title_ru, title_kk, description_ru, description_kk, package_id, reward_type, reward_value, max_bonus_spend_percent, once_per_customer, banner_file_id, active, starts_at, ends_at, presentation)
       VALUES ($1,$2,$3,$4,$5,COALESCE($6,'fixed'),COALESCE($7,0),$8,COALESCE($9,FALSE),$10,COALESCE($11,TRUE),$12,$13,$14::jsonb)
       RETURNING *`,
      [req.body.titleRu, req.body.titleKk ?? null, req.body.descriptionRu ?? null, req.body.descriptionKk ?? null, req.body.packageId || null, req.body.rewardType ?? 'fixed', req.body.rewardValue ?? 0, req.body.maxBonusSpendPercent ?? null, req.body.oncePerCustomer ?? false, req.body.bannerFileId ?? null, req.body.active ?? true, req.body.startsAt ?? null, req.body.endsAt ?? null, JSON.stringify(req.body.presentation ?? {})],
    )).rows);
    ok(res, row, 201);
  }));

  router.patch('/admin/promotions/:id', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    validatePromotionBody(req.body,true);
    const row = first((await deps.db.query(
      `UPDATE promotions SET
       title_ru=COALESCE($2,title_ru), title_kk=COALESCE($3,title_kk),
       description_ru=COALESCE($4,description_ru), description_kk=COALESCE($5,description_kk),
       package_id=CASE WHEN $15::boolean THEN $6::uuid ELSE package_id END, reward_type=COALESCE($7,reward_type),
       reward_value=COALESCE($8,reward_value), max_bonus_spend_percent=COALESCE($9,max_bonus_spend_percent),
       once_per_customer=COALESCE($10,once_per_customer), banner_file_id=COALESCE($11,banner_file_id),
       active=COALESCE($12,active), starts_at=CASE WHEN $17 THEN $13::timestamptz ELSE starts_at END, ends_at=CASE WHEN $18 THEN $14::timestamptz ELSE ends_at END, presentation=presentation || $16::jsonb, updated_at=NOW()
       WHERE id=$1 AND deleted_at IS NULL RETURNING *`,
      [
        req.params.id,
        req.body.titleRu ?? null,
        req.body.titleKk ?? null,
        req.body.descriptionRu ?? null,
        req.body.descriptionKk ?? null,
        req.body.packageId || null,
        req.body.rewardType ?? null,
        req.body.rewardValue ?? null,
        req.body.maxBonusSpendPercent ?? null,
        req.body.oncePerCustomer ?? null,
        req.body.bannerFileId ?? null,
        req.body.active ?? null,
        req.body.startsAt ?? null,
        req.body.endsAt ?? null,
        Object.prototype.hasOwnProperty.call(req.body,'packageId'),
        JSON.stringify(req.body.presentation ?? {}),
        Object.prototype.hasOwnProperty.call(req.body,'startsAt'),
        Object.prototype.hasOwnProperty.call(req.body,'endsAt'),
      ],
    )).rows);
    if (!row) throw new ApiError(404, 'not_found', 'Акция не найдена.');
    ok(res, row);
  }));

  router.delete('/admin/promotions/:id', auth(['admin', 'superadmin']), asyncHandler(async (req,res)=>{
    const result=await deps.db.query('UPDATE promotions SET active=FALSE,deleted_at=NOW(),updated_at=NOW() WHERE id=$1 AND deleted_at IS NULL RETURNING id',[req.params.id]);
    if(!result.rowCount) throw new ApiError(404,'not_found','Акция не найдена.');
    ok(res,{deleted:true});
  }));

  router.post('/admin/content-pages', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const row = first((await deps.db.query(
      `INSERT INTO content_pages (slug, title_ru, title_kk, body_ru, body_kk, kind, active, presentation)
       VALUES ($1,$2,$3,$4,$5,COALESCE($6,'info'),COALESCE($7,TRUE),COALESCE($8,'{}'::jsonb))
       ON CONFLICT (slug) DO UPDATE SET
         title_ru=EXCLUDED.title_ru,
         title_kk=EXCLUDED.title_kk,
         body_ru=EXCLUDED.body_ru,
         body_kk=EXCLUDED.body_kk,
         kind=EXCLUDED.kind,
         active=EXCLUDED.active,
         presentation=content_pages.presentation || EXCLUDED.presentation,
         updated_at=NOW()
       RETURNING *`,
      [
        req.body.slug,
        req.body.titleRu,
        req.body.titleKk ?? null,
        req.body.bodyRu,
        req.body.bodyKk ?? null,
        req.body.kind ?? 'info',
        req.body.active ?? true,
        req.body.presentation ?? {},
      ],
    )).rows);
    ok(res, row, 201);
  }));

  router.patch('/admin/content-pages/:slug', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const row = first((await deps.db.query(
      `UPDATE content_pages SET
       title_ru=COALESCE($2,title_ru), title_kk=COALESCE($3,title_kk),
       body_ru=COALESCE($4,body_ru), body_kk=COALESCE($5,body_kk),
       kind=COALESCE($6,kind), active=COALESCE($7,active), updated_at=NOW()
       WHERE slug=$1 RETURNING *`,
      [
        req.params.slug,
        req.body.titleRu ?? null,
        req.body.titleKk ?? null,
        req.body.bodyRu ?? null,
        req.body.bodyKk ?? null,
        req.body.kind ?? null,
        req.body.active ?? null,
      ],
    )).rows);
    if (!row) throw new ApiError(404, 'not_found', 'Страница не найдена.');
    ok(res, row);
  }));

  router.patch('/admin/:section/:id/active', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const activeTables: Record<string, string> = {
      packages: 'catalog_packages',
      addons: 'catalog_addons',
      addonGroups: 'addon_groups',
      banners: 'banners',
      promotions: 'promotions',
      contentPages: 'content_pages',
      zones: 'service_zones',
      houses: 'connected_houses',
    };
    const table = activeTables[String(req.params.section)];
    if (!table) throw new ApiError(404, 'not_found', 'Раздел не найден.');
    const active = req.body.active;
    if (typeof active !== 'boolean') throw new ApiError(400, 'invalid_request', 'Передайте active: true или false.');
    const updatedTables = new Set(['catalog_packages', 'catalog_addons', 'addon_groups', 'banners', 'promotions', 'content_pages']);
    const setClause = updatedTables.has(table) ? 'active=$2, updated_at=NOW()' : 'active=$2';
    const row = first((await deps.db.query(
      `UPDATE ${table} SET ${setClause} WHERE id=$1 ${['promotions','addons'].includes(String(req.params.section)) ? 'AND deleted_at IS NULL' : ''} RETURNING *`,
      [req.params.id, active],
    )).rows);
    if (!row) throw new ApiError(404, 'not_found', 'Запись не найдена.');
    ok(res, row);
  }));

  router.get('/admin/cancelled-sales',auth(['admin','superadmin']),asyncHandler(async(req,res)=>{res.set('Cache-Control','no-store');ok(res,await adminCancelledSales(deps.db,req.query));}));

  router.get('/admin/payment-history', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    ok(res, await adminPaymentHistory(deps.db, req.query));
  }));

  router.get('/admin/:section', auth(['admin', 'superadmin']), asyncHandler(async (req, res) => {
    const allowed: Record<string, { table: string; base?: string; search?: string[] }> = {
      orders: { table: 'service_orders' },
      packagePurchases: { table: 'customer_packages' },
      payments: { table: 'payments' },
      complaints: { table: 'complaints', search: ['title', 'body'] },
      reviews: { table: 'reviews', search: ['comment'] },
      checklistReports: { table: 'checklist_reports' },
      photoReports: { table: 'photo_reports' },
      cleaners: { table: 'app_users', base: `role='cleaner' AND deleted_at IS NULL`, search: ['full_name', 'phone', 'email'] },
      users: { table: 'app_users', base: `role='customer'`, search: ['full_name', 'phone', 'email'] },
      preorders: { table: 'preorders' },
      quality: { table: 'quality_check_requests' },
      addressRequests: { table: 'service_address_requests', search: ['city', 'residential_complex', 'address', 'entrance', 'apartment'] },
      payouts: { table: 'payouts' },
      audit: { table: 'audit_logs', search: ['action', 'entity_type', 'entity_id'] },
      zones: { table: 'service_zones', search: ['name_ru', 'name_kk', 'city'] },
      cities: { table: 'city_directory', search: ['name_ru', 'name_kk', 'region'] },
      houses: { table: 'connected_houses', search: ['city', 'street_ru', 'street_kk', 'house', 'residential_complex_ru', 'residential_complex_kk'] },
      checklistTemplates: { table: 'checklist_templates', search: ['title_ru', 'title_kk'] },
      packages: { table: 'catalog_packages', search: ['name_ru', 'name_kk', 'description_ru', 'description_kk'] },
      addons: { table: 'catalog_addons', base: 'deleted_at IS NULL', search: ['title_ru', 'title_kk', 'description_ru', 'description_kk', 'hint_ru', 'hint_kk'] },
      addonGroups: { table: 'addon_groups', search: ['title_ru', 'title_kk'] },
      banners: { table: 'banners', search: ['title_ru', 'title_kk', 'description_ru', 'description_kk'] },
      promotions: { table: 'promotions', base: 'deleted_at IS NULL', search: ['title_ru', 'title_kk', 'description_ru', 'description_kk'] },
      promotionRedemptions: { table: 'promotion_redemptions' },
      contentPages: { table: 'content_pages', search: ['slug', 'title_ru', 'title_kk', 'body_ru', 'body_kk', 'kind'] },
      videoViews: { table: 'video_views', search: ['video_id', 'audience_type'] },
    };
    const section = String(req.params.section);
    const config = allowed[section];
    if (!config) throw new ApiError(404, 'not_found', 'Раздел не найден.');
    const { limit, offset } = pageParams(req.query);
    const specialList = buildAdminListQuery(section, req.query, limit, offset);
    if (specialList) {
      ok(res, (await deps.db.query(specialList.sql, specialList.values)).rows);
      return;
    }
    const filters: string[] = [];
    const values: unknown[] = [];
    if (config.base) filters.push(config.base);
    if (req.query.status) {
      values.push(String(req.query.status));
      filters.push(`status::text=$${values.length}`);
    }
    if (req.query.dateFrom) {
      values.push(String(req.query.dateFrom));
      filters.push(`created_at >= $${values.length}::timestamptz`);
    }
    if (req.query.dateTo) {
      values.push(String(req.query.dateTo));
      filters.push(`created_at <= $${values.length}::timestamptz`);
    }
    if (req.query.search && config.search?.length) {
      values.push(`%${String(req.query.search)}%`);
      filters.push(`(${config.search.map((column) => `${column} ILIKE $${values.length}`).join(' OR ')})`);
    }
    values.push(limit, offset);
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    ok(res, (await deps.db.query(
      `SELECT ${req.params.section === 'banners' ? 'banners.*, COALESCE(banners.image_url,(SELECT public_url FROM files WHERE id=banners.image_file_id)) AS image_url' : '*'} FROM ${config.table} ${where} ORDER BY created_at DESC LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values,
    )).rows);
  }));

  const recoverOnlinePayments = async () => {
    if (!bccReady() || bccConfig().test) return {checked: 0, errors: {}};
    return recoverBccPayments(deps.db, async (payment) => {
      if (payment.status === 'paid') {
        await applyPaidPayment(payment);
        return;
      }
      const result = await reconcileBccPayment(deps.db,deps.paymentGateway,payment,sendBccRecoveryStatus,true);
      if (result.payment.status !== 'paid') return;
      await applyPaidPayment(result.payment);
      await recordPaymentEvent(deps.db,{
        paymentId:payment.id,provider:'bcc',eventType:'verified_status',status:'paid',
        idempotencyKey:`bcc:${payment.id}:paid`,payload:{testMode:false,source:'scheduled_recovery'},
      });
    });
  };
  const reconcileKaspiSwitches=async()=>{
    await checkDeadlines(deps.db,deps.notifications,syncDirect,cashier.cancelOverdue);
    await cashier.reconcileSwitched(async(id,number,late)=>{
    await deps.notifications.createAdminEvent({event:'new_payment',titleRu:late?'Оплата после отмены':'Две оплаты Kaspi',
      bodyRu:late?'Платёж №'+number+' поступил по старой ссылке после отмены. Проверьте возврат.':'Платёж №'+number+' оплачен по ссылке и удалённому счёту. Проверьте возврат.',
      targetType:'payment',targetId:id,dedupeKey:'kaspi-double-'+id});
  });
  };
  return {router, recoverOnlinePayments,reconcileKaspiSwitches,recoverDirect};
}

function buildAdminListQuery(section: string, query: any, limit: number, offset: number) {
  const values: unknown[] = [];
  const filters: string[] = [];
  const addCommon = (alias: string, searchColumns: string[] = []) => {
    if (query.status) {
      values.push(String(query.status));
      filters.push(`${alias}.status::text=$${values.length}`);
    }
    if (query.dateFrom) {
      values.push(String(query.dateFrom));
      filters.push(`${alias}.created_at >= $${values.length}::timestamptz`);
    }
    if (query.dateTo) {
      values.push(String(query.dateTo));
      filters.push(`${alias}.created_at <= $${values.length}::timestamptz`);
    }
    if (query.search && searchColumns.length) {
      values.push(`%${String(query.search)}%`);
      filters.push(`(${searchColumns.map((column) => `${column} ILIKE $${values.length}`).join(' OR ')})`);
    }
  };
  const done = (select: string, order = 'created_at DESC') => {
    values.push(limit, offset);
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    return {
      sql: `${select} ${where} ORDER BY ${order} LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values,
    };
  };
  if (section === 'complaints') {
    addCommon('c', ['c.title', 'c.body', 'cu.full_name', 'cu.phone', 'o.numeric_id::text']);
    return done(`SELECT c.*,cu.full_name AS customer_name,cu.phone AS customer_phone,
      cl.full_name AS cleaner_name,cl.phone AS cleaner_phone,
      o.numeric_id AS order_number,o.scheduled_date,o.start_time,o.end_time,o.status AS order_status,o.estimated_duration_minutes,
      ca.city,ca.street,ca.house,ca.apartment,COALESCE(o.area,ca.verified_area,ca.area) AS area
      FROM complaints c LEFT JOIN app_users cu ON cu.id=c.customer_id
      LEFT JOIN service_orders o ON o.id=c.order_id
      LEFT JOIN app_users cl ON cl.id=COALESCE(c.cleaner_id,o.cleaner_id)
      LEFT JOIN customer_addresses ca ON ca.id=o.address_id`, 'c.created_at DESC');
  }
  if (section === 'orders') {
    filters.push('cu.store_review_only IS NOT TRUE');
    addCommon('o', ['o.numeric_id::text', 'cu.full_name', 'cu.phone', 'cl.full_name', 'cl.phone', 'ca.street', 'ca.house']);
    return done(
      `SELECT o.*, ${debtSql} AS is_unpaid, ${addonDebtSql} AS addon_debt, COALESCE((SELECT jsonb_agg(jsonb_build_object('cleaner_id',tm.cleaner_id,'name',tu.full_name,
        'phone',tu.phone,'status',tm.status,'area',tm.allocated_area,'slot',tm.slot_number) ORDER BY tm.slot_number)
        FROM order_team_members tm LEFT JOIN app_users tu ON tu.id=tm.cleaner_id WHERE tm.order_id=o.id),'[]'::jsonb) AS team_members, cu.full_name AS customer_name, cu.phone AS customer_phone,
              cl.full_name AS cleaner_name, cl.phone AS cleaner_phone,
              ca.city, ca.settlement, ca.street, ca.house, ca.apartment, ca.entrance, ca.floor, ca.intercom, ca.access_comment, ca.verified_area,
              pkg.name_ru AS package_name_ru, cp.total_cleanings, cp.available_cleanings,
              COALESCE((SELECT p.status FROM payments p WHERE p.order_id=o.id ORDER BY p.created_at DESC LIMIT 1),
                (SELECT p.status FROM payments p WHERE p.id=cp.purchase_payment_id)) AS latest_payment_status,
              COALESCE((SELECT json_agg(json_build_object('id',oa.id,'key',a.id,'label',a.title_ru,'quantity',oa.quantity,
                'price',oa.price,'durationMinutes',oa.duration_minutes,'paymentStatus',oa.payment_status,'separatePayment',oa.paid_separately))
                FROM order_addons oa JOIN catalog_addons a ON a.id=oa.addon_id WHERE oa.order_id=o.id),'[]'::json) AS addons
       FROM service_orders o
       JOIN app_users cu ON cu.id=o.customer_id
       LEFT JOIN app_users cl ON cl.id=o.cleaner_id
       LEFT JOIN customer_addresses ca ON ca.id=o.address_id
       LEFT JOIN catalog_packages pkg ON pkg.id=o.package_id
       LEFT JOIN customer_packages cp ON cp.id=o.customer_package_id`,
      'o.created_at DESC, o.id DESC',
    );
  }
  if (section === 'packagePurchases') {
    filters.push('cu.store_review_only IS NOT TRUE');
    addCommon('cp',['cu.full_name','cu.phone','pkg.name_ru']);
    return done(`SELECT cp.*, cp.id AS customer_package_id, 'package_purchase' AS view_kind,
      cu.full_name AS customer_name,cu.phone AS customer_phone,pkg.name_ru AS package_name_ru,
      ca.city,ca.street,ca.house,ca.apartment,ca.area,ca.entrance,ca.floor,ca.intercom,ca.access_comment,
      pay.numeric_id,pay.id AS payment_id,pay.status AS latest_payment_status,
      COALESCE(pay.amount,0) AS total_amount,COALESCE(pay.bonus_amount,0) AS bonus_spent,
      CASE WHEN pay.status='paid' THEN 0 ELSE COALESCE(pay.amount,0) END AS payable_amount
      FROM customer_packages cp JOIN app_users cu ON cu.id=cp.customer_id
      LEFT JOIN catalog_packages pkg ON pkg.id=cp.package_id
      LEFT JOIN customer_addresses ca ON ca.id=cp.address_id
      LEFT JOIN LATERAL (SELECT * FROM payments p WHERE p.customer_package_id=cp.id ORDER BY p.created_at DESC,p.id DESC LIMIT 1) pay ON TRUE`,
      'cp.created_at DESC,cp.id DESC');
  }
  if (section === 'payments') {
    filters.push('u.store_review_only IS NOT TRUE');
    addCommon('p', ['p.numeric_id::text', 'u.full_name', 'u.phone', 'o.numeric_id::text', 'pkg.name_ru', 'g.id::text', 'g.recipient_phone']);
    return done(
      `SELECT p.*, g.id AS gift_certificate_id, g.recipient_phone AS gift_recipient_phone, approver.full_name AS approved_by_name, u.full_name AS customer_name, u.phone AS customer_phone,
              o.numeric_id AS order_number, cp.id AS package_purchase_id, pkg.name_ru AS package_name_ru,
              ca.city, ca.settlement, ca.street, ca.house, ca.apartment, ca.area, ca.verified_area
       FROM payments p
       LEFT JOIN app_users u ON u.id=p.customer_id
       LEFT JOIN gift_certificates g ON g.payment_id=p.id
       LEFT JOIN app_users approver ON approver.id=p.approved_by
       LEFT JOIN service_orders o ON o.id=p.order_id
       LEFT JOIN customer_packages cp ON cp.id=p.customer_package_id
       LEFT JOIN catalog_packages pkg ON pkg.id=COALESCE(cp.package_id,o.package_id)
       LEFT JOIN customer_addresses ca ON ca.id=COALESCE(cp.address_id,o.address_id)`,
      'p.created_at DESC',
    );
  }
  if (section === 'preorders') {
    filters.push('u.store_review_only IS NOT TRUE');
    addCommon('pr', ['u.full_name', 'u.phone', 'pkg.name_ru', 'ca.street', 'ca.house']);
    return done(
      `SELECT pr.*, u.full_name AS customer_name, u.phone AS customer_phone,
              ca.city, ca.settlement, ca.street, ca.house, ca.apartment,
              pkg.name_ru AS package_name_ru, pay.status AS payment_status, pay.amount AS payment_amount
       FROM preorders pr
       JOIN app_users u ON u.id=pr.customer_id
       LEFT JOIN customer_addresses ca ON ca.id=pr.address_id
       LEFT JOIN catalog_packages pkg ON pkg.id=pr.package_id
       LEFT JOIN payments pay ON pay.id=pr.payment_id`,
      'pr.created_at DESC',
    );
  }
  if (section === 'quality') {
    addCommon('q', ['u.full_name', 'u.phone', 'ca.street', 'ca.house']);
    return done(
      `SELECT q.*, q.status AS review_status,
              to_char(q.scheduled_at AT TIME ZONE 'Asia/Almaty','DD.MM.YYYY') AS "preferredDate",
              to_char(q.scheduled_at AT TIME ZONE 'Asia/Almaty','HH24:MI') AS "preferredTime",
              CASE WHEN q.status IN ('pending','scheduled') THEN 'open' ELSE q.status::text END AS status,
              u.full_name AS customer_name, u.phone AS customer_phone,
              ca.city, ca.settlement, ca.street, ca.house, ca.apartment, ca.area, ca.verified_area,
              cp.id AS package_purchase_id, pkg.name_ru AS package_name_ru,
              ${areaPlanEvidenceColumns}
       FROM quality_check_requests q
       JOIN app_users u ON u.id=q.customer_id
       LEFT JOIN customer_addresses ca ON ca.id=q.address_id
       LEFT JOIN files f ON f.id=q.document_file_id
       ${areaPlanEvidenceJoin}
       LEFT JOIN customer_packages cp ON cp.id=q.customer_package_id
       LEFT JOIN catalog_packages pkg ON pkg.id=cp.package_id`,
      'q.created_at DESC',
    );
  }
  if (section === 'payouts') {
    addCommon('p', ['u.full_name', 'u.phone', 'u.numeric_id::text']);
    return done(
      `SELECT p.*, u.numeric_id AS cleaner_number, u.full_name AS cleaner_name, u.phone AS cleaner_phone,
              cp.city, cp.registration_status, cp.verification_status
       FROM payouts p
       JOIN app_users u ON u.id=p.cleaner_id
       LEFT JOIN cleaner_profiles cp ON cp.user_id=u.id`,
      'p.created_at DESC',
    );
  }
  if (section === 'checklistReports') {
    addCommon('cr', ['o.numeric_id::text', 'cu.full_name', 'cu.phone', 'cl.full_name', 'cl.phone', 'pkg.name_ru']);
    return done(
      `SELECT cr.*, o.numeric_id AS order_number, o.scheduled_date, o.start_time, o.end_time, o.status AS order_status,
              cu.full_name AS customer_name, cu.phone AS customer_phone,
              cl.full_name AS cleaner_name, cl.phone AS cleaner_phone,
              pkg.name_ru AS package_name_ru
       FROM checklist_reports cr
       JOIN service_orders o ON o.id=cr.order_id
       JOIN app_users cu ON cu.id=o.customer_id
       LEFT JOIN app_users cl ON cl.id=cr.cleaner_id
       LEFT JOIN catalog_packages pkg ON pkg.id=o.package_id`,
      'cr.created_at DESC',
    );
  }
  if (section === 'checklistTemplates') {
    addCommon('ct', ['ct.title_ru', 'ct.title_kk', 'pkg.name_ru']);
    return done(
      `SELECT ct.*, pkg.name_ru AS package_name_ru, COALESCE(items.value,'[]'::json) AS items
       FROM checklist_templates ct
       LEFT JOIN catalog_packages pkg ON pkg.id=ct.package_id
       LEFT JOIN LATERAL (
         SELECT json_agg(json_build_object('id',cti.id,'title_ru',cti.title_ru,
           'title_kk',cti.title_kk,'sort_order',cti.sort_order) ORDER BY cti.sort_order,cti.id) AS value
         FROM checklist_template_items cti WHERE cti.template_id=ct.id
       ) items ON TRUE`,
      'ct.title_ru ASC',
    );
  }
  if (section === 'audit') {
    addCommon('al', ['al.action', 'al.entity_type', 'al.entity_id', "al.payload->>'actorName'", "al.payload->>'customerId'", "al.payload->>'requestId'", 'u.full_name', 'u.phone', 'u.email', 'u.numeric_id::text']);
    return done(
      `SELECT al.*, u.numeric_id AS actor_number, CASE WHEN al.payload->>'actorKind'='bot' THEN 'Бот MooonAI' ELSE u.full_name END AS actor_name,
              u.phone AS actor_phone, u.email AS actor_email, u.role AS actor_role
       FROM audit_logs al
       LEFT JOIN app_users u ON u.id=al.actor_id`,
      'al.created_at DESC',
    );
  }
  if (section === 'users') {
    addCommon('u', ['u.numeric_id::text', 'u.full_name', 'u.phone', 'u.email']);
    filters.push(`u.role='customer' AND NOT u.store_review_only`);
    values.push(limit, offset);
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    return {
      sql: `WITH page AS MATERIALIZED (
              SELECT u.id, u.created_at FROM app_users u ${where}
              ORDER BY u.created_at DESC,u.id DESC LIMIT $${values.length - 1} OFFSET $${values.length}
            )
            SELECT u.id, u.numeric_id, u.full_name, u.phone, u.email, u.status, u.rating, u.bonus_balance, u.created_at,u.deleted_at,
                   ca.city,ca.street,ca.house,ca.apartment,ca.entrance,ca.floor,ca.residential_complex,COALESCE(ca.verified_area,ca.area) AS area,
                   NULLIF(CONCAT_WS(', ',ca.city,ca.street,ca.house,CASE WHEN ca.apartment IS NOT NULL THEN 'кв. '||ca.apartment END),'') AS address,
                   (SELECT MAX(d.restore_until) FROM account_deletion_requests d WHERE d.user_id=u.id AND d.restored_at IS NULL AND d.anonymized_at IS NULL) AS restore_until,
                   (SELECT COALESCE(jsonb_agg(COALESCE(cp.purchase_config#>>'{packageSnapshot,name_ru}',pkg.name_ru,'Пакет') ORDER BY cp.created_at DESC),'[]'::jsonb)
                     FROM customer_packages cp LEFT JOIN catalog_packages pkg ON pkg.id=cp.package_id WHERE cp.customer_id=u.id) AS package_names,
                   (SELECT COUNT(*)::int FROM customer_packages cp WHERE cp.customer_id=u.id AND EXISTS
                     (SELECT 1 FROM payments p WHERE p.customer_package_id=cp.id AND p.status IN ('paid','refunded'))) AS paid_package_count,
                   (SELECT COALESCE(SUM(p.amount),0) FROM payments p WHERE p.customer_id=u.id AND p.status IN ('paid','refunded')) AS paid_total,
                   (SELECT COALESCE(SUM(cp.available_cleanings),0) FROM customer_packages cp WHERE cp.customer_id=u.id
                     AND cp.status IN ('active','frozen') AND EXISTS(SELECT 1 FROM payments p WHERE p.customer_package_id=cp.id AND p.status='paid')) AS remaining_paid_cleanings,
                   (SELECT COUNT(*)::int FROM service_orders o WHERE o.customer_id=u.id) AS orders_count,
                   (SELECT COUNT(*)::int FROM payments pay WHERE pay.customer_id=u.id) AS payments_count
            FROM page JOIN app_users u ON u.id=page.id
            LEFT JOIN LATERAL (SELECT * FROM customer_addresses a WHERE a.user_id=u.id ORDER BY a.is_primary DESC,a.created_at DESC,a.id LIMIT 1) ca ON TRUE
            ORDER BY u.created_at DESC,u.id DESC`,
      values,
    };
  }
  if (section === 'cleaners') {
    addCommon('u', ['u.numeric_id::text', 'u.full_name', 'u.phone', 'u.email']);
    filters.push(`u.role='cleaner' AND u.deleted_at IS NULL AND NOT u.store_review_only`);
    values.push(limit, offset);
    const where = filters.length ? `WHERE ${filters.join(' AND ')}` : '';
    return {
      sql: `SELECT u.id, u.numeric_id, u.full_name, u.phone, u.email, u.status, u.rating, u.created_at,
                   cp.city, cp.registration_status, cp.verification_status, cp.verified_at,cp.work_start_date,
                   cp.home_address, cp.emergency_contact_phone, cp.emergency_contact_relation,
                   (SELECT COALESCE(jsonb_agg(jsonb_build_object('id',d.id,'type',d.type,'url',f.public_url,'status',d.status) ORDER BY d.created_at DESC),'[]'::jsonb)
                    FROM cleaner_documents d LEFT JOIN files f ON f.id=d.file_id WHERE d.cleaner_id=u.id) AS documents,
                   COUNT(DISTINCT o.id)::int AS orders_count
            FROM app_users u
            LEFT JOIN cleaner_profiles cp ON cp.user_id=u.id
            LEFT JOIN cleaner_order_workloads o ON o.cleaner_id=u.id
            ${where}
            GROUP BY u.id, cp.user_id
            ORDER BY u.created_at DESC LIMIT $${values.length - 1} OFFSET $${values.length}`,
      values,
    };
  }
  return null;
}

function extensionFromMime(mime: string): string {
  if (mime === 'image/jpeg') return '.jpg';
  if (mime === 'image/png') return '.png';
  if (mime === 'image/webp') return '.webp';
  if (mime === 'application/pdf') return '.pdf';
  return '';
}

function addMinutes(time: string, minutes: number): string {
  const [h, m] = time.split(':').map(Number);
  const total = (h * 60 + m + minutes) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

async function readBookingLimit(db: Pick<Database,'query'>, now=Date.now()) {
  const result=await db.query("SELECT value FROM app_settings WHERE key='bookingDaysAhead'");
  return bookingLimit(result.rows[0]?.value,now);
}

async function readAppSettings(db: Pick<Database, 'query'>): Promise<Record<string, any>> {
  return (await db.query<{ key: string; value: any }>(`SELECT key, value FROM app_settings`)).rows
    .reduce((acc: Record<string, any>, row) => ({ ...acc, [row.key]: row.value }), {});
}

async function versionFor(db: Database, key: string, sql: string) {
  const row = first<{ count: string; updated_at: string | null }>((await db.query(sql)).rows);
  const payload = { count: Number(row?.count ?? 0), updatedAt: row?.updated_at ?? null };
  return {
    key,
    ...payload,
    version: createHash('sha256').update(JSON.stringify(payload)).digest('hex').slice(0, 16),
  };
}

async function buildAppVersions(db: Database) {
  const sections = await Promise.all([
    versionFor(db, 'settings', `SELECT COUNT(*)::text AS count, MAX(updated_at)::text AS updated_at FROM app_settings`),
    versionFor(db, 'translations', `SELECT COUNT(*)::text AS count, MAX(updated_at)::text AS updated_at FROM translations`),
    versionFor(db, 'packages', `SELECT COUNT(*)::text AS count, MAX(updated_at)::text AS updated_at FROM catalog_packages WHERE active=TRUE`),
    versionFor(db, 'addons', `SELECT COUNT(*)::text AS count, MAX(updated_at)::text AS updated_at FROM catalog_addons WHERE active=TRUE`),
    versionFor(db, 'addonGroups', `SELECT COUNT(*)::text AS count, MAX(updated_at)::text AS updated_at FROM addon_groups WHERE active=TRUE`),
    versionFor(db, 'banners', `SELECT COUNT(*)::text AS count, MAX(updated_at)::text AS updated_at FROM banners WHERE active=TRUE`),
    versionFor(db, 'promotions', `SELECT COUNT(*)::text AS count, MAX(updated_at)::text AS updated_at FROM promotions WHERE active=TRUE`),
    versionFor(db, 'contentPages', `SELECT COUNT(*)::text AS count, MAX(updated_at)::text AS updated_at FROM content_pages WHERE active=TRUE`),
  ]);
  const bySection = sections.reduce<Record<string, Omit<(typeof sections)[number], 'key'>>>((acc, section) => {
    const { key, ...value } = section;
    acc[key] = value;
    return acc;
  }, {});
  return {
    generatedAt: new Date().toISOString(),
    version: createHash('sha256').update(JSON.stringify(bySection)).digest('hex').slice(0, 16),
    sections: bySection,
  };
}

export function buildRuntimeConfig(settings: Record<string, any>) {
  const deepMerge = <T extends Record<string, any>>(defaults: T, override: unknown): T => {
    if (!override || typeof override !== 'object' || Array.isArray(override)) return defaults;
    const out: Record<string, any> = { ...defaults };
    for (const [key, value] of Object.entries(override as Record<string, any>)) {
      if (value === undefined) continue;
      out[key] = value && typeof value === 'object' && !Array.isArray(value) && defaults[key] && typeof defaults[key] === 'object' && !Array.isArray(defaults[key])
        ? deepMerge(defaults[key], value)
        : value;
    }
    return out as T;
  };
  const featureFlags = deepMerge({
    preordersEnabled: true,
    qualityCheckEnabled: true,
    onlinePaymentEnabled: true,
    kaspiPaymentEnabled: true,
    bonusPaymentEnabled: true,
    cleanerManualAssignmentEnabled: true,
    inAppTrainingEnabled: true,
  }, settings.featureFlags);
  const localization = deepMerge({
    enabledLanguages: settings.enabledLanguages ?? ['ru', 'kk'],
    defaultLanguage: settings.defaultLanguage ?? 'ru',
    translationMode: {
      liveSwitch: true,
      adminEditable: true,
      fallbackLanguage: 'ru',
      dynamicDataLocales: true,
    },
  }, settings.localization ?? { translationMode: settings.translationMode });
  const assignmentRules = deepMerge({
    requireAvailableCleanerForSlot: true,
    useCleanerLocationPriority: true,
    preventTimeOverlap: true,
    reassignOnCleanerConflict: true,
    respectMonthlyAreaLimit: true,
    respectDailyWorkMinutes: true,
    allowOverAreaLimitIfTimeAvailable: true,
  }, settings.assignmentRules);
  const orderRules = deepMerge({
    hidePreorderButtonAfterPreorderOrPackage: true,
    preorderMovesToOrdersOnlyAfterStartAndPayment: true,
    cancelRefundsBonuses: true,
    cancelRemovesPaidAddons: true,
    suppressDuplicateSearchingCleanerNotification: true,
    hideCleanerEarningsFromCleanerApp: true,
    showOnlyAvailableCleanerSlots: true,
    routeHomeEmptyOrderCardToBooking: true,
    blockCleaningOrderUntilPackagePaid: true,
    keepPreordersOutOfOrdersUntilPaid: true,
  }, settings.orderRules);
  const paymentFlow = deepMerge({
    afterInvoiceAction: 'home',
    showPackagePurchaseButtonUntilPaid: true,
    showCleaningOrderButtonOnlyWithAvailableCleanings: true,
    requireBonusCheckbox: true,
    hideExternalInvoiceForZeroPayable: true,
    invoiceAmountUsesPayableAfterBonus: true,
    createInvoiceOnlyAfterExplicitPaymentChoice: true,
    showPaymentBreakdownEverywhere: true,
  }, settings.paymentFlow);
  const addressSearch = deepMerge({
    primaryProvider: 'osm',
    fallbackProvider: 'yandex',
    fallbackOnlyOnEmptyOrError: true,
    cityFromGeolocation: true,
    radiusKm: 50,
    limit: 10,
    excludeOrganizations: true,
    includeResidentialComplexes: true,
    includeStreets: true,
    fillDestinationAutomatically: false,
    fromFieldFormat: 'street_house_settlement',
  }, settings.addressSearch);
  const uiBehavior = deepMerge({
    customerHomeOrderCardAction: 'booking',
    addonSelectionAfterApply: 'pending_orders',
    packageSelectionPosition: 'center',
    bannerFit: 'contain',
    autoRotateImportantBanners: true,
    bottomNavEvenSpacing: true,
    stickyAddonButtons: true,
    noEllipsisForImportantLabels: true,
    hideBackButtonOnBottomTabs: true,
  }, settings.uiBehavior);
  const validationRules = deepMerge({
    areaInput: 'decimal_round_up',
    requireAreaBeforePackage: true,
    requireQualityCheckPhotoAndArea: true,
    addressSearchLimit: 10,
    addressSearchRadiusKm: 50,
    blockQualitySubmitUntilComplete: true,
  }, settings.validationRules);
  const adminNotificationRules = deepMerge({
    enabled: true,
    events: ['new_user', 'new_cleaner', 'new_order', 'new_payment', 'quality_check', 'preorder', 'complaint', 'review', 'payout'],
    deepLinks: true,
    routeByTargetType: true,
  }, settings.adminNotificationRules);
  const contentRules = deepMerge({
    privacyPolicyEditable: true,
    offerEditable: true,
    bannerDetailsModal: true,
    importantBannersAutoRotate: true,
    hideRawImageUrlInModals: true,
  }, settings.contentRules);
  const trainingFlow = deepMerge({
    enabled: true,
    backendStepsEditable: true,
    interactiveMode: true,
    testOrderMode: true,
    resetKey: 'training_v2',
  }, settings.trainingFlow);
  const screenRules = deepMerge({
    ordersTabs: ['orders', 'package_purchases', 'cleaning_visits'],
    adminSortDefault: 'newest_first',
    adminDateFiltersEnabled: true,
    adminShowNumericIdsOnly: true,
    userIdsMode: 'sequential_numeric',
  }, settings.screenRules);
  const customerTierRules = normalizeCustomerTierRules(settings.customerTierRules);
  return {
    rules: {
      minBookingDate: settings.minBookingDate ?? null,
      qualityCheckHours: settings.qualityCheckHours ?? 48,
      bonusPaymentEnabled: settings.bonusPaymentEnabled ?? true,
      defaultBonusMaxPercent: settings.defaultBonusMaxPercent ?? 50,
      customerTierRules,
    },
    backendDriven: {
      featureFlags,
      localization,
      booking: {
        minBookingDate: settings.minBookingDate ?? null,
        slotStartTimes: (Array.isArray(settings.slotStartTimes) ? settings.slotStartTimes : ['10:00', '12:00', '14:00', '16:00', '18:00']).map(String).filter((time:string)=>fitsBookingHours(time,1)),
        requireAvailableCleaner: settings.requireAvailableCleaner ?? true,
        allowCustomTime: settings.allowCustomTime ?? false,
        scrollToPendingAfterAddonSelection: settings.scrollToPendingAfterAddonSelection ?? true,
        cleanerOfferTtlMinutes: settings.cleanerOfferTtlMinutes ?? 2,
        cleanerQuietHoursEnabled: settings.cleanerQuietHoursEnabled ?? false,
        cleanerQuietHoursStart: settings.cleanerQuietHoursStart ?? '23:00',
        cleanerQuietHoursEnd: settings.cleanerQuietHoursEnd ?? '07:00',
      },
      assignmentRules,
      pricing: {
        baseCleaningMinutes: settings.baseCleaningMinutes ?? 0,
        minutesPerM2: settings.minutesPerM2 ?? 1.6,
        defaultBonusMaxPercent: settings.defaultBonusMaxPercent ?? 50,
        allowBonusForPackagePurchase: settings.allowBonusForPackagePurchase ?? false,
        skipZeroAmountInvoice: settings.skipZeroAmountInvoice ?? true,
      },
      orderRules,
      qualityCheck: {
        hours: settings.qualityCheckHours ?? 48,
        requiredAfterPackagePurchase: settings.qualityCheckRequiredAfterPackagePurchase ?? true,
        notificationTitleRu: settings.qualityCheckNotificationTitleRu ?? 'Назначена проверка площади',
        notificationBodyRu: settings.qualityCheckNotificationBodyRu
          ?? 'В течение 48 часов отдел контроля качества приедет к вам для проверки площади. Также вы можете пройти проверку в приложении, загрузив план квартиры.',
        notificationTitleKk: settings.qualityCheckNotificationTitleKk ?? 'Ауданды тексеру тағайындалды',
        notificationBodyKk: settings.qualityCheckNotificationBodyKk
          ?? '48 сағат ішінде сапаны бақылау бөлімі пәтер ауданын тексеру үшін келеді. Сонымен қатар қосымшада пәтер жоспарын жүктеп, тексеруден өте аласыз.',
      },
      navigation: {
        customerTabs: settings.customerTabs ?? ['home', 'orders', 'profile', 'notifications', 'settings'],
        cleanerTabs: settings.cleanerTabs ?? ['home', 'calendar', 'orders', 'messages', 'profile'],
      },
      paymentFlow,
      addressSearch,
      adminNotificationRules,
      uiBehavior,
      contentRules,
      validationRules,
      trainingFlow,
      screenRules,
      customerTierRules,
      errorMessages: settings.errorMessages ?? {},
      appText: settings.appText ?? {},
    },
  };
}

export function buildRuntimeSettingsMeta(settings: Record<string, any>) {
  const runtime = buildRuntimeConfig(settings);
  const section = (key: string, titleRu: string, titleKk: string, fields: Array<Record<string, unknown>>) => ({
    key,
    titleRu,
    titleKk,
    value: (runtime.backendDriven as Record<string, unknown>)[key] ?? settings[key] ?? null,
    fields,
  });
  return {
    version: createHash('sha256').update(JSON.stringify(runtime.backendDriven)).digest('hex').slice(0, 16),
    sections: [
      section('paymentFlow', 'Оплата', 'Төлем', [
        { key: 'afterInvoiceAction', type: 'select', options: ['home', 'orders', 'payments'], ru: 'Куда вести после выставления счета' },
        { key: 'requireBonusCheckbox', type: 'boolean', ru: 'Требовать галочку для оплаты бонусами' },
        { key: 'invoiceAmountUsesPayableAfterBonus', type: 'boolean', ru: 'Выставлять счет только на остаток после бонусов' },
        { key: 'hideExternalInvoiceForZeroPayable', type: 'boolean', ru: 'Не создавать внешний счет при оплате 100% бонусами' },
        { key: 'showPaymentBreakdownEverywhere', type: 'boolean', ru: 'Показывать мини-чек во всех оплатах' },
      ]),
      section('orderRules', 'Заказы', 'Тапсырыстар', [
        { key: 'showOnlyAvailableCleanerSlots', type: 'boolean', ru: 'Показывать только время со свободной уборщицей' },
        { key: 'cancelRefundsBonuses', type: 'boolean', ru: 'Возвращать бонусы при отмене' },
        { key: 'cancelRemovesPaidAddons', type: 'boolean', ru: 'Удалять оплаченные допы при отмене заказа' },
        { key: 'hideCleanerEarningsFromCleanerApp', type: 'boolean', ru: 'Скрывать заработок у уборщицы' },
        { key: 'keepPreordersOutOfOrdersUntilPaid', type: 'boolean', ru: 'Не переносить предварительные записи в заказы до оплаты' },
      ]),
      section('assignmentRules', 'Назначение уборщиц', 'Орындаушыларды тағайындау', [
        { key: 'requireAvailableCleanerForSlot', type: 'boolean', ru: 'Требовать свободную уборщицу для слота' },
        { key: 'useCleanerLocationPriority', type: 'boolean', ru: 'Учитывать близость уборщицы к адресу' },
        { key: 'preventTimeOverlap', type: 'boolean', ru: 'Запрещать пересечение заказов по времени' },
        { key: 'reassignOnCleanerConflict', type: 'boolean', ru: 'Переназначать при конфликте времени' },
        { key: 'allowOverAreaLimitIfTimeAvailable', type: 'boolean', ru: 'Разрешать превышение м2, если хватает времени' },
      ]),
      section('addressSearch', 'Поиск адресов', 'Мекенжай іздеу', [
        { key: 'primaryProvider', type: 'select', options: ['osm', 'yandex'], ru: 'Основной провайдер' },
        { key: 'fallbackProvider', type: 'select', options: ['none', 'osm', 'yandex'], ru: 'Резервный провайдер' },
        { key: 'fallbackOnlyOnEmptyOrError', type: 'boolean', ru: 'Включать резерв только если нет результата или ошибка' },
        { key: 'radiusKm', type: 'number', min: 1, max: 100, ru: 'Радиус поиска, км' },
        { key: 'limit', type: 'number', min: 1, max: 20, ru: 'Количество подсказок' },
        { key: 'excludeOrganizations', type: 'boolean', ru: 'Не показывать заведения' },
        { key: 'includeResidentialComplexes', type: 'boolean', ru: 'Искать ЖК' },
      ]),
      section('uiBehavior', 'Поведение интерфейса', 'Интерфейс әрекеті', [
        { key: 'addonSelectionAfterApply', type: 'select', options: ['pending_orders', 'calendar'], ru: 'Что показывать после выбора допов' },
        { key: 'packageSelectionPosition', type: 'select', options: ['center', 'top'], ru: 'Позиция выбранного пакета' },
        { key: 'bannerFit', type: 'select', options: ['contain', 'cover'], ru: 'Отображение баннеров' },
        { key: 'stickyAddonButtons', type: 'boolean', ru: 'Фиксировать кнопки в модалке допов' },
        { key: 'noEllipsisForImportantLabels', type: 'boolean', ru: 'Не обрезать важные тексты' },
      ]),
      section('trainingFlow', 'Обучение', 'Оқыту', [
        { key: 'enabled', type: 'boolean', ru: 'Включить обучение' },
        { key: 'backendStepsEditable', type: 'boolean', ru: 'Шаги обучения редактируются на backend' },
        { key: 'interactiveMode', type: 'boolean', ru: 'Интерактивное обучение с подсветкой кнопок' },
        { key: 'testOrderMode', type: 'boolean', ru: 'Тестовый заказ в обучении не попадает уборщицам' },
        { key: 'resetKey', type: 'string', ru: 'Ключ версии обучения' },
      ]),
      section('screenRules', 'Экраны админки и приложения', 'Экран ережелері', [
        { key: 'ordersTabs', type: 'string_array', ru: 'Вкладки раздела заказов' },
        { key: 'adminSortDefault', type: 'select', options: ['newest_first', 'oldest_first'], ru: 'Сортировка в админке по умолчанию' },
        { key: 'adminDateFiltersEnabled', type: 'boolean', ru: 'Фильтры дат в админке' },
        { key: 'adminShowNumericIdsOnly', type: 'boolean', ru: 'Показывать числовые ID вместо UUID' },
      ]),
      section('customerTierRules', 'Статусы клиентов', 'Клиент мәртебелері', [
        { key: 'tier', type: 'string', ru: 'Код статуса' },
        { key: 'labelRu', type: 'string', ru: 'Название RU' },
        { key: 'labelKk', type: 'string', ru: 'Название KK' },
        { key: 'minMonthlySpent', type: 'number', min: 0, ru: 'Сумма от, ₸/месяц' },
        { key: 'maxMonthlySpent', type: 'number', min: 0, nullable: true, ru: 'Сумма до, ₸/месяц' },
        { key: 'discountPercent', type: 'number', min: 0, max: 100, ru: 'Скидка статуса, %' },
        { key: 'sortOrder', type: 'number', ru: 'Порядок' },
      ]),
    ],
  };
}

// Lock the current address before accepting another upload. A historical
// approval alone must never carry over after an address change.
async function currentAreaApproval(tx: Pick<Database,'query'>, userId: string, addressId: string | undefined, area: number) {
  const address = (await tx.query(
    `SELECT id,verified_area,area_reverification_required,area_invalidated_at
     FROM customer_addresses WHERE user_id=$1 AND
       (CASE WHEN $2::uuid IS NULL THEN is_primary ELSE id=$2 END)
     ORDER BY updated_at DESC,id LIMIT 1 FOR UPDATE`, [userId,addressId ?? null])).rows[0];
  if (!address && addressId) throw new ApiError(404,'not_found','Адрес не найден.');
  if (!address || address.area_reverification_required || Number(address.verified_area)!==area) return null;
  const last = (await tx.query(
    `SELECT id FROM quality_check_requests WHERE customer_id=$1 AND address_id=$2
     AND status='approved' AND approved_area=$3 AND ($4::timestamptz IS NULL OR updated_at>=$4)
     ORDER BY updated_at DESC LIMIT 1`, [userId,address.id,area,address.area_invalidated_at])).rows[0];
  return {id:last?.id ?? null,address_id:address.id,status:'approved',approved_area:address.verified_area};
}

async function ensurePackageQualityCheck(db: Database, notifications: NotificationService, customerPackageId: string) {
  const settings = await readAppSettings(db);
  if (settings.qualityCheckRequiredAfterPackagePurchase === false) return null;
  const row = first<{
    customer_id: string;
    address_id: string | null;
    area: string | null;
    verified_area: string | null;
  }>((await db.query(
    `SELECT cp.customer_id, cp.address_id, ca.area, ca.verified_area
     FROM customer_packages cp
     LEFT JOIN customer_addresses ca ON ca.id=cp.address_id
     WHERE cp.id=$1`,
    [customerPackageId],
  )).rows);
  if (!row || row.verified_area) return null;
  const existing = first((await db.query(
    `SELECT * FROM quality_check_requests
     WHERE customer_id=$1 AND address_id IS NOT DISTINCT FROM $2::uuid
       AND status IN ('pending','scheduled')
     ORDER BY created_at DESC LIMIT 1`,
    [row.customer_id, row.address_id],
  )).rows);
  const qualityCheck = existing ?? first((await db.query(
    `INSERT INTO quality_check_requests (customer_id, address_id, customer_package_id, requested_area, status)
     VALUES ($1,$2,$3,$4,'pending')
     RETURNING *`,
    [row.customer_id, row.address_id, customerPackageId, row.area],
  )).rows);
  if (!qualityCheck) return null;
  if (existing) return qualityCheck;
  await notifications.create({
    userId: row.customer_id,
    titleRu: 'Загрузите план квартиры',
    titleKk: 'Пәтер жоспарын жүктеңіз',
    bodyRu: 'Для отправки заявки на проверку площади загрузите фото плана квартиры в приложении.',
    bodyKk: 'Ауданды тексеруге өтінім жіберу үшін қосымшада пәтер жоспарының фотосын жүктеңіз.',
    targetType: 'quality_check',
    targetId: (qualityCheck as any).id,
    dedupeKey: `quality-check-package-${customerPackageId}`,
  });
  if (!(qualityCheck as any).document_file_id) return qualityCheck;
  await notifications.createAdminEvent({
    event: 'quality_check',
    titleRu: 'Новая проверка площади',
    titleKk: 'Жаңа аудан тексерісі',
    bodyRu: 'Клиент оплатил пакет, требуется проверка площади.',
    bodyKk: 'Клиент пакет төледі, ауданын тексеру қажет.',
    targetType: 'quality_check',
    targetId: (qualityCheck as any).id,
    dedupeKey: `admin-quality-check-package-${customerPackageId}`,
  });
  return qualityCheck;
}

async function ensureCheckoutCanBeEdited(db:Pick<Database,'query'>,order:any){
  if(!order.customer_package_id || order.status!=='pending_payment')return;
  const held=(await db.query(`SELECT 1 FROM customer_packages
    WHERE id=$1 AND status='pending_payment' AND purchase_config->>'checkoutOrderId'=$2`,
    [order.customer_package_id,order.id])).rows.length;
  if(held)throw new ApiError(409,'checkout_slot_held','Для смены даты отмените неоплаченную покупку и выберите новое время.');
}

async function purchaseTariff(db: Pick<Database,'query'>, purchaseId?: string | null) {
  if (!purchaseId) return undefined;
  return (await db.query(`SELECT COALESCE(cp.purchase_config->'packageSnapshot',to_jsonb(p)) AS tariff
    FROM customer_packages cp JOIN catalog_packages p ON p.id=cp.package_id WHERE cp.id=$1`,[purchaseId])).rows[0]?.tariff;
}

async function estimateOrderDuration(db:Pick<Database,'query'>,order:any,tariff:any){
  if(order.labor_duration_minutes)return Number(order.labor_duration_minutes);
  if(!isPostRenovation(tariff))return Number(order.estimated_duration_minutes)||estimateCleaningDurationMinutes(db,order.address_id,[]);
  const addons=(await db.query(`SELECT duration_minutes,paid_separately FROM order_addons WHERE order_id=$1
    AND requires_customer_approval IS DISTINCT FROM TRUE AND payment_status::text NOT IN ('cancelled','refunded','rejected')`,[order.id])).rows;
  return estimateCleaningDurationMinutes(db,order.address_id,addons,tariff);
}

function addonLaborMinutes(addons: Array<{duration_minutes?:number; quantity?:number; paid_separately?:boolean}>): number {
  return addons.reduce((sum,addon)=>sum+(addon.paid_separately?0:Number(addon.duration_minutes??0)*Number(addon.quantity??1)),0);
}

async function estimateCleaningDurationMinutes(
  db: Pick<Database, 'query'>,
  addressId?: string,
  addons: Array<{ duration_minutes?: number; quantity?: number; paid_separately?:boolean }> = [],
  tariff?: any,
): Promise<number> {
  const settings = await readAppSettings(db);
  const baseMinutes = Number(settings.baseCleaningMinutes ?? 0);
  const minutesPerM2 = Number(settings.minutesPerM2 ?? 1.6);
  const address = addressId
    ? (await db.query<{ area: string; verified_area: string | null }>(
      `SELECT area, verified_area FROM customer_addresses WHERE id=$1`,
      [addressId],
    )).rows[0]
    : null;
  const area = Number(address?.verified_area ?? address?.area ?? 50);
  const addonMinutes = addonLaborMinutes(addons);
  return cleaningDurationMinutes(area, addonMinutes, isPostRenovation(tariff) ? 0 : baseMinutes, isPostRenovation(tariff) ? 25 : minutesPerM2);
}

async function initProviderPayment(
  gateway: PaymentGatewayService,
  paymentResult: { payment: unknown; payableAmount: number },
  req: any,
  description: string,
) {
  const payment = paymentResult.payment as any;
  if (!payment?.id || paymentResult.payableAmount <= 0) return null;
  if (payment.provider === 'kaspi') {
    return gateway.createKaspiInvoice({
      paymentId: payment.id,
      amount: paymentResult.payableAmount,
      phone: payment.invoice_phone ?? req.body.invoicePhone,
      description,
    });
  }
  if (payment.provider === 'bcc') {
    return gateway.createBccPayment({
      paymentId: payment.id,
      amount: paymentResult.payableAmount,
      description,
      clientIp: req.ip,
      language: req.user?.language ?? req.body.language ?? 'ru',
      mInfo: payment.payload?.mInfo ?? req.body.mInfo,
    });
  }
  return null;
}

function formatPaymentAddress(address?: {
  city?: string | null;
  settlement?: string | null;
  street?: string | null;
  house?: string | null;
  apartment?: string | null;
} | null): string {
  if (!address) return 'DomLY service payment';
  const parts = [address.city, address.settlement, address.street, address.house, address.apartment ? `apt ${address.apartment}` : null]
    .filter(Boolean)
    .join(', ');
  return toLatin(parts || 'DomLY service payment');
}

export async function updatePaymentProviderPayload(db: Database, paymentId: string, provider: unknown) {
  await db.query(
    `UPDATE payments SET payload=payload || $2::jsonb ||
      CASE WHEN provider='bcc' AND $2::jsonb->'providerPayload'->>'ORDER' IS NOT NULL
      THEN jsonb_build_object('bccSessionOpenedAt',NOW()) ELSE '{}'::jsonb END,
      external_id=COALESCE($3, external_id), updated_at=NOW() WHERE id=$1`,
    [
      paymentId,
      provider,
      (provider as any)?.externalOrderId
        ?? (provider as any)?.providerResponse?.id
        ?? (provider as any)?.providerResponse?.invoiceId
        ?? (provider as any)?.providerResponse?.paymentId
        ?? null,
    ],
  );
}

export async function recordPaymentEvent(
  db: Database,
  input: {
    paymentId?: string | null;
    provider: string;
    eventType: string;
    status?: string | null;
    externalId?: unknown;
    idempotencyKey?: unknown;
    payload: unknown;
  },
) {
  const payload = input.payload ?? {};
  const explicitKey = input.idempotencyKey ?? (input.externalId ? `${input.eventType}:${input.externalId}` : null);
  const idempotencyKey = String(explicitKey || createHash('sha256').update(JSON.stringify(payload)).digest('hex'));
  await db.query(
    `INSERT INTO payment_events (payment_id, provider, event_type, status, external_id, idempotency_key, payload)
     VALUES ($1,$2::payment_provider,$3,$4::payment_status,$5,$6,$7)
     ON CONFLICT (provider, idempotency_key) DO UPDATE SET
       payment_id=COALESCE(payment_events.payment_id, EXCLUDED.payment_id),
       status=COALESCE(EXCLUDED.status, payment_events.status),
       external_id=COALESCE(EXCLUDED.external_id, payment_events.external_id),
       payload=EXCLUDED.payload`,
    [
      input.paymentId ?? null,
      input.provider,
      input.eventType,
      input.status ?? null,
      input.externalId ? String(input.externalId) : null,
      idempotencyKey,
      payload,
    ],
  );
}

export async function acquirePaymentApplication(db: Database, paymentId: string) {
  return first((await db.query(
    `UPDATE payments
     SET applied_at=NOW(), updated_at=NOW()
     WHERE id=$1 AND applied_at IS NULL AND status='paid'
     RETURNING *`,
    [paymentId],
  )).rows);
}

async function getVisibleOrder(db: Database, orderId: string, user: { id: string; role: string }) {
  const order = first((await db.query(`SELECT * FROM service_orders WHERE id=$1`, [orderId])).rows);
  if (!order) throw new ApiError(404, 'not_found', 'Заказ не найден.');
  const anyOrder = order as any;
  const canSee = ['admin', 'superadmin'].includes(user.role)
    || anyOrder.customer_id === user.id
    || (user.role==='cleaner' && (await db.query('SELECT domly_order_has_cleaner($1,$2) allowed',[orderId,user.id])).rows[0]?.allowed);
  if (!canSee) throw new ApiError(403, 'forbidden', 'Нет доступа к этому заказу.');
  if(user.role==='cleaner') {await personalizeTeamOrders(db,[anyOrder],user.id);anyOrder.report_cleaner_id=user.id;}
  return order;
}

function scoreAddressMatch(query: string, text: string): number {
  if (!query || !text) return 0;
  if (text.includes(query)) return 100 + query.length;
  const tokens = query.split(' ').filter((token) => token.length > 1);
  if (tokens.length === 0) return 0;
  const matched = tokens.filter((token) => text.includes(token)).length;
  if (matched === 0) return 0;
  return matched * 20 - Math.max(0, tokens.length - matched) * 5;
}

function formatHouseLabel(house: any): string {
  const parts = [
    house.residential_complex_ru,
    [house.street_ru ?? house.street_kk, house.house].filter(Boolean).join(', '),
  ].filter(Boolean);
  return parts.length ? parts.join(' · ') : [house.city, house.street_ru, house.house].filter(Boolean).join(', ');
}

function maskValue(value: string): string {
  if (value.length <= 6) return '***';
  return `${value.slice(0, 3)}***${value.slice(-3)}`;
}

async function readBackupStatus() {
  const backupDir = process.env.BACKUP_DIR ?? '/backups';
  const manifestPath = process.env.BACKUP_MANIFEST ?? path.join(backupDir, 'manifest.jsonl');
  const intervalSeconds = Number(process.env.BACKUP_INTERVAL_SECONDS ?? 86400);
  try {
    const raw = await fs.readFile(manifestPath, 'utf8');
    const lines = raw.split('\n').map((line) => line.trim()).filter(Boolean);
    const latest = lines.length ? JSON.parse(lines[lines.length - 1]) : null;
    const createdAt = latest?.createdAt ? parseBackupStamp(String(latest.createdAt)) : null;
    const ageSeconds = createdAt ? Math.floor((Date.now() - createdAt.getTime()) / 1000) : null;
    const staleAfterSeconds = Number.isFinite(intervalSeconds) && intervalSeconds > 0 ? intervalSeconds * 2 : 172800;
    return {
      configured: true,
      manifestPath,
      ok: Boolean(latest) && (ageSeconds == null || ageSeconds <= staleAfterSeconds),
      latest,
      ageSeconds,
      warning: !latest
        ? 'Backup manifest пустой.'
        : ageSeconds != null && ageSeconds > staleAfterSeconds
          ? 'Последний backup старше допустимого интервала.'
          : null,
    };
  } catch (error) {
    return {
      configured: false,
      manifestPath,
      ok: false,
      latest: null,
      ageSeconds: null,
      warning: `Backup manifest не найден или недоступен: ${(error as Error).message}`,
    };
  }
}

function parseBackupStamp(value: string) {
  const match = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z$/);
  if (!match) {
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  const [, year, month, day, hour, minute, second] = match;
  return new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)));
}

// Compatibility for installed Pro clients: own share and own completion state,
// while customer/admin responses retain the complete order and price.
async function personalizeTeamOrders(db:Pick<Database,'query'>,orders:any[],cleanerId:string){
 if(!orders.length)return;
 const members=(await db.query<any>(`SELECT m.*,w.total_amount AS reward_share FROM order_team_members m
   JOIN cleaner_order_workloads w ON w.id=m.order_id AND w.cleaner_id=m.cleaner_id
   WHERE m.order_id=ANY($1::uuid[]) AND m.cleaner_id=$2`,[orders.map(o=>o.id),cleanerId])).rows;
 const byId=new Map(members.map(m=>[m.order_id,m]));
 for(const order of orders){
  const member=byId.get(order.id);if(!member)continue;
  order.primary_cleaner_id=order.cleaner_id;order.cleaner_id=cleanerId;
  order.service_area=order.area;order.area=Number(member.allocated_area);
  order.team_order_status=order.status;order.team_member_status=member.status;
  if(member.status==='completed')order.status='completed';
  order.total_amount=member.reward_share;
 }
}
