# Isolated guarded startup release contract — preparation only

This candidate extends the already tested migration fix using a **non-executable
contract**. It is not wired to any workflow or production entrypoint. Importing
or executing the module cannot run Docker, SSH, curl, SQL, or change a server.
The production adapter remains deliberately unimplemented because an exact
rollback and actual admission boundary have not yet been validated in a
container/Caddy rehearsal. Do not merge this candidate or deploy merely because
synthetic tests pass.

## Why the existing route is not safe

The existing deploy workflow automatically dispatches on a main push and runs CI
before actual server mutation. A pre-merge quiet snapshot can be stale. The
legacy rollback selects the second newest release by mtime and runs rsync
with deletion into the app root. That is not an exact rollback and can remove
unrelated releases, shared data, or backups. Never invoke that generic action.

The existing startup fix adds an internal migration marker, but the first
schema replay can still contend. The SQL files for business schema, translations
and UI text are unchanged from the approved previous release.

## Concrete guard contract and deployment sequencing

A reviewed deployment adapter must:

1. Pin the approved full candidate SHA and exact previous release SHA, and obtain
   source manifest digests from trusted Git checkout rather than the server.
   Before any deployment, prove main is the approved exact candidate (no force
   reset, no overwriting unrelated commits), and previous current symlink,
   REVISION, API and worker APP_RELEASE all match the previous expected release.
   If a merge creates a different SHA, revalidate that exact result as a new
   approved head. Disallow concurrent deploy jobs/owner ops and require a
   cooperative host lock on a stable private lockfile. Do not unlink the lockfile
   while waiting processes may exist. Existing uncooperative scripts are not
   protected by this lock: they must be blocked by workflow/host admission or
   independently excluded. Current workflow is not wired to this contract.
2. Use the already-tested read-only observer for recent aggregate technical
   request counts and PostgreSQL activity, current API/PG/MinIO/worker readiness,
   exact runtime and disk checks. Obtain three increasing fresh samples with
   zero recent potentially mutating requests, inflight requests, active DB
   clients, and idle-in-transaction clients. Do not hash large archives while
   activity is present. At least 15 GiB free is an absolute floor, **not** proof
   of enough space for future backup/build; also require measured build/backup
   headroom and stop when uncertain.
3. Verify the newest scheduled complete pair, that the newest manifest entry
   itself is complete, freshness <=26 hours (daily cadence), both sizes and
   SHA-256 under bounded low-priority read, proof age <=5 minutes. No archive
   deletion, database restore, or new backup action is implemented here.
   A checksum match is not restoration proof; exact app rollback is a separate
   gate. Only normal already-authorized deployment backup preparation may be
   considered once quiet, and verify that it completes before handover.
4. Verify previous source critical file digests, prior web artifacts, unchanged
   SQL digests, prior release-local env equality with current shared env
   **without exporting or printing any env content**, prior image IDs and exact
   privately retained rollback tags. Capture original active Caddy config
   digest/snapshot privately and expected candidate standby-routing config
   digest. No raw config or secrets leave VPS. Retain prior images; tag/pin only
   within a separately reviewed authorized deployment preparation and verify
   each tag resolves to exact immutable image ID. No cleanup of tags/images.
5. First guard before slow preparation; then release-local preparation only
   (candidate build/artifacts, normal approved backup if safe). Do not overwrite
   shared config or perform live schema migration/routing yet. Re-run the
   guard after all slow preparation, including fresh main/runtime checks and
   fresh activity samples, immediately before the actual first database
   migration/standby start. The adapter's mutation call must execute in the same
   locked process, not dispatch a delayed workflow. If active, stale, bad
   backup, invalid rollback, low disk, missing health, source mismatch or
   concurrent operation, stop before mutation. No automatic fallback to legacy
   deployment. During handover retain the exact owned standby until new primary
   and rollback strategy are verified.
6. Recheck quiet at additional destructive/routing transitions if actual
   deployment driver separates them; existing code does not yet provide this
   hook. Validate exact new runtime, public health/readiness, frontends and
   migration marker, then report timeout counters. No synthetic business writes.

The guarded_run function implements guard sequencing, timing limits, cooperative
host lock and exact rollback invocation as a dependency-injected deterministic
contract. It does not claim that a preflight sample is an atomic admission
barrier: requests can enter between a sample and actual mutation, background work
may not be logged, and legacy workflows can ignore the lock. Eliminating that
race would require a separately approved admission/drain control or maintenance
mode plus staging validation; this candidate does not add one.

## Explicit prior-release rollback contract

The recovery mechanism refuses a foreign current release, foreign runtime,
unexpected Caddy config digest, source/override mismatch or image pin mismatch.
It addresses the exact previous directory releases/<full-approved-previous-SHA>
only. It builds an override containing **only API and worker pinned image names**
and checks that it matches the validated plan. The exact compose argument vector
uses the previous release directory and its compose file plus the private
override: docker compose -p domly-backend --project-directory <exact-prior>
-f <exact-prior>/docker-compose.yml -f <exact-prior>/.guarded-rollback-compose.json
up -d --no-build --no-deps --pull never api worker. No root rsync, deletion,
image prune, PostgreSQL/Redis/MinIO/backup recreation or DB restore. Exact old
image ID must be verified before execution and again on restarted containers;
mutable default service tags are forbidden. Previous code compatibility was
verified against unchanged SQL; old entrypoint can still rerun migrations and
contend, so rollback is not a zero-impact promise.

The driver must prove previous API/worker ready with exact prior images before
switching current/REVISION; compare existing pointer and route digest again,
then atomically change each pointer/revision file (not a single transaction),
restore only the owned routing change with compare-before-write, verify previous
public URLs, and drain/retire only the owned standby. Do not overwrite a route
or current changed by another operator. Restore original runtime routing from
the privately captured snapshot, not arbitrary Caddy/config root. If public
verification fails, leave standby running and report the blocker; never claim
rollback completed. Caddy HTTP/3/keepalive drain and compose override behavior
must be proven on separate synthetic Docker/Caddy staging before production.
There is no default driver and no production execute CLI. Old source reversion
through controlled main revert and standard deployment remains a slower
separately verified recovery option; no force reset.

## QA and remaining blockers

Run python3 -B -m unittest discover -s scripts/server/tests -p
test_guarded_startup_release.py -v. Synthetic tests cover active requests
before backup, traffic appearing after preparation, stale head/runtime/samples,
bad/old backup, missing or wrong rollback pins, concurrent deployment including
host flock, exact pinned previous-compose recovery command, foreign route/current
rejection, source/override mismatch, failed public verification and verified
rollback state. They run without subprocess/server access.

The present Mac lacks the Docker Compose CLI, which prevents confirming Compose
image override, controlled Caddy routing/drain, actual process locks and the
complete failure/handover path in a throwaway container environment. A trusted
production-capable adapter and a workflow invocation that prevents automatic
unguarded main-push deployment are still REQUIRED; this contract is not a
drop-in runnable production mechanism. Do not deploy tonight solely on the
strength of this candidate. Separate approval is required for the workflow or
server adapter, staging execution and specific release. Existing PR248 remains
unchanged.
