import {AsyncLocalStorage} from 'node:async_hooks';
import {Database} from '../infrastructure/db/Database';
import {ApiError} from '../common/api';
const {createKaspiService}=require('../../kaspi/kaspi_pos');

const conflict=()=>new ApiError(409,'kaspi_conflict','Проверьте действующий счёт. Повторное выставление заблокировано.');
export function kaspiWeb(db: Database, options:any={}) {
  const context=new AsyncLocalStorage<string>();
  const store={
    async readStoreAsync(){
      const id=context.getStore();
      const payments=id?(await db.query('SELECT state FROM kaspi_web_operations WHERE payment_id=$1',[id])).rows.map(r=>r.state):[];
      return {payments,auditLogs:[]};
    },
    async withStoreAsync(fn:any){
      return db.atomic(async()=>{
        const id=context.getStore();
        if(id) await db.query('SELECT payment_id FROM kaspi_web_operations WHERE payment_id=$1 FOR UPDATE',[id]);
        const snapshot=await store.readStoreAsync();
        const result=await fn(snapshot);
        if(id && snapshot.payments.length===1)
          await db.query('UPDATE kaspi_web_operations SET state=$2, updated_at=now() WHERE payment_id=$1',[id,snapshot.payments[0]]);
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
  async function ready(){
    if(!enabled())return false;
    const s=await service.getStatus({},actor('domly-web'));
    return Boolean(s.success && s.status.connected && s.status.organization?.id && s.status.connectionActive===true && String(s.status.organization.id)===(await config()).organization);
  }
  async function prepare(id:string,user:string,mode:string,phone:string){
    if(!await active(user)||!await ready()) throw new ApiError(503,'cashier_unavailable','Касса временно недоступна');
    const link=mode==='link';
    if(!link && (mode!=='remote'||!/^\+?77\d{9}$/.test(phone)))throw new ApiError(400,'bad_phone','Проверьте номер Kaspi');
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
  async function operate(id:string,user:string,check=false){
    const p=(await db.query(`SELECT o.state FROM kaspi_web_operations o JOIN payments p ON p.id=o.payment_id
      WHERE p.id=$1 AND p.customer_id=$2 AND p.provider='kaspi_direct' AND p.status='invoice_requested'
      AND p.amount=(o.state->>'amount')::numeric AND p.applied_at IS NULL`,[id,user])).rows[0]?.state;
    if(!p||(!check&&(!await active(user)||!await ready())))throw conflict();
    const qr=p.provider==='kaspi_qr';
    const action=check?(qr?'checkPaymentLink':'checkInvoice'):(qr?'createPaymentLink':'sendInvoice');
    const result=unwrap(await context.run(id,()=>service[action]({paymentId:id,confirm:true},actor('domly-web:'+user))));
    return {paymentId:id,paymentUrl:result.paymentUrl,bankState:result.bankState||'pending'};
  }
  return {admin,ready,active,prepare,operate};
}
