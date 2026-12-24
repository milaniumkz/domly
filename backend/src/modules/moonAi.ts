import {packageRenewalStillEligible} from './packageRenewal';
import {applyKaspiCancellation} from './kaspiCancellation';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { env } from '../common/env';
import { ApiError } from '../common/api';
import { FcmService } from './integrations';
import type { Queryable } from '../domain/repositories/UnitOfWork';
import { Database } from '../infrastructure/db/Database';
import type { NotificationService } from './domainServices';
import {MoonMessengerError,sendMessengerFollowup} from './moonMessenger';

export function moonAiReady(): boolean {
  return env.moonAiEnabled && Boolean(env.moonAiChannelUrl && env.moonAiChannelApiKey && env.moonAiWebhookToken);
}
export function verifyMoonToken(headers: Record<string, any>) {
  if (!env.moonAiWebhookToken) throw new ApiError(503,'integration_not_configured','Moon AI не настроен.');
  const token=String(headers['x-moonai-token'] ?? String(headers.authorization ?? '').replace(/^Bearer\s+/i,''));
  const a=Buffer.from(token), b=Buffer.from(env.moonAiWebhookToken);
  if(a.length!==b.length || !timingSafeEqual(a,b)) throw new ApiError(401,'unauthorized','Неверный токен Moon AI.');
}
export const moonV11ChannelUrl = 'https://app.moonai.kz/api/v1/channels/api/messages';

export function verifyMoonChatWebhook(headers: Record<string, any>, rawBody?: Buffer) {
  const signature = headers['x-moonai-signature'];
  if (signature === undefined && env.moonAiChannelUrl !== moonV11ChannelUrl) {
    return verifyMoonToken(headers);
  }
  const stagedKey = env.moonAiChannelUrl === moonV11ChannelUrl ? '' : env.moonAiStagedWebhookKey;
  if (!env.moonAiChannelApiKey && !stagedKey) {
    throw new ApiError(503,'integration_not_configured','Ключ API-канала MoonAI не настроен.');
  }
  if (!rawBody || typeof signature !== 'string' || !/^sha256=[0-9a-f]{64}$/i.test(signature)) {
    throw new ApiError(401,'invalid_moon_signature','Неверная подпись вебхука MoonAI.');
  }
  const supplied = Buffer.from(signature.slice(7),'hex');
  const matches = (key: string) => key && timingSafeEqual(
    createHmac('sha256',key).update(rawBody).digest(), supplied);
  if (matches(env.moonAiChannelApiKey)) return;
  if (matches(stagedKey)) return 'staged' as const;
  throw new ApiError(401,'invalid_moon_signature','Неверная подпись вебхука MoonAI.');
}

export async function ensureAssistantChat(db: Database, customerId: string) {
  return db.transaction(async tx=>{
    const chat=(await tx.query(`INSERT INTO chats(type,customer_id) VALUES('assistant',$1)
      ON CONFLICT(customer_id) WHERE type='assistant' DO UPDATE SET customer_id=EXCLUDED.customer_id RETURNING *`,[customerId])).rows[0];
    await tx.query('INSERT INTO chat_participants(chat_id,user_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[chat.id,customerId]);
    return chat;
  });
}
export async function queueMoonInvoice(db: Database, payment: any, description: string) {
  if(!moonAiReady()) throw new ApiError(503,'integration_not_configured','Автоматическое выставление счёта пока не настроено.');
  const phone=String(payment.invoice_phone ?? '').replace(/\D/g,'');
  if(!/^7\d{10}$/.test(phone)) throw new ApiError(400,'invalid_phone','Укажите корректный номер Kaspi.');
  if(!['pending','invoice_requested'].includes(payment.status) || Number(payment.amount)<=0) throw new ApiError(409,'invalid_payment_status','Счёт уже обработан.');
  const chat=await ensureAssistantChat(db,payment.customer_id);
  const text=`Запрос счета Kaspi от приложения DomLY. phone_number=${phone}; payment_sum=${Number(payment.amount)} KZT; описание: ${description}. Используй подключённую функцию create_order. Не меняй номер или сумму. Не создавай повторный счёт в этом служебном треде. Результат и статус оплаты отправляй в DomLY через настроенный Custom API: phone, amount, status, dateTime, paymentId=${payment.id}. Сохрани paymentId именно этого счёта и передавай его при каждом изменении статуса; не подставляй ID другого счёта. Сообщи клиенту фактический результат.`;
  await db.transaction(async tx=>{
    const current=(await tx.query('SELECT * FROM payments WHERE id=$1 FOR UPDATE',[payment.id])).rows[0];
    if(!current || current.provider!=='kaspi' || current.customer_id!==payment.customer_id || !['pending','invoice_requested'].includes(current.status)) throw new ApiError(409,'invalid_payment_status','Счёт уже обработан.');
    if(Number(current.amount)!==Number(payment.amount) || String(current.invoice_phone).replace(/\D/g,'')!==phone) throw new ApiError(409,'invoice_changed','Данные счёта изменились. Обновите экран.');
    const existing=(await tx.query('SELECT id FROM moon_ai_outbox WHERE dedupe_key=$1',[`invoice:${payment.id}`])).rows[0];
    if(!existing) await tx.query(`INSERT INTO moon_ai_outbox(customer_id,chat_id,payment_id,kind,dedupe_key,payload)
      VALUES($1,$2,$3,'invoice',$4,$5)`,[payment.customer_id,chat.id,payment.id,`invoice:${payment.id}`,{text}]);
    await tx.query("UPDATE payments SET status='invoice_requested',invoice_requested_at=COALESCE(invoice_requested_at,NOW()),updated_at=NOW() WHERE id=$1",[payment.id]);
  });
  const delivery=(await db.query('SELECT state FROM moon_ai_outbox WHERE dedupe_key=$1',[`invoice:${payment.id}`])).rows[0];
  if(['uncertain','failed'].includes(delivery?.state)) throw new ApiError(503,'invoice_delivery_unknown','Не удалось подтвердить выставление счёта. Обратитесь в поддержку, чтобы избежать повторного счёта.');
  return {provider:'moon_ai',queued:true,chatId:chat.id,paymentId:payment.id};
}
export async function scheduleCheckoutFollowup(db: Database, payment: any) {
  if(!env.moonAiEnabled || !payment?.customer_id || Number(payment.amount)<=0 || payment.status==='paid') return;
  const chat=await ensureAssistantChat(db,payment.customer_id);
  await db.query(`INSERT INTO moon_ai_outbox(customer_id,chat_id,payment_id,kind,dedupe_key,payload,run_after)
    VALUES($1,$2,$3,'abandoned_checkout',$4,$5,NOW()+INTERVAL '5 minutes') ON CONFLICT(dedupe_key) DO NOTHING`,
    [payment.customer_id,chat.id,payment.id,`followup:${payment.id}`,{text:`Служебное событие DomLY: клиент начал оформление покупки, но не завершил оплату за 5 минут. Вежливо уточни, нужна ли помощь с оформлением или оплатой. Не создавай новый счёт без запроса клиента и не утверждай, что покупка оплачена.`}]);
}
export async function queueGiftWhatsApp(db: Database, customerId: string, paymentId: string, giftId: string) {
  const chat=await ensureAssistantChat(db,customerId);
  await db.query(`INSERT INTO moon_ai_outbox(customer_id,chat_id,payment_id,kind,dedupe_key,payload)
    VALUES($1,$2,$3,'gift_certificate',$4,$5) ON CONFLICT(dedupe_key) DO NOTHING`,
    [customerId,chat.id,paymentId,`gift-whatsapp:${giftId}`,{giftId}]);
}

export async function queueAssistantMessage(db: Queryable, chatId: string, customerId: string, messageId: string, text: string, fileUrl?: string) {
  if(!moonAiReady()) throw new ApiError(503,'integration_not_configured','Помощник временно недоступен.');
  await db.query(`INSERT INTO moon_ai_outbox(customer_id,chat_id,kind,dedupe_key,payload) VALUES($1,$2,'message',$3,$4) ON CONFLICT(dedupe_key) DO NOTHING`,
    [customerId,chatId,`message:${messageId}`,{text, ...(fileUrl?{fileUrl}: {})}]);
}
// Never persist raw exception messages: they may contain URLs or credentials.
export function moonTransportFailure(error:unknown):string {
  const e=error as any,code=e?.cause?.code??e?.code;
  const known=['ENOTFOUND','EAI_AGAIN','ECONNREFUSED','ENETUNREACH','EHOSTUNREACH','UND_ERR_CONNECT_TIMEOUT','ECONNRESET','ETIMEDOUT','UND_ERR_SOCKET','UND_ERR_HEADERS_TIMEOUT','UND_ERR_BODY_TIMEOUT'];
  if(known.includes(code))return code;
  return e?.name==='TimeoutError'?'request_timeout':e?.name==='AbortError'?'request_aborted':'delivery_unknown';
}

export async function notifyMoonInvoiceFailures(db:Database,notifications:Pick<NotificationService,'createAdminEvent'>) {
  const rows=(await db.query(`SELECT o.id,o.payment_id,o.failure_code FROM moon_ai_outbox o JOIN payments p ON p.id=o.payment_id
    WHERE o.kind='invoice' AND o.state IN ('uncertain','failed') AND o.payload->>'deliveryAlertedAt' IS NULL
      AND p.status IN ('pending','invoice_requested') AND p.paid_at IS NULL
    ORDER BY o.created_at LIMIT 20`)).rows;
  for(const row of rows){
    await notifications.createAdminEvent({event:'new_payment',titleRu:'Не подтверждено выставление счёта Kaspi',
      bodyRu:'Запрос агенту требует проверки. Не создавайте повторный счёт до сверки с MonAI.',
      targetType:'payment',targetId:row.payment_id,dedupeKey:`invoice-delivery-failed:${row.id}`});
    await db.query(`UPDATE moon_ai_outbox SET payload=payload || jsonb_build_object('deliveryAlertedAt',NOW()) WHERE id=$1`,[row.id]);
  }
}

export async function notifyDelayedMoonInvoiceReviews(db:Database,notifications:Pick<NotificationService,'createAdminEvent'>) {
  await db.atomic(async()=>{
    const rows=(await db.query(`SELECT c.id,c.amount,p.id AS payment_id
      FROM moon_ai_payment_callbacks c JOIN payments p
        ON p.id=(c.payload->>'paymentId')::uuid
       AND p.payload->'moonAiReview'->>'callbackId'=c.id::text
      WHERE c.resolution<>'matched' AND c.payload->>'reviewDelayed'='true'
        AND NOT (c.payload ? 'reviewAlertedAt')
        AND c.received_at BETWEEN NOW()-INTERVAL '1 day' AND NOW()-INTERVAL '2 minutes'
        AND p.status='invoice_requested' AND p.paid_at IS NULL
      ORDER BY c.received_at LIMIT 20 FOR UPDATE OF p SKIP LOCKED`)).rows;
    for(const row of rows){
      await notifications.createAdminEvent({event:'new_payment',titleRu:'Kaspi: требуется сверка платежа',
        bodyRu:`За 2 минуты подтверждение выставления счёта не удалось сопоставить с заявкой на ${Number(row.amount)} ₸.`,
        targetType:'payment',targetId:row.payment_id,dedupeKey:`moon-match:${row.id}`});
      await db.query("UPDATE moon_ai_payment_callbacks SET payload=payload||jsonb_build_object('reviewAlertedAt',NOW()) WHERE id=$1",[row.id]);
    }
  });
}

export async function processMoonOutbox(db: Database, send: typeof fetch=fetch, outboxId?:string) {
  if(!moonAiReady()) return {sent:0};
  const url=new URL(env.moonAiChannelUrl);
  const legacyUrl=url.protocol==='https:' && (url.hostname==='mooonai.com' || url.hostname.endsWith('.mooonai.com'));
  if(url.username || url.password || !(url.href===moonV11ChannelUrl || legacyUrl)) throw new Error('invalid_moon_ai_channel_url');
  // Only a recorded pre-dispatch crash is safe to retry. Legacy/HTTP-started
  // attempts remain uncertain: the receiver may already have created an invoice.
  await db.query(`UPDATE moon_ai_outbox SET
    state=CASE WHEN kind='invoice' AND payload->'apiDelivery'->>'phase'='claimed'
      AND COALESCE((payload->'apiDelivery'->>'attempt')::int,0)<3 THEN 'pending' ELSE 'uncertain' END,
    failure_code='worker_interrupted',finished_at=NOW(),run_after=NOW()
    WHERE state='processing' AND started_at<NOW()-INTERVAL '2 minutes' AND ($1::uuid IS NULL OR id=$1)`,[outboxId??null]);
  let sent=0;
  for(let i=0;i<20;i++) {
    const row=await db.transaction(async tx=>{
      const row=(await tx.query(`SELECT o.* FROM moon_ai_outbox o WHERE ($1::uuid IS NULL OR o.id=$1) AND o.state='pending' AND o.run_after<=NOW()
        AND NOT EXISTS(SELECT 1 FROM moon_ai_outbox running WHERE running.chat_id=o.chat_id AND running.state='processing')
        ORDER BY CASE WHEN o.kind='invoice' THEN 0 WHEN o.kind='area_verification' THEN 1 ELSE 2 END,o.created_at FOR UPDATE SKIP LOCKED LIMIT 1`,[outboxId??null])).rows[0];
      if(!row)return null;
      await tx.query('SELECT id FROM chats WHERE id=$1 FOR UPDATE',[row.chat_id]);
      if((await tx.query("SELECT 1 FROM moon_ai_outbox WHERE chat_id=$1 AND state='processing' LIMIT 1",[row.chat_id])).rows.length) return {busy:true};
      if(row.kind==='inactive_install') {
        await tx.query("UPDATE moon_ai_outbox SET state='cancelled',failure_code='no_whatsapp_phone',finished_at=NOW() WHERE id=$1",[row.id]);
        return {cancelled:true};
      }
      if(row.kind==='area_verification') {
        row.payload.text='Запросить фото техплана квартиры. Без фото плана не отправлять заявку на проверку и не согласовывать визит.';
        const eligible=(await tx.query(`SELECT 1 FROM quality_check_requests q JOIN customer_addresses a ON a.id=q.address_id
          JOIN app_users u ON u.id=q.customer_id
          WHERE q.id=$1 AND q.customer_id=$2 AND q.status='pending' AND q.document_file_id IS NULL
            AND a.verified_area IS NULL AND u.role='customer' AND u.status<>'blocked' AND u.deleted_at IS NULL
            AND NOT EXISTS(SELECT 1 FROM service_orders o WHERE o.customer_id=q.customer_id AND o.address_id=q.address_id
              AND (o.id=q.order_id OR o.customer_package_id=q.customer_package_id) AND o.status IN ('in_progress','completed'))`,[row.payload.qualityCheckId,row.customer_id])).rows.length;
        if(!eligible){await tx.query("UPDATE moon_ai_outbox SET state='cancelled',failure_code='area_check_no_longer_required',finished_at=NOW() WHERE id=$1",[row.id]);return {cancelled:true};}
      }
      if(row.kind==='package_renewal' && !await packageRenewalStillEligible(db,row.customer_id,row.payload.packageId)){
        await tx.query("UPDATE moon_ai_outbox SET state='cancelled',failure_code='renewal_no_longer_needed',finished_at=NOW() WHERE id=$1",[row.id]);return {cancelled:true};
      }
      if(row.kind==='inactive_signup') {
        const checkout=(await tx.query('SELECT 1 FROM payments WHERE customer_id=$1 LIMIT 1',[row.customer_id])).rows.length>0;
        const conversation=(await tx.query("SELECT 1 FROM moon_ai_outbox WHERE customer_id=$1 AND kind='message' LIMIT 1",[row.customer_id])).rows.length>0;
        if(checkout || conversation) {
          // A checkout has its own reminder; do not send a second welcome.
          await tx.query("UPDATE moon_ai_outbox SET state='cancelled',failure_code=$2,finished_at=NOW() WHERE id=$1",
            [row.id,checkout?'checkout_followup_instead':'assistant_conversation_started']);return {cancelled:true};
        }
      }
      if(row.installation_id) {
        const guest=(await tx.query('SELECT * FROM assistant_installations WHERE id=$1 FOR UPDATE',[row.installation_id])).rows[0];
        if(!guest || guest.customer_id || (row.kind==='inactive_install' && (await tx.query("SELECT 1 FROM chat_messages WHERE chat_id=$1 AND sender_kind='guest' LIMIT 1",[row.chat_id])).rows.length)) {
          await tx.query("UPDATE moon_ai_outbox SET state='cancelled',finished_at=NOW() WHERE id=$1",[row.id]);return {cancelled:true};
        }
      }
      if(row.kind==='address_reverification'){
        const activeRows=(await tx.query("SELECT service_status,area_reverification_required FROM customer_addresses WHERE id=$1 AND user_id=$2 AND (service_status='needs_new_address' OR area_reverification_required)",[row.payload.addressId,row.customer_id])).rows;
        const active=activeRows.length;
        if(active&&activeRows[0].service_status!=='needs_new_address'){row.payload.text='Ваш новый адрес сохранён. Загрузите новый технический план нового адреса в приложении DomLY → Профиль → Подтвердить площадь. После подтверждения площади сможете оформить уборку.';}
        if(!active){await tx.query("UPDATE moon_ai_outbox SET state='cancelled',failure_code='address_already_corrected',finished_at=NOW() WHERE id=$1",[row.id]);return {cancelled:true};}
      }
      if(row.payment_id) {
        const p=(await tx.query('SELECT * FROM payments WHERE id=$1 FOR UPDATE',[row.payment_id])).rows[0];
        if(row.kind==='invoice' && p && !p.order_id){
          const check=(await tx.query("SELECT NOT domly_service_zones_enforced() OR EXISTS(SELECT 1 FROM customer_addresses a WHERE a.id=COALESCE((SELECT address_id FROM customer_packages WHERE id=$1),(SELECT address_id FROM service_orders WHERE id=$2)) AND a.service_status<>'needs_new_address' AND domly_service_location_allowed(a.city,a.settlement,a.street,a.house,a.latitude,a.longitude)) AS allowed",[p.customer_package_id,p.order_id])).rows[0];
          if(!check.allowed){await tx.query("UPDATE moon_ai_outbox SET state='cancelled',failure_code='outside_service_zone',finished_at=NOW() WHERE id=$1",[row.id]);return {cancelled:true};}
        }
        const purchased=(await tx.query("SELECT 1 FROM payments WHERE customer_id=$1 AND status='paid' AND COALESCE(paid_at,created_at) >= $2 LIMIT 1",[row.customer_id,row.created_at])).rows.length>0;
        const checkoutHelp=row.kind==='abandoned_checkout';
        const newer=checkoutHelp && (await tx.query("SELECT 1 FROM payments WHERE customer_id=$1 AND id<>$3 AND created_at>$2 AND status NOT IN ('paid','refunded') LIMIT 1",[row.customer_id,row.created_at,row.payment_id])).rows.length>0;
        // Cancelling or failing an unpaid invoice is not a completed purchase.
        // Only offer help: never resend that invoice or create a new charge.
        const settled=p && (p.status==='paid' || p.paid_at!=null);
        const closed=p && (checkoutHelp?p.status==='refunded':['cancelled','refunded','rejected','failed'].includes(p.status));
        const reason=!p?'payment_not_found':settled || (checkoutHelp && purchased)?'purchase_paid':closed?'payment_closed':newer?'newer_checkout':null;
        if(reason) {
          await tx.query("UPDATE moon_ai_outbox SET state='cancelled',failure_code=$2,finished_at=NOW() WHERE id=$1",[row.id,reason]);return {cancelled:true};
        }
      }
      await tx.query(`UPDATE moon_ai_outbox SET state='processing',started_at=NOW(),finished_at=NULL,
        payload=CASE WHEN kind IN ('invoice','message') THEN payload || jsonb_build_object('apiDelivery',
          jsonb_build_object('phase','claimed','attempt',COALESCE((payload->'apiDelivery'->>'attempt')::int,0)+1)) ELSE payload END
        WHERE id=$1`,[row.id]);
      row.apiAttempt=Number(row.payload.apiDelivery?.attempt??0)+1;return row;
    });
    if(!row)break;if(row.cancelled || row.busy)continue;
    let apiTransportFailure=false;
    try {
      if(!['invoice','message'].includes(row.kind)) {
        const gift=row.kind==='gift_certificate' ? (await db.query(`
          SELECT g.id,g.amount,g.recipient_phone
          FROM gift_certificates g JOIN payments p ON p.id=g.payment_id
          WHERE g.id=$1 AND g.payment_id=$2 AND g.issued_at IS NOT NULL
            AND g.share_enabled AND p.status='paid'`,[row.payload.giftId,row.payment_id])).rows[0] : null;
        if(row.kind==='gift_certificate' && !gift) {
          await db.query("UPDATE moon_ai_outbox SET state='cancelled',failure_code='gift_unavailable',finished_at=NOW() WHERE id=$1",[row.id]);
          continue;
        }
        const customer=gift ? null : (await db.query('SELECT phone,settings FROM app_users WHERE id=$1',[row.customer_id])).rows[0];
        if(customer?.settings?.whatsappOptOut===true)throw new MoonMessengerError('whatsapp_opted_out');
        const delivery=await sendMessengerFollowup({id:row.id,kind:row.kind,text:row.payload.text,phone:gift?.recipient_phone ?? customer?.phone ?? '',
          gift:gift ? {id:gift.id,amount:Number(gift.amount)} : undefined},send);
        await db.query(`UPDATE moon_ai_outbox SET state='sent',provider_thread_id=$2,finished_at=NOW(),failure_code=NULL,
          payload=payload || $3::jsonb WHERE id=$1`,[row.id,delivery.threadId,{deliveryChannel:delivery.channel,messengerDelivery:delivery}]);
        sent++;continue;
      }
      const externalThread=row.kind==='invoice'?row.id:`assistant:${row.chat_id}`;
      const source=row.kind==='invoice'?`${env.moonAiSource}_invoice`:env.moonAiSource;
      const body:any={thread_id:externalThread,source,from_type:row.kind==='message'?'user':'manager',message_type:'text',data:{text:row.payload.text}};
      // API-channel manager messages are delivered to the conversation. Agent
      // execution requires from_type=user, including trusted app-generated intents.
      body.from_type='user';
      if(row.payload.fileUrl) {body.message_type='multi';body.data.attachments=[{url:row.payload.fileUrl,filename:'attachment'}];}
      // Commit the dispatch boundary before the network call. A lost worker can
      // now be distinguished from a request whose outcome is genuinely unknown.
      const lease=await db.query(`UPDATE moon_ai_outbox o SET
        state=CASE WHEN kind='invoice' AND NOT EXISTS(
          SELECT 1 FROM payments p WHERE p.id=o.payment_id AND p.provider='kaspi'
            AND p.status IN ('pending','invoice_requested') AND p.paid_at IS NULL
        ) THEN 'cancelled' ELSE state END,
        payload=jsonb_set(payload,'{apiDelivery,phase}','"http_started"'::jsonb)
        WHERE id=$1 AND state='processing' AND (payload->'apiDelivery'->>'attempt')::int=$2 RETURNING id,state`,[row.id,row.apiAttempt]);
      if(!lease.rows.length || lease.rows[0].state==='cancelled')continue; // A suspended previous worker no longer owns this attempt.
      const response=await send(url,{method:'POST',headers:{'X-API-Key':env.moonAiChannelApiKey,'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(15000)}).catch(error=>{apiTransportFailure=true;throw error;});
      if (url.href===moonV11ChannelUrl && response.status===429 && row.apiAttempt<3) {
        const retryAfter=response.headers.get('retry-after');
        const seconds=Number(retryAfter);
        const delay=Math.max(1, Math.min(3600, retryAfter && Number.isFinite(seconds) ? seconds
          : Math.ceil((Date.parse(retryAfter ?? '')-Date.now())/1000) || 30));
        await db.query(`UPDATE moon_ai_outbox SET state='pending',failure_code='http_429',
          finished_at=NULL,run_after=NOW()+$2*INTERVAL '1 second' WHERE id=$1`,[row.id,delay]);
        continue;
      }
      const result:any=await response.json().catch(()=>null);
      if(!response.ok || result?.accepted!==true || result.external_thread_id!==externalThread) {
        await db.query("UPDATE moon_ai_outbox SET state=$2,failure_code=$3,finished_at=NOW() WHERE id=$1",[row.id,response.ok||response.status>=500?'uncertain':'failed',response.ok?'invalid_acceptance':`http_${response.status}`]);continue;
      }
      await db.query("UPDATE moon_ai_outbox SET state='sent',provider_thread_id=$2,finished_at=NOW(),failure_code=NULL WHERE id=$1",[row.id,result.thread_id ?? null]);sent++;
    }catch(error) {
      if(error instanceof MoonMessengerError) {
        await db.query(`UPDATE moon_ai_outbox SET state=$2,failure_code=$3,finished_at=CASE WHEN $2='pending' THEN NULL ELSE NOW() END,
          run_after=CASE WHEN $2='pending' THEN NOW()+INTERVAL '5 minutes' ELSE run_after END WHERE id=$1`,
          [row.id,error.retryable?'pending':error.failureCode.includes('paused')||error.failureCode.includes('opted_out')||error.failureCode.includes('phone_unavailable')?'cancelled':'failed',error.failureCode]);
      } else {
        const code=moonTransportFailure(error);
        // DNS/refused-connect errors prove that the request never reached the
        // receiver. Timeouts/resets after connection do not, and must not replay.
        const retry=apiTransportFailure && ['ENOTFOUND','EAI_AGAIN','ECONNREFUSED','ENETUNREACH','EHOSTUNREACH','UND_ERR_CONNECT_TIMEOUT'].includes(code)
          && row.kind==='invoice' && row.apiAttempt<3;
        await db.query(`UPDATE moon_ai_outbox SET state=$2,failure_code=$3,
          finished_at=NOW(),run_after=CASE WHEN $2='pending' THEN NOW()+INTERVAL '30 seconds' ELSE run_after END
          WHERE id=$1`,[row.id,retry?'pending':'uncertain',code]);
      }
    }
  }
  return {sent};
}
export async function acceptMoonChatEvent(db: Database, notifications: Pick<NotificationService,'create'>, event: any) {
  if(event?.event_type==='test')return {accepted:true};
  const id=String(event.event_id ?? ''),externalThread=String(event.external_thread_id ?? '');
  if(event.source===`${env.moonAiSource}_invoice`) return {accepted:true,ignored:true};
  if(event.source!==env.moonAiSource)throw new ApiError(400,'invalid_source','Неверный источник диалога.');
  // Old proactive API threads and native messenger conversations never enter the app.
  if(!externalThread.startsWith('assistant:'))return {accepted:true,ignored:true};
  const chatId=externalThread.slice('assistant:'.length);
  if(!id || !/^[0-9a-f-]{36}$/i.test(chatId)) throw new ApiError(400,'invalid_event','Нужны event_id и external_thread_id.');
  if(event.thread_id && event.thread_id!==`api:${env.moonAiSource}:${externalThread}`) throw new ApiError(400,'invalid_source','Неверный источник диалога.');
  const chat=(await db.query("SELECT * FROM chats WHERE id=$1 AND type IN ('assistant','assistant_guest')",[chatId])).rows[0];
  if(!chat) throw new ApiError(404,'chat_not_found','Диалог не найден.');
  if(!['agent_message','manager_message'].includes(event.event_type)) return {accepted:true,ignored:true};
  const text=String(event.message?.data?.text ?? '').trim();
  const attachments=event.message?.data?.attachments;
  // Keep complete external attachments in a separate JSON field; never fetch
  // arbitrary webhook URLs with server credentials.
  const files=Array.isArray(attachments)?attachments.filter((a:any)=>typeof a.url==='string'&&a.url.startsWith('https://')).map((a:any)=>({url:a.url,filename:String(a.filename ?? 'Файл')})):[];
  const content=[text,...files.map((f:any)=>`${f.filename}: ${f.url}`)].filter(Boolean).join('\n');
  if(!content) return {accepted:true,ignored:true};
  if(content.length>20000) throw new ApiError(400,'message_too_long','Сообщение слишком длинное.');
  const accepted=await db.transaction(async tx=>{
    await tx.query('SELECT id FROM chats WHERE id=$1 FOR UPDATE',[chatId]);
    const existing=(await tx.query('SELECT id FROM chat_messages WHERE chat_id=$1 AND external_event_id=$2',[chatId,id])).rows[0];
    if(existing)return {message:existing,duplicate:true};
    const request=(await tx.query(`SELECT id,created_at FROM moon_ai_outbox WHERE chat_id=$1 AND kind='message'
      AND state IN ('processing','sent') AND started_at>NOW()-INTERVAL '10 minutes'
      AND COALESCE(payload->>'assistantReplied','false')<>'true' ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,[chatId])).rows[0];
    if(!request)return null;
    const message=(await tx.query(`INSERT INTO chat_messages(chat_id,sender_id,sender_kind,message_ru,external_event_id)
      VALUES($1,NULL,'assistant',$2,$3) ON CONFLICT(external_event_id) WHERE external_event_id IS NOT NULL DO NOTHING RETURNING id`,[chatId,content,id])).rows[0];
    await tx.query(`UPDATE moon_ai_outbox SET payload=payload || '{"assistantReplied":true}'::jsonb
      WHERE chat_id=$1 AND kind='message' AND state IN ('processing','sent')
      AND created_at<=(SELECT created_at FROM moon_ai_outbox WHERE id=$2)`,[chatId,request.id]);
    return {message,duplicate:!message};
  });
  if(!accepted)return {accepted:true,ignored:true};
  const {message}=accepted;
  // Notification has an independent dedupe key, so retries repair a push failure.
  if(chat.customer_id) {
    await notifications.create({userId:chat.customer_id,titleRu:'Помощник DomLY',bodyRu:text.slice(0,160)||'Вам прислали файл.',targetType:'assistant_chat',targetId:chatId,dedupeKey:`moon-chat:${id}`});
  } else if(message) {
    const tokens=(await db.query('SELECT token FROM assistant_installation_tokens WHERE installation_id=$1',[chat.installation_id])).rows.map((t:any)=>t.token);
    await new FcmService().send(tokens,'Помощник DomLY',text.slice(0,160)||'Новое сообщение',{targetType:'assistant_guest',targetId:chatId});
  }
  return {accepted:true,duplicate:accepted.duplicate};
}

type MoonPaymentStatusInput = {
 key: string; status: string; amount: number|null; phone: string|null;
 externalId: string|null; eventId: string; eventTime: string|null; payload: any;
};
export async function acceptMoonPaymentStatus(db: Database, input: MoonPaymentStatusInput) {
  return db.atomic(() => applyMoonPaymentStatus(db, input));
}
async function applyMoonPaymentStatus(db: Database, input: MoonPaymentStatusInput) {
    const tx=db;
    const owner=(await tx.query('SELECT customer_id FROM payments WHERE id::text=$1 OR external_id=$1 LIMIT 1',[input.key])).rows[0];
    if(owner)await tx.query('SELECT id FROM app_users WHERE id=$1 FOR UPDATE',[owner.customer_id]);
    const p=(await tx.query('SELECT * FROM payments WHERE id::text=$1 OR external_id=$1 LIMIT 1 FOR UPDATE',[input.key])).rows[0];
    if(!p) throw new ApiError(404,'payment_not_found','Платёж не найден.');
    if(p.provider!=='kaspi') throw new ApiError(409,'invalid_provider','Платёж не относится к Kaspi.');
    if(input.amount!==null && Math.round(Number(p.amount)*100)!==Math.round(input.amount*100)) throw new ApiError(409,'amount_mismatch','Сумма оплаты не совпадает со счётом.');
    if(input.phone && p.invoice_phone && input.phone.replace(/\D/g,'')!==String(p.invoice_phone).replace(/\D/g,'')) throw new ApiError(409,'phone_mismatch','Номер оплаты не совпадает со счётом.');
    if(input.status==='paid') {
      if(input.amount===null || Math.round(Number(p.amount)*100)!==Math.round(input.amount*100)) throw new ApiError(409,'amount_mismatch','Сумма оплаты не совпадает со счётом.');
      if(!input.phone || !p.invoice_phone || input.phone.replace(/\D/g,'')!==String(p.invoice_phone).replace(/\D/g,'')) throw new ApiError(409,'phone_mismatch','Номер оплаты не совпадает со счётом.');
    }
    if(input.externalId && p.external_id && input.externalId!==p.external_id) throw new ApiError(409,'invoice_mismatch','ID счёта не совпадает.');
    const event=(await tx.query(`INSERT INTO payment_events(payment_id,provider,event_type,status,external_id,idempotency_key,payload)
      VALUES($1,'kaspi','moon_ai_status',$2,$3,$4,$5) ON CONFLICT(provider,idempotency_key) DO NOTHING RETURNING id`,
      [p.id,input.status,input.externalId,input.eventId,input.payload])).rows[0];
    if(!event) {
      const original=(await tx.query("SELECT payment_id FROM payment_events WHERE provider='kaspi' AND idempotency_key=$1",[input.eventId])).rows[0];
      if(original?.payment_id!==p.id) throw new ApiError(409,'event_conflict','Событие уже относится к другому платежу.');
      if(p.status==='cancelled'&&input.status==='cancelled')await applyKaspiCancellation(db,p,input.eventTime);
      return p;
    }
    if (p.status==='cancelled' && input.status==='paid' && p.payload?.kaspiCancellation?.source==='expiry') {
      await tx.query(`UPDATE payments SET payload=payload || jsonb_build_object('moonAiReview',$2::jsonb)
        WHERE id=$1`, [p.id,{reason:'paid_after_local_expiry',eventTime:input.eventTime}]);
    }
    if(['paid','refunded','cancelled'].includes(p.status)){if(p.status==='cancelled'&&input.status==='cancelled')await applyKaspiCancellation(db,p,input.eventTime);return p;}
    const updated=(await tx.query(`UPDATE payments SET status=$2::payment_status,external_id=COALESCE($3,external_id),
      paid_at=CASE WHEN $2='paid' THEN COALESCE($4::timestamptz,paid_at,NOW()) ELSE paid_at END,
      approval_source=CASE WHEN $2='paid' THEN 'moon_ai' ELSE approval_source END,
      approved_at=CASE WHEN $2='paid' THEN COALESCE($4::timestamptz,NOW()) ELSE approved_at END,
      payload=(CASE WHEN $2 IN ('invoice_requested','paid')
        AND payload->'moonAiReview'->>'status'='invoice_sent'
        AND payload->'moonAiReview'->>'reason'='outside_invoice_window'
        THEN payload-'moonAiReview' ELSE payload END) || $5::jsonb,updated_at=NOW() WHERE id=$1 RETURNING *`,
      [p.id,input.status,input.externalId,input.eventTime,{moonAi:input.payload}])).rows[0];
    if(input.status==='cancelled')await applyKaspiCancellation(db,updated,input.eventTime);
    if(input.status==='paid') await tx.query("UPDATE moon_ai_outbox SET state='cancelled',failure_code='purchase_paid',finished_at=NOW() WHERE customer_id=$1 AND kind='abandoned_checkout' AND state='pending'",[p.customer_id]);
    return updated;
}


export async function matchMoonPaymentStatus(db: Database, input: {
  phone: string; amount: number; status: 'invoice_sent'|'paid'|'rejected'|'cancelled'; dateTime: string; paymentId?: string;
}) {
  const paymentId = input.paymentId;
  if (paymentId !== undefined && (typeof paymentId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(paymentId))) throw new ApiError(400, 'invalid_payment_id', 'Нужен корректный ID платежа.');
  const phone = input.phone.replace(/\D/g, '');
  if (!/^7\d{10}$/.test(phone)) throw new ApiError(400, 'invalid_phone', 'Нужен корректный номер Kaspi.');
  if (!Number.isFinite(input.amount) || input.amount <= 0) throw new ApiError(400, 'invalid_amount', 'Нужна положительная сумма платежа.');
  if (!/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:\d{2})$/.test(input.dateTime)) throw new ApiError(400, 'invalid_datetime', 'Передайте дату и время события ISO 8601 с часовым поясом.');
  const time = new Date(input.dateTime);
  if (Number.isNaN(time.getTime()) || time.getTime() > Date.now() + 300000) throw new ApiError(400, 'invalid_datetime', 'Некорректное время события.');
  const amount = Math.round(input.amount * 100) / 100;
  const eventTime = time.toISOString();
  const fingerprint = createHash('sha256').update(JSON.stringify(paymentId ? [phone, amount, input.status, eventTime, paymentId.toLowerCase()] : [phone, amount, input.status, eventTime])).digest('hex');
  return db.atomic(async () => {
    const tx=db;
    // Serialize all callbacks sharing this matching key, including duplicates.
    await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`moon:${phone}:${amount}`]);
    const old = (await tx.query('SELECT * FROM moon_ai_payment_callbacks WHERE fingerprint=$1', [fingerprint])).rows[0];
    if (old) {
      const payment = old.payment_id ? (await tx.query('SELECT * FROM payments WHERE id=$1', [old.payment_id])).rows[0] : null;
      if(payment?.status==='cancelled'&&old.status==='cancelled')await applyKaspiCancellation(db,payment,old.event_time);
      return {resolution: old.resolution as string, duplicate: true, callbackId: old.id as string, candidateIds: old.candidate_ids.length ? old.candidate_ids as string[] : old.payload?.reviewReason && old.payload?.paymentId ? [old.payload.paymentId] : [], payment, reviewReason: old.payload?.reviewReason as string|undefined};
    }
    // Use the original event time, not delivery time: delayed retries cannot
    // confirm a new invoice created after the bank event. Acknowledgements
    // with the exact payment ID may report the start of the dispatch minute.
    const candidates = (await tx.query(`SELECT * FROM payments
      WHERE provider='kaspi' AND regexp_replace(invoice_phone,'[^0-9]','','g')=$1 AND amount=$2
        AND invoice_requested_at IS NOT NULL
        AND ($5::uuid IS NULL OR id=$5::uuid)
        AND ($5::uuid IS NOT NULL OR NOT EXISTS (SELECT 1 FROM payments retry
          WHERE retry.payload->>'retryOfPaymentId'=payments.id::text
          AND regexp_replace(retry.invoice_phone,'[^0-9]','','g')=$1 AND retry.amount=$2
          AND retry.invoice_requested_at<=$3::timestamptz))
        AND (invoice_requested_at<=$3::timestamptz+INTERVAL '1 second'
          OR ($4='invoice_sent' AND id=$5::uuid
            AND $3::timestamptz=date_trunc('minute',invoice_requested_at)
            AND EXISTS(SELECT 1 FROM moon_ai_outbox delivery
              WHERE delivery.payment_id=payments.id AND delivery.kind='invoice'
                AND delivery.state IN ('sent','processing')
                AND delivery.started_at>=invoice_requested_at
                AND delivery.started_at>=NOW()-INTERVAL '5 minutes')))
        AND (invoice_requested_at>=$3::timestamptz-CASE WHEN $4='invoice_sent' THEN INTERVAL '20 minutes' ELSE INTERVAL '72 hours' END
          OR ($5::uuid IS NOT NULL AND EXISTS (SELECT 1 FROM moon_ai_outbox sent
            WHERE sent.payment_id=payments.id AND sent.kind='invoice' AND sent.state IN ('sent','processing')
              AND COALESCE(sent.started_at,sent.finished_at)
                BETWEEN $3::timestamptz-CASE WHEN $4='invoice_sent' THEN INTERVAL '20 minutes' ELSE INTERVAL '72 hours' END
                AND $3::timestamptz+INTERVAL '1 second')))
      ORDER BY invoice_requested_at DESC`, [phone, amount, eventTime, input.status, paymentId ?? null])).rows;
    const candidateIds = candidates.map(p => String(p.id));
    const resolution = candidates.length === 1 ? 'matched' : candidates.length ? 'ambiguous' : 'not_found';
    let reviewReason: string|undefined;
    let reviewPaymentId: string|undefined;
    if (resolution==='not_found' && paymentId) {
      const known=(await tx.query(`SELECT p.id,p.provider,p.status,p.amount,
        regexp_replace(COALESCE(p.invoice_phone,''),'[^0-9]','','g') AS invoice_phone,
        EXISTS(SELECT 1 FROM moon_ai_outbox o WHERE o.payment_id=p.id AND o.kind='invoice' AND o.state IN ('sent','processing')) AS was_sent
        FROM payments p WHERE p.id=$1`,[paymentId])).rows[0];
      if (known) {
        reviewPaymentId=known.id;
        if(Number(known.amount)!==amount)reviewReason='amount_mismatch';
        else if(known.invoice_phone!==phone)reviewReason='phone_mismatch';
        else if(known.provider!=='kaspi')reviewReason=known.was_sent && input.status!=='paid'?'superseded_kaspi_status':'provider_conflict';
        else reviewReason='outside_invoice_window';
      }
    }
    const deferReview=input.status==='invoice_sent' && reviewReason==='outside_invoice_window';
    const payload = {phone, amount, status: input.status, dateTime: eventTime,
      ...(paymentId ? {paymentId} : {}), ...(reviewReason ? {reviewReason} : {}),
      ...(deferReview ? {reviewDelayed:true} : {})};
    const callback = (await tx.query(`INSERT INTO moon_ai_payment_callbacks(fingerprint,phone,amount,status,event_time,payment_id,resolution,candidate_ids,payload)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING id`, [fingerprint, phone, amount, input.status, eventTime, resolution==='matched'?candidates[0].id:null, resolution, candidateIds, payload])).rows[0];
    if (resolution !== 'matched') {
      const reviewIds=candidateIds.length?candidateIds:reviewPaymentId?[reviewPaymentId]:[];
      if (reviewIds.length && reviewReason!=='superseded_kaspi_status') await tx.query(`UPDATE payments SET payload=payload || jsonb_build_object('moonAiReview',$2::jsonb) WHERE id=ANY($1::uuid[])`, [reviewIds, {reason: reviewReason??resolution, callbackId: callback.id, ...payload}]);
      return {resolution, duplicate: false, callbackId: callback.id as string, candidateIds: reviewIds, payment: null, reviewReason};
    }
    const payment = await applyMoonPaymentStatus(db, {key: candidates[0].id, status: input.status==='invoice_sent'?'invoice_requested':input.status,
      amount, phone, externalId: null, eventId: `moon:${fingerprint}`, eventTime, payload});
    return {resolution, duplicate: false, callbackId: callback.id as string, candidateIds, payment};
  });
}

export async function scheduleSignupFollowup(db: Database, customerId: string) {
  if(!env.moonAiEnabled)return;
  const chat=await ensureAssistantChat(db,customerId);
  await db.query(`INSERT INTO moon_ai_outbox(customer_id,chat_id,kind,dedupe_key,payload,run_after)
    VALUES($1,$2,'inactive_signup',$3,$4,NOW()+INTERVAL '10 minutes') ON CONFLICT(dedupe_key) DO NOTHING`,
    [customerId,chat.id,`signup:${customerId}`,{text:'Служебное событие DomLY: пользователь зарегистрировался 10 минут назад, но не начал оформление покупки. Поздоровайся, предложи помочь выбрать уборку. Не выставляй счёт без явного запроса клиента.'}]);
}
export async function ensureGuestSession(db: Database, key: string) {
  if(!moonAiReady()) throw new ApiError(503,'integration_not_configured','Помощник пока не подключён.');
  if(!/^[a-f0-9]{64}$/i.test(key)) throw new ApiError(400,'invalid_session','Некорректный ключ установки.');
  return db.transaction(async tx=>{
    const guest=(await tx.query(`INSERT INTO assistant_installations(key_hash) VALUES($1)
      ON CONFLICT(key_hash) DO UPDATE SET key_hash=EXCLUDED.key_hash RETURNING *`,[createHash('sha256').update(key).digest('hex')])).rows[0];
    if(guest.customer_id) throw new ApiError(409,'session_bound','Эта установка уже связана с аккаунтом.');
    const chat=(await tx.query(`INSERT INTO chats(type,installation_id) VALUES('assistant_guest',$1)
      ON CONFLICT(installation_id) WHERE type='assistant_guest' DO UPDATE SET installation_id=EXCLUDED.installation_id RETURNING id`,[guest.id])).rows[0];
    await tx.query('UPDATE assistant_installations SET chat_id=$2 WHERE id=$1',[guest.id,chat.id]);
    return {chatId:chat.id};
  });
}
export async function guestSession(db: Database, key: string) {
  if(!/^[a-f0-9]{64}$/i.test(key))throw new ApiError(401,'unauthorized','Войдите в гостевой чат заново.');
  const guest=(await db.query('SELECT * FROM assistant_installations WHERE key_hash=$1 AND customer_id IS NULL',[createHash('sha256').update(key).digest('hex')])).rows[0];
  if(!guest) throw new ApiError(401,'unauthorized','Гостевая сессия недоступна.');
  return guest;
}
export async function bindGuestSession(db: Database, key: string, customerId: string) {
  const hash=createHash('sha256').update(key).digest('hex');
  const target=await ensureAssistantChat(db,customerId);
  await db.transaction(async tx=>{
    const guest=(await tx.query('SELECT * FROM assistant_installations WHERE key_hash=$1 FOR UPDATE',[hash])).rows[0];
    if(!guest || (guest.customer_id && guest.customer_id!==customerId)) throw new ApiError(403,'forbidden','Эта установка недоступна.');
    await tx.query('UPDATE assistant_installations SET customer_id=$2 WHERE id=$1',[guest.id,customerId]);
    await tx.query("UPDATE moon_ai_outbox SET state='cancelled',finished_at=NOW() WHERE installation_id=$1 AND state='pending'",[guest.id]);
    await tx.query('DELETE FROM assistant_installation_tokens WHERE installation_id=$1',[guest.id]);
    // Leave guest transcript isolated; the signed-in chat is a separate scope.
  });
  return target;
}
