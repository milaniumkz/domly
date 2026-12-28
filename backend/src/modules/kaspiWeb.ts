import {AsyncLocalStorage} from 'node:async_hooks';
import {Database} from '../infrastructure/db/Database';
import {ApiError} from '../common/api';
const {createKaspiService}=require('../../kaspi/kaspi_pos');

const conflict=()=>new ApiError(409,'kaspi_conflict','Проверьте действующий счёт. Повторное выставление заблокировано.');
export function canCloseRemote(state:any){
  if(!state.previousLink)return true;
  const link=state.previousLink.kaspiPosBankState;
  return ['expired','cancelled','insufficient_funds'].includes(link) ||
    (link==='pending' && state.remoteRejected===true && state.kaspiPosBankState==='failed');
}
export function kaspiWeb(db: Database, options:any={}) {
  const context=new AsyncLocalStorage<{id:string;previous:boolean}>();
  const store={
    async readStoreAsync(){
      const {id,previous}=context.getStore()||{};
      const payments=id?(await db.query('SELECT state FROM kaspi_web_operations WHERE payment_id=$1',[id])).rows.map(r=>previous?r.state.previousLink:r.state):[];
      return {payments,auditLogs:[]};
    },
    async withStoreAsync(fn:any){
      return db.atomic(async()=>{
        const {id,previous}=context.getStore()||{};
        if(id) await db.query('SELECT payment_id FROM kaspi_web_operations WHERE payment_id=$1 FOR UPDATE',[id]);
        const snapshot=await store.readStoreAsync();
        const result=await fn(snapshot);
        if(id && snapshot.payments.length===1)
          await db.query(previous
            ? "UPDATE kaspi_web_operations SET state=jsonb_set(state,'{previousLink}',$2::jsonb), updated_at=now() WHERE payment_id=$1"
            : "UPDATE kaspi_web_operations SET state=$2, updated_at=now() WHERE payment_id=$1",[id,snapshot.payments[0]]);
        for(const event of snapshot.auditLogs) await db.query('INSERT INTO kaspi_web_audit(event) VALUES ($1)',[event]);
        return result;
      });
    }
  };
  const service=createKaspiService({...options,store});
  const actor=(id:string)=>({user:{id,role:'admin'}});
  const enabled=()=> (options.env||process.env).DOMLY_KASPI_WEB==='true';
  const unwrap=(result:any)=>{
    if(!result.success) throw new ApiError(409,result.code,result.error);
    return result;
  };
  async function config(){
    return (await db.query('SELECT * FROM kaspi_web_config WHERE singleton')).rows[0]||{audience:'off'};
  }
  async function active(user:string){
    const c=await config();
    return c.audience==='web'||(c.audience==='pilot'&&c.pilot_id===user);
  }
  async function admin(action:string,body:any,userId:string){
    if(action==='configure'){
      const {audience}=body;
      if(!['off','pilot','web'].includes(audience))throw conflict();
      const status=await admin('getStatus',{},userId);
      if(audience!=='off' && (!enabled()||!status.connected||!status.organization?.id||status.connectionActive!==true))
        throw new ApiError(409,'connection_required','Сначала проверьте соединение с Kaspi.');
      let pilot=null;
      if(audience==='pilot'){
        const phone=String(body.phone||'').replace(/[^0-9]/g,'').slice(-10);
        if(/^7[0-9]{9}$/.test(phone))pilot=(await db.query("SELECT id FROM app_users WHERE role='customer' AND deleted_at IS NULL AND is_phone_verified AND right(phone,10)=$1 LIMIT 2",[phone])).rows;
        if(pilot?.length!==1)throw new ApiError(400,'customer_required','Нужен один подтверждённый клиент DomLY.');
      }
      await db.query(`INSERT INTO kaspi_web_config(singleton,audience,pilot_id,organization,changed_by) VALUES(true,$1,$2,$3,$4)
        ON CONFLICT(singleton) DO UPDATE SET audience=$1,pilot_id=$2,organization=$3,changed_by=$4,changed_at=now()`,
        [audience,pilot?.[0].id||null,status.organization?.id||null,userId]);
      return {...status,audience};
    }
    if(!['getStatus','startLogin','verifyLogin','checkConnection','selectOrganization','disconnect'].includes(action))
      throw new ApiError(400,'invalid_action','Недоступное действие');
    const {phone,otp,challengeId,organizationId}=body;
    const status=unwrap(await service[action]({phone,otp,challengeId,organizationId},actor(userId))).status;
    return {...status,audience:(await config()).audience};
  }
  const unavailable='Оплата временно недоступна.';
  const alerted=new Map<string,number>();
  async function alert(stage:string,code:string,id?:string){
    if(!options.onFailure)return;
    const key=stage+'-'+code+'-'+(id??'');
    if(alerted.size>=1000)alerted.delete(alerted.keys().next().value!);
    if((alerted.get(key)||0)>Date.now())return;
    alerted.set(key,Date.now()+300000);
    try{await options.onFailure(stage,code,id);}
    catch{alerted.delete(key);console.warn('kaspi_admin_alert_failed');}
  }
  async function ready(){
    const s=enabled()?await service.getStatus({},actor('domly-web')):null;
    const code=!s?'DISABLED':!s.success?s.code:!s.status.connected?'NOT_CONNECTED':
      s.status.connectionActive!==true?'CONNECTION_INACTIVE':
      !s.status.organization?.id || String(s.status.organization.id)!==(await config()).organization?'ORGANIZATION_MISMATCH':null;
    if(code){await alert('Подключение',code);return false;}
    return true;
  }
  async function prepare(id:string,user:string,mode:string,phone:string){
    if(!await active(user)||!await ready()) throw new ApiError(503,'payment_unavailable',unavailable);
    const link=mode==='link';
    if(!link && (mode!=='remote'||!/^\+?77\d{9}$/.test(phone)))throw new ApiError(400,'bad_phone','Проверьте номер Kaspi');
    // A checkout reopened on the website may already have a bank link.
    const existing=await loadPayment(id,user);
    if(existing){
      if(existing.provider==='kaspi_manual'){
        if(!link && existing.kaspiPhone===phone)
          return {kaspiWebId:id};
        throw new ApiError(409,'kaspi_invoice_active','Счёт уже запрошен. Проверьте счета в Kaspi.kz.');
      }
      if(!existing.kaspiPosOperationId){
        if(link && !existing.kaspiPosAttemptId)return {kaspiWebId:id};
        throw conflict();
      }
      const result=await operate(id,user,true);
      requireUnpaid(result.bankState);
      if(link && result.bankState==='pending')return {kaspiWebId:id};
      if(link){
        if(!['expired','cancelled'].includes(result.bankState))throw conflict();
        return db.atomic(async()=>{
          const current=(await db.query(`SELECT o.state FROM payments p JOIN kaspi_web_operations o ON p.id=o.payment_id
            WHERE p.id=$1 AND p.customer_id=$2 AND p.status='invoice_requested' AND p.provider='kaspi_direct'
            AND p.paid_at IS NULL AND p.applied_at IS NULL AND p.amount=(o.state->>'amount')::numeric
            FOR UPDATE OF p,o`,[id,user])).rows[0]?.state;
          if(!current||current.provider!=='kaspi_qr'||current.kaspiPosOperationId!==existing.kaspiPosOperationId||
              !['expired','cancelled'].includes(current.kaspiPosBankState))throw conflict();
          await db.query('INSERT INTO kaspi_web_audit(event) VALUES($1)',[{action:'closedLinkReplaced',paymentId:id,
            operationId:current.kaspiPosOperationId,bankState:current.kaspiPosBankState}]);
          await db.query('UPDATE kaspi_web_operations SET state=$2,updated_at=now() WHERE payment_id=$1',
            [id,{id,paymentId:id,provider:'kaspi_qr',amount:current.amount,status:'pending',kaspiPhone:null}]);
          return {kaspiWebId:id};
        });
      }
      return db.atomic(async()=>{
        const current=(await db.query(`SELECT o.state FROM payments p JOIN kaspi_web_operations o ON o.payment_id=p.id
          WHERE p.id=$1 AND p.customer_id=$2 AND p.status='invoice_requested' AND p.provider='kaspi_direct'
          AND p.paid_at IS NULL AND p.applied_at IS NULL AND p.amount=(o.state->>'amount')::numeric
          FOR UPDATE OF p,o`,[id,user])).rows[0]?.state;
        if(!current||current.provider!=='kaspi_qr'||current.kaspiPosOperationId!==existing.kaspiPosOperationId)throw conflict();
        requireUnpaid(current.kaspiPosBankState);
        const next={id,paymentId:id,provider:'kaspi_manual',amount:current.amount,status:'pending',kaspiPhone:phone,previousLink:current};
        await db.query('UPDATE kaspi_web_operations SET state=$2,updated_at=now() WHERE payment_id=$1',[id,next]);
        await db.query("UPDATE payments SET invoice_phone=$2,updated_at=now() WHERE id=$1",[id,phone]);
        await db.query('INSERT INTO kaspi_web_audit(event) VALUES($1)',[{action:'linkToRemote',paymentId:id,linkOperation:current.kaspiPosOperationId}]);
        return {kaspiWebId:id};
      });
    }
    return db.atomic(async()=>{
      await db.query("SELECT id FROM payments WHERE id=$1 AND customer_id=$2 FOR UPDATE",[id,user]);
      const p=(await db.query(`UPDATE payments SET provider='kaspi_direct',status='invoice_requested',
        invoice_phone=$3, invoice_requested_at=now(), updated_at=now()
        WHERE id=$1 AND customer_id=$2
        AND ((provider='kaspi' AND status IN ('pending','invoice_requested'))
          OR (provider='manual' AND status='pending' AND payload->>'kind'='package_purchase'
              AND external_id IS NULL AND invoice_requested_at IS NULL AND paid_at IS NULL))
        AND NOT EXISTS (SELECT 1 FROM kaspi_web_operations WHERE payment_id=$1)
        AND amount BETWEEN 1 AND 1000000 AND applied_at IS NULL AND NOT EXISTS (SELECT 1 FROM moon_ai_outbox WHERE payment_id=$1 AND kind='invoice')
        AND NOT (payload ? 'moonAi') AND NOT EXISTS (SELECT 1 FROM app_users WHERE id=$2 AND store_review_only)
        RETURNING id,amount`,[id,user,link?null:phone])).rows[0];
      if(!p)throw conflict();
      const state={id,paymentId:id,provider:link?'kaspi_qr':'kaspi_manual',amount:Number(p.amount),status:'pending',kaspiPhone:link?null:phone};
      await db.query('INSERT INTO kaspi_web_operations(payment_id,state) VALUES($1,$2)',[id,state]);
      return {kaspiWebId:id};
    });
  }
  // Called only after checkout commits. Never call the bank inside its transaction.
  function requireUnpaid(state:string){
    if(state==='paid')throw new ApiError(409,'kaspi_paid','Kaspi уже подтвердил оплату. Не оплачивайте повторно.');
    if(!['pending','expired','cancelled','insufficient_funds'].includes(state))
      throw new ApiError(409,'kaspi_status_unknown','Kaspi не подтвердил статус ссылки. Повторите проверку позже.');
  }
  async function loadPayment(id:string,user:string,monitor=false){
    return (await db.query(`SELECT o.state FROM kaspi_web_operations o JOIN payments p ON p.id=o.payment_id
      WHERE p.id=$1 AND p.customer_id=$2 AND p.provider='kaspi_direct'
      AND ($3::boolean OR (p.status='invoice_requested' AND p.applied_at IS NULL AND p.paid_at IS NULL))
      AND p.amount=(o.state->>'amount')::numeric`,[id,user,monitor])).rows[0]?.state;
  }
  async function invoke(id:string,user:string,method:string,previous=false){
    const r=await context.run({id,previous},()=>service[method]({paymentId:id,confirm:true},actor('domly-web:'+user)));
    if(r.success)return r;
    const stage=method==='sendInvoice'?'Удалённый счёт':method==='createPaymentLink'?'Ссылка на оплату':
      method==='cancelOverdue'?'Отмена счёта':'Проверка статуса';
    await alert(stage,r.code||'UNKNOWN',id);
    if(r.code==='KASPI_INVOICE_UNCERTAIN')throw new ApiError(409,r.code,unavailable);
    throw new ApiError(409,'payment_unavailable',unavailable);
  }
  async function operate(id:string,user:string,check=false,monitor=false){
    let p=await loadPayment(id,user,monitor);
    if(check && p?.provider==='kaspi_manual' && p.kaspiPosAttemptId && !p.kaspiPosOperationId){
      await invoke(id,user,'recoverInvoice');
      p=await loadPayment(id,user,monitor);
    }
    if(!p||(!check&&!await active(user)))throw conflict();
    if(!check&&!await ready())throw new ApiError(503,'payment_unavailable',unavailable);
    const qr=p.provider==='kaspi_qr';
    // A rejected recheck must not erase a bank-confirmed terminal QR result.
    if(check && qr && ['expired','cancelled'].includes(p.kaspiPosBankState))
      return {paymentId:id,bankState:p.kaspiPosBankState};
    let linkState=p.previousLink?.kaspiPosBankState;
    if(p.previousLink){
      if(!['paid','expired','cancelled'].includes(linkState)){
        try{linkState=(await invoke(id,user,'checkPaymentLink',true)).bankState;}
        catch(e){if(!check||!p.kaspiPosOperationId)throw e;linkState='unknown';}
      }
      if(!check)requireUnpaid(linkState);
      if(check && !p.kaspiPosOperationId)return {paymentId:id,bankState:linkState==='paid'?'paid':'unknown'};
    }
    if(check && p.kaspiPosBankState==='paid')
      return {paymentId:id,bankState:'paid',duplicate:linkState==='paid'};
    if(!check && !qr && p.kaspiPosAttemptId && p.kaspiPosOperationId)
      return {paymentId:id,bankState:p.kaspiPosBankState||'unknown'};
    const action=check?(qr?'checkPaymentLink':'checkInvoice'):(qr?'createPaymentLink':'sendInvoice');
    const result=await invoke(id,user,action);
    return {paymentId:id,paymentUrl:result.paymentUrl,bankState:linkState==='paid'?'paid':result.bankState||'pending',
      duplicate:linkState==='paid'&&result.bankState==='paid'};
  }

  async function reconcileSwitched(alert:(id:string,number:string,late:boolean)=>Promise<void>){
    if(!enabled())return;
    const rows=(await db.query(`SELECT p.id,p.customer_id,p.numeric_id,p.status FROM kaspi_web_operations o JOIN payments p ON p.id=o.payment_id
      WHERE o.state ? 'previousLink' AND p.provider='kaspi_direct' AND p.created_at>now()-interval '48 hours'
      AND o.state ? 'kaspiPosOperationId' AND NOT (o.state ? 'duplicateAlertAt')
      AND coalesce(o.state->'previousLink'->>'kaspiPosBankState','') NOT IN ('cancelled','expired')
      AND (coalesce(o.state->>'kaspiPosBankState','') NOT IN ('cancelled','failed') OR (p.status='cancelled' AND o.state->>'remoteRejected'='true'))
      ORDER BY o.updated_at LIMIT 10`)).rows;
    for(const row of rows){
      try{
        const late=row.status==='cancelled';
        const r=late ? {duplicate:(await invoke(row.id,row.customer_id,'checkPaymentLink',true)).bankState==='paid'}
          : await operate(row.id,row.customer_id,true,true);
        if(r.duplicate){
          await alert(row.id,row.numeric_id,late);
          await db.query("UPDATE kaspi_web_operations SET state=state||jsonb_build_object('duplicateAlertAt',now()) WHERE payment_id=$1",[row.id]);
        }
      }catch{console.warn('kaspi_switched_status_pending');}
    }
  }
  async function cancelOverdue(id:string,user:string){
    const due=await db.query(`SELECT 1 FROM payments p JOIN notification_deliveries d ON d.notification_id=(p.payload->>'directWarning')::uuid
      WHERE p.id=$1 AND p.customer_id=$2 AND p.status='invoice_requested' AND p.paid_at IS NULL AND p.provider='kaspi_direct'
        AND d.delivered_at<=now()-interval '2 hours'`,[id,user]);
    if(due.rows.length)await invoke(id,user,'cancelOverdue');
  }
  return {admin,ready,active,prepare,operate,reconcileSwitched,cancelOverdue};
}
