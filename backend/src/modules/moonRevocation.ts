import {env} from '../common/env';
import {Database} from '../infrastructure/db/Database';
import type {NotificationService} from './domainServices';
import {moonAiReady,moonV11ChannelUrl} from './moonAi';

export function supportsRevocation(functions: any[]): boolean {
  return functions.some(f=>f?.name==='cancel_invoice' && f.is_active===true &&
    Array.isArray(f.actions) && f.actions.length===1 &&
    ['kaspi_cancel_invoice','kaspi_invoice_cancel','kaspi_cancel'].includes(f.actions[0]));
}

async function agentCanCancel(send:typeof fetch) {
  if(!env.moonAiRestApiKey || !env.moonAiAgentId || !env.moonAiOrganizationId)return false;
  const url='https://app.moonai.kz/api/v1/organizations/'+encodeURIComponent(env.moonAiOrganizationId)+
    '/agents/'+encodeURIComponent(env.moonAiAgentId)+'/functions';
  const response=await send(url,{headers:{Authorization:'Bearer '+env.moonAiRestApiKey},
    redirect:'error',signal:AbortSignal.timeout(8000)});
  if(!response.ok)return false;
  const data:any=await response.json();
  return Array.isArray(data.results) && supportsRevocation(data.results);
}

// An accepted API message does not prove cancellation. Only the authenticated
// payment event closes the request. Never replay an ambiguous network attempt.
export async function processInvoiceRevocations(db:Database,notifications:Pick<NotificationService,'createAdminEvent'>,send:typeof fetch=fetch){
  const due=await db.query(`SELECT 1 FROM moon_invoice_revocations WHERE state IN ('pending','dispatching','accepted','review')
    AND next_check<=now() LIMIT 1`);
  if(!due.rows.length)return;
  const ready=moonAiReady() && env.moonAiChannelUrl===moonV11ChannelUrl && await agentCanCancel(send).catch(()=>false);
  const row=await db.atomic(async()=>{
    const job=(await db.query(`SELECT r.*,p.status,p.provider,p.paid_at,p.applied_at,p.numeric_id,p.amount,
        o.state AS original_state, o.provider_thread_id
      FROM moon_invoice_revocations r JOIN payments p ON p.id=r.payment_id
      LEFT JOIN moon_ai_outbox o ON o.id=r.thread_id AND o.payment_id=p.id AND o.kind='invoice'
      WHERE r.state IN ('pending','dispatching','accepted','review') AND r.next_check<=now()
      ORDER BY r.next_check LIMIT 1 FOR UPDATE OF p,r SKIP LOCKED`)).rows[0];
    if(!job)return;
    const id=job.payment_id;
    const stop=job.status!=='cancelled'||job.provider!=='kaspi'||job.paid_at||job.applied_at||
      job.original_state==='cancelled'||job.original_state==='failed';
    if(stop){
      await db.query("UPDATE moon_invoice_revocations SET state='stopped',reason='no_open_invoice' WHERE payment_id=$1",[id]);
      return;
    }
    if(job.state==='pending' && job.original_state==='processing'){
      await db.query("UPDATE moon_invoice_revocations SET next_check=now()+interval '10 seconds' WHERE payment_id=$1",[id]);
      return;
    }
    const expired=Date.now()-new Date(job.created_at).getTime()>86400000;
    const validThread=job.original_state==='sent' && !!job.provider_thread_id;
    if(job.state==='pending' && validThread && ready && !expired){
      await db.query("UPDATE moon_invoice_revocations SET state='dispatching',reason=NULL,next_check=now()+interval '2 minutes' WHERE payment_id=$1",[id]);
      return job;
    }
    const waitForConfiguration=job.state==='pending' && validThread && !ready && !expired;
    if(!job.alerted_at){
      await notifications.createAdminEvent({event:'new_payment',titleRu:'Проверьте отмену счёта Kaspi',
        bodyRu:`Счёт №${job.numeric_id} на ${Number(job.amount)} ₸ отменён в DomLY. Проверьте Kaspi Pay и отмените счёт, если он ещё ожидает оплаты. Не оформляйте возврат.`,
        targetType:'payment',targetId:id,dedupeKey:'kaspi-revocation:'+id});
    }
    await db.query(`UPDATE moon_invoice_revocations SET state=$2,reason=COALESCE(reason,$3),alerted_at=COALESCE(alerted_at,now()),
      next_check=CASE WHEN $2='pending' THEN now()+interval '5 minutes' ELSE 'infinity'::timestamptz END WHERE payment_id=$1`,
      [id,waitForConfiguration?'pending':'review',waitForConfiguration?'action_unavailable':'unconfirmed']);
  });
  if(!row)return;
  // Each invoice has a dedicated external thread. MoonAI resolves an empty
  // payment_id there. The DomLY UUID belongs only in the status callback.
  const text=[
    'Запрос отмены счета Kaspi от приложения DomLY.',
    'Выполни только отмену единственного неоплаченного счёта в этом диалоге через cancel_invoice с payment_id="".',
    'Если счёт не найден, уже закрыт или есть неоднозначность, не выполняй операцию. При оплате вызови early_escalation.',
    'Запрещено выставлять новый счёт, повторять предыдущую команду или делать возврат.',
    'Только после подтверждения от Kaspi передай фактический статус через Custom API: при отмене status=cancelled, исходные phone, amount и время события dateTime.',
    `Только для обратного вызова DomLY: paymentId=${row.payment_id}. Этот UUID нельзя передавать в payment_id функции Kaspi.`,
  ].join('\n');
  let accepted=false;
  try{
    const response=await send(moonV11ChannelUrl,{method:'POST',headers:{'X-API-Key':env.moonAiChannelApiKey,'Content-Type':'application/json'},
      body:JSON.stringify({thread_id:row.thread_id,source:env.moonAiSource+'_invoice',from_type:'user',message_type:'text',data:{text}}),
      redirect:'error',signal:AbortSignal.timeout(15000)});
    const data:any=await response.json();
    accepted=response.ok && data.accepted===true && data.external_thread_id===row.thread_id && data.thread_id===row.provider_thread_id;
  }catch{ /* Network uncertainty requires manual verification. */ }
  await db.query(`UPDATE moon_invoice_revocations SET state=$2,next_check=now()+$3*interval '1 second'
    WHERE payment_id=$1 AND state='dispatching'`,[row.payment_id,accepted?'accepted':'review',accepted?120:0]);
}
