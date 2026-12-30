from collections import Counter
from datetime import datetime,timedelta,timezone
import io,json,re,sys,unittest
from contextlib import redirect_stdout
from unittest.mock import patch
from aggregate_health import WINS,SERVICE,STATUS_CODES,classify,pg,pg_timeout,pg_op,pg_query_subtype,minio,main

def verified_rows(lines,scope):
 now=datetime.now(timezone.utc);allowed={'production.'+s for s in SERVICE+('server',)} if scope=='production' else {'ai-lab.server'}
 historical=[(a,b) for _,a,b in WINS]+[(start,end+timedelta(minutes=15)) for _,start,end in WINS]
 seen=set();num=0
 for raw in lines:
  num+=1
  if num>3000 or len(raw)>500:raise ValueError('report limit')
  row=json.loads(raw)
  if type(row) is not dict or set(row)!={'time','code','component','count'} or row['code'] not in STATUS_CODES or row['component'] not in allowed or type(row['count']) is not int or not 0<=row['count']<=10**8 or (row['count']==0 and row['code']!='ROWS_SCANNED') or not re.fullmatch(r'\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\+00:00',row['time']):raise ValueError('invalid report')
  t=datetime.fromisoformat(row['time']);key=(row['time'],row['code'],row['component'])
  if key in seen:raise ValueError('duplicate')
  seen.add(key)
  if scope=='ai-lab':
   if row['code']!='SKIP_SCOPE' or row['count']!=1 or num!=1:raise ValueError('scope not skipped')
  elif row['code']=='SKIP_SCOPE':raise ValueError('production skipped')
  current={'RUNNING','STOPPED','STATE_UNAVAILABLE','READY','NOT_READY','READINESS_UNAVAILABLE','SKIP_SCOPE','CHECK_FAILED'}
  if row['code'] in current:
   if abs((now-t).total_seconds())>600:raise ValueError('stale state')
  elif not any(a<=t<b for a,b in historical):raise ValueError('not in approved window')
  yield row
 if num==0:raise ValueError('empty report')

class DiagnosticTests(unittest.TestCase):
 def test_pg_severity_and_privacy(self):
  t='2026-12-29T06:05:00Z ';start,end=WINS[0][1:];c=Counter()
  for body in ('2026-12-29 06:05:00.100 UTC [1] ERROR: duplicate key value violates unique constraint "private_id"','DETAIL: sensitive key data hidden','2026-12-29 06:05:01 UTC [1] ERROR: 40P01: secret text','ordinary LOG failed quote contains user=secret','2026-12-29 06:05:03 UTC [1] LOG: database system is ready to accept connections'):
   classify('postgres',t+body,start,end,c,True)
  labels=Counter()
  for k,v in c.items():labels[k[1]]+=v
  self.assertEqual(labels['KEYWORD_ERROR_LINE'],3);self.assertEqual(labels['SEVERITY_ERROR_LINE'],2);self.assertEqual(labels['UNIQUE_CONSTRAINT'],1);self.assertEqual(labels['TRANSACTION_CONFLICT'],1);self.assertEqual(labels['KEYWORD_UNCLASSIFIED'],1);self.assertEqual(labels['HISTORICAL_READY'],1);self.assertNotIn('secret',repr(c))
  self.assertEqual(pg('ERROR: unexpected synthetic case'),'UNKNOWN')
 def test_minio_text_json_no_leak_and_boundaries(self):
  start,end=WINS[2][1:];c=Counter()
  classify('minio','2026-12-29T14:01:00Z Error: NoSuchKey bucket=private/key=SECRET',start,end,c,True)
  classify('minio','2026-12-29T14:02:00Z {"level":"error","error":{"code":"AccessDenied","key":"SECRET"}}',start,end,c,True)
  classify('minio','2026-12-29T14:03:00Z error text in unrelated message SECRET',start,end,c,True)
  classify('minio','2026-12-29T15:00:00Z Error: NoSuchKey',start,end,c,True)
  labels=Counter()
  for k,v in c.items():labels[k[1]]+=v
  self.assertEqual(labels['ROWS_SCANNED'],3);self.assertEqual(labels['KEYWORD_ERROR_LINE'],3);self.assertEqual(labels['STRUCTURED_ERROR_LINE'],2);self.assertEqual(labels['KEYWORD_UNCLASSIFIED'],1);self.assertEqual(labels['NO_SUCH_OBJECT'],1);self.assertEqual(labels['ACCESS_DENIED'],1);self.assertNotIn('SECRET',repr(c))
  self.assertEqual(minio('Error: arbitrary SECRET'),'UNKNOWN')
 def test_refined_fixed_patterns_and_unknown(self):
  self.assertEqual(pg("ERROR: current transaction is aborted, secret transaction details"),"TRANSACTION_ABORTED")
  self.assertEqual(pg("ERROR: permission denied for table SECRET"),"QUERY_OR_ACCESS")
  self.assertEqual(minio("Error: grid: PRIVATE connection reset by peer"),"NETWORK")
  self.assertEqual(minio("Error: unknown SECRET"),"UNKNOWN")
  self.assertEqual(pg("ERROR: user payload includes current transaction is aborted"),"UNKNOWN")
 def test_timeout_severity_separates_actual_failures_from_keyword(self):
  start,end=WINS[0][1:];c=Counter();stamp='2026-12-29T06:05:00Z '
  for body in ('2026-12-29 06:05:00 UTC [1] ERROR: canceling statement due to statement timeout',
   '2026-12-29 06:05:00 UTC [1] STATEMENT: SET statement_timeout=20; private query',
   '2026-12-29 06:05:00 UTC [1] LOG: checkpoint complete timeout',
   '2026-12-29 06:05:00 UTC [1] FATAL: terminating connection due to idle-in-transaction timeout',
   'unclassified timeout private'):
   classify('postgres',stamp+body,start,end,c,True)
  labels=Counter()
  for k,v in c.items():labels[k[1]]+=v
  self.assertEqual(labels['KEYWORD_TIMEOUT_LINE'],4) # underscores are not keyword boundaries
  self.assertEqual(labels['TIMEOUT_STATEMENT'],1)
  self.assertEqual(labels['TIMEOUT_IDLE'],1)
  self.assertEqual(labels['TIMEOUT_LOG'],1)
  self.assertEqual(labels['TIMEOUT_UNCLASSIFIED'],1)
  self.assertEqual(pg_timeout('STATEMENT: SELECT timeout from private'), 'TIMEOUT_SQL_TEXT')
  self.assertNotIn('private',repr(c))
 def test_only_correlated_verb_and_narrow_query_class(self):
  start,end=WINS[0][1:];c=Counter();pending={}
  ts='2026-12-29T06:05:00Z '
  pg_op(ts+'2026-12-29 06:05:00 UTC [1] ERROR: canceling statement due to statement timeout',start,end,c,pending)
  pg_op(ts+'2026-12-29 06:05:00 UTC [2] STATEMENT: DELETE from private',start,end,c,pending)
  pg_op(ts+'2026-12-29 06:05:00 UTC [1] STATEMENT: SELECT private',start,end,c,pending)
  pg_op(ts+'2026-12-29 06:05:00 UTC [1] STATEMENT: INSERT private',start,end,c,pending)
  self.assertEqual(sum(c.values()),3)
  self.assertIn('QUERY_UNCLASSIFIED',repr(c))
  self.assertIn('STMT_SELECT',repr(c));self.assertNotIn('private',repr(c));self.assertNotIn('STMT_DELETE',repr(c))
  self.assertEqual(pg_query_subtype('ERROR: relation private does not exist'),'QUERY_RELATION_MISSING')
  self.assertEqual(pg_query_subtype('ERROR: permission denied for private'),'QUERY_PERMISSION')
 def test_explicit_lock_and_second_precision(self):
  start,end=WINS[0][1:];c=Counter()
  for stamp,body in (
   ('2026-12-29T06:51:19.124Z','2026-12-29 06:51:19 UTC [1] LOG: process 4 still waiting for AccessExclusiveLock on secret relation after 1200 ms'),
   ('2026-12-29T06:51:20.223Z','2026-12-29 06:51:20 UTC [1] LOG: process 4 acquired AccessExclusiveLock on secret relation after 1400 ms'),
   ('2026-12-29T06:51:21.111Z','2026-12-29 06:51:21 UTC [1] ERROR: canceling statement due to statement timeout')):
   classify('postgres',stamp+' '+body,start,end,c,True)
  self.assertEqual(c['2026-12-29T06:51:19+00:00','LOCK_WAIT_LOG','postgres'],1)
  self.assertEqual(c['2026-12-29T06:51:20+00:00','LOCK_ACQUIRED_LOG','postgres'],1)
  self.assertEqual(c['2026-12-29T06:51:21+00:00','TIMEOUT_STATEMENT','postgres'],1)
  self.assertNotIn('secret',repr(c))
 def test_column_allowlist_never_emits_unknown_identifier(self):
  start,end=WINS[2][1:];c=Counter();prefix='2026-12-29T14:15:23Z '
  classify('postgres',prefix+'ERROR: column u.updated_at does not exist',start,end,c,True)
  classify('postgres',prefix+'ERROR: column "private_test_unlisted" does not exist',start,end,c,True)
  self.assertEqual(c['2026-12-29T14:15:23+00:00','COLUMN_APP_USERS_UPDATED_AT','postgres'],1)
  self.assertEqual(c['2026-12-29T14:15:23+00:00','COLUMN_NOT_SOURCE_ALLOWLISTED','postgres'],1)
  self.assertNotIn('private_test_unlisted',repr(c))
 def test_http_success_only_if_explicit(self):
  start,end=WINS[2][1:];c=Counter()
  for body in ('statusCode=200','successful text without code','statusCode=503','failed exception'):
   classify('api','2026-12-29T14:05:00Z '+body,start,end,c,False)
  labels=Counter()
  for k,v in c.items():labels[k[1]]+=v
  self.assertEqual(labels['HTTP_2XX'],1);self.assertEqual(labels['HTTP_5XX'],1);self.assertEqual(labels['APP_GENERIC_ERROR'],1)
 def test_skip_scope_no_access(self):
  buf=io.StringIO()
  with patch('aggregate_health.cmd',side_effect=AssertionError('no read')),redirect_stdout(buf):self.assertEqual(main('ai-lab','/any'),0)
  rows=list(verified_rows(buf.getvalue().splitlines(),'ai-lab'));self.assertEqual(rows[0]['code'],'SKIP_SCOPE')
 def test_verifier_fail_closed(self):
  a={'time':'2026-12-29T06:00:00+00:00','code':'KEYWORD_ERROR_LINE','component':'production.postgres','count':2}
  self.assertEqual(list(verified_rows([json.dumps(a)],'production')),[a])
  for changes in ({'raw':'secret'},{'component':'production.private'},{'code':'secret'},{'count':True},{'time':'2026-12-26T00:00:00+00:00'}):
   with self.assertRaises(ValueError):list(verified_rows([json.dumps(dict(a,**changes))],'production'))
  with self.assertRaises(ValueError):list(verified_rows([json.dumps(a),json.dumps(a)],'production'))
  with self.assertRaises(ValueError):list(verified_rows([json.dumps(a)],'ai-lab'))
if __name__=='__main__':
 if len(sys.argv)==3 and sys.argv[1]=='--verify':
  try:rows=list(verified_rows(sys.stdin,sys.argv[2]))
  except Exception:print('Report unavailable or invalid.',file=sys.stderr);sys.exit(1)
  for row in rows:print(json.dumps(row))
 else:unittest.main()
