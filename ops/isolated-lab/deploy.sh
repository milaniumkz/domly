#!/usr/bin/env bash
set -euo pipefail
umask 077
lab=/opt/domly-ai-lab
stage="$lab/deployment-20261211"
container=domly-ai-lab
backup=domly-ai-lab-previous-20261215-checkout
sidecar=domly-ai-lab-catalog-20261215-checkout
network=domly-ai-lab-release-20261215-checkout
release=1dbc0593af41ea7dbb2da31f45727d3c5c35cecc
new_image="domly-ai-lab:release-${release:0:12}"
test "$(realpath "$stage")" = "$stage"
test -f "$stage/server.key"
test -f "$lab/config.env" && test ! -L "$lab/config.env"
test "$(realpath "$lab/data")" = "$lab/data"
exec 9>"$stage/release.lock"
flock -n 9
before="$(docker inspect --type container --format '{{.Image}}' "$container")"
old_data="$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/data"}}{{.Source}}{{end}}{{end}}' "$container")"
[[ "$old_data" =~ ^/opt/domly-ai-lab/deployment-20261211/data-abade5239487\.[A-Za-z0-9]+$ ]]
test "$(realpath "$old_data")" = "$old_data"
docker inspect "$container" | LAB_PREVIOUS_DATA="$old_data" python3 -c '
import json,os,sys
c=json.load(sys.stdin)[0]
assert c["Name"]=="/domly-ai-lab" and c["State"]["Running"]
assert c["HostConfig"]["PortBindings"]=={"18090/tcp":[{"HostIp":"127.0.0.1","HostPort":"18090"}]}
assert sorted((m["Source"],m["Destination"],m["RW"]) for m in c["Mounts"])==[
    (os.environ["LAB_PREVIOUS_DATA"],"/data",True), ("/opt/domly-ai-lab/models","/models",False),
    ("/opt/domly-ai-lab/runtime","/runtime",False)]
assert set(c["NetworkSettings"]["Networks"])=={"domly-ai-lab-release-20261215-invoice"}
assert c["Config"]["Labels"]["org.opencontainers.image.revision"]=="abade5239487a3aaa62d1a52c7ca9a5e4740c213"
'
for name in "$backup" "$sidecar"; do
  if docker inspect --type container "$name" >/dev/null 2>&1; then
    echo "Unexpected existing rollout container: $name"
    exit 1
  fi
done
if docker network inspect "$network" >/dev/null 2>&1; then
  echo 'Rollout network already exists'
  exit 1
fi
test "$(docker network inspect --format '{{range .Containers}}{{println .Name}}{{end}}' domly-ai-lab-release-20261215-invoice | sed '/^$/d' | sort)" = "$(printf '%s\n' "$container" domly-ai-lab-catalog-20261215-invoice | sort)"
prod_ready() { curl -fsS --max-time 12 https://domly.kz/ready | python3 -c 'import json,sys; assert json.load(sys.stdin).get("ok") is True'; }
lab_ready() { curl -fsS --max-time 3 http://127.0.0.1:18090/health | python3 -c 'import json,sys;x=json.load(sys.stdin);assert x.get("isolated") is True and x.get("ok") is True'; }
prod_ready
lab_ready
work="$(mktemp -d "$stage"/release.XXXXXX)"
data="$(mktemp -d "$stage/data-${release:0:12}.XXXXXX")"
rollback=0
sidecar_started=0
net_created=0
cleanup() {
  status=$?
  set +e
  if test "$rollback" = 1; then
    echo 'Cutover did not pass verification; restoring the previous lab'
    if docker inspect --type container "$backup" >/dev/null 2>&1; then
      docker rm -f "$container" >/dev/null 2>&1 || true
      docker rename "$backup" "$container" || status=1
    fi
    docker start "$container" >/dev/null || status=1
    for _ in $(seq 1 60); do
      if lab_ready >/dev/null 2>&1; then echo 'Previous lab is healthy'; break; fi
      sleep 2
    done
    lab_ready || status=1
    prod_ready || status=1
  fi
  if test "$status" != 0 && test "$sidecar_started" = 1; then docker rm -f "$sidecar" >/dev/null; fi
  if test "$status" != 0 && test "$net_created" = 1; then docker network rm "$network" >/dev/null; fi
  rm -rf -- "$work"
  exit "$status"
}
trap cleanup EXIT
openssl cms -decrypt -binary -inform DER -in "$stage/release.cms" -inkey "$stage/server.key" -out "$work/source.tar.gz"
printf '%s  %s\n' "$1" "$work/source.tar.gz" | sha256sum --check --status -
python3 - "$work" <<'PY'
from pathlib import Path
import sys,tarfile
root=Path(sys.argv[1])
with tarfile.open(root/'source.tar.gz') as tar:
    for member in tar.getmembers():
        p=Path(member.name)
        assert not p.is_absolute() and '..' not in p.parts and (member.isfile() or member.isdir())
        assert member.name in ('isolated-ai-lab','smoke.py','voice-smoke.webm') or member.name == 'isolated-ai-lab/app' or member.name.startswith('isolated-ai-lab/app/')
    tar.extractall(root)
PY
chmod 644 "$work/voice-smoke.webm"
app="$work/isolated-ai-lab/app"
base_image="domly-ai-lab:base-${before#sha256:}"
docker image tag "$before" "$base_image"
{
  printf 'FROM %s\n' "$base_image"
  printf 'USER 0\nCOPY . /app\nRUN chmod -R a+rX /app\nUSER 10001:10001\n'
} > "$work/Dockerfile"
docker build --quiet --pull=false --network none --label "org.opencontainers.image.revision=$release"   -f "$work/Dockerfile" -t "$new_image" "$app"
echo 'Verified image source and built it without network access'
docker run --rm --network none --memory=300m --pids-limit=64 -e LAB_DATA=/app/data   -e PYTHONDONTWRITEBYTECODE=1 --entrypoint python "$new_image"   -W error::ResourceWarning -m unittest test_speech_audio test_public_catalog test_lab_media_catalog test_operations test_api test_sales test_tools test_conversations -q
docker network create "$network" >/dev/null
net_created=1
chown 10001:10001 "$data"
docker run --rm --network "$network" --memory=180m --pids-limit=48 --cap-drop=ALL   --security-opt no-new-privileges --mount "type=bind,src=$data,dst=/data"   --entrypoint python "$new_image" /app/public_catalog.py --data /data
echo 'Staged verified public catalog'
# Cutover starts here. The old image and lab data are retained for rollback.
rollback=1
docker stop --time 15 "$container" >/dev/null
docker rename "$container" "$backup"
test "$(awk '/MemAvailable:/ {print $2}' /proc/meminfo)" -ge 2100000
python3 - "$old_data" "$data" "$app/data" <<'PY'
from pathlib import Path
from contextlib import closing
import os,shutil,sqlite3,sys
old,new,defaults=map(Path,sys.argv[1:])
for name in ('operations.sqlite3','feedback.sqlite3'):
    source=old/name
    if not source.exists(): continue
    assert source.is_file() and not source.is_symlink()
    with closing(sqlite3.connect(source.as_uri()+'?mode=ro',uri=True)) as src, closing(sqlite3.connect(new/name)) as dst:
        src.backup(dst)
        assert dst.execute('PRAGMA quick_check').fetchone()[0]=='ok'
for name in ('catalog.json','knowledge.md','settings.json','owner-campaign.json'):
    source=old/name
    if not source.exists(): source=defaults/name
    if not source.exists(): continue
    assert source.is_file() and not source.is_symlink()
    shutil.copyfile(source,new/name)
for path in new.iterdir():
    os.chown(path,10001,10001)
    os.chmod(path,0o600)
PY
docker run -d --name "$container" --restart unless-stopped --network "$network"   --label "org.opencontainers.image.revision=$release"   --memory=2200m --memory-swap=2200m --memory-reservation=1800m --cpus=.8   --pids-limit=128 --oom-score-adj=500 --read-only --cap-drop=ALL --security-opt no-new-privileges   --tmpfs /tmp:rw,nosuid,noexec,size=96m --ulimit core=0 --env-file "$lab/config.env"   -e LAB_DATA=/data -e LAB_LLM_URL=http://127.0.0.1:18091 -e LAB_COOKIE_PATH=/ai-lab/   -p 127.0.0.1:18090:18090 --mount "type=bind,src=$lab/models,dst=/models,readonly"   --mount "type=bind,src=$lab/runtime,dst=/runtime,readonly" --mount "type=bind,src=$data,dst=/data" "$new_image" >/dev/null
for _ in $(seq 1 75); do
  if lab_ready >/dev/null 2>&1; then break; fi
  sleep 2
done
lab_ready
test "$(docker inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$container")" = "$release"
docker run --rm -i --network "$network" --mount "type=bind,src=$work/voice-smoke.webm,dst=/tmp/voice-smoke.webm,readonly" --memory=180m --pids-limit=48   --cap-drop=ALL --security-opt no-new-privileges --entrypoint python "$new_image" - < "$work/smoke.py"
# The adapter has no port, no credentials, and the fixed public HTTPS endpoints only.
docker run -d --name "$sidecar" --restart unless-stopped --network "$network"   --memory=140m --cpus=.1 --pids-limit=35 --read-only --cap-drop=ALL   --security-opt no-new-privileges --mount "type=bind,src=$data,dst=/data"   --entrypoint /bin/sh "$new_image" -ec 'while :; do sleep 600; python /app/public_catalog.py --data /data || true; done' >/dev/null
sidecar_started=1
test "$(docker inspect --format '{{.State.Running}}' "$sidecar")" = true
prod_ready
rollback=0
docker stop --time 5 domly-ai-lab-catalog-20261215-invoice >/dev/null || true
echo "Verified deployed lab revision: $release"
echo "Verified previous container retained: $backup"
