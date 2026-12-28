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
  psql "$DATABASE_URL" -v ON_ERROR_STOP=1 >/dev/null <<'SQL'
SELECT pg_advisory_lock(76197001);
\i /app/sql/schema.sql
\i /app/sql/kazakh_translations.sql
\i /app/sql/ui_text_catalog.sql
SELECT pg_advisory_unlock(76197001);
SQL
fi

exec "$@"
