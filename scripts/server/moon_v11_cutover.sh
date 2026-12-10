#!/usr/bin/env bash
set -euo pipefail
umask 077
base="$1"
revision="$2"
IFS= read -r channel_key
IFS= read -r rest_key
[[ "$channel_key" =~ ^mk_[A-Za-z0-9_-]+$ && "$rest_key" =~ ^mai_[A-Za-z0-9_-]+$ ]]
test "$(cat "$base/REVISION")" = "$revision"
cd "$base/current"
backup=$(mktemp -d "$base/backups/moon-v11-cutover-XXXXXXXX")
cp "$base/shared/backend.env" "$backup/shared.env"
cp backend/.env "$backup/current.env"
recover() {
  cp "$backup/shared.env" "$base/shared/backend.env"
  cp "$backup/current.env" backend/.env
  docker compose -p domly-backend up -d --no-build --no-deps --force-recreate api worker >/dev/null
}
trap 'recover' ERR
{ printf '%s\n' "$channel_key" "$rest_key"; } | python3 -c '
import pathlib,sys,os,tempfile
channel=sys.stdin.readline().strip()
rest=sys.stdin.readline().strip()
fields={
 "MOON_AI_CHANNEL_URL":"https://app.moonai.kz/api/v1/channels/api/messages",
 "MOON_AI_CHANNEL_API_KEY":channel,"MOON_AI_REST_API_KEY":rest,
 "MOON_AI_ORGANIZATION_ID":"1126-0077",
 "MOON_AI_AGENT_ID":"e9861526-c3e4-427b-8593-6deb402ae1a4",
 "MOON_AI_WABA_CHANNEL_ID":"7ec21cbd-60c9-46d0-bad6-358231da79ac",
 "MOON_AI_WABA_TEMPLATE_ID":"moonai_universal_ru",
}
for name in sys.argv[1:]:
    path=pathlib.Path(name)
    lines=[line for line in path.read_text().splitlines() if line.partition("=")[0] not in fields]
    fd,tmp=tempfile.mkstemp(dir=path.parent)
    with os.fdopen(fd,"w") as file:
        file.write("\n".join(lines+[k+"="+v for k,v in fields.items()])+"\n")
    os.replace(tmp,path)
' "$base/shared/backend.env" backend/.env
unset channel_key rest_key
docker compose -p domly-backend up -d --no-build --no-deps --force-recreate api worker
healthy=false
for attempt in $(seq 1 35); do
  if curl -fsS --max-time 4 http://127.0.0.1:8080/ready >/dev/null 2>&1; then healthy=true; break; fi
  sleep 2
done
test "$healthy" = true
docker compose -p domly-backend exec -T api node - <<'NODE'
const {createHmac}=require('node:crypto');
(async()=>{
 const expected='https://app.moonai.kz/api/v1/channels/api/messages';
 if(process.env.MOON_AI_CHANNEL_URL!==expected)throw Error();
 const body='{"event_type":"test"}';
 const signature='sha256='+createHmac('sha256',process.env.MOON_AI_CHANNEL_API_KEY).update(body).digest('hex');
 const response=await fetch('http://127.0.0.1:8080/api/v1/integrations/moon-ai/messages',{
  method:'POST',headers:{'Content-Type':'application/json','X-MoonAI-Signature':signature},body,signal:AbortSignal.timeout(6000)});
 const result=await response.json();
 if(!response.ok||result.data?.accepted!==true||result.data?.staged===true)throw Error();
 console.log(JSON.stringify({activeChannel:'1.1',signedWebhook:response.status}));
})().catch(()=>{console.error('Cutover smoke check failed');process.exitCode=1;});
NODE
trap - ERR
