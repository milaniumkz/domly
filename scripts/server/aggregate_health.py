"""Print only allowlisted, hourly server observations. Runs on the VPS via stdin."""
from collections import Counter
from datetime import datetime, timedelta, timezone
import json
import os
import re
import shutil
import subprocess
import sys

PRODUCTION = ('api', 'worker', 'postgres', 'redis', 'minio', 'nginx', 'backup')
LAB = {'lab': ['domly-ai-lab'], 'catalog': ['domly-ai-lab-catalog-20261215-guides']}
TOPICS = {
    'catalog': re.compile(r'catalog|pricing|package.?price', re.I),
    'promotions': re.compile(r'promotion|campaign', re.I),
    'bot': re.compile(r'whatsapp|moon.?ai|(?:^|\W)bot(?:\W|$)|llama|inference', re.I),
    'voice': re.compile(r'whisper|transcri|speech|audio|voice|(?:^|\W)asr(?:\W|$)', re.I),
}
HTTP_STATUS = re.compile(r'\b(?:status(?:Code|_code)?)[\s"\':=]+(4\d\d|5\d\d)\b', re.I)
ERROR = re.compile(r'\b(error|exception|traceback|failed|fatal|panic)\b', re.I)
TIMEOUT = re.compile(r'\b(timeout|timed out|etimedout)\b', re.I)
TIMESTAMP = re.compile(r'^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d')


def classify(line, start, end, scope, service, counts):
    timestamp, sep, body = line.partition(' ')
    if not sep or not TIMESTAMP.match(timestamp):
        return
    try:
        stamp = datetime.fromisoformat(timestamp.strip().replace('Z', '+00:00'))
        if stamp.tzinfo is None or not start <= stamp < end:
            return
    except ValueError:
        return
    status = HTTP_STATUS.search(body)
    if TIMEOUT.search(body):
        code = 'TIMEOUT'
    elif status:
        code = 'HTTP_' + status[1][0] + 'XX'
    elif ERROR.search(body):
        code = 'ERROR'
    else:
        return
    topic = next((key for key in ('voice', 'catalog', 'promotions', 'bot') if TOPICS[key].search(body)), None)
    component = f'{scope}.{topic or service}'
    hour = stamp.astimezone(timezone.utc).replace(minute=0, second=0, microsecond=0)
    counts[hour.isoformat(), code, component] += 1


def command(args):
    return subprocess.run(args, capture_output=True, text=True, errors='replace', timeout=15)


def observations(scope, app_dir, start, end):
    if scope == 'production':
        services = PRODUCTION
        docker_prefix = ['docker', 'compose', '--project-directory', app_dir, '-p', 'domly-backend']
        identifiers = {}
        for service in services:
            result = command(docker_prefix + ['ps', '-q', '-a', service])
            ids = result.stdout.split()
            identifiers[service] = ids if result.returncode == 0 and all(re.fullmatch(r'[a-f0-9]{12,64}', v) for v in ids) else None
        disk = app_dir
    else:
        identifiers = LAB
        disk = '/opt/domly-ai-lab'
    now = end.isoformat()
    try:
        yield now, 'DISK_FREE_MIB', f'{scope}.disk', shutil.disk_usage(disk).free // 1048576
    except OSError:
        yield now, 'DISK_UNAVAILABLE', f'{scope}.disk', 1
    caddy_active = False
    if scope == 'production':
        try:
            state = command(['systemctl', 'is-active', 'caddy'])
            caddy_active = state.returncode == 0 and state.stdout.strip() == 'active'
            caddy_code = 'RUNNING' if caddy_active else (
                'STOPPED' if state.stdout.strip() in {'inactive', 'failed'} else 'STATE_UNAVAILABLE'
            )
        except (OSError, subprocess.TimeoutExpired):
            caddy_code = 'STATE_UNAVAILABLE'
        yield now, caddy_code, 'production.caddy', 1
    counts = Counter()
    for service, ids in identifiers.items():
        component = f'{scope}.{service}'
        if not ids:
            code = 'DISCOVERY_UNAVAILABLE' if ids is None else 'CONTAINER_MISSING'
            if not ids and ids is not None and service == 'nginx' and caddy_active:
                code = 'STANDBY'
            yield now, code, component, 1
            continue
        for container in ids:
            state = command(['docker', 'inspect', '--type', 'container', '--format', '{{.State.Running}}', container])
            code = {'true': 'RUNNING', 'false': 'STOPPED'}.get(state.stdout.strip(), 'STATE_UNAVAILABLE')
            if service == 'nginx' and caddy_active and code == 'STOPPED':
                code = 'STANDBY'
            yield now, code, component, 1
            # Both Docker streams stay inside the remote process.
            proc = subprocess.Popen(['timeout', '60s', 'docker', 'logs', '--timestamps', '--since', start.isoformat(),
                                     '--until', end.isoformat(), container], stdout=subprocess.PIPE,
                                    stderr=subprocess.STDOUT, text=True, errors='replace')
            with proc:
                for line in proc.stdout:
                    classify(line, start, end, scope, service, counts)
                rc = proc.wait()
            yield now, 'LOG_READ_OK' if rc == 0 else 'LOG_UNAVAILABLE', component, 1
    for (stamp, code, component), total in sorted(counts.items()):
        yield stamp, code, component, total


def main(scope, path):
    end = datetime.now(timezone.utc).replace(microsecond=0)
    try:
        for timestamp, code, component, count in observations(scope, path, end - timedelta(hours=24), end):
            print(json.dumps(dict(time=timestamp, code=code, component=component, count=count)), flush=True)
    except Exception:
        print(json.dumps(dict(time=end.isoformat(), code='CHECK_FAILED', component=f'{scope}.server', count=1)), flush=True)
        return 1
    return 0


if __name__ == '__main__':
    if len(sys.argv) != 3 or sys.argv[1] not in {'production', 'ai-lab'} or not os.path.isabs(sys.argv[2]):
        sys.exit(2)
    sys.exit(main(*sys.argv[1:]))
