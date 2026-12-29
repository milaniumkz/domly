// Isolated probe. No phone, no messaging, no production session access.
const {OtpWhatsApp}=require('./dist/modules/otpWhatsApp');
const fs=require('node:fs');
const dir=fs.mkdtempSync('/tmp/otp-probe-');
const service=new OtpWhatsApp(dir,async()=>{});
service.start();
service.action('probe','qr');
let count=0;
const timer=setInterval(()=>{
  const info=service.status('probe');
  const ready=Boolean(info.qr?.startsWith('data:image/png;base64,'));
  if(ready || info.state==='expired' || ++count>30){
    clearInterval(timer);
    service.stop();
    fs.rmSync(dir,{recursive:true,force:true});
    console.log('OTP_QR_READY',ready);
    process.exit(ready?0:1);
  }
},1000);
