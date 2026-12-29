-- A single deploy can start a standby, API and worker sequentially.
-- The same advisory lock used by legacy startup serializes the full apply and
-- the success marker; no marker is written before every SQL file succeeds.
SELECT pg_advisory_lock(76197001);
SELECT to_regclass('public.domly_schema_application') IS NULL AS marker_missing \gset
\if :marker_missing
CREATE TABLE public.domly_schema_application (
  singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
  run_id UUID NOT NULL,
  digest TEXT NOT NULL CHECK (digest ~ '^[0-9a-f]{64}$'),
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
\endif

SELECT EXISTS (
  SELECT 1 FROM public.domly_schema_application
  WHERE singleton
    AND run_id = :'migration_run_id'::uuid
    AND digest = :'migration_digest'
    AND to_regclass('public.service_orders') IS NOT NULL
    AND to_regclass('public.translations') IS NOT NULL
    AND to_regclass('public.app_users') IS NOT NULL
) AS already_applied \gset

\if :already_applied
\echo domly_schema_already_applied
\else
\ir schema.sql
\ir kazakh_translations.sql
\ir ui_text_catalog.sql
INSERT INTO public.domly_schema_application(singleton, run_id, digest, applied_at)
VALUES (TRUE, :'migration_run_id'::uuid, :'migration_digest', now())
ON CONFLICT (singleton) DO UPDATE
SET run_id = EXCLUDED.run_id, digest = EXCLUDED.digest, applied_at = EXCLUDED.applied_at;
\echo domly_schema_apply_complete
\endif
SELECT pg_advisory_unlock(76197001);
