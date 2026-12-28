"""Read-only metadata/checksum eligibility; output fixed categories, never paths."""
import datetime,json,os,re,stat,hashlib,subprocess,sys,time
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
def probe(path):
 c={x:0 for x in CODES-{'SKIP_SCOPE','CHECK_FAILED'}}
 current=Path(path)
 base=current.parent.resolve()
 if current.name!='current' or not current.is_symlink() or not base.is_absolute() or base==Path('/'):raise ValueError('reference root')
 releases=base/'releases';backups=base/'backups';scheduled=backups/'scheduled'
 if any(p.is_symlink() or not p.is_dir() for p in (releases,backups,scheduled)):raise ValueError('nonlocal scope')
 dirs=[p for p in releases.iterdir() if p.is_dir() and not p.is_symlink() and re.fullmatch(r'[0-9a-f]{40}',p.name)]
 if len(dirs)>500:raise ValueError('limit')
 c['RELEASE_COUNT']=len(dirs)
 refs={current.resolve()}
 # Only fixed app project labels/mount paths; never output container metadata or config.
 try:
  ps=subprocess.run(['docker','ps','-aq','--filter','label=com.docker.compose.project=domly-backend'],capture_output=True,text=True,timeout=5,check=True)
  ids=ps.stdout.split()
  if not ids or len(ids)>30 or any(not re.fullmatch(r'[0-9a-f]{12,64}',s) for s in ids):raise ValueError('refs')
  for identifier in ids:
   result=subprocess.run(['docker','inspect','--format','{{index .Config.Labels "com.docker.compose.project.working_dir"}}{{range .Mounts}}{{println .Source}}{{end}}',identifier],capture_output=True,text=True,timeout=5,check=True)
   for line in result.stdout.splitlines():
    for d in dirs:
     if str(d) in line:refs.add(d)
  for p in (Path('/etc/caddy/Caddyfile'),Path('/etc/caddy/domly-apps.caddy')):
   config=read_text(p,1024*1024)
   for d in dirs:
    if str(d) in config:refs.add(d)
 except Exception:c['REFERENCE_CHECK_INCOMPLETE']=1
 c['RELEASE_REFERENCED']=sum(d in refs for d in dirs)
 c['RELEASE_NO_KNOWN_REF']=len(dirs)-c['RELEASE_REFERENCED']
 deploy=[p for p in backups.iterdir() if p.is_dir() and not p.is_symlink() and re.fullmatch(r'\d{8}-\d{6}-[0-9a-f]{40}',p.name)]
 if len(deploy)>500:raise ValueError('limit')
 c['DEPLOY_BACKUP_COUNT']=len(deploy)
 c['DEPLOY_BACKUP_DB_PRESENT']=sum(regular(p/'postgres.sql') for p in deploy)
 c['DEPLOY_BACKUP_NO_MANIFEST']=sum(not regular(p/'manifest.jsonl') and not regular(p/'manifest.json') for p in deploy)
 # Runtime compose declaration, not inferred from source default.
 compose=read_text(current.resolve()/'docker-compose.yml',1024*1024)
 m=re.search(r'^\s+BACKUP_KEEP_DAYS:\s*(\d+)\s*$',compose,re.M)
 retention=int(m.group(1)) if m and 0<int(m.group(1))<=365 else 0
 c['SCHEDULED_RETENTION_DAYS']=retention
 rows=[]
 for line in read_text(scheduled/'manifest.jsonl',4*1024*1024).splitlines():
  row=json.loads(line)
  if not isinstance(row,dict) or not re.fullmatch(r'\d{8}T\d{6}Z',str(row.get('createdAt',''))):raise ValueError('manifest')
  rows.append(row)
 if len(rows)>1000:raise ValueError('manifest limit')
 c['MANIFEST_RECORDS']=len(rows)
 now=datetime.datetime.now(datetime.timezone.utc)
 complete=[]
 for row in rows:
  age=(now-datetime.datetime.strptime(row['createdAt'],'%Y%m%dT%H%M%SZ').replace(tzinfo=datetime.timezone.utc)).days
  p=resolve_backup(scheduled,row.get('postgres',{}),'postgres')
  m=resolve_backup(scheduled,row.get('minio',{}),'minio')
  if not p or not m or row.get('minio',{}).get('enabled') is not True:
   c['SCHEDULED_PAIR_MISSING']+=1
   c['MISSING_RETENTION_UNKNOWN' if not retention else 'MISSING_WITHIN_RETENTION' if age<=retention else 'MISSING_OUTSIDE_RETENTION']+=1
   continue
  c['SCHEDULED_PAIR_PRESENT']+=1;complete.append(row)
  if retention:
   age=(now-datetime.datetime.strptime(row['createdAt'],'%Y%m%dT%H%M%SZ').replace(tzinfo=datetime.timezone.utc)).days
   c['SCHEDULED_PAIR_IN_RETENTION' if age<=retention else 'SCHEDULED_PAIR_OUTSIDE_RETENTION']+=1
 if complete:
  latest=max(complete,key=lambda r:r['createdAt'])
  c['LATEST_PAIR_BYTES']=sum(resolve_backup(scheduled,latest[k],k).stat().st_size for k in ('postgres','minio'))
  if c['LATEST_PAIR_BYTES']>512*1024*1024:c['LATEST_PAIR_BUDGET_EXCEEDED']=1
  if any(not re.fullmatch(r'[0-9a-f]{64}',str(latest[k].get('sha256',''))) or type(latest[k].get('bytes')) is not int for k in ('postgres','minio')):c['LATEST_PAIR_METADATA_MISSING']=1
  c[check_pair(scheduled,latest,deadline=time.monotonic()+25)]=1
 else:c['LATEST_PAIR_SHA_UNVERIFIED']=1
 # No restoration is attempted; no proof of external independent copies or rollback policy.
 c['RESTORE_UNVERIFIED']=1;c['ELIGIBLE_DELETE']=0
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
