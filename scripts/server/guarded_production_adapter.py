"""SOURCE-ONLY production adapter proposal. No execution in this branch.

The explicit review interlock at the CLI is intentionally hard-closed. Production
wiring, HTTP/3/HTTP2 drain, source manifests and crash recovery must be separately
approved and staged. The tested generic contract is imported; this module never
falls back to the legacy deployment or rollback.
"""
from __future__ import annotations

import copy
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import time
from urllib.request import Request, urlopen
import guarded_startup_release as guard

REPOSITORY="milaniumkz/domly"
PROJECT="domly-backend"
MAX_HASH_BYTES=1536*1024**2
MAX_HASH_SECONDS=75

def canonical_digest(config):
    return hashlib.sha256(json.dumps(config,sort_keys=True,separators=(",",":")).encode()).hexdigest()

def route_domly_only(config):
    """Return exact candidate route snapshot only if host is unambiguous.

    Missing protocols implies Caddy default HTTP/3, which is deliberately
    rejected until a separate persistent QUIC drain rehearsal succeeds.
    """
    target=copy.deepcopy(config)
    touched=0
    servers=target.get("apps",{}).get("http",{}).get("servers",{})
    for server in servers.values():
        for route in server.get("routes",[]):
            matches=route.get("match",[])
            host_sets=[set(m["host"]) for m in matches if isinstance(m,dict) and isinstance(m.get("host"),list)]
            if not any("domly.kz" in hosts for hosts in host_sets):
                continue
            guard.require(bool(host_sets) and len(host_sets)==len(matches)
                          and all(hosts and hosts <= {"domly.kz","www.domly.kz"} for hosts in host_sets),
                          "AMBIGUOUS_DOMLY_ROUTE")
            protocols=server.get("protocols")
            guard.require(isinstance(protocols,list) and protocols and
                          set(protocols) <= {"h1","h2"}, "HTTP3_DRAIN_UNVERIFIED")
            def walk(value):
                nonlocal touched
                if isinstance(value,dict):
                    if value.get("handler")=="reverse_proxy":
                        for upstream in value.get("upstreams",[]):
                            if upstream.get("dial")=="127.0.0.1:8080":
                                upstream["dial"]="127.0.0.1:18081";touched+=1
                    for child in value.values():walk(child)
                elif isinstance(value,list):
                    for child in value:walk(child)
            walk(route)
    guard.require(touched==1,"AMBIGUOUS_DOMLY_ROUTE")
    return target


def checked_command(args, *, data=None, timeout=15, label="COMMAND_FAILED"):
    # No raw service stdout or stderr is printed. Caller may parse only the
    # explicitly scoped output needed for a check.
    try:
        result=subprocess.run(args,input=data,stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
                              timeout=timeout,check=False)
    except (OSError,subprocess.TimeoutExpired):
        raise guard.GuardBlocked(label) from None
    guard.require(result.returncode==0,label)
    return result.stdout.decode("utf-8",errors="strict").strip()


def verify_latest_pair(root:Path, *, now:float|None=None):
    """Only known scheduled archive paths. No raw manifest or file contents output."""
    now=time.time() if now is None else now
    scheduled=root/"backups"/"scheduled"
    manifest=scheduled/"manifest.jsonl"
    guard.require(scheduled.resolve()==scheduled and manifest.is_file()
                  and not manifest.is_symlink() and manifest.stat().st_size<4*1024**2,
                  "BACKUP_MANIFEST_UNVERIFIED")
    rows=[]
    for line in manifest.read_text().splitlines():
        row=json.loads(line)
        guard.require(isinstance(row,dict) and isinstance(row.get("createdAt"),str)
                      and re.fullmatch(r"\d{8}T\d{6}Z",row["createdAt"]) is not None,
                      "BACKUP_MANIFEST_UNVERIFIED")
        rows.append(row)
    guard.require(0<len(rows)<=1000,"BACKUP_MANIFEST_UNVERIFIED")
    latest=max(rows,key=lambda row:row["createdAt"])
    age=now-dt.datetime.strptime(latest["createdAt"],"%Y%m%dT%H%M%SZ").replace(tzinfo=dt.timezone.utc).timestamp()
    guard.require(0<=age<=guard.MAX_BACKUP_AGE_SECONDS,"BACKUP_STALE")
    files=[]
    for kind,pattern in (("postgres",r"/backups/postgres/domly_\d{8}T\d{6}Z\.sql\.gz"),
                         ("minio",r"/backups/minio/domly_minio_\d{8}T\d{6}Z\.tar\.gz")):
        item=latest.get(kind,{})
        guard.require(isinstance(item,dict) and (kind!="minio" or item.get("enabled") is True)
                      and isinstance(item.get("path"),str) and re.fullmatch(pattern,item["path"]) is not None
                      and isinstance(item.get("sha256"),str) and guard.DIGEST.fullmatch(item["sha256"]) is not None
                      and type(item.get("bytes")) is int and item["bytes"]>0,"BACKUP_PAIR_INCOMPLETE")
        path=scheduled/item["path"].removeprefix("/backups/")
        guard.require(path.resolve()==path and path.is_file() and not path.is_symlink(),"BACKUP_PAIR_INCOMPLETE")
        state=path.stat()
        guard.require(state.st_size==item["bytes"],"BACKUP_SIZE_MISMATCH")
        files.append((path,item["sha256"],state))
    guard.require(sum(s.st_size for _,_,s in files)<=MAX_HASH_BYTES,"BACKUP_HASH_BUDGET")
    deadline=time.monotonic()+MAX_HASH_SECONDS
    for path,expected,before in files:
        digest=hashlib.sha256()
        with path.open("rb") as file:
            for block in iter(lambda:file.read(1024*1024),b""):
                guard.require(time.monotonic()<deadline,"BACKUP_HASH_BUDGET")
                digest.update(block)
        after=path.stat()
        guard.require((before.st_ino,before.st_size,before.st_mtime_ns)==
                      (after.st_ino,after.st_size,after.st_mtime_ns),"BACKUP_CHANGED")
        guard.require(digest.hexdigest()==expected,"BACKUP_SHA_MISMATCH")
    # Never imply restore was tested; exact prior app rollback is separate.
    return guard.BackupProof(time.time(),int(age),True,True,True,False)


class ProductionPreflight:
    """Concrete read-only checks for a later reviewed deployment driver.

    The candidate source and expected source manifest are provided by trusted
    workflow checkout. No mutation or subprocess is performed on import.
    """
    def __init__(self, root:Path, prior:str, candidate:str, token:str, run_id:int,
                 previous_manifest:dict[str,str], candidate_manifest:dict[str,str]):
        guard.require(root.is_absolute() and root.resolve()==root and root!=Path("/"),"BAD_RELEASE_ROOT")
        guard.require(guard.exact_sha(prior) and guard.exact_sha(candidate) and prior!=candidate,"BAD_RELEASE_SHA")
        self.root=root;self.prior=prior;self.candidate=candidate
        self.token=token;self.run_id=run_id
        self.previous_manifest=previous_manifest;self.candidate_manifest=candidate_manifest
        self.previous=guard.exact_release(root,prior);self.next=guard.exact_release(root,candidate)
    def api(self,path):
        # Token supplied only from reviewed GitHub workflow over SSH stdin, never
        # logged or written to disk. Fixed GitHub API origin only.
        try:
            request=Request("https://api.github.com/repos/"+REPOSITORY+path,
                            headers={"Authorization":"Bearer "+self.token,
                                     "Accept":"application/vnd.github+json",
                                     "User-Agent":"DomLY-guarded-release"})
            with urlopen(request,timeout=8) as response:return json.load(response)
        except Exception:raise guard.GuardBlocked("GITHUB_HEAD_UNVERIFIED") from None
    def live_main(self):
        return self.api("/git/ref/heads/main")["object"]["sha"]
    def other_operation(self):
        for status in ("in_progress","queued"):
            runs=self.api("/actions/runs?per_page=100&status="+status)
            guard.require(runs.get("total_count",101)<=100,"CONCURRENT_DEPLOYMENT_UNKNOWN")
            for run in runs.get("workflow_runs",[]):
                if run.get("id")==self.run_id:continue
                # Only known read-only CI jobs permitted. All other active jobs
                # are potential server operations. No cancellation.
                if run.get("name") not in {"CI","Guarded startup release fixture (isolated only)"}:
                    return True
        return False
    def compose_id(self,service):
        out=checked_command(["docker","ps","-q","--filter","label=com.docker.compose.project="+PROJECT,
                             "--filter","label=com.docker.compose.service="+service],label="CONTAINER_UNAVAILABLE")
        values=[]
        for cid in out.split():
            guard.require(re.fullmatch(r"[0-9a-f]{12,64}",cid) is not None,"CONTAINER_UNAVAILABLE")
            marker=checked_command(["docker","inspect","--format",'{{index .Config.Labels "com.docker.compose.oneoff"}}',cid])
            if marker.lower()=="false":values.append(cid)
        guard.require(len(values)==1,"CONTAINER_UNAVAILABLE")
        return values[0]
    def release_of(self,service):
        cid=self.compose_id(service)
        value=checked_command(["docker","exec",cid,"node","-e",'process.stdout.write(process.env.APP_RELEASE||"")'])
        guard.require(guard.exact_sha(value),"RUNTIME_RELEASE_UNVERIFIED")
        return value
    def current_pointer(self):
        p=self.root/"current"
        guard.require(p.is_symlink() and p.resolve().parent==self.root/"releases","STALE_RUNTIME")
        return p.resolve().name
    def ready(self,url):
        try:
            with urlopen(url,timeout=4) as response:return response.status==200
        except Exception:return False
    def runtime(self):
        pg=self.compose_id("postgres");mi=self.compose_id("minio");worker=self.compose_id("worker")
        pg_good=checked_command(["docker","inspect","--format","{{.State.Health.Status}}",pg])=="healthy"
        worker_good=checked_command(["docker","inspect","--format","{{.State.Running}}",worker])=="true"
        import ipaddress
        minio_good=False
        for raw in checked_command(["docker","inspect","--format","{{range .NetworkSettings.Networks}}{{println .IPAddress}}{{end}}",mi]).split():
            addr=ipaddress.ip_address(raw)
            if addr.version==4 and addr.is_private and not addr.is_loopback:
                minio_good|=self.ready("http://"+str(addr)+":9000/minio/health/ready")
        return guard.Runtime(self.current_pointer(),(self.root/"REVISION").read_text().strip(),
             self.release_of("api"),self.release_of("worker"),self.ready("http://127.0.0.1:8080/ready"),
             pg_good,minio_good,worker_good,os.statvfs(self.root).f_bavail*os.statvfs(self.root).f_frsize,
             self.other_operation())
    def samples(self):
        query="""BEGIN READ ONLY;
SET LOCAL statement_timeout='5s';
SELECT count(*) FILTER(WHERE action ~ '^(POST|PUT|PATCH|DELETE) '),
count(*) FILTER(WHERE result='started' AND finished_at IS NULL)
FROM tech_events WHERE started_at >= now()-interval '5 minutes';
SELECT count(*) FILTER(WHERE state='active'), count(*) FILTER(WHERE state LIKE 'idle in transaction%')
FROM pg_stat_activity WHERE backend_type='client backend' AND pid<>pg_backend_pid();
COMMIT;"""
        results=[]
        for i in range(3):
            rows=checked_command(["docker","exec","-i",self.compose_id("postgres"),"sh","-c",
                 'exec psql -X -q -v ON_ERROR_STOP=1 -At -F "|" -U "${POSTGRES_USER:-domly}" -d "${POSTGRES_DB:-domly}"'],
                 data=query.encode(),timeout=10,label="READ_ONLY_ACTIVITY_UNVERIFIED").splitlines()
            guard.require(len(rows)==2 and all(re.fullmatch(r"\d+\|\d+",r) for r in rows),"READ_ONLY_ACTIVITY_UNVERIFIED")
            results.append(guard.RequestSample(time.time(),*(int(x) for row in rows for x in row.split("|"))))
            if i<2:time.sleep(5)
        return results
    def source_and_route(self):
        guard.verify_source(self.previous,self.previous_manifest)
        guard.verify_source(self.next,self.candidate_manifest)
        guard.require(guard.same_business_sql(self.previous,self.next),"SQL_CHANGED")
        # Only binary comparison; no config printed or copied.
        env=self.previous/"backend/.env";shared=self.root/"shared/backend.env"
        guard.require(env.is_file() and shared.is_file() and not env.is_symlink() and
                      not shared.is_symlink() and guard.file_digest(env)==guard.file_digest(shared),
                      "ENVIRONMENT_DRIFT")
        try:
            with urlopen("http://127.0.0.1:2019/config/",timeout=5) as response:original=json.load(response)
        except Exception:raise guard.GuardBlocked("CADDY_ROUTE_UNVERIFIED") from None
        routed=route_domly_only(original)
        return canonical_digest(original),canonical_digest(routed)
    def read_only_preflight(self):
        guard.validate_runtime(self.runtime(),self.prior,self.candidate,self.candidate,self.live_main())
        guard.validate_samples(self.samples(),time.time())
        self.source_and_route()
        backup=verify_latest_pair(self.root)
        guard.validate_samples(self.samples(),time.time())
        guard.validate_runtime(self.runtime(),self.prior,self.candidate,self.candidate,self.live_main())
        return backup


def main():
    # Even a malicious/accidental invocation of the proposal cannot access VPS,
    # secrets, production data or run a live action. Integration requires a new,
    # independently reviewed driver commit with actual HTTP3/drain coverage.
    raise SystemExit("PRODUCTION_ADAPTER_REVIEW_REQUIRED; no deploy, rollback or SSH action performed.")


if __name__=="__main__":main()
