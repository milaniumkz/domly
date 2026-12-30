import json,sys,unittest,tempfile,hashlib,io
from pathlib import Path
from contextlib import redirect_stdout
from unittest.mock import patch
from aggregate_health import CODES,check_pair,main

def verify(raw,scope):
 if len(raw)>8192:raise ValueError('size')
 d=json.loads(raw)
 if not isinstance(d,dict) or any(k not in CODES or type(v) is not int or not 0<=v<=(10**14 if k in {'LATEST_PAIR_BYTES','DISK_FREE_BYTES','LATEST_PAIR_AGE_SECONDS'} else 10**8) for k,v in d.items()):raise ValueError('invalid')
 if scope=='ai-lab':
  if d!={'SKIP_SCOPE':1}:raise ValueError('scope')
 elif d!={'CHECK_FAILED':1} and (set(d)!=CODES-{'SKIP_SCOPE','CHECK_FAILED'} or d['BACKUP_RESTORE_UNVERIFIED']!=1):raise ValueError('unsafe')
 return d
class Tests(unittest.TestCase):
 def test_checksum_pair_valid_and_corrupt(self):
  with tempfile.TemporaryDirectory() as tmp:
   base=Path(tmp).resolve()
   row={'postgres':{},'minio':{'enabled':True}}
   for k,name in [('postgres','domly_20261228T000000Z.sql.gz'),('minio','domly_minio_20261228T000000Z.tar.gz')]:
    p=base/k/name;p.parent.mkdir();p.write_bytes(b'test')
    row[k].update(path='/backups/'+k+'/'+name,sha256=hashlib.sha256(b'test').hexdigest(),bytes=4)
   self.assertEqual(check_pair(base,row),'LATEST_PAIR_SHA_MATCH')
   self.assertEqual(check_pair(base,row,budget=7),'LATEST_PAIR_SHA_UNVERIFIED')
   p.write_bytes(b'xxxx');self.assertEqual(check_pair(base,row),'LATEST_PAIR_SHA_MISMATCH')
   row['minio']['path']='/backups/../private';self.assertEqual(check_pair(base,row),'LATEST_PAIR_SHA_UNVERIFIED')
 def test_skip_scope(self):
  out=io.StringIO()
  with patch('aggregate_health.probe',side_effect=AssertionError('no access')),redirect_stdout(out):self.assertEqual(main('ai-lab','/any'),0)
  self.assertEqual(verify(out.getvalue(),'ai-lab'),{'SKIP_SCOPE':1})
 def test_verify_fail_closed(self):
  for raw in ('{"path":"confidential"}','{"BACKUP_RESTORE_UNVERIFIED":0}','{"CHECK_FAILED":true}','{"SKIP_SCOPE":1}'):
   with self.assertRaises(ValueError):verify(raw,'production')
  self.assertEqual(verify('{"CHECK_FAILED":1}','production'),{'CHECK_FAILED':1})
if __name__=='__main__':
 if len(sys.argv)==3 and sys.argv[1]=='--verify':
  try:d=verify(sys.stdin.read(8193),sys.argv[2])
  except Exception:sys.exit('invalid archive report')
  print('PREDEPLOY_READONLY',json.dumps(d,separators=(',',':')))
 else:unittest.main()
