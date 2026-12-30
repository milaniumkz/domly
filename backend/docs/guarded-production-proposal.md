# Source-only guarded production proposal (not deployable)

Base: ac89c44d42cbaebcb9f0d18fda008b643c41f392 (#249), independently
published in the normal workflow. Startup gate carried over without functional
changes; current main tests were preserved at the single import conflict.
Business/translation SQL unchanged. No production operation performed.

This proposal makes the deployment workflow explicitly fail closed: push to
main remains CI-only, the existing live deploy job is disabled, and both legacy
manual deploy and proposed guarded-startup mode fail before SSH with fixed
interlock messages. DO NOT merge it expecting a production deploy. This alters
deployment behavior and requires separate owner review before adoption. Existing
inspect/import-catalog pathways are unchanged and outside this startup task.

The source-only ProductionPreflight adapter shows concrete fixed checks against
exact current and approved candidate, trusted GitHub main and active-workflow
metadata, source digests, actual Compose image release labels, read-only
technical-event/PG activity samples, PG/MinIO/API/worker readiness, shared-env
binary equality, and bounded fresh latest-manifest PostgreSQL+MinIO SHA proof.
It deliberately has NO live execution CLI. The fixed GitHub origin needs a
short-lived read-only workflow token only for future authorized boundary calls,
which must be passed in memory and never logged/persisted. No tokens or production
server access were used in the isolated fixture.

The route transform changes exactly one 8080 upstream under a strictly scoped
DomLY host matcher, never unrelated host routes. Ambiguous routes and default or
enabled HTTP/3 are rejected. Existing production Caddy had explicit HTTP/3 drain
concerns; one synthetic HTTP/3 probe does not establish production drain safety.

The existing fixture driver demonstrated actual isolated Docker Compose,
PostgreSQL16, image pin/previous-source rollback and Caddy HTTP/1. This proposal
adds an isolated persistent QUIC probe, recording whether the connection survives
or becomes stale/closed after Caddy reload and standby retirement, with a fresh
connection required to work. The fixture uses synthetic data/images, loopback,
and an internal TLS certificate. No production tokens, endpoints or data.

Remaining mandatory work before enabling production mutation:
- stage the complete actual mutation adapter, including private durable rollback
  recovery manifest across crash/kill, exact previous image pins and candidate
  source attestations, guarded standard backup before migration, release-local
  environment preparation without changing shared/payment/WhatsApp config,
  exact rollback commands and public readiness, and verify graceful HTTP/3 and
  HTTP/2 connection drain under real-version Caddy/Compose.
- have the owner approve the workflow/deployment behavior change and exact
  tested main/tree, including manual-only startup release, explicit expected
  previous SHA and immediate boundary check. Never merge PR248 using existing
  automatic main-push deployment; newer main already diverged.
- admission remains non-atomic: preflight reads are observations, cooperative
  lock doesn't protect legacy/noncooperative ops, and a new request can arrive
  after final sample. If exact guarded mutation/rollback cannot be staged or
  verified, defer production deployment; do not bypass the interlock.

No production adapter activation is warranted by the fixture alone. This branch
is proposal-only; the CLI always exits before any read/prod action unless a
new independently reviewed implementation replaces the explicit interlock.
