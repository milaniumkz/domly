import fs from 'node:fs';
import {randomUUID} from 'node:crypto';
import {ApiError} from '../common/api';

export async function openWhatsApp(path:string) {
  // Load only when an administrator pairs a device or resumes a saved session.
  const wa:typeof import('baileys')=require('baileys');
  const store=await wa.useSqliteAuthState({dbPath:path,driver:'node:sqlite'});
  try {
    const socket=wa.default({auth:store.state,logger:require('pino')({level:'silent'}),
      browser:wa.Browsers.ubuntu('Chrome'),markOnlineOnConnect:false,
      syncFullHistory:false,shouldSyncHistoryMessage:()=>false,
      keepAliveIntervalMs:20000,connectTimeoutMs:20000,defaultQueryTimeoutMs:10000});
    return {socket,store};
  } catch(e){store.close();throw e;}
}

type Config={id:string; linked:boolean; enabled:boolean; incident?:string; notified?:boolean; lost?:boolean};
const conflict=()=>new ApiError(409,'otp_session_changed','Обновите состояние WhatsApp.');
export class OtpWhatsApp {
  private config?:Config;
  private live?:Awaited<ReturnType<typeof openWhatsApp>>;
  private state='idle';
  private generation=0;
  private timer?:NodeJS.Timeout;
  private expiry?:NodeJS.Timeout;
  private alertTimer?:NodeJS.Timeout;
  private attempts=0;
  private owner?:string;
  private phone?:string;
  private qr?:string;
  private code?:string;
  private deadline=0;
  constructor(private dir:string,private notify:(key:string)=>Promise<void>,private open=openWhatsApp){}
  private save(){
    fs.writeFileSync(this.dir+'/config.tmp',JSON.stringify(this.config),{mode:0o600});
    fs.renameSync(this.dir+'/config.tmp',this.dir+'/config.json');
  }
  start(){
    fs.mkdirSync(this.dir,{recursive:true,mode:0o700});
    const file=this.dir+'/config.json';
    if(!fs.existsSync(file))return;
    const c:Config=JSON.parse(fs.readFileSync(file,'utf8'));
    if(!/^[a-f0-9-]{36}$/.test(c.id))throw conflict();
    this.config=c;
    if(c.lost){this.state='lost';this.alert();return;}
    if(c.linked){this.scheduleAlert();void this.connect();}
    else this.state='expired';
  }
  private clearPair(){
    clearTimeout(this.expiry);
    this.owner=this.phone=this.qr=this.code=undefined;
    this.deadline=0;
  }
  private close(){
    this.generation++;
    clearTimeout(this.timer);
    const live=this.live;
    this.live=undefined;
    if(live){
      try{live.socket.end(undefined);}catch{}
      try{live.store.close();}catch{console.warn("otp_store_close_failed");}
    }
  }
  stop(){this.close();this.clearPair();clearTimeout(this.alertTimer);this.alertTimer=undefined;}
  private scheduleAlert(delay=90000){
    if(this.alertTimer)return;
    this.alertTimer=setTimeout(()=>{this.alertTimer=undefined;this.alert();},delay);
    this.alertTimer.unref();
  }
  private alert(){
    const c=this.config;
    if(!c?.linked || this.state==='online')return;
    if(c.notified){try{this.save();}catch{}return;}
    c.incident??=randomUUID();
    try{this.save();}catch{console.warn("otp_store_unavailable");}
    this.notify(c.incident).then(()=>{
      if(this.config===c && c.incident){c.notified=true;this.save();}
    }).catch(()=>{if(this.config===c)this.scheduleAlert(30000);});
  }
  private failed(status:number){
    this.close();
    const c=this.config!;
    if(!c.linked && status!==515){
      this.clearPair();this.state='expired';return;
    }
    if([401,403,411,440,500].includes(status)){
      this.clearPair();this.state='lost';c.lost=true;c.enabled=false;this.alert();return;
    }
    this.state='reconnecting';
    this.scheduleAlert();
    this.timer=setTimeout(()=>void this.connect(),status===515?500:Math.min(60000,1000*2**Math.min(6,this.attempts++)));
    this.timer.unref();
  }
  private async connect(){
    const n=++this.generation;
    const c=this.config!;
    this.state=c.linked?'reconnecting':'connecting';
    try{
      const live=await this.open(this.dir+'/'+c.id+'.db');
      const {socket,store}=live;
      if(n!==this.generation){socket.end(undefined);store.close();return;}
      this.live=live;
      socket.ev.on('creds.update',()=>{
        if(n===this.generation)void store.saveCreds().catch(()=>{if(n===this.generation)this.failed(500);});
      });
      socket.ev.on('connection.update',u=>{
        if(n!==this.generation)return;
        if(u.connection==='close'){this.failed((u.lastDisconnect?.error as any)?.output?.statusCode??0);return;}
        if(u.connection==='open'){
          this.clearPair();clearTimeout(this.alertTimer);this.alertTimer=undefined;
          this.attempts=0;c.linked=true;delete c.incident;delete c.notified;
          try{this.save();this.state='online';}catch{this.failed(500);}
          return;
        }
        if(u.qr){
          if(c.linked){this.failed(401);return;}
          if(this.state==='pairing' && this.phone)return;
          this.state='pairing';
          const request=this.phone ? socket.requestPairingCode(this.phone) :
            require('qrcode').toDataURL(u.qr,{width:480,margin:4});
          const phone=this.phone;
          request.then((value:string)=>{
            if(n===this.generation && this.state==='pairing'){
              if(phone)this.code=value;else this.qr=value;
            }
          }).catch(()=>{if(n===this.generation)this.failed(0);});
        }
      });
    }catch{if(n===this.generation)this.failed(0);}
  }
  status(user:string){
    const own=this.owner===user;
    return {state:this.state,enabled:this.config?.enabled===true,
      account:this.live?.socket.user?.id?.split(':')[0].split('@')[0].slice(-4),
      qr:own?this.qr:undefined,code:own?this.code:undefined,
      seconds:Math.max(0,Math.ceil((this.deadline-Date.now())/1000))};
  }
  action(user:string,action:string,phone?:string){
    if(action==='enable'||action==='disable'){
      if(!this.config?.linked || (action==='enable' && this.state!=='online'))throw conflict();
      const previous=this.config.enabled;
      this.config.enabled=action==='enable';
      try{this.save();}catch(e){this.config.enabled=previous;throw e;}
    }else if(action==='qr'||action==='code'){
      if(!['idle','lost','expired'].includes(this.state))throw conflict();
      const number=String(phone??'').replace(/[ +()-]/g,'');
      if(action==='code'&&!/^[1-9]\d{7,14}$/.test(number))throw new ApiError(400,'bad_phone','Проверьте номер WhatsApp.');
      this.stop();
      if(this.config)for(const suffix of ['','.db-wal','.db-shm']){
        fs.rmSync(this.dir+'/'+this.config.id+(suffix||'.db'),{force:true});
      }
      this.config={id:randomUUID(),linked:false,enabled:false};this.save();
      this.owner=user;this.phone=action==='code'?number:undefined;
      this.deadline=Date.now()+120000;
      this.expiry=setTimeout(()=>{this.stop();this.state='expired';},120000);
      this.expiry.unref();void this.connect();
    }else if(action==='cancel' && this.owner===user){
      this.stop();this.state='idle';
    }else throw conflict();
    return this.status(user);
  }
  async send(phone:string,code:string){
    if(!this.config?.enabled || this.state!=='online'||!this.live)return false;
    const n=this.generation;
    let timeout:NodeJS.Timeout|undefined;
    try{
      await Promise.race([
        this.live.socket.sendMessage(phone.replace(/^\+/,'')+'@s.whatsapp.net',{text:'Ваш код входа в DomLY: '+code}),
        new Promise((_,reject)=>{timeout=setTimeout(()=>reject(new Error()),10000);})
      ]);
      return true;
    }catch{
      // A timeout can follow acceptance. Never submit this OTP twice.
      if(n===this.generation)this.failed(0);
      throw new ApiError(503,'otp_delivery_error','Не удалось отправить код. Попробуйте позже.');
    }finally{clearTimeout(timeout);}
  }
}
