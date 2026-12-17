from collections import Counter
from datetime import datetime, timezone
import json
import re
import sys
import unittest
from unittest.mock import MagicMock, patch
from types import SimpleNamespace

from aggregate_health import PRODUCTION, TOPICS, classify, observations

CODES = {
    'HTTP_4XX', 'HTTP_5XX', 'TIMEOUT', 'ERROR', 'RUNNING', 'STOPPED',
    'DISK_FREE_MIB', 'DISK_UNAVAILABLE', 'DISCOVERY_UNAVAILABLE',
    'CONTAINER_MISSING', 'STATE_UNAVAILABLE', 'LOG_READ_OK', 'LOG_UNAVAILABLE',
    'CHECK_FAILED', 'STANDBY',
}
KEYS = {'time', 'code', 'component', 'count'}


def verified_rows(lines, scope):
    names = ((set(PRODUCTION) | {'caddy'}) if scope == 'production' else {'lab'}) | set(TOPICS) | {'disk', 'server'}
    allowed = {f'{scope}.{name}' for name in names}
    for line in lines:
        row = json.loads(line)
        if (type(row) is not dict or set(row) != KEYS
                or row['code'] not in CODES or row['component'] not in allowed
                or type(row['count']) is not int or not 0 <= row['count'] <= 10**12
                or not re.fullmatch(r'\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+00:00', row['time'])):
            raise ValueError('Invalid report record')
        datetime.fromisoformat(row['time'])
        yield row


class ReportTests(unittest.TestCase):
    def test_aggregate_time_window_and_private_fields(self):
        start = datetime(2026, 12, 15, tzinfo=timezone.utc)
        end = datetime(2026, 12, 16, tzinfo=timezone.utc)
        counts = Counter()
        for line in (
            '2026-12-15T12:00:01.123456789Z ERROR voice timeout secret=do-not-emit user=client@example.invalid',
            '2026-12-15T12:59:01Z voice timeout document=private',
            '2026-12-15T13:00:00Z catalog statusCode=503 phone=70000000000',
            '2026-12-15T13:15:00Z promotion failed',
            '2026-12-15T13:30:00Z whatsapp ERROR',
            '2026-12-14T22:00:00Z voice timeout',
            '2026-12-16T00:00:00Z voice timeout',
            'forged data ERROR bot',
        ):
            classify(line, start, end, 'ai-lab', 'lab', counts)
        self.assertEqual(counts, {
            ('2026-12-15T12:00:00+00:00', 'TIMEOUT', 'ai-lab.voice'): 2,
            ('2026-12-15T13:00:00+00:00', 'HTTP_5XX', 'ai-lab.catalog'): 1,
            ('2026-12-15T13:00:00+00:00', 'ERROR', 'ai-lab.promotions'): 1,
            ('2026-12-15T13:00:00+00:00', 'ERROR', 'ai-lab.bot'): 1,
        })

    def test_expected_proxy_standby_only_with_positive_caddy_state(self):
        start = datetime(2026, 12, 15, tzinfo=timezone.utc)
        end = datetime(2026, 12, 16, tzinfo=timezone.utc)
        cases = (
            ('active', 0, 'RUNNING', 'STANDBY'),
            ('inactive', 3, 'STOPPED', 'CONTAINER_MISSING'),
            ('unknown', 4, 'STATE_UNAVAILABLE', 'CONTAINER_MISSING'),
        )
        for stdout, rc, caddy, nginx in cases:
            with self.subTest(caddy=stdout):
                def fake_command(args):
                    return SimpleNamespace(stdout=stdout, returncode=rc) if args[0] == 'systemctl' else (
                        SimpleNamespace(stdout='', returncode=0)
                    )
                with patch('aggregate_health.command', side_effect=fake_command):
                    report = list(observations('production', '.', start, end))
                rows = [dict(time=t, code=c, component=k, count=n) for t,c,k,n in report]
                self.assertEqual(list(verified_rows(map(json.dumps, rows), 'production')), rows)
                self.assertIn((end.isoformat(), caddy, 'production.caddy', 1), report)
                self.assertIn((end.isoformat(), nginx, 'production.nginx', 1), report)

    def test_existing_nginx_container_stop_remains_visible_without_caddy(self):
        start = datetime(2026, 12, 15, tzinfo=timezone.utc)
        end = datetime(2026, 12, 16, tzinfo=timezone.utc)
        for caddy_on, nginx_on, expected in (
            (True, False, 'STANDBY'), (False, False, 'STOPPED'), (True, True, 'RUNNING'),
        ):
            with self.subTest(caddy_on=caddy_on, nginx_on=nginx_on):
                def fake_command(args):
                    if args[0] == 'systemctl':
                        return SimpleNamespace(stdout='active' if caddy_on else 'inactive',
                                               returncode=0 if caddy_on else 3)
                    if args[1] == 'inspect':
                        return SimpleNamespace(stdout='true' if nginx_on else 'false', returncode=0)
                    return SimpleNamespace(stdout='abcdefabcdef' if args[-1] == 'nginx' else '',
                                           returncode=0)
                proc = MagicMock(stdout=[])
                proc.wait.return_value = 0
                with patch('aggregate_health.command', side_effect=fake_command), (
                    patch('aggregate_health.subprocess.Popen', return_value=proc)
                ):
                    report = list(observations('production', '.', start, end))
                self.assertIn((end.isoformat(), expected, 'production.nginx', 1), report)
                self.assertIn((end.isoformat(), 'LOG_READ_OK', 'production.nginx', 1), report)

    def test_rejects_raw_lines_unknown_values_and_cross_scope(self):
        row = dict(time='2026-12-15T12:00:00+00:00', code='ERROR', component='ai-lab.bot', count=1)
        self.assertEqual(list(verified_rows([json.dumps(row)], 'ai-lab')), [row])
        for changes in ({'raw':'secret'}, {'code':'secret'}, {'component':'production.api'},
                        {'count':True}, {'time':'secret'}):
            with self.assertRaises((ValueError, TypeError)):
                list(verified_rows([json.dumps(row | changes)], 'ai-lab'))
        with self.assertRaises(ValueError):
            list(verified_rows(['raw secret'], 'ai-lab'))


if __name__ == '__main__':
    if len(sys.argv) == 3 and sys.argv[1] == '--verify':
        try:
            rows = list(verified_rows(sys.stdin, sys.argv[2]))
            if not rows:
                raise ValueError('Empty report')
        except Exception:
            print('Report unavailable or invalid.', file=sys.stderr)
            sys.exit(1)
        for row in rows:
            print(json.dumps(row))
    else:
        unittest.main()
