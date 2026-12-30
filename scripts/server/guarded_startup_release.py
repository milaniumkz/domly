"""Isolated candidate contract; NOT wired to the live deploy workflow.

Fail closed at the actual mutation boundary. All platform actions must use an
explicit driver implementation that satisfies the contract; no fallback to
the legacy rollback. No server operation is performed by importing/running this
file directly. See guarded-startup-release.md and synthetic tests.
"""
from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path
from typing import Protocol
import fcntl
import hashlib
import json
import os
import re
import time

SHA = re.compile(r"[0-9a-f]{40}\Z")
IMAGE_ID = re.compile(r"sha256:[0-9a-f]{64}\Z")
DIGEST = re.compile(r"[0-9a-f]{64}\Z")
SERVICES = ("api", "worker")
MIN_FREE_BYTES = 15 * 1024**3
MAX_BACKUP_AGE_SECONDS = 26 * 3600
MAX_ACTIVITY_SAMPLE_AGE_SECONDS = 10
MAX_BACKUP_PROOF_AGE_SECONDS = 300
REQUIRED_SOURCE = ("docker-compose.yml", "backend/Dockerfile",
                   "backend/docker-entrypoint.sh", "backend/sql/schema.sql",
                   "backend/caddy-apps.caddy", "scripts/server/deploy_backend.sh")
UNCHANGED_SQL = ("backend/sql/schema.sql", "backend/sql/kazakh_translations.sql",
                 "backend/sql/ui_text_catalog.sql")
WEB_ASSETS = tuple(f"frontend/releases/current/{app}/main.dart.js"
                   for app in ("customer", "pro", "admin"))


class GuardBlocked(RuntimeError):
    """Only a fixed reason label; no raw service, SQL, filesystem, or secret text."""


def require(condition: bool, code: str) -> None:
    if not condition:
        raise GuardBlocked(code)


def exact_sha(value: str) -> bool:
    return isinstance(value, str) and SHA.fullmatch(value) is not None


def file_digest(path: Path) -> str:
    require(path.is_file() and not path.is_symlink(), "SOURCE_FILE_MISSING")
    h = hashlib.sha256()
    with path.open("rb") as f:
        for block in iter(lambda: f.read(1024 * 1024), b""):
            h.update(block)
    return h.hexdigest()


def exact_release(root: Path, sha: str) -> Path:
    require(exact_sha(sha), "BAD_RELEASE_SHA")
    releases = root / "releases"
    require(releases.is_dir() and not releases.is_symlink(), "BAD_RELEASE_ROOT")
    path = releases / sha
    require(path.is_dir() and not path.is_symlink()
            and path.resolve() == path, "WRONG_ROLLBACK_RELEASE")
    return path


def same_business_sql(previous: Path, candidate: Path) -> bool:
    return all(file_digest(previous / rel) == file_digest(candidate / rel)
               for rel in UNCHANGED_SQL)


def verify_source(path: Path, manifest: dict[str, str]) -> None:
    # Caller generates manifest from the exact approved Git commit, not from
    # the server itself. Required source paths may not be omitted.
    require(set(manifest) == set(REQUIRED_SOURCE), "BAD_SOURCE_MANIFEST")
    for rel, expected in manifest.items():
        require(DIGEST.fullmatch(expected) is not None, "BAD_SOURCE_MANIFEST")
        require((path / rel).resolve().is_relative_to(path), "SOURCE_PATH_ESCAPE")
        require(file_digest(path / rel) == expected, "SOURCE_DIGEST_MISMATCH")
    require(all((path / rel).is_file() and (path / rel).resolve().is_relative_to(path)
                for rel in WEB_ASSETS), "WEB_ASSETS_MISSING")


@dataclass(frozen=True)
class RequestSample:
    captured_at: float
    mutating: int
    inflight: int
    active_db_clients: int
    idle_in_transaction: int


@dataclass(frozen=True)
class BackupProof:
    verified_at: float
    age_seconds: int
    pair_complete: bool
    newest_manifest_complete: bool
    sha_match: bool
    # Hash match proves byte integrity, not restoration. Must have verified
    # restore readiness OR independently verified exact application rollback.
    restore_ready: bool


@dataclass(frozen=True)
class Runtime:
    current_release: str
    revision: str
    api_release: str
    worker_release: str
    api_ready: bool
    postgres_ready: bool
    minio_ready: bool
    worker_running: bool
    disk_free_bytes: int
    other_deployment: bool


@dataclass(frozen=True)
class RollbackPlan:
    previous: str
    candidate: str
    image_ids: dict[str, str]
    image_tags: dict[str, str]
    config_digest: str
    routed_config_digest: str
    exact_source_verified: bool
    prior_web_present: bool
    environment_equal: bool
    image_pins_verified: bool
    routing_snapshot_verified: bool

    def validate(self, expected_previous: str, candidate: str) -> None:
        require(self.previous == expected_previous and self.candidate == candidate
                and exact_sha(self.previous) and exact_sha(self.candidate)
                and self.previous != self.candidate, "WRONG_ROLLBACK_RELEASE")
        require(set(self.image_ids) == set(SERVICES) and set(self.image_tags) == set(SERVICES),
                "ROLLBACK_IMAGE_MISSING")
        for service in SERVICES:
            require(IMAGE_ID.fullmatch(self.image_ids[service]) is not None,
                    "ROLLBACK_IMAGE_MISSING")
            # One immutable name per exact prior and candidate. Never retag or
            # trust a mutable compose service tag; driver must verify ID again.
            require(self.image_tags[service] ==
                    f"domly-rollback-{service}:{self.previous}-{self.candidate[:12]}",
                    "ROLLBACK_IMAGE_TAG_WRONG")
        require(DIGEST.fullmatch(self.config_digest) is not None and
                DIGEST.fullmatch(self.routed_config_digest) is not None, "ROLLBACK_ROUTE_INVALID")
        require(all((self.exact_source_verified, self.prior_web_present,
                     self.environment_equal, self.image_pins_verified,
                     self.routing_snapshot_verified)), "ROLLBACK_UNVERIFIED")


def validate_runtime(runtime: Runtime, expected_previous: str, candidate: str,
                     approved_head: str, live_main: str) -> None:
    require(exact_sha(expected_previous) and exact_sha(candidate)
            and candidate == approved_head and live_main == candidate, "STALE_HEAD")
    require(runtime.current_release == expected_previous and
            runtime.revision == expected_previous and
            runtime.api_release == expected_previous and
            runtime.worker_release == expected_previous, "STALE_RUNTIME")
    require(not runtime.other_deployment, "CONCURRENT_DEPLOYMENT")
    require(all((runtime.api_ready, runtime.postgres_ready, runtime.minio_ready,
                 runtime.worker_running)), "DEPENDENCY_NOT_READY")
    require(runtime.disk_free_bytes >= MIN_FREE_BYTES, "DISK_LOW")


def validate_samples(samples: list[RequestSample], now: float) -> None:
    require(len(samples) >= 3 and all(a.captured_at < b.captured_at
            for a, b in zip(samples, samples[1:])), "MISSING_ACTIVITY_SAMPLES")
    require(0 <= now-samples[-1].captured_at <= MAX_ACTIVITY_SAMPLE_AGE_SECONDS
            and 0 <= now-samples[0].captured_at <= 30, "STALE_ACTIVITY")
    require(all(s.mutating == s.inflight == s.active_db_clients ==
                s.idle_in_transaction == 0 for s in samples), "ACTIVE_REQUESTS")


def validate_boundary(*, runtime: Runtime, samples: list[RequestSample],
                      backup: BackupProof, rollback: RollbackPlan,
                      expected_previous: str, candidate: str, approved_head: str,
                      live_main: str, now: float) -> None:
    validate_runtime(runtime, expected_previous, candidate, approved_head, live_main)
    validate_samples(samples, now)
    require(0 <= now-backup.verified_at <= MAX_BACKUP_PROOF_AGE_SECONDS
            and 0 <= backup.age_seconds <= MAX_BACKUP_AGE_SECONDS
            and backup.pair_complete and backup.newest_manifest_complete
            and backup.sha_match, "BACKUP_UNVERIFIED")
    rollback.validate(expected_previous, candidate)
    # A prior exact rollback route is an alternative to a full data restore
    # only for this schema-compatible application update. No DB revert/restore.
    require(backup.restore_ready or rollback.exact_source_verified,
            "RECOVERY_UNVERIFIED")


class DeploymentLock:
    """Cooperative host lock, never a claim of admission control or a global lock."""
    def __init__(self, path: Path):
        self.path = path
        self.fd: int | None = None
    def __enter__(self):
        require(self.path.parent.is_dir() and not self.path.parent.is_symlink(),
                "LOCK_ROOT_UNAVAILABLE")
        try:
            self.fd = os.open(self.path, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
            fcntl.flock(self.fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError:
            if self.fd is not None:
                os.close(self.fd)
                self.fd = None
            raise GuardBlocked("CONCURRENT_DEPLOYMENT") from None
        return self
    def __exit__(self, *args):
        if self.fd is not None:
            fcntl.flock(self.fd, fcntl.LOCK_UN)
            os.close(self.fd)
            self.fd = None
        # Never unlink lockfile: another waiter could otherwise lock a different inode.


def compose_rollback_args(root: Path, previous: str, override: Path) -> list[str]:
    path = exact_release(root, previous)
    require(override.parent.resolve() == path and override.name == ".guarded-rollback-compose.json",
            "WRONG_ROLLBACK_OVERRIDE")
    require(override.is_file() and not override.is_symlink(), "WRONG_ROLLBACK_OVERRIDE")
    return ["docker", "compose", "-p", "domly-backend",
            "--project-directory", str(path), "-f", str(path/"docker-compose.yml"),
            "-f", str(override), "up", "-d", "--no-build", "--no-deps",
            "--pull", "never", *SERVICES]


def rollback_override(plan: RollbackPlan) -> str:
    """Compose JSON overrides image only. DB/Redis/MinIO/backup not recreated."""
    plan.validate(plan.previous, plan.candidate)
    return json.dumps({"services": {s: {"image": plan.image_tags[s]} for s in SERVICES}},
                      separators=(",", ":"))


class ExactRollbackDriver(Protocol):
    """Runtime adapter explicitly owns the single deployment and standby.
    Route restoration MUST be compare-before-write; no blanket Caddyfile copy.
    """
    def current_pointer(self) -> str: ...
    def runtime_releases(self) -> tuple[str, str]: ...
    def route_digest(self) -> str: ...
    def verify_pins(self, plan: RollbackPlan) -> bool: ...
    def restore_images(self, argv: list[str]) -> None: ...
    def previous_runtime_ready(self, plan: RollbackPlan) -> bool: ...
    def switch_pointer_and_revision(self, expected: str, previous: str) -> None: ...
    def restore_route_if(self, expected_digest: str, original_digest: str) -> None: ...
    def verify_public_previous(self, plan: RollbackPlan) -> bool: ...
    def retire_owned_standby_after_drain(self) -> None: ...


def exact_rollback(driver: ExactRollbackDriver, root: Path, plan: RollbackPlan,
                   previous_manifest: dict[str, str], override: Path) -> str:
    """No data restore, no rsync, no root/shared/release deletion, no backup
    restart. If a concurrent release/routing change is detected, do not undo it.
    """
    plan.validate(plan.previous, plan.candidate)
    previous_path=exact_release(root, plan.previous)
    verify_source(previous_path, previous_manifest)
    require(override.parent.resolve() == previous_path and
            override.is_file() and not override.is_symlink() and
            override.read_text() == rollback_override(plan), "WRONG_ROLLBACK_OVERRIDE")
    current=driver.current_pointer()
    require(current in {plan.previous, plan.candidate}, "FOREIGN_CURRENT_RELEASE")
    require(all(r in {plan.previous, plan.candidate} for r in driver.runtime_releases()),
            "FOREIGN_RUNTIME_RELEASE")
    route=driver.route_digest()
    require(route in {plan.config_digest, plan.routed_config_digest},
            "FOREIGN_ROUTE_CHANGE")
    require(driver.verify_pins(plan), "ROLLBACK_IMAGE_MISMATCH")
    if not driver.previous_runtime_ready(plan):
        driver.restore_images(compose_rollback_args(root, plan.previous, override))
    require(driver.previous_runtime_ready(plan), "ROLLBACK_NOT_READY")
    # Recheck after any restart. A concurrent operation must never be overwritten.
    require(driver.current_pointer() == current, "FOREIGN_CURRENT_RELEASE")
    require(driver.route_digest() == route, "FOREIGN_ROUTE_CHANGE")
    if current != plan.previous:
        driver.switch_pointer_and_revision(current, plan.previous)
    if route != plan.config_digest:
        driver.restore_route_if(route, plan.config_digest)
    require(driver.verify_public_previous(plan), "ROLLBACK_NOT_VERIFIED")
    driver.retire_owned_standby_after_drain()
    return "EXACT_ROLLBACK_VERIFIED"


class Driver(Protocol):
    """Explicit runtime adapter. No default subprocess implementation."""
    def live_main(self) -> str: ...
    def runtime(self) -> Runtime: ...
    def samples(self) -> list[RequestSample]: ...
    def backup_proof(self) -> BackupProof: ...
    def rollback_plan(self) -> RollbackPlan: ...
    def prepare_candidate(self) -> None: ...
    def verify_rollback_pins(self, plan: RollbackPlan) -> bool: ...
    def mutate_candidate(self) -> None: ...
    def verify_candidate(self) -> bool: ...
    def candidate_has_started(self) -> bool: ...
    def exact_rollback(self, plan: RollbackPlan) -> None: ...
    def verify_previous(self, plan: RollbackPlan) -> bool: ...


def guarded_run(driver: Driver, lock_path: Path, *, expected_previous: str,
                candidate: str, approved_head: str) -> str:
    """Two checks under one cooperative lock: before preparation, and immediately
    before actual DB migration/handover. The driver cannot defer mutate_candidate
    to a later workflow. In-flight admissions after the final sample remain a race.
    """
    with DeploymentLock(lock_path):
        plan = driver.rollback_plan()
        def check():
            # Do not hash a large pair while observed use is active. Re-sample
            # after hashing and immediately before mutation; samples are not a lock.
            validate_runtime(driver.runtime(), expected_previous, candidate,
                             approved_head, driver.live_main())
            plan.validate(expected_previous, candidate)
            require(driver.verify_rollback_pins(plan), "ROLLBACK_IMAGE_MISMATCH")
            validate_samples(driver.samples(), time.time())
            backup = driver.backup_proof()
            runtime = driver.runtime()
            main = driver.live_main()
            samples = driver.samples()
            require(driver.verify_rollback_pins(plan), "ROLLBACK_IMAGE_MISMATCH")
            validate_boundary(runtime=runtime, samples=samples, backup=backup,
                              rollback=plan, expected_previous=expected_previous,
                              candidate=candidate, approved_head=approved_head,
                              live_main=main, now=time.time())
        check()
        driver.prepare_candidate()  # only release-local prep, no business mutation/handover
        check()  # after slow backup/build, before first actual migration or routing change
        try:
            driver.mutate_candidate()
            require(driver.verify_candidate(), "CANDIDATE_NOT_READY")
            return "DEPLOYMENT_VERIFIED"
        except Exception:
            # Exact rollback on genuine candidate mutation only. Never invoke
            # the mtime-based legacy rollback or restore a DB automatically.
            if driver.candidate_has_started():
                require(driver.verify_rollback_pins(plan), "ROLLBACK_IMAGE_MISMATCH")
                driver.exact_rollback(plan)
                require(driver.verify_previous(plan), "ROLLBACK_NOT_VERIFIED")
                return "ROLLED_BACK_VERIFIED"
            raise


if __name__ == "__main__":
    raise SystemExit("Isolated contract only; no live driver or automatic deployment entrypoint.")
