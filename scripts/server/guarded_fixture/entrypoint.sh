#!/bin/sh
set -eu
: "${DATABASE_URL:?synthetic fixture URL required}"
: "${DOMLY_MIGRATION_RUN_ID:?synthetic fixture token required}"
digest="$(sha256sum /fixture/schema.sql /fixture/kazakh_translations.sql /fixture/ui_text_catalog.sql | sha256sum | cut -d ' ' -f 1)"
psql "$DATABASE_URL" -X -q -v ON_ERROR_STOP=1 -v migration_run_id="$DOMLY_MIGRATION_RUN_ID" -v migration_digest="$digest" -f /fixture/apply_release.sql >/dev/null
touch /tmp/fixture-ready
if [ "${1:-api}" = worker ]; then exec sleep 2147483647; fi
exec python3 /fixture/http_api.py
