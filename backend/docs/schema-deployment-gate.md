# Candidate: avoid duplicate schema replay within one deployment

The existing deployment starts a standby API, primary API and worker. Each
entrypoint historically replayed the full schema and translation scripts under
the same advisory lock. An ALTER TABLE, including some IF NOT EXISTS forms,
may require AccessExclusiveLock; if it queues behind a long reader, later
SELECTs can queue behind it and exceed their existing statement timeout.

The new per-deployment UUID is generated once by the deploy script and stored
in the release compose environment. The existing advisory lock serializes
startup and the database-local success marker, which includes the UUID and
digest of all three SQL inputs. A token/digest match skips repeated DDL only
if required base relations are present. Fresh deploys, mismatched images,
failed or missing marker, and missing required base relations do not skip.
Manual launches without a deployment token use the original full startup path.
No business, payment, notification, catalog or data-retention SQL is changed.
A deliberate fresh deployment is still a full migration even with unchanged SQL.

Tests use new loopback-only scratch databases. A synthetic AccessShare reader
blocks repeated ALTER, and subsequent SELECT times out before the fix; matching
successful marker avoids the redundant ALTER. Tests also cover concurrent
starts, failed apply/retry, token and digest change, missing base relation,
and the complete source schema inventory. These prove the lock mechanism and
reduction of repeated migration, not that all historical production timeouts
were due to locks. A first real migration may still contend; monitor bounded
lock and statement-timeout metrics after a separately approved publication.
No timeout increase, no production deployment, no live migrations or cleanup.
