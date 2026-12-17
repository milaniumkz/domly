const {Database}=require('/app/dist/infrastructure/db/Database.js');
async function main(){
 const e=process.env, db=new Database(e.DATABASE_URL);
 try {
  const {rows}=await db.query(`SELECT COUNT(*)::int AS issued,
     COUNT(*) FILTER(WHERE consumed_at IS NOT NULL)::int AS used
     FROM auth_otp_codes WHERE created_at>=NOW()-INTERVAL '20 minutes'`);
  const provider=e.OTP_PROVIDER||'wapi';
  const result={provider,recent:rows[0]};
  if(provider==='greenapi'){
   const base='https://7700.api.greenapi.com/waInstance'+e.GREEN_API_INSTANCE_ID;
   const request=async method=>{
    const r=await fetch(base+'/'+method+'/'+e.GREEN_API_TOKEN,{signal:AbortSignal.timeout(8000)});
    return {http:r.status,data:r.ok?await r.json():null};
   };
   const state=await request('getStateInstance');
   result.http=state.http;
   result.state=state.data?.stateInstance??null;
  }
  console.log('OTP_HEALTH='+JSON.stringify(result));
 }finally{await db.close();}
}
main().catch(e=>{console.error(e.code??e.name);process.exitCode=1;});
