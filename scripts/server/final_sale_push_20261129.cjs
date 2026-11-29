// Owner-authorized one-time announcement. Only notifications and campaign marker are written.
const {Database}=require('/app/dist/infrastructure/db/Database');
const {NotificationService}=require('/app/dist/modules/domainServices');
const {FcmService}=require('/app/dist/modules/integrations');
const title='Финальная распродажа от DomLY перед повышением цены на разовую уборку!';
const body='С 1 декабря стоимость разовой уборки вырастет до 120 ₸/м². Но прямо сейчас вы еще можете успеть купить и заказать идеальную чистоту по старой цене — 95 ₸/м²!';
const campaign='domly-final-sale-20261129-95-to120-v1';
(async()=>{
 const db=new Database(process.env.DATABASE_URL);
 try{
  const cutoff=await db.atomic(async()=>{
   await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[campaign]);
   await db.query("INSERT INTO app_settings(key,value) VALUES($1,jsonb_build_object('startedAt',NOW(),'title',$2::text,'body',$3::text)) ON CONFLICT(key) DO NOTHING",[campaign,title,body]);
   const value=(await db.query('SELECT value FROM app_settings WHERE key=$1 FOR UPDATE',[campaign])).rows[0].value;
   if(value.title!==title||value.body!==body)throw Error('campaign_copy_mismatch');
   return value.startedAt;
  });
  const notifications=new NotificationService(db,new FcmService());
  let cursor=null,created=0;
  for(;;){
   const rows=(await db.query('SELECT id FROM app_users WHERE deleted_at IS NULL AND created_at<=$1::timestamptz AND ($2::uuid IS NULL OR id>$2::uuid) ORDER BY id LIMIT 100',[cutoff,cursor])).rows;
   if(!rows.length)break;
   for(const row of rows){
    const saved=await notifications.create({userId:row.id,titleRu:title,bodyRu:body,titleKk:title,bodyKk:body,targetType:'info',targetId:campaign,dedupeKey:campaign});
    if(saved)created++;
   }
   cursor=rows[rows.length-1].id;
  }
  const coverage=(await db.query(`SELECT COUNT(*)::int recipients,COUNT(*) FILTER(WHERE NOT EXISTS(SELECT 1 FROM notifications n WHERE n.user_id=u.id AND n.dedupe_key=$1))::int missing
   FROM app_users u WHERE u.deleted_at IS NULL AND u.created_at<=$2::timestamptz`,[campaign,cutoff])).rows[0];
  if(coverage.missing)throw Error('announcement_incomplete');
  let delivery;
  for(let attempt=0;attempt<31;attempt++){
   delivery=(await db.query(`SELECT COUNT(*)::int stored,COUNT(*) FILTER(WHERE d.delivered_at IS NOT NULL)::int processed,
    COUNT(*) FILTER(WHERE d.delivered_at IS NULL)::int pending,COUNT(*) FILTER(WHERE d.delivered_at IS NULL AND d.last_error IS NOT NULL)::int retrying
    FROM notifications n LEFT JOIN notification_deliveries d ON d.notification_id=n.id WHERE n.dedupe_key=$1`,[campaign])).rows[0];
   if(!delivery.pending||attempt===30)break;await new Promise(r=>setTimeout(r,2000));
  }
  await db.query("UPDATE app_settings SET value=value||jsonb_build_object('announcedAt',NOW(),'recipients',$2::int) WHERE key=$1",[campaign,coverage.recipients]);
  console.log(JSON.stringify({campaign,createdThisRun:created,...coverage,...delivery}));
 }finally{await db.close();}
})().catch(e=>{console.error('FINAL_SALE_ANNOUNCEMENT_FAILED',e.code||e.message||e.name);process.exitCode=1;});
