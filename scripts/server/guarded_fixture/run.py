"""Real Docker/Compose/PostgreSQL/Caddy integration, isolated hosted fixture only.

No production connection parameters, tokens, customer data, or SSH. Refuse
non-hosted environments and require an empty synthetic runner temp directory.
"""
from __future__ import annotations
import copy, hashlib, json, os, re, shutil, subprocess, sys, tempfile, time, uuid
from dataclasses import replace
from pathlib import Path
from urllib.request import Request, urlopen
from urllib.error import URLError

sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import guarded_startup_release as g

OLD='a'*40;NEW='b'*40;WRONG='c'*40
PROJECT='domly-backend'
REPO=Path(__file__).resolve().parents[3]
FIXTURE=Path(__file__).resolve().parent
ADMIN='http://127.0.0.1:20190'
PUBLIC='http://127.0.0.1:18090'
API='http://127.0.0.1:18080'
STANDBY='http://127.0.0.1:18081'
UNRELATED='http://127.0.0.1:18091'
STANDBY_NAME='domly-guarded-fixture-standby'
CADDY_NAME='domly-guarded-fixture-caddy'


def require_fixture():
    assert os.environ.get('GITHUB_ACTIONS')=='true'
    assert os.environ.get('RUNNER_ENVIRONMENT')=='github-hosted'
    assert os.environ.get('DOMLY_GUARDED_FIXTURE')=='1'
    assert os.environ.get('RUNNER_TEMP')
    # Explicitly reject any caller-supplied Docker remote host/context.
    assert not os.environ.get('DOCKER_HOST') and not os.environ.get('DOCKER_CONTEXT')
    return Path(tempfile.mkdtemp(prefix='domly-guarded-fixture-',dir=os.environ['RUNNER_TEMP'])).resolve()


def run(args, *, data=None, timeout=120, label=None):
    r=subprocess.run(args,input=data,stdout=subprocess.PIPE,stderr=subprocess.PIPE,timeout=timeout,check=False)
    if r.returncode:
        # Commands are fixed synthetic fixture commands. Only a fixed label/error
        # code is emitted; no stdout/stderr, config or SQL text.
        raise RuntimeError(f'FIXTURE_COMMAND_FAILED:{label or args[0]}:{r.returncode}')
    return r.stdout.decode().strip()


def wait_for(check, label, seconds=45):
    end=time.monotonic()+seconds
    while time.monotonic()<end:
        try:
            if check():return True
        except (URLError, RuntimeError, ValueError, OSError):pass
        time.sleep(.25)
    raise RuntimeError(f'FIXTURE_TIMEOUT:{label}')


def get(url):
    with urlopen(url,timeout=3) as response:
        return response.read().decode()


def caddy_config():
    return json.loads(get(ADMIN+'/config/'))


def digest(config):
    return hashlib.sha256(json.dumps(config,sort_keys=True,separators=(',',':')).encode()).hexdigest()


def reroute(config):
    result=copy.deepcopy(config);matches=0
    def walk(value):
        nonlocal matches
        if isinstance(value,dict):
            if value.get('handler')=='reverse_proxy':
                for u in value.get('upstreams',[]):
                    if u.get('dial')=='127.0.0.1:18080':
                        u['dial']='127.0.0.1:18081';matches+=1
            for child in value.values():walk(child)
        elif isinstance(value,list):
            for child in value:walk(child)
    walk(result)
    assert matches==2
    return result


def load_if(expected, target):
    # Compare before mutation and verify after. Not an atomic Caddy CAS.
    g.require(digest(caddy_config())==expected,'FOREIGN_ROUTE_CHANGE')
    request=Request(ADMIN+'/load',data=json.dumps(target).encode(),method='POST',
                    headers={'Content-Type':'application/json'})
    with urlopen(request,timeout=5) as response:
        assert response.status==200
    wait_for(lambda:digest(caddy_config())==digest(target),'caddy_config')


def digest_file(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


class FixtureDriver:
    def __init__(self,root):
        self.root=root
        assert root.name.startswith('domly-guarded-fixture-')
        self.old=root/'releases'/OLD;self.new=root/'releases'/NEW
        self.manifest={};self.inject_failure=False;self.started=False
        self.fail_after_prepare=False
        self.setup()
    def compose(self,release,*args):
        return run(['docker','compose','-p',PROJECT,'--project-directory',str(release),
                   '-f',str(release/'docker-compose.yml'),*args],label='compose_'+args[0])
    def cid(self,service):
        values=run(['docker','ps','-q','--filter','label=com.docker.compose.project='+PROJECT,
                    '--filter','label=com.docker.compose.service='+service],label='fixture_container_list').split()
        primary=[]
        for value in values:
            assert re.fullmatch('[0-9a-f]{12,64}',value)
            marker=run(['docker','inspect','--format','{{index .Config.Labels "com.docker.compose.oneoff"}}',value],label='fixture_container_scope')
            if marker.lower()=='false':primary.append(value)
        assert len(primary)==1
        return primary[0]
    def pg(self,sql):
        return run(['docker','exec','-i',self.cid('postgres'),'psql','-X','-q','-v','ON_ERROR_STOP=1',
                    '-At','-F','|','-U','fixture','-d','domly_test'],data=sql.encode(),label='fixture_pg')
    def source_manifest(self,release):
        return {rel:digest_file(release/rel) for rel in g.REQUIRED_SOURCE}
    def build_image(self,sha,tag):
        run(['docker','build','--build-arg','RELEASE_SHA='+sha,'-f',str(FIXTURE/'Dockerfile'),
             '-t',tag,str(REPO)],timeout=180,label='fixture_build')
    def write_release(self,path,sha):
        path.mkdir(parents=True)
        for rel in g.REQUIRED_SOURCE:
            f=path/rel;f.parent.mkdir(parents=True,exist_ok=True)
            if rel=='docker-compose.yml':continue
            shutil.copyfile(REPO/rel,f)
        for rel in g.UNCHANGED_SQL:
            f=path/rel;f.parent.mkdir(parents=True,exist_ok=True);shutil.copyfile(REPO/rel,f)
        for rel in g.WEB_ASSETS:
            f=path/rel;f.parent.mkdir(parents=True,exist_ok=True);f.write_text('synthetic web fixture')
        # JSON is valid Compose YAML. No live env, volume, network, domain, or credentials.
        service_env={'DATABASE_URL':'postgresql://fixture:fixture@postgres:5432/domly_test',
                     'DOMLY_MIGRATION_RUN_ID':str(uuid.uuid4())}
        image='domly-guarded-fixture:'+sha[:12]
        compose={'services':{
            'postgres':{'image':'postgres:16-alpine','environment':{'POSTGRES_USER':'fixture','POSTGRES_PASSWORD':'fixture','POSTGRES_DB':'domly_test'},
                        'volumes':['fixture_pgdata:/var/lib/postgresql/data'],
                        'healthcheck':{'test':['CMD','pg_isready','-U','fixture','-d','domly_test'],'interval':'1s','timeout':'3s','retries':30}},
            'api':{'image':image,'environment':service_env,'ports':['127.0.0.1:18080:8080']},
            'worker':{'image':image,'environment':service_env,'command':['worker']}},
            'volumes':{'fixture_pgdata':{}}}
        (path/'docker-compose.yml').write_text(json.dumps(compose))
    def setup(self):
        self.write_release(self.old,OLD);self.write_release(self.new,NEW)
        self.manifest=self.source_manifest(self.old)
        self.candidate_manifest=self.source_manifest(self.new)
        for name in ('shared','backups'):
            (self.root/name).mkdir();(self.root/name/'untouched.txt').write_text(name)
        (self.root/'approved-main').write_text(NEW)
        (self.root/'REVISION').write_text(OLD)
        (self.root/'current').symlink_to(self.old)
        self.build_image(OLD,'domly-guarded-fixture:'+OLD[:12])
        self.build_image(NEW,'domly-guarded-fixture:'+NEW[:12])
        self.compose(self.old,'up','-d','postgres')
        wait_for(lambda:run(['docker','inspect','--format','{{.State.Health.Status}}',self.cid('postgres')],label='pg_health')=='healthy','pg_ready')
        self.compose(self.old,'up','-d','--no-deps','--no-build','--pull','never','api','worker')
        wait_for(lambda:self.release_of('api')==OLD and self.release_of('worker')==OLD and get(API+'/version')==OLD and self.worker_ready(),'prior_ready')
        caddyfile=self.root/'Caddyfile'
        # Explicit synthetic TLS certificate, never a production key. Avoid
        # relying on Caddy internal-CA bootstrap for this isolated QUIC probe.
        run(['openssl','req','-x509','-newkey','rsa:2048','-nodes','-days','1',
             '-subj','/CN=localhost','-addext','subjectAltName=DNS:localhost,IP:127.0.0.1',
             '-keyout',str(self.root/'fixture.key'),'-out',str(self.root/'fixture.crt')],label='fixture_tls_key')
        caddyfile.write_text('''{\n admin 127.0.0.1:20190\n auto_https off\n servers {\n protocols h1 h2 h3\n }\n}\nhttp://127.0.0.1:18090 {\n reverse_proxy 127.0.0.1:18080\n}\nhttp://127.0.0.1:18091 {\n respond "unrelated"\n}\nhttps://localhost:18443 {\n tls /fixture.crt /fixture.key\n reverse_proxy 127.0.0.1:18080\n}\n''')
        run(['docker','run','-d','--network','host','--name',CADDY_NAME,
             '-v',str(caddyfile)+':/etc/caddy/Caddyfile:ro','-v',str(self.root/'fixture.crt')+':/fixture.crt:ro','-v',str(self.root/'fixture.key')+':/fixture.key:ro','caddy:2.8.4-alpine'],timeout=120,label='caddy_start')
        wait_for(lambda:get(PUBLIC+'/version')==OLD and get(UNRELATED)=='unrelated','prior_public')
        self.original_route=caddy_config();self.routed=reroute(self.original_route)
        image_ids={s:run(['docker','inspect','--format','{{.Image}}',self.cid(s)],label='prior_image') for s in g.SERVICES}
        tags={s:f'domly-rollback-{s}:{OLD}-{NEW[:12]}' for s in g.SERVICES}
        for service in g.SERVICES:
            run(['docker','image','tag',image_ids[service],tags[service]],label='pin_previous_image')
        self.plan=g.RollbackPlan(OLD,NEW,image_ids,tags,digest(self.original_route),digest(self.routed),
                                 True,True,True,True,True)
        self.override=self.old/'.guarded-rollback-compose.json';self.override.write_text(g.rollback_override(self.plan))
        # Synthetic small checksum fixtures only; no real backup or restore.
        self.pair={}
        for name in ('postgres','minio'):
            f=self.root/'backups'/f'{name}.fixture';f.write_bytes(b'fixture archive '+name.encode())
            self.pair[name]=(f,digest_file(f))
        self.pair_created=time.time()
        assert self.verify_pins(self.plan)
        assert int(self.pg('SELECT count(*) FROM synthetic_apply_count;'))==1

    def release_of(self,service):
        return run(['docker','exec',self.cid(service),'python3','-c','import os;print(os.environ["APP_RELEASE"])'],label='release_label')
    def worker_ready(self):
        return run(['docker','exec',self.cid('worker'),'sh','-c','test -f /tmp/fixture-ready && printf ready'],label='worker_ready')=='ready'
    def live_main(self):return (self.root/'approved-main').read_text()
    def current_pointer(self):return (self.root/'current').resolve().name
    def runtime_releases(self):return (self.release_of('api'),self.release_of('worker'))
    def route_digest(self):return digest(caddy_config())
    def runtime(self):
        a,w=self.runtime_releases()
        return g.Runtime(self.current_pointer(),(self.root/'REVISION').read_text(),a,w,
                         get(API+'/ready')=='ready',
                         run(['docker','inspect','--format','{{.State.Health.Status}}',self.cid('postgres')],label='pg_health')=='healthy',
                         True, # synthetic dependency stub: no MinIO storage behavior claimed
                         self.worker_ready(),25*1024**3,(self.root/'other-operation').exists())
    def samples(self):
        sql="""BEGIN READ ONLY;
SET LOCAL statement_timeout='3s';
SELECT count(*) FILTER(WHERE action ~ '^(POST|PUT|PATCH|DELETE) '),count(*) FILTER(WHERE result='started' AND finished_at IS NULL) FROM tech_events WHERE started_at >= now()-interval '5 minutes';
SELECT count(*) FILTER(WHERE state='active'),count(*) FILTER(WHERE state LIKE 'idle in transaction%') FROM pg_stat_activity WHERE backend_type='client backend' AND pid<>pg_backend_pid();
COMMIT;"""
        samples=[]
        for i in range(3):
            # Fixture only: use shorter sampling interval. Production remains
            # five seconds apart as in approved observer.
            values=[int(x) for line in self.pg(sql).splitlines() for x in line.split('|')]
            assert len(values)==4
            samples.append(g.RequestSample(time.time(),*values))
            if i<2:time.sleep(.1)
        return samples
    def backup_proof(self):
        complete=all(p.is_file() for p,_ in self.pair.values())
        matched=complete and all(digest_file(p)==sha for p,sha in self.pair.values())
        return g.BackupProof(time.time(),int(time.time()-self.pair_created),complete,complete,matched,False)
    def rollback_plan(self):
        g.verify_source(self.old,self.manifest)
        return replace(self.plan,routing_snapshot_verified=self.route_digest()==self.plan.config_digest)
    def verify_pins(self,plan):
        return all(run(['docker','image','inspect','--format','{{.Id}}',plan.image_tags[s]],label='verify_pin')==plan.image_ids[s] for s in g.SERVICES)
    verify_rollback_pins=verify_pins
    def prepare_candidate(self):
        g.verify_source(self.new,self.candidate_manifest)
        g.require(g.same_business_sql(self.old,self.new),'SQL_CHANGED')
        if self.fail_after_prepare:self.pg("INSERT INTO tech_events(action,result) VALUES ('POST fixture','success');")
    def mutate_candidate(self):
        self.started=True
        run(['docker','compose','-p',PROJECT,'--project-directory',str(self.new),'-f',str(self.new/'docker-compose.yml'),
             'run','-d','--rm','--no-deps','--name',STANDBY_NAME,'-p','127.0.0.1:18081:8080','api'],label='standby_start')
        wait_for(lambda:get(STANDBY+'/version')==NEW,'standby_ready')
        load_if(self.plan.config_digest,self.routed)
        self.compose(self.new,'up','-d','--no-build','--no-deps','--pull','never','api','worker')
        wait_for(lambda:self.runtime_releases()==(NEW,NEW) and get(API+'/version')==NEW and self.worker_ready(),'candidate_primary_ready')
        self.switch_pointer_and_revision(OLD,NEW)
    def candidate_has_started(self):return self.started
    def verify_candidate(self):
        if self.inject_failure:return False
        assert self.runtime_releases()==(NEW,NEW) and get(API+'/version')==NEW
        assert get(PUBLIC+'/version')==NEW and get(UNRELATED)=='unrelated'
        load_if(self.plan.routed_config_digest,self.original_route)
        assert get(PUBLIC+'/version')==NEW and get(UNRELATED)=='unrelated'
        self.retire_owned_standby_after_drain()
        return True
    def exact_rollback(self,plan):
        assert g.exact_rollback(self,self.root,plan,self.manifest,self.override)=='EXACT_ROLLBACK_VERIFIED'
    def restore_images(self,argv):
        run(argv,label='exact_prior_compose')
        wait_for(lambda:self.runtime_releases()==(OLD,OLD) and get(API+'/version')==OLD and self.worker_ready(),'prior_rollback_ready')
    def previous_runtime_ready(self,plan):
        return self.runtime_releases()==(OLD,OLD) and get(API+'/version')==OLD and self.worker_ready() and all(run(['docker','inspect','--format','{{.Image}}',self.cid(s)],label='runtime_pin')==plan.image_ids[s] for s in g.SERVICES)
    def switch_pointer_and_revision(self,expected,previous):
        assert self.current_pointer()==expected and (self.root/'REVISION').read_text()==expected
        link=self.root/'current.fixture-next';link.symlink_to(self.root/'releases'/previous)
        os.replace(link,self.root/'current')
        revision=self.root/'REVISION.fixture-next';revision.write_text(previous);os.replace(revision,self.root/'REVISION')
    def restore_route_if(self,expected_digest,original_digest):
        assert original_digest==digest(self.original_route)
        load_if(expected_digest,self.original_route)
    def verify_public_previous(self,plan):
        return self.current_pointer()==OLD and (self.root/'REVISION').read_text()==OLD and self.previous_runtime_ready(plan) and get(PUBLIC+'/version')==OLD and get(UNRELATED)=='unrelated' and self.route_digest()==plan.config_digest
    verify_previous=verify_public_previous
    def retire_owned_standby_after_drain(self):
        # Synthetic HTTP/1 fixture ONLY; production HTTP/3 drain is unproved.
        time.sleep(.5)
        run(['docker','stop','-t','5',STANDBY_NAME],label='owned_standby_stop')
    def execute(self):
        self.started=False
        return g.guarded_run(self,self.root/'shared'/'guard.lock',expected_previous=OLD,candidate=NEW,approved_head=NEW)


def expect_block(driver,code):
    try:driver.execute()
    except g.GuardBlocked as e:assert str(e)==code,(str(e),code)
    else:raise AssertionError('unsafe fixture deployment allowed')
    assert driver.current_pointer()==OLD and driver.runtime_releases()==(OLD,OLD)
    assert get(PUBLIC+'/version')==OLD and get(UNRELATED)=='unrelated'



def probe_http3(driver):
    """Test persistent HTTP/3 across actual Caddy reload and standby retirement.
    All TLS verification bypass is strictly fixture loopback/internal cert.
    A closed/stale old connection is recorded as a blocker, not masked.
    """
    import asyncio,ssl
    from aioquic.asyncio.client import connect
    from aioquic.asyncio.protocol import QuicConnectionProtocol
    from aioquic.h3.connection import H3Connection,H3_ALPN
    from aioquic.h3.events import HeadersReceived,DataReceived
    from aioquic.quic.configuration import QuicConfiguration
    class Client(QuicConnectionProtocol):
        def __init__(self,*args,**kwargs):
            super().__init__(*args,**kwargs);self.h3=H3Connection(self._quic);self.pending={}
        async def version(self):
            stream=self._quic.get_next_available_stream_id()
            future=asyncio.get_running_loop().create_future()
            self.pending[stream]=[future,b'',b'']
            self.h3.send_headers(stream,[(b':method',b'GET'),(b':scheme',b'https'),
                (b':authority',b'localhost:18443'),(b':path',b'/version')],end_stream=True)
            self.transmit()
            return await asyncio.wait_for(future,5)
        def quic_event_received(self,event):
            for e in self.h3.handle_event(event):
                if getattr(e,'stream_id',None) not in self.pending:continue
                row=self.pending[e.stream_id]
                if isinstance(e,HeadersReceived):row[1]=dict(e.headers).get(b':status',b'')
                if isinstance(e,DataReceived):row[2]+=e.data
                if getattr(e,'stream_ended',False) and not row[0].done():row[0].set_result((row[1],row[2]))
    def quic_config():
        c=QuicConfiguration(is_client=True,alpn_protocols=H3_ALPN,server_name='localhost')
        c.verify_mode=ssl.CERT_NONE
        return c
    async def exercise():
        # Verify the fixture's TCP TLS endpoint first; HTTP3 handshake failure
        # remains a distinct observed blocker rather than implying Caddy readiness.
        with urlopen('https://localhost:18443/version',context=ssl._create_unverified_context(),timeout=5) as response:
            assert response.read().decode()==NEW
        # Establish a fresh HTTP/3 connection before introducing standby.
        async with connect('127.0.0.1',18443,configuration=quic_config(),create_protocol=Client) as c:
            assert await c.version()==(b'200',NEW.encode())
        run(['docker','compose','-p',PROJECT,'--project-directory',str(driver.new),'-f',str(driver.new/'docker-compose.yml'),
             'run','-d','--rm','--no-deps','--name',STANDBY_NAME,'-p','127.0.0.1:18081:8080','api'],label='quic_standby_start')
        wait_for(lambda:get(STANDBY+'/version')==NEW,'quic_standby_ready')
        load_if(driver.plan.config_digest,driver.routed)
        outcome='HTTP3_PERSISTENT_UNVERIFIED'
        # This connection is established during standby route. Preserve it through reload.
        async with connect('127.0.0.1',18443,configuration=quic_config(),create_protocol=Client) as c:
            assert await c.version()==(b'200',NEW.encode())
            load_if(driver.plan.routed_config_digest,driver.original_route)
            driver.retire_owned_standby_after_drain()
            try:
                result=await c.version()
                outcome='HTTP3_PERSISTENT_OK' if result==(b'200',NEW.encode()) else 'HTTP3_PERSISTENT_STALE_OR_ERROR'
            except (asyncio.TimeoutError,ConnectionError,ValueError):
                outcome='HTTP3_PERSISTENT_CLOSED_OR_TIMEOUT'
        async with connect('127.0.0.1',18443,configuration=quic_config(),create_protocol=Client) as fresh:
            assert await fresh.version()==(b'200',NEW.encode())
        print('FIXTURE_QUIC: '+outcome+'; fresh HTTP3 connection succeeds after restoring primary route',flush=True)
        # Regardless of one synthetic result, production protocol behaviour not inferred.
    asyncio.run(exercise())

def main():
    root=require_fixture();driver=FixtureDriver(root)
    print('FIXTURE: real prior API/worker, Postgres16, Caddy and source/image pins verified',flush=True)
    driver.pg("INSERT INTO tech_events(action,result) VALUES ('POST fixture','success');")
    expect_block(driver,'ACTIVE_REQUESTS');driver.pg('TRUNCATE tech_events;')
    (root/'approved-main').write_text(WRONG);expect_block(driver,'STALE_HEAD');(root/'approved-main').write_text(NEW)
    (root/'other-operation').touch();expect_block(driver,'CONCURRENT_DEPLOYMENT');(root/'other-operation').unlink()
    bad=driver.pair['minio'][0];good=bad.read_bytes();bad.write_bytes(b'bad fixture')
    expect_block(driver,'BACKUP_UNVERIFIED');bad.write_bytes(good)
    driver.fail_after_prepare=True;expect_block(driver,'ACTIVE_REQUESTS');driver.fail_after_prepare=False;driver.pg('TRUNCATE tech_events;')
    # Synthetic foreign route changes the unrelated route body, then restore exactly.
    foreign=copy.deepcopy(driver.original_route)
    def alter(v):
        if isinstance(v,dict):
            if v.get('handler')=='static_response' and v.get('body')=='unrelated':v['body']='foreign'
            for x in v.values():alter(x)
        elif isinstance(v,list):
            for x in v:alter(x)
    alter(foreign);assert digest(foreign)!=digest(driver.original_route)
    load_if(driver.plan.config_digest,foreign)
    try:
        driver.execute()
    except g.GuardBlocked as e:assert str(e)=='ROLLBACK_UNVERIFIED'
    else:raise AssertionError('foreign route accepted')
    assert driver.current_pointer()==OLD and driver.runtime_releases()==(OLD,OLD)
    load_if(digest(foreign),driver.original_route)
    print('FIXTURE: active, stale head, concurrent, bad backup, second boundary and foreign route blocked before start',flush=True)
    before=int(driver.pg('SELECT count(*) FROM synthetic_apply_count;'))
    driver.inject_failure=True;assert driver.execute()=='ROLLED_BACK_VERIFIED'
    assert driver.verify_public_previous(driver.plan)
    after=int(driver.pg('SELECT count(*) FROM synthetic_apply_count;'))
    assert after-before==2 # one candidate apply plus one old rollback apply
    assert (root/'shared'/'untouched.txt').read_text()=='shared'
    assert (root/'backups'/'untouched.txt').read_text()=='backups'
    print('FIXTURE: injected candidate failure restored exact prior image IDs, current/revision and Caddy route; no root deletion',flush=True)
    driver.inject_failure=False
    # A new synthetic deploy UUID, exactly one full schema apply across standby/API/worker.
    compose=json.loads((driver.new/'docker-compose.yml').read_text())
    new_uuid=str(uuid.uuid4())
    for s in g.SERVICES:compose['services'][s]['environment']['DOMLY_MIGRATION_RUN_ID']=new_uuid
    (driver.new/'docker-compose.yml').write_text(json.dumps(compose));driver.candidate_manifest=driver.source_manifest(driver.new)
    before=int(driver.pg('SELECT count(*) FROM synthetic_apply_count;'))
    assert driver.execute()=='DEPLOYMENT_VERIFIED'
    assert get(PUBLIC+'/version')==NEW and get(UNRELATED)=='unrelated'
    assert int(driver.pg('SELECT count(*) FROM synthetic_apply_count;'))-before==1
    assert (root/'shared'/'untouched.txt').read_text()=='shared' and (root/'backups'/'untouched.txt').read_text()=='backups'
    print('FIXTURE: successful candidate exact runtime/public route, standard actual apply_release.sql runs once across three containers',flush=True)
    probe_http3(driver)
    print('FIXTURE_PASS; no production credentials, SSH, data or endpoint; hosted runner is disposable',flush=True)

if __name__=='__main__':main()
