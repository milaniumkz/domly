"""Read-only metadata/checksum eligibility; output fixed categories, never paths."""
import datetime,json,os,re,stat,hashlib,subprocess,sys,time,http.client
from pathlib import Path
CODES={'SKIP_SCOPE','RELEASE_COUNT','RELEASE_REFERENCED','RELEASE_NO_KNOWN_REF','REFERENCE_CHECK_INCOMPLETE','DEPLOY_BACKUP_COUNT','DEPLOY_BACKUP_DB_PRESENT','DEPLOY_BACKUP_NO_MANIFEST','SCHEDULED_RETENTION_DAYS','MANIFEST_RECORDS','SCHEDULED_PAIR_PRESENT','SCHEDULED_PAIR_MISSING','SCHEDULED_PAIR_IN_RETENTION','SCHEDULED_PAIR_OUTSIDE_RETENTION','LATEST_PAIR_SHA_MATCH','LATEST_PAIR_SHA_MISMATCH','LATEST_PAIR_SHA_UNVERIFIED','RESTORE_UNVERIFIED','ELIGIBLE_DELETE','CHECK_FAILED','MISSING_WITHIN_RETENTION','MISSING_OUTSIDE_RETENTION','MISSING_RETENTION_UNKNOWN','LATEST_PAIR_BUDGET_EXCEEDED','LATEST_PAIR_METADATA_MISSING','LATEST_PAIR_BYTES'}
def read_text(p,limit):
 if p.is_symlink() or not p.is_file() or p.stat().st_size>limit:raise ValueError('unavailable')
 return p.read_text()
def regular(p):
 try:return stat.S_ISREG(p.lstat().st_mode) and p.stat().st_size>0
 except OSError:return False
def resolve_backup(base,r,kind):
 # Manifest paths are from backup container. Resolve only exact expected filenames.
 pattern=r'/backups/postgres/domly_\d{8}T\d{6}Z\.sql\.gz' if kind=='postgres' else r'/backups/minio/domly_minio_\d{8}T\d{6}Z\.tar\.gz'
 path=r.get('path')
 if not isinstance(path,str) or not re.fullmatch(pattern,path):return None
 p=base/path.removeprefix('/backups/')
 if p.resolve()!=p or not regular(p):return None
 return p
def check_pair(base,row,budget=512*1024*1024,deadline=None):
 paths=[]
 if row.get('minio',{}).get('enabled') is not True:return 'LATEST_PAIR_SHA_UNVERIFIED'
 for k in ('postgres','minio'):
  item=row.get(k,{})
  p=resolve_backup(base,item,k)
  if p is None or not re.fullmatch(r'[0-9a-f]{64}',str(item.get('sha256',''))) or type(item.get('bytes')) is not int:return 'LATEST_PAIR_SHA_UNVERIFIED'
  st=p.stat()
  if st.st_size!=item['bytes']:return 'LATEST_PAIR_SHA_MISMATCH'
  paths.append((p,item['sha256'],st))
 if sum(st.st_size for _,_,st in paths)>budget:return 'LATEST_PAIR_SHA_UNVERIFIED'
 for p,sha,before in paths:
  digest=hashlib.sha256()
  with p.open('rb') as f:
   for block in iter(lambda:f.read(1024*1024),b''):
    if deadline is not None and time.monotonic()>deadline:return 'LATEST_PAIR_SHA_UNVERIFIED'
    digest.update(block)
  after=p.stat()
  if (before.st_size,before.st_mtime_ns,before.st_ino)!=(after.st_size,after.st_mtime_ns,after.st_ino):return 'LATEST_PAIR_SHA_UNVERIFIED'
  if digest.hexdigest()!=sha:return 'LATEST_PAIR_SHA_MISMATCH'
 return 'LATEST_PAIR_SHA_MATCH'
EXPECTED_RELEASE='c5a2782c1c8b2c314f4c9600825fbdd341b51ffc'
CODES={'SKIP_SCOPE','CHECK_FAILED','RUNTIME_MATCH','CURRENT_RELEASE_PRESENT','ROLLBACK_SOURCE_PRESENT','PUBLIC_WEB_PRESENT','DISK_FREE_BYTES','POSTGRES_READY','MINIO_READY','API_READY','WORKER_RUNNING','RECENT_MUTATING_REQUESTS','RECENT_INFLIGHT_REQUESTS','ACTIVE_DB_CLIENTS_MAX','IDLE_IN_TRANSACTION_MAX','GUARD_READ_OK','BACKUP_CHECK_SKIPPED_ACTIVE','LATEST_PAIR_SHA_MATCH','LATEST_PAIR_SHA_MISMATCH','LATEST_PAIR_SHA_UNVERIFIED','LATEST_PAIR_BYTES','LATEST_PAIR_AGE_SECONDS','BACKUP_RESTORE_UNVERIFIED'}
def command(args,seconds=10):
 return subprocess.run(args,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True,timeout=seconds,check=True).stdout.strip()
def readiness(host,port,endpoint):
 try:
  conn=http.client.HTTPConnection(host,port,timeout=4)
  try:conn.request('GET',endpoint);return int(conn.getresponse().status==200)
  finally:conn.close()
 except Exception:return 0
def guard_counts(pg):
 # Aggregate only from indexed technical events and pg_stat_activity. No IDs,
 # names, SQL text, or business rows leave PostgreSQL.
 query="""BEGIN READ ONLY;
SET LOCAL statement_timeout='5s';
SELECT count(*) FILTER(WHERE action ~ '^(POST|PUT|PATCH|DELETE) '),
       count(*) FILTER(WHERE result='started' AND finished_at IS NULL)
FROM tech_events WHERE started_at >= now()-interval '5 minutes';
SELECT count(*) FILTER(WHERE state='active'),
       count(*) FILTER(WHERE state LIKE 'idle in transaction%')
FROM pg_stat_activity WHERE backend_type='client backend' AND pid<>pg_backend_pid();
COMMIT;"""
 # env expansion happens inside the established postgres container. No credentials emitted.
 cmd=['docker','exec','-i',pg,'sh','-c','exec psql -X -q -v ON_ERROR_STOP=1 -At -F "|" -U "${POSTGRES_USER:-domly}" -d "${POSTGRES_DB:-domly}"']
 r=subprocess.run(cmd,input=query,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,text=True,timeout=10,check=True)
 rows=r.stdout.strip().splitlines()
 if len(rows)!=2 or any(not re.fullmatch(r'\d+\|\d+',x) for x in rows):raise ValueError('bad aggregate')
 return tuple(int(v) for x in rows for v in x.split('|'))
def probe(path):
 c={x:0 for x in CODES-{'SKIP_SCOPE','CHECK_FAILED'}};c['BACKUP_RESTORE_UNVERIFIED']=1
 current=Path(path);base=current.parent.resolve();release=current.resolve()
 if current.name!='current' or not current.is_symlink() or release.parent!=base/'releases' or release.name!=EXPECTED_RELEASE:raise ValueError('unexpected current release')
 c['CURRENT_RELEASE_PRESENT']=1
 c['ROLLBACK_SOURCE_PRESENT']=int(all(regular(release/x) for x in ('docker-compose.yml','backend/Dockerfile','backend/docker-entrypoint.sh','backend/sql/schema.sql','scripts/server/deploy_backend.sh')) and (release/'frontend/releases/current').is_dir())
 c['PUBLIC_WEB_PRESENT']=int(all(regular(release/f'frontend/releases/current/{app}/main.dart.js') for app in ('customer','pro','admin')))
 c['DISK_FREE_BYTES']=os.statvfs(base).f_bavail*os.statvfs(base).f_frsize
 ids={}
 for service in ('postgres','api','worker','minio'):
  val=command(['docker','compose','--project-directory',str(release),'-p','domly-backend','ps','-q',service])
  if not re.fullmatch(r'[0-9a-f]{12,64}',val):raise ValueError('container identity')
  ids[service]=val
 expected='true'
 for service in ('api','worker'):
  r=command(['docker','exec',ids[service],'node','-e',f'process.stdout.write(String(process.env.APP_RELEASE==="{EXPECTED_RELEASE}"))'])
  if r!=expected:raise ValueError('runtime mismatch')
 c['RUNTIME_MATCH']=1;c['WORKER_RUNNING']=int(command(['docker','inspect','--format','{{.State.Running}}',ids['worker']])=='true')
 c['POSTGRES_READY']=int(command(['docker','inspect','--format','{{.State.Health.Status}}',ids['postgres']])=='healthy')
 c['API_READY']=readiness('127.0.0.1',8080,'/ready')
 # API readiness includes object storage; verify MinIO separately by private docker address.
 import ipaddress
 for addr in command(['docker','inspect','--format','{{range .NetworkSettings.Networks}}{{println .IPAddress}}{{end}}',ids['minio']]).split():
  ip=ipaddress.ip_address(addr)
  if ip.version==4 and ip.is_private and not ip.is_loopback:c['MINIO_READY']|=readiness(addr,9000,'/minio/health/ready')
 for i in range(3):
  mutation,inflight,active,idle=guard_counts(ids['postgres'])
  for key,v in zip(('RECENT_MUTATING_REQUESTS','RECENT_INFLIGHT_REQUESTS','ACTIVE_DB_CLIENTS_MAX','IDLE_IN_TRANSACTION_MAX'),(mutation,inflight,active,idle)):c[key]=max(c[key],v)
  if i<2:time.sleep(5)
 c['GUARD_READ_OK']=1
 if any(c[k] for k in ('RECENT_MUTATING_REQUESTS','RECENT_INFLIGHT_REQUESTS','ACTIVE_DB_CLIENTS_MAX','IDLE_IN_TRANSACTION_MAX')):
  c['BACKUP_CHECK_SKIPPED_ACTIVE']=1;return c
 scheduled=base/'backups'/'scheduled'
 if scheduled.resolve()!=scheduled or not scheduled.is_dir():return c
 rows=[]
 for line in read_text(scheduled/'manifest.jsonl',4*1024*1024).splitlines():
  row=json.loads(line)
  if not isinstance(row,dict) or not re.fullmatch(r'\d{8}T\d{6}Z',str(row.get('createdAt',''))):raise ValueError('manifest')
  rows.append(row)
 if len(rows)>1000:raise ValueError('manifest limit')
 complete=[r for r in rows if r.get('minio',{}).get('enabled') is True and all(resolve_backup(scheduled,r.get(k,{}),k) for k in ('postgres','minio'))]
 if not complete:c['LATEST_PAIR_SHA_UNVERIFIED']=1;return c
 latest=max(complete,key=lambda r:r['createdAt'])
 c['LATEST_PAIR_BYTES']=sum(resolve_backup(scheduled,latest[k],k).stat().st_size for k in ('postgres','minio'))
 c['LATEST_PAIR_AGE_SECONDS']=max(0,int((datetime.datetime.now(datetime.timezone.utc)-datetime.datetime.strptime(latest['createdAt'],'%Y%m%dT%H%M%SZ').replace(tzinfo=datetime.timezone.utc)).total_seconds()))
 c[check_pair(scheduled,latest,budget=1536*1024*1024,deadline=time.monotonic()+75)]=1
 return c
def main(scope,path):
 if scope=='ai-lab':print(json.dumps({'SKIP_SCOPE':1}));return 0
 if scope!='production':return 2
 try:
  try:os.nice(15)
  except OSError:pass
  c=probe(path)
 except Exception:c={'CHECK_FAILED':1}
 print(json.dumps(c,separators=(',',':')),flush=True)
 return 0
if __name__=='__main__':
 if len(sys.argv)!=3:sys.exit(2)
 sys.exit(main(*sys.argv[1:]))
