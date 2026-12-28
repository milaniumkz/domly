# PostgreSQL / MinIO diagnostics candidate

The API and worker emit storage_diagnostics_v1 JSON lines to their existing
container stdout. A process flushes at most one batch per 60 seconds under
normal runtime, and flushes pending counters when the DB is closed at graceful
shutdown. Only fixed system, operation, outcome, coarse category and status
labels plus counts are recorded. No SQL, values, identifiers, names, paths,
object keys, driver error text/stack, HTTP payloads, or credentials are output.

A success means an operation resolved successfully; negative means an expected
false result or a read stream closed before end, not a confirmed storage outage.
get_object counts successful open, while get_object_stream separately counts
complete reads. A retry with retry_success/retry_failure is specifically the
existing bucket existence recheck after a creation error; no retry is added.
Internal SDK retry attempts and automatic application/user reattempts are not
observable as a correlated retry at this layer. The application does not infer
that a subsequent success recovered a prior customer's failure. SQLSTATE
57014 can represent cancellation or timeout, and unknown categories remain
unknown.

Collection must parse the fixed JSON schema and sum counters by service,
operation, outcome, category and status. Do not log or export any other fields;
do not count a successful batch as an incident. Do not attach these counters
to customer or payment records. Existing morning collector changes and
production release require separate approval. No deployment, schema migration,
AI Lab change or payment logic change is part of this candidate.

Before deployment, verify the baseline still matches current production, run
the pinned PostgreSQL 16 CI and local synthetic tests, and review the existing
deployment/rollback guard. After an authorized deployment, check API/worker
health and validate actual sanitized telemetry on bounded test operations;
watch the 60-second summaries for overhead and rollback on regression.
