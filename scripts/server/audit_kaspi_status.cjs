// Read-only, aggregate diagnostics; no names, phones, tokens or payment payloads.
const {Client}=require('pg');
(async()=>{
 const db=new Client({connectionString:process.env.DATABASE_URL});await db.connect();
 try {
  await db.query('BEGIN READ ONLY');
  const queries={
   invoice_exceptions:`SELECT p.numeric_id,p.status,p.amount,p.invoice_requested_at,
       p.approval_source, o.state,o.failure_code,o.created_at,o.finished_at,o.provider_thread_id,
       (SELECT jsonb_agg(jsonb_build_object('status',cb.status,'received_at',cb.received_at) ORDER BY cb.received_at)
        FROM moon_ai_payment_callbacks cb WHERE cb.payment_id=p.id) AS linked_callbacks,
       p.payload->'moonAi'->>'status' AS callback
     FROM payments p LEFT JOIN moon_ai_outbox o ON o.payment_id=p.id AND o.kind='invoice'
     WHERE p.provider='kaspi' AND COALESCE(p.invoice_requested_at,p.created_at)>NOW()-INTERVAL '48 hours'
       AND (o.state IS DISTINCT FROM 'sent' OR NOT (p.payload ? 'moonAi'))
     ORDER BY p.created_at DESC`,
   recent_callbacks:`SELECT status,resolution,count(*)::int,max(received_at) AS latest
     FROM moon_ai_payment_callbacks WHERE received_at>NOW()-INTERVAL '48 hours' GROUP BY status,resolution`,
   automatic_expiry:`SELECT p.provider,COUNT(*)::int AS cancelled,
      COUNT(n.id)::int AS customer_notified,MAX(p.updated_at) AS latest
      FROM payments p LEFT JOIN notifications n ON n.dedupe_key=CASE p.provider
        WHEN 'kaspi' THEN 'kaspi-expired:'||p.id::text ELSE 'bcc-expired:'||p.id::text END
      WHERE p.status='cancelled' AND (p.payload#>>'{kaspiCancellation,source}'='expiry'
        OR p.payload#>>'{bccCancellation,source}'='expiry') GROUP BY p.provider`,
   open_payments:`SELECT provider,status,count(*)::int AS count FROM payments
      WHERE status IN ('draft','pending','invoice_requested') GROUP BY provider,status ORDER BY provider,status`,
   open_kaspi:`SELECT p.numeric_id,p.status,p.amount,p.created_at,p.invoice_requested_at,
        c.name_ru AS package,o.state,o.failure_code,o.finished_at,
        p.payload->'moonAi'->>'status' AS callback
      FROM payments p LEFT JOIN moon_ai_outbox o ON o.payment_id=p.id AND o.kind='invoice'
      LEFT JOIN customer_packages cp ON cp.id=p.customer_package_id LEFT JOIN catalog_packages c ON c.id=cp.package_id
      WHERE p.provider='kaspi' AND p.status IN ('pending','invoice_requested','draft') ORDER BY p.created_at DESC`,
   latest_special:`SELECT p.numeric_id,p.approval_source,p.paid_at,c.features->>'systemKey' AS tariff,p.provider,p.status,o.state,o.failure_code,
        p.payload->'moonAi'->>'status' AS callback,p.created_at
      FROM payments p JOIN customer_packages cp ON cp.id=p.customer_package_id JOIN catalog_packages c ON c.id=cp.package_id
      LEFT JOIN moon_ai_outbox o ON o.payment_id=p.id AND o.kind='invoice'
      WHERE c.features->>'systemKey' IN ('general_cleaning','post_renovation') AND p.created_at>NOW()-INTERVAL '48 hours'
      ORDER BY p.created_at DESC`,
   recent:`SELECT p.provider,p.status,p.payload->>'kind' kind,o.state,o.failure_code,
     p.payload->'moonAi'->>'status' callback, count(*)::int,max(p.created_at) latest
     FROM payments p LEFT JOIN moon_ai_outbox o ON o.payment_id=p.id AND o.kind='invoice'
     WHERE p.created_at>NOW()-INTERVAL '24 hours'
     GROUP BY 1,2,3,4,5,6 ORDER BY latest DESC`,
   invoice_queue:`SELECT state,failure_code,count(*)::int,max(created_at) latest,max(finished_at) finished
     FROM moon_ai_outbox WHERE kind='invoice' AND created_at>NOW()-INTERVAL '48 hours' GROUP BY 1,2`,
   payments:`SELECT status,count(*)::int FROM payments WHERE provider='kaspi' GROUP BY status`,
   callbacks:`SELECT status,resolution,count(*)::int,max(received_at) AS latest FROM moon_ai_payment_callbacks GROUP BY status,resolution`,
   sample:`SELECT status,amount,created_at,updated_at,invoice_requested_at,customer_package_id IS NOT NULL AS package_purchase, payload ? 'moonAiReview' AS review, payload->'moonAi'->>'status' AS callback_status FROM payments WHERE provider='kaspi' AND amount=129600 ORDER BY created_at DESC LIMIT 20`,
   events:`SELECT event_type,status,count(*)::int FROM payment_events WHERE provider='kaspi' GROUP BY event_type,status`
  };
  for(const [name,sql]of Object.entries(queries))console.log(JSON.stringify({[name]:(await db.query(sql)).rows}));
  await db.query('ROLLBACK');
 }finally{await db.end();}
 const e=process.env;
 const base=`https://core.mooonai.com/api/v1/organizations/${e.MOON_AI_ORGANIZATION_ID}/agents/${e.MOON_AI_AGENT_ID}/functions/`;
 const r=await fetch(base,{headers:{Authorization:`Bearer ${e.MOON_AI_REST_API_KEY}`},signal:AbortSignal.timeout(30000)});
 if(!r.ok)throw Error('Function metadata HTTP '+r.status);
 const body=await r.json();const list=Array.isArray(body)?body:(body.functions||body.items||body.data||[]);
 console.log(JSON.stringify({functionResponseKeys:Object.keys(body),functions:Array.isArray(list)?list.map(x=>({id:x.id,name:x.name,type:x.type})):[]}));
 for(const id of [8759,8517]){
  const response=await fetch(base+id,{headers:{Authorization:`Bearer ${e.MOON_AI_REST_API_KEY}`},signal:AbortSignal.timeout(30000)});
  if(!response.ok)throw Error('Function detail HTTP '+response.status);
  const f=await response.json();
  console.log(JSON.stringify({functionId:id,active:f.is_active,keys:Object.keys(f),name:f.name,parameters:(f.parameters||[]).map(x=>({name:x.name,type:x.type,required:x.required})),reactionKeys:Object.keys(f.reaction||{})}));
  if(id===8517){
   const r=await fetch(base+id+'/integrations/',{headers:{Authorization:`Bearer ${e.MOON_AI_REST_API_KEY}`},signal:AbortSignal.timeout(30000)});
   if(!r.ok)throw Error('Integrations metadata HTTP '+r.status);
   const data=await r.json();
   const shape=(x,depth=0)=>depth>8?'...':Array.isArray(x)?x.map(v=>shape(v,depth+1)):x&&typeof x==='object'?Object.fromEntries(Object.entries(x).map(([k,v])=>[k,/^(id|type|integration_type|method|name)$/.test(k)?v:shape(v,depth+1)])):typeof x;
   console.log(JSON.stringify({integrationShape:shape(data)}));
   for(const integration of data.integrations||[])console.log(JSON.stringify({integrationId:integration.id,phoneMapping:integration.data?.json_params?.phone,callbackPath:new URL(integration.data.url).pathname}));
  }

 }


})().catch(e=>{console.error(e.message);process.exitCode=1;});
