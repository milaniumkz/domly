import catalog from './kazakh.json';
import {Queryable} from '../domain/repositories/UnitOfWork';
const normalize=(text:string)=>text.replace(/\s+/g,' ').trim();
const escape=(text:string)=>text.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');
const templates=Object.entries(catalog).filter(([source])=>/\{p\d+\}/.test(source)).map(([source,translation])=>{
 const parameters=source.match(/\{p\d+\}/g)!;
 const parts=source.split(/\{p\d+\}/);
 return {parameters,translation,pattern:new RegExp('^'+parts.map(escape).join('(.{1,512}?)')+'$'),length:parts.join('').length};
}).sort((a,b)=>b.length-a.length);
export function translateKazakh(source:string):string {
 const text=normalize(source),exact=(catalog as Record<string,string>)[text];if(exact)return exact;
 for(const template of templates){const match=template.pattern.exec(text);if(!match)continue;let value=template.translation;template.parameters.forEach((parameter,i)=>{value=value.split(parameter).join(match[i+1]);});return value;}
 return source;
}
export const unreadCountForUserSql = `SELECT COUNT(*)::int FROM notifications n
 LEFT JOIN notification_reads nr ON nr.notification_id=n.id AND nr.user_id=u.id
 WHERE (n.user_id=u.id OR (n.user_id IS NULL AND n.role=u.role))
   AND COALESCE(n.read_at,nr.read_at) IS NULL`;

export async function sendLocalizedPush(db:Queryable,fcm:{send:Function},input:{userId?:string;role?:string;titleRu:string;bodyRu:string;titleKk?:string;bodyKk?:string},data:Record<string,string>,options:{requireDelivery?:boolean}={}){
 const tokens=(await db.query<{token:string;user_id:string;language:string;role:string;badge:number|null}>(
  `SELECT dt.token,dt.user_id,u.language,u.role,
    CASE WHEN dt.platform='ios' AND $2::boolean THEN (${unreadCountForUserSql}) END AS badge
    FROM device_tokens dt JOIN app_users u ON u.id=dt.user_id
    WHERE dt.enabled=TRUE AND u.deleted_at IS NULL AND u.status<>'blocked'
      AND ${input.userId?'u.id=$1':'u.role=$1'}`,
  [input.userId??input.role,Boolean(data.notificationId)])).rows;
 const groups=new Map<string,{locale:string;badge?:number;backoffice:boolean;tokens:string[]}>();
 for(const device of tokens){
  const locale=device.language==='kk'?'kk':'ru';
  const badge=device.badge??undefined;
  const backoffice=['admin','superadmin'].includes(device.role);
  const key=locale+':'+(badge??'')+':'+backoffice;
  const group=groups.get(key)??{locale,badge,backoffice,tokens:[]};
  group.tokens.push(device.token);
  groups.set(key,group);
 }
 const usersByToken=new Map(tokens.map(device=>[device.token,device.user_id]));
 const invalidDeviceTokens=new Set<string>();
 const attemptedUsers=new Set<string>();
 let deliveryFailed=false;
 for(const {locale,badge,backoffice,tokens:group} of groups.values()){
  const title=locale==='kk'?(input.titleKk||translateKazakh(input.titleRu)):input.titleRu;
  const body=locale==='kk'?(input.bodyKk||translateKazakh(input.bodyRu)):input.bodyRu;
  const pushData=backoffice?{...data,adminSurface:'true'}:data;
  for(let start=0;start<group.length;start+=500){
   const batch=group.slice(start,start+500);
   const result=badge===undefined?await fcm.send(batch,title,body,pushData):await fcm.send(batch,title,body,pushData,badge);
   if(result?.skipped===false){
    for(const token of batch){
     const user=usersByToken.get(token);
     if(user)attemptedUsers.add(user);
    }
   }
   if(data.notificationId && Array.isArray(result?.acceptedTokens)){
    const acceptedUsers=[...new Set(result.acceptedTokens.map((token:string)=>usersByToken.get(token)).filter(Boolean))];
    if(acceptedUsers.length)await db.query(
     `INSERT INTO notification_push_acceptances(notification_id,user_id)
      SELECT n.id,recipient.id FROM notifications n
      CROSS JOIN unnest($2::uuid[]) recipient(id) JOIN app_users u ON u.id=recipient.id
      WHERE n.id=$1 ON CONFLICT DO NOTHING`,
     [data.notificationId,acceptedUsers]);
   }
   const invalidTokens=Array.isArray(result?.invalidTokens)?result.invalidTokens:[];
   for(const token of invalidTokens)invalidDeviceTokens.add(token);
   if(invalidTokens.length)await db.query('UPDATE device_tokens SET enabled=FALSE,updated_at=NOW() WHERE token=ANY($1::text[])',[invalidTokens]);
   if((result?.retryableFailed??result?.failed??0)>0 || result?.skipped===true || result?.error)deliveryFailed=true;
  }
 }
 if(data.notificationId){
  const invalidUsers=new Set(tokens.map(device=>device.user_id));
  for(const device of tokens){
   if(!invalidDeviceTokens.has(device.token))invalidUsers.delete(device.user_id);
  }
  const noDevices=input.userId && tokens.length===0 ? input.userId : null;
  const failedUsers=noDevices?new Set([noDevices]):invalidUsers;
  const trackedUsers=[...new Set([...attemptedUsers,...failedUsers])];
  if(trackedUsers.length)await db.query(
   `INSERT INTO notification_push_attempts(notification_id,user_id,attempted,failed)
    SELECT n.id,u.id,u.id=ANY($3::uuid[]),u.id=ANY($4::uuid[])
    FROM notifications n JOIN app_users u ON u.id=ANY($2::uuid[])
    WHERE n.id=$1
    ON CONFLICT (notification_id,user_id) DO UPDATE SET
      attempted=notification_push_attempts.attempted OR EXCLUDED.attempted,
      failed=notification_push_attempts.failed OR EXCLUDED.failed`,
   [data.notificationId,trackedUsers,[...attemptedUsers],[...failedUsers]]);
 }
 if(options.requireDelivery && deliveryFailed)throw new Error('PushDeliveryFailed');
}
