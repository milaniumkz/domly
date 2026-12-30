#!/usr/bin/env bash
set -euo pipefail
umask 077

APP_DIR="${APP_DIR:-/opt/domly-backend}"
RELEASES_DIR="$APP_DIR/releases"
BACKUP_DIR="$APP_DIR/backups"
CURRENT_DIR="$APP_DIR/current"
SHARED_DIR="$APP_DIR/shared"
SHARED_ENV="$SHARED_DIR/backend.env"
COMMIT_SHA="${GITHUB_SHA:-$(git rev-parse HEAD)}"
RELEASE_DIR="$RELEASES_DIR/$COMMIT_SHA"
export DOMLY_RELEASE_SHA="$COMMIT_SHA"
# A fresh token for every deployment, shared by standby/API/worker.
export DOMLY_MIGRATION_RUN_ID="$(python3 -c 'import uuid; print(uuid.uuid4())')"
export TECH_STATUS_DIR="$SHARED_DIR/technical-status"
export DOMLY_BACKUP_DIR="$BACKUP_DIR/scheduled"
mkdir -p "$TECH_STATUS_DIR" "$DOMLY_BACKUP_DIR"
chmod 755 "$TECH_STATUS_DIR"
HEALTH_URL="${HEALTH_URL:-http://127.0.0.1:8080/health}"
READY_URL="${READY_URL:-http://127.0.0.1:8080/ready}"
COMPOSE_PROJECT="${COMPOSE_PROJECT:-domly-backend}"

mkdir -p "$RELEASES_DIR" "$BACKUP_DIR" "$SHARED_DIR"
deploy_result='failed'
trap 'if [ "$deploy_result" != success ]; then printf "{\"release\":\"%s\",\"result\":\"failed\",\"checkedAt\":\"%s\"}\n" "$COMMIT_SHA" "$(date -u +%FT%TZ)" > "$SHARED_DIR/deployment-status.json"; fi' EXIT

if [ -f "$SHARED_ENV" ]; then
  mkdir -p "$RELEASE_DIR/backend"
  cp "$SHARED_ENV" "$RELEASE_DIR/backend/.env"
elif [ -f "$APP_DIR/backend/.env" ]; then
  mkdir -p "$RELEASE_DIR/backend"
  cp "$APP_DIR/backend/.env" "$RELEASE_DIR/backend/.env"
elif [ -f "$CURRENT_DIR/backend/.env" ]; then
  mkdir -p "$RELEASE_DIR/backend"
  cp "$CURRENT_DIR/backend/.env" "$RELEASE_DIR/backend/.env"
else
  echo "Missing production backend/.env on server" >&2
  exit 1
fi
cp "$RELEASE_DIR/backend/.env" "$SHARED_ENV"

backup_stamp="$(date +%Y%m%d-%H%M%S)-$COMMIT_SHA"
mkdir -p "$BACKUP_DIR/$backup_stamp"
cp "$RELEASE_DIR/backend/.env" "$BACKUP_DIR/$backup_stamp/backend.env"

postgres_container="$(docker ps -q --filter "label=com.docker.compose.project=$COMPOSE_PROJECT" --filter 'label=com.docker.compose.service=postgres')"
if [ -n "$postgres_container" ]; then
  docker exec "$postgres_container" sh -c 'pg_dump -U "${POSTGRES_USER:-domly}" "${POSTGRES_DB:-domly}"' > "$BACKUP_DIR/$backup_stamp/postgres.sql"
fi

if [ -n "${OTP_SHOW_CODE:-}" ]; then
  RELEASE_ENV="$RELEASE_DIR/backend/.env" python3 - <<'PYCODE'
import os, pathlib
value = os.environ['OTP_SHOW_CODE'].lower()
if value not in ('true', 'false'):
    raise SystemExit('OTP_SHOW_CODE must be true or false')
p = pathlib.Path(os.environ['RELEASE_ENV'])
lines = [line for line in p.read_text().splitlines() if not line.startswith(('OTP_SHOW_CODE=', 'OTP_FAILURE_FALLBACK_UNTIL='))]
fallback = os.environ.get('OTP_FAILURE_FALLBACK', '')
if fallback:
    if fallback not in ('true', 'false'):
        raise SystemExit('OTP_FAILURE_FALLBACK must be true or false')
    lines = [line for line in lines if not line.startswith('OTP_FAILURE_FALLBACK=')]
    lines.append('OTP_FAILURE_FALLBACK=' + fallback)
p.write_text('\n'.join(lines) + '\nOTP_SHOW_CODE=' + value + '\n')
p.chmod(0o600)
PYCODE
  cp "$RELEASE_DIR/backend/.env" "$SHARED_ENV"
fi

if [ -n "${PUBLIC_API_URL:-}" ]; then
  RELEASE_ENV="$RELEASE_DIR/backend/.env" python3 - <<'PYCODE'
import os, pathlib, urllib.parse
value = os.environ['PUBLIC_API_URL'].rstrip('/')
url = urllib.parse.urlparse(value)
if url.scheme != 'https' or not url.netloc or url.path or url.query or url.fragment or url.username:
    raise SystemExit('PUBLIC_API_URL must be a public HTTPS origin')
p = pathlib.Path(os.environ['RELEASE_ENV'])
lines = [line for line in p.read_text().splitlines() if not line.startswith('PUBLIC_API_URL=')]
p.write_text('\n'.join(lines) + '\nPUBLIC_API_URL=' + value + '\n')
p.chmod(0o600)
PYCODE
  cp "$RELEASE_DIR/backend/.env" "$SHARED_ENV"
fi

if [ "${STAGE_MOON_WEBHOOK_FROM_STDIN:-}" = 1 ]; then
  RELEASE_ENV="$RELEASE_DIR/backend/.env" python3 -c '
import os, pathlib, re, sys
key = sys.stdin.readline().rstrip("\n")
if key:
    if not re.fullmatch(r"mk_[a-zA-Z0-9_-]+", key):
        raise SystemExit("Invalid staged MoonAI channel key format")
    path = pathlib.Path(os.environ["RELEASE_ENV"])
    lines = path.read_text().splitlines()
    lines = [line for line in lines if not line.startswith("MOON_AI_V11_STAGED_WEBHOOK_KEY=")]
    path.write_text("\n".join(lines + ["MOON_AI_V11_STAGED_WEBHOOK_KEY=" + key]) + "\n")
    path.chmod(0o600)
'
fi

printf 'DOMLY_RELEASE_SHA=%s\nTECH_STATUS_DIR=%s\nDOMLY_BACKUP_DIR=%s\nDOMLY_MIGRATION_RUN_ID=%s\n' "$COMMIT_SHA" "$TECH_STATUS_DIR" "$DOMLY_BACKUP_DIR" "$DOMLY_MIGRATION_RUN_ID" > "$RELEASE_DIR/.env"
chmod 600 "$RELEASE_DIR/.env"
compose=(docker compose -p "$COMPOSE_PROJECT" -f "$RELEASE_DIR/docker-compose.yml" --project-directory "$RELEASE_DIR")
"${compose[@]}" build api worker backup
standby=""
if systemctl is-active --quiet caddy && curl -fsS "$READY_URL" >/dev/null; then
  standby="domly-handover-${COMMIT_SHA:0:12}-$$"
  "${compose[@]}" run -d --rm --no-deps --name "$standby" -e DOMLY_STANDBY=1 -p 127.0.0.1:18081:8080 api
  standby_ready() {
    curl --max-time 5 -fsS http://127.0.0.1:18081/ready | python3 -c 'import json,sys; s=sys.stdin.read(); sys.exit(0 if s and json.loads(s).get("ok") is True else 1)'
  }
  for attempt in {1..60}; do
    if standby_ready; then break; fi
    if [ "$(docker inspect -f '{{.State.Running}}' "$standby" 2>/dev/null || true)" != true ]; then
      echo 'Standby stopped before handover' >&2
      exit 1
    fi
    sleep 3
  done
  if ! standby_ready; then
    docker stop "$standby" || true
    exit 1
  fi
  if ! python3 "$RELEASE_DIR/scripts/server/standby.py"; then
    systemctl reload caddy && docker stop "$standby"
    exit 1
  fi
  echo "Standby ready and routing"
fi
ln -sfn "$RELEASE_DIR" "$CURRENT_DIR"
echo "$COMMIT_SHA" > "$APP_DIR/REVISION"
if [ -n "$standby" ]; then
  # Bind mounts point at a different release on every deploy. Keep the DB,
  # Redis and object store running while the new app takes port 8080.
  "${compose[@]}" up -d --no-build --no-deps api worker backup
else
  "${compose[@]}" up -d --no-build api worker backup
fi

for i in {1..30}; do
  if curl -fsS "$HEALTH_URL" >/dev/null && curl -fsS "$READY_URL" >/dev/null; then
    schema_ready="$(docker compose -p "$COMPOSE_PROJECT" -f "$CURRENT_DIR/docker-compose.yml" --project-directory "$CURRENT_DIR" exec -T postgres sh -c 'exec psql -U "${POSTGRES_USER:-domly}" -d "${POSTGRES_DB:-domly}" -v ON_ERROR_STOP=1 -At' <<'SQL'
SELECT count(*) FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'quality_check_requests'
AND column_name = 'admin_comment';
SQL
)"
    if [ "$schema_ready" != "1" ]; then
      echo "Deploy failed: quality_check_requests.admin_comment is missing" >&2
      exit 1
    fi
    python3 "$CURRENT_DIR/scripts/server/sync_customer_launcher.py" "$CURRENT_DIR/frontend/releases/current/customer"
    # Financial reconciliation is a separate, explicitly authorized operation.
    # A normal release must not re-confirm historical areas or credit rewards.
    if systemctl is-active --quiet caddy; then
      chmod -R a+rX "$CURRENT_DIR/frontend/releases/current"
      APP_DIR="$APP_DIR" GITHUB_SHA="$COMMIT_SHA" python3 "$CURRENT_DIR/scripts/server/publish_web_caddy.py"
      if [ -n "$standby" ]; then
        # Existing HTTP/3 connections can retain the old upstream after reload.
        # Drain them before retiring the temporary endpoint.
        caddy validate --config /etc/caddy/Caddyfile
        systemctl restart caddy
        curl --retry 5 --retry-delay 1 --retry-all-errors -fsS --max-time 5 https://domly.kz/ready >/dev/null
        docker stop -t 15 "$standby" || true
        echo "Primary ready and routing"
      fi
    else
      docker compose -p "$COMPOSE_PROJECT" -f "$CURRENT_DIR/docker-compose.yml" --project-directory "$CURRENT_DIR" up -d nginx
    fi
    docker compose -p "$COMPOSE_PROJECT" -f "$CURRENT_DIR/docker-compose.yml" --project-directory "$CURRENT_DIR" exec -T api node -e "console.log('OTP code display:', process.env.OTP_SHOW_CODE === 'true' ? 'enabled until explicitly disabled' : 'disabled')"
    printf '{"release":"%s","result":"success","checkedAt":"%s"}\n' "$COMMIT_SHA" "$(date -u +%FT%TZ)" > "$SHARED_DIR/deployment-status.json"
    python3 "$CURRENT_DIR/scripts/server/technical_status.py" "$APP_DIR" || true
    cp "$RELEASE_DIR/backend/.env" "$SHARED_ENV"
    deploy_result=success
    echo "Deploy OK: $COMMIT_SHA"
    exit 0
  fi
  sleep 5
done

echo "Deploy failed healthcheck" >&2
docker compose -p "$COMPOSE_PROJECT" -f "$CURRENT_DIR/docker-compose.yml" --project-directory "$CURRENT_DIR" ps >&2 || true
exit 1
