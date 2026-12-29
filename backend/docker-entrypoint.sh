#!/bin/sh
set -eu

if [ "${MTAXI_KASPI_POS_ENABLED:-false}" = true ] && [ -d /run/domly-kaspi ] && [ ! -e /run/domly-kaspi/key ] && [ ! -e /var/lib/domly-kaspi/session.enc ]; then
  node -e "require('fs').writeFileSync('/run/domly-kaspi/key',require('crypto').randomBytes(32).toString('hex'),{flag:'wx',mode:0o600})"
fi

if [ -n "${DATABASE_URL:-}" ]; then
  echo "Waiting for PostgreSQL..."
  until psql "$DATABASE_URL" -c "SELECT 1" >/dev/null 2>&1; do
    sleep 2
  done
  echo "Applying schema with migration lock..."
  if [ -n "${DOMLY_MIGRATION_RUN_ID:-}" ]; then
    # The deploy script issues one UUID per deployment; all three containers
    # share it. Hash input files, so mismatched images can never skip an apply.
    if ! printf '%s\n' "$DOMLY_MIGRATION_RUN_ID" | grep -Eq '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'; then
      echo "Invalid schema migration run identifier" >&2
      exit 1
    fi
    migration_digests="$(sha256sum /app/sql/schema.sql /app/sql/kazakh_translations.sql /app/sql/ui_text_catalog.sql)"
    migration_digest="$(printf '%s\n' "$migration_digests" | sha256sum | cut -d ' ' -f 1)"
    psql "$DATABASE_URL" -X -v ON_ERROR_STOP=1 \
      -v migration_run_id="$DOMLY_MIGRATION_RUN_ID" -v migration_digest="$migration_digest" \
      -f /app/sql/apply_release.sql >/dev/null
  else
    # Legacy/manual start without a deployment token retains its full apply.
    psql "$DATABASE_URL" -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
SELECT pg_advisory_lock(76197001);
\i /app/sql/schema.sql
\i /app/sql/kazakh_translations.sql
\i /app/sql/ui_text_catalog.sql
SELECT pg_advisory_unlock(76197001);
SQL
  fi
fi

exec "$@"
