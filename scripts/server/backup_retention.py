#!/usr/bin/env python3
"""Keep two complete copies per backup stream; no database access. Dry-run by default."""
import argparse
import fcntl
import gzip
import hashlib
import json
import re
import shutil
import time
from pathlib import Path

DEPLOY = re.compile(r'^\d{8}-\d{6}-[a-f0-9]{40}$')
STAMP = re.compile(r'^\d{8}T\d{6}Z$')
APK = re.compile(r'^(domly(?:[-_ ](?:admin|pro|client|customer))?)[-_ ]v?(\d+)\.(\d+)\.(\d+)[-_+ ](\d+)\.apk$', re.I)


def complete_sql(path):
    try:
        if path.is_symlink() or not path.is_file():
            return False
        if path.suffix == '.gz':
            tail = b''
            with gzip.open(path, 'rb') as stream:
                for chunk in iter(lambda: stream.read(1024 * 1024), b''):
                    tail = (tail + chunk)[-8192:]
        else:
            with path.open('rb') as stream:
                stream.seek(max(0, path.stat().st_size - 8192))
                tail = stream.read()
        return re.search(rb'(?m)^-- PostgreSQL database dump complete\n--(?:\n+\\unrestrict [A-Za-z0-9]+)?\Z',
                         tail.replace(b'\r\n', b'\n').rstrip()) is not None
    except (OSError, EOFError):
        return False


def verified(path, expected):
    if path.is_symlink() or not path.is_file() or not isinstance(expected, dict):
        return False
    if not re.fullmatch(r'[a-f0-9]{64}', str(expected.get('sha256', ''))):
        return False
    if path.stat().st_size != expected.get('bytes'):
        return False
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            digest.update(chunk)
    return digest.hexdigest() == expected['sha256']


def plan(root, keep=2, minimum_age=3600, apk_roots=()):
    if keep < 2:
        raise ValueError('At least two verified copies must be kept')
    root = Path(root).resolve()
    backups = root / 'backups'
    removals = []
    report = {'deploy_kept': [], 'scheduled_kept': [], 'old_apks': 0, 'apk_files_seen': 0}
    if backups.is_dir() and not backups.is_symlink():
        candidates = sorted((p for p in backups.iterdir() if DEPLOY.fullmatch(p.name)
                             and p.is_dir() and not p.is_symlink()), reverse=True)
        kept = []
        for folder in candidates:
            env = folder / 'backend.env'
            if env.is_file() and not env.is_symlink() and env.stat().st_size > 0 and any(
                    complete_sql(folder / name) for name in ('postgres.sql', 'postgres.sql.gz')):
                kept.append(folder)
            if len(kept) == keep:
                break
        report['deploy_kept'] = [p.name for p in kept]
        if len(kept) == keep:
            for folder in candidates:
                # Never remove a newer unverified snapshot in favour of older copies.
                if folder not in kept and folder.name < kept[-1].name:
                    removals.append(folder)
        scheduled = backups / 'scheduled'
        manifest = scheduled / 'manifest.jsonl'
        records = {}
        if manifest.is_file() and not manifest.is_symlink():
            for line in manifest.read_text().splitlines():
                try:
                    item = json.loads(line)
                    stamp = item.get('createdAt', '')
                    if isinstance(stamp, str) and STAMP.fullmatch(stamp):
                        records[stamp] = item
                except (ValueError, TypeError, AttributeError):
                    continue
        chosen = []
        for stamp in sorted(records, reverse=True):
            item = records[stamp]
            if not verified(scheduled / 'postgres' / f'domly_{stamp}.sql.gz', item.get('postgres')):
                continue
            minio = item.get('minio', {})
            if not isinstance(minio, dict) or (minio.get('enabled') is not False and not verified(
                    scheduled / 'minio' / f'domly_minio_{stamp}.tar.gz', minio)):
                continue
            chosen.append(stamp)
            if len(chosen) == keep:
                break
        report['scheduled_kept'] = chosen
        if len(chosen) == keep:
            oldest = min(chosen)
            for stamp in sorted(records):
                if stamp >= oldest:
                    continue
                for directory, filename in (
                    ('postgres', f'domly_{stamp}.sql.gz'),
                    ('minio', f'domly_minio_{stamp}.tar.gz'),
                    ('technical', f'technical_{stamp}.tar.gz'),
                    ('technical', f'technical_{stamp}.sha256'),
                ):
                    target = scheduled / directory / filename
                    if (target.is_file() and not target.is_symlink() and
                            target.resolve().is_relative_to(backups.resolve())):
                        removals.append(target)
    groups = {}
    for location in apk_roots:
        location = Path(location)
        if not location.is_dir() or location.is_symlink():
            continue
        for target in location.rglob('*.apk'):
            report['apk_files_seen'] += 1
            match = APK.fullmatch(target.name)
            if not match or target.is_symlink() or not target.is_file():
                continue
            key = match[1].lower().replace('_', '-').replace(' ', '-')
            version = tuple(map(int, match.groups()[1:]))
            groups.setdefault(key, []).append((version, target))
    for entries in groups.values():
        newest = max(version for version, _ in entries)
        for version, target in entries:
            if version < newest:
                removals.append(target)
                report['old_apks'] += 1
                checksum = Path(str(target) + '.sha256')
                if checksum.is_file() and not checksum.is_symlink():
                    removals.append(checksum)
    return list(dict.fromkeys(removals)), report


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--root', required=True)
    parser.add_argument('--keep', type=int, default=2)
    parser.add_argument('--minimum-age', type=int, default=3600)
    parser.add_argument('--apk-root', action='append', default=[])
    parser.add_argument('--apply', action='store_true')
    args = parser.parse_args()
    root = Path(args.root).resolve()
    shared = root / 'shared'
    shared.mkdir(exist_ok=True)
    with (shared / 'backup-retention.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print(json.dumps({'busy': True}))
            return
        targets, report = plan(root, args.keep, args.minimum_age, args.apk_root)
        report.update({'apply': args.apply, 'planned_objects': len(targets)})
        if args.apply:
            for target in targets:
                if target.is_symlink():
                    raise RuntimeError('Refusing changed symlink')
                if target.is_dir():
                    shutil.rmtree(target)
                else:
                    target.unlink(missing_ok=True)
        print(json.dumps(report))

if __name__ == '__main__':
    main()
