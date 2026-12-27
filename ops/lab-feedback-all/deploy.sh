#!/usr/bin/env bash
set -euo pipefail
umask 077
lab=/opt/domly-ai-lab
stage="$lab/deployment-20261211"
container=domly-ai-lab
oldrev=bf2819bbf8c3e59fdea0699f5f6f3798c2e5324b
release="$1"; [[ "$release" =~ ^[0-9a-f]{40}$ ]]
network=domly-ai-lab-release-20261215-guides
backup=domly-ai-lab-previous-feedback-all27
new_image="domly-ai-lab:release-${release:0:12}"
test "$(realpath "$stage")" = "$stage"
test -f "$stage/server.key" && test -f "$stage/server.pem"
test "$(openssl x509 -in "$stage/server.pem" -noout -fingerprint -sha256 | cut -d= -f2)" = '77:20:AF:E5:A8:92:EE:61:7C:AB:F7:82:AE:60:FA:E1:E3:18:D5:1E:B3:4D:0B:7A:41:B9:BE:0F:DB:7E:81:EA'
test -f "$lab/config.env" && test ! -L "$lab/config.env"
exec 9>"$stage/release.lock"
flock -n 9
test "$(docker inspect --format '{{.State.Running}}' "$container")" = true
test "$(docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$container")" = "$oldrev"
if docker inspect --type container "$backup" >/dev/null 2>&1; then echo 'Backup already exists; refuse repeat rollout'; exit 1; fi
before="$(docker inspect --format '{{.Image}}' "$container")"
data="$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Source}}{{end}}{{end}}' "$container")"
[[ "$data" =~ ^/opt/domly-ai-lab/deployment-20261211/data-e5ab9e7fdbab\.[A-Za-z0-9]+$ ]]
test "$(realpath "$data")" = "$data"
docker inspect "$container" | EXPECTED_DATA="$data" EXPECTED_NET="$network" python3 -c '
import json,os,sys
c=json.load(sys.stdin)[0]
assert c["Name"]=="/domly-ai-lab" and c["State"]["Running"]
assert c["HostConfig"]["PortBindings"]=={"18090/tcp":[{"HostIp":"127.0.0.1","HostPort":"18090"}]}
assert sorted((m["Source"],m["Destination"],m["RW"]) for m in c["Mounts"])==[
(os.environ["EXPECTED_DATA"],"/data",True),("/opt/domly-ai-lab/models","/models",False),("/opt/domly-ai-lab/runtime","/runtime",False)]
assert set(c["NetworkSettings"]["Networks"])=={os.environ["EXPECTED_NET"]}
h=c["HostConfig"];assert h["ReadonlyRootfs"] and not h["Privileged"] and "ALL" in h["CapDrop"]
assert h["Memory"]==2200*1024*1024 and h["MemorySwap"]==h["Memory"] and h["NanoCpus"]==800000000
'
prod_ready(){ curl -fsS --max-time 12 https://domly.kz/ready | python3 -c 'import json,sys;assert json.load(sys.stdin).get("ok") is True'; }
lab_ready(){ curl -fsS --max-time 4 http://127.0.0.1:18090/health | python3 -c 'import json,sys;x=json.load(sys.stdin);assert x.get("ok") is True and x.get("isolated") is True'; }
prod_ready; lab_ready
echo "PREFLIGHT_OK exact isolated old image, production endpoint healthy"
test "$(df -Pk "$stage" | awk 'NR==2 {print $4}')" -ge 1048576
temp="$(mktemp -d "$stage"/notice-overlay.XXXXXX)"
cutover=0
cleanup(){
  result=$?
  set +e
  if test "$result" != 0 && test "$cutover" = 1; then
    echo 'Verification failed; restoring previous AI Lab only'
    if docker inspect --type container "$backup" >/dev/null 2>&1; then
      if docker inspect --type container "$container" >/dev/null 2>&1; then
        test "$(docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$container")" = "$release" && docker rm -f "$container" >/dev/null
      fi
      docker rename "$backup" "$container" || result=1
    fi
    docker start "$container" >/dev/null || result=1
    for _ in $(seq 1 75); do lab_ready >/dev/null 2>&1 && break; sleep 2; done
    lab_ready && prod_ready && echo 'Previous AI Lab restored and ready' || result=1
  fi
  rm -rf -- "$temp"
  exit "$result"
}
trap cleanup EXIT
mkdir "$temp/app"
for f in server.py test_api.py; do docker cp "$container:/app/$f" "$temp/app/$f"; done
python3 - "$temp/app" <<'PY'
import pathlib,sys,re
root=pathlib.Path(sys.argv[1])
p=root/'server.py'
s=p.read_text()
a=s.index("@app.post('/api/feedback')")
b=s.index("@app.get('/api/feedback/export')",a)
assert s[a:b].count('owner_only(req)')==1 and 'authenticated(req)' in s and 'feedback_turns.get(token' in s[a:b]
p.write_text(s[:a]+s[a:b].replace('owner_only(req)','authenticated(req)')+s[b:])
p=root/'test_api.py'
s=p.read_text()
old="self.assertEqual((await owner.post('/api/feedback',json=correction)).status_code,403)"
assert s.count(old)==1
indent=re.search(r'^( *)'+re.escape(old),s,re.M)[1]
p.write_text(s.replace(old,('\n'+indent).join([old.replace('403','200'),"self.assertEqual((await owner.get('/api/settings')).status_code,403)","self.assertEqual((await owner.get('/api/feedback/export')).status_code,403)","self.assertEqual((await other.post('/api/feedback',json=correction)).status_code,404)"])))
PY
base_image="domly-ai-lab:base-${before#sha256:}"
docker image tag "$before" "$base_image"
printf 'FROM %s\nUSER 0\nCOPY app/ /app/\nRUN chmod a+r /app/server.py /app/index.html /app/test_version_notice.py\nUSER 10001:10001\n' "$base_image" > "$temp/Dockerfile"
docker build --quiet --pull=false --network none --label "org.opencontainers.image.revision=$release" -f "$temp/Dockerfile" -t "$new_image" "$temp"
docker run --rm --network none --memory=300m --pids-limit=64 -e LAB_DATA=/app/data -e PYTHONDONTWRITEBYTECODE=1 --entrypoint python "$new_image" -m unittest test_version_notice test_speech_audio test_public_catalog test_lab_media_catalog test_operations test_api test_sales test_tools test_conversations -q
echo 'Pinned image regression passed before cutover'
# exact state once, never touch the production application or DB.
echo "CUTOVER isolated AI Lab only"
cutover=1
docker stop --time 15 "$container" >/dev/null
docker rename "$container" "$backup"
test "$(awk '/MemAvailable:/ {print $2}' /proc/meminfo)" -ge 2100000
checkpoint="$(mktemp -d "$stage"/feedback-backup-20261227.XXXXXX)"
python3 - "$data" "$checkpoint" <<'PY'
import pathlib,sqlite3,contextlib,shutil,sys
src,dst=map(pathlib.Path,sys.argv[1:])
for name in ('operations.sqlite3','feedback.sqlite3','settings.json','knowledge.md','owner-campaign.json','assistant-revision.json'):
 p=src/name
 if not p.exists():continue
 assert p.is_file() and not p.is_symlink()
 if name.endswith('.sqlite3'):
  with contextlib.closing(sqlite3.connect(p.as_uri()+'?mode=ro',uri=True)) as a,contextlib.closing(sqlite3.connect(dst/name)) as b:
   a.backup(b);assert b.execute('PRAGMA quick_check').fetchone()[0]=='ok'
 else:shutil.copyfile(p,dst/name)
print('Validated isolated state backup')
PY
docker run -d --name "$container" --restart unless-stopped --network "$network" --label "org.opencontainers.image.revision=$release" --memory=2200m --memory-swap=2200m --memory-reservation=1800m --cpus=.8 --pids-limit=128 --oom-score-adj=500 --read-only --cap-drop=ALL --security-opt no-new-privileges --tmpfs /tmp:rw,nosuid,noexec,size=96m --ulimit core=0 --env-file "$lab/config.env" -e LAB_DATA=/data -e LAB_LLM_URL=http://127.0.0.1:18091 -e LAB_COOKIE_PATH=/ai-lab/ -p 127.0.0.1:18090:18090 --mount "type=bind,src=$lab/models,dst=/models,readonly" --mount "type=bind,src=$lab/runtime,dst=/runtime,readonly" --mount "type=bind,src=$data,dst=/data" "$new_image" >/dev/null
for _ in $(seq 1 75); do lab_ready >/dev/null 2>&1 && break; sleep 2; done
lab_ready
test "$(docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$container")" = "$release"
python3 - <<'PY'
import urllib.request,json,re
for root in ('http://127.0.0.1:18090/','https://domly.kz/ai-lab/'):
 with urllib.request.urlopen(root+'api/version',timeout=12) as r:
  assert r.status==200 and 'no-store' in r.headers.get('Cache-Control','') and not r.headers.get('Set-Cookie')
  s=json.load(r);assert set(s)=={'version'} and re.fullmatch('[a-f0-9]{24}',s['version'])
 with urllib.request.urlopen(root,timeout=12) as r:
  body=r.read().decode()
  assert 'content="'+s['version']+'"' in body and 'Доступна новая версия' in body and 'credentials:\'omit\'' in body
 print('ANONYMOUS_VERSION_OK '+root)
PY
prod_ready
cutover=0
echo "PUBLISHED_LAB_REVISION=$release PREVIOUS_RETAINED=$backup"
