"""Pure synthetic fixtures; no server, subprocess, external network or production data."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from dataclasses import replace
import hashlib
import tempfile
import time
import unittest
import guarded_startup_release as g

OLD='a'*40
NEW='b'*40
FOREIGN='c'*40
ORIGINAL='d'*64
ROUTED='e'*64

def plan():
    return g.RollbackPlan(OLD,NEW,{'api':'sha256:'+'1'*64,'worker':'sha256:'+'2'*64},
        {s:f'domly-rollback-{s}:{OLD}-{NEW[:12]}' for s in g.SERVICES},
        ORIGINAL,ROUTED,True,True,True,True,True)

class Driver:
    def __init__(self):
        self.events=[];self.r=g.Runtime(OLD,OLD,OLD,OLD,True,True,True,True,25*1024**3,False)
        self.b=g.BackupProof(time.time(),3600,True,True,True,False)
        self.p=plan();self.head=NEW;self.active=False;self.active_after_prepare=False
        self.started=False;self.pins=True;self.ready=True;self.rolled=False
    def live_main(self):return self.head
    def runtime(self):return self.r
    def samples(self):
        n=time.time()
        return [g.RequestSample(n-x,int(self.active),0,0,0) for x in (2,1,0)]
    def backup_proof(self):self.events.append('backup');return self.b
    def rollback_plan(self):return self.p
    def prepare_candidate(self):self.events.append('prepare');self.active=self.active_after_prepare
    def verify_rollback_pins(self,p):return self.pins
    def mutate_candidate(self):self.events.append('mutate');self.started=True
    def verify_candidate(self):return self.ready
    def candidate_has_started(self):return self.started
    def exact_rollback(self,p):self.events.append('rollback');self.rolled=True
    def verify_previous(self,p):return self.rolled

class GuardTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        self.root=Path(self.tmp.name).resolve();self.lock=self.root/'guard.lock'
        self.driver=Driver()
    def tearDown(self):self.tmp.cleanup()
    def execute(self):return g.guarded_run(self.driver,self.lock,
        expected_previous=OLD,candidate=NEW,approved_head=NEW)
    def blocked(self,code):
        with self.assertRaisesRegex(g.GuardBlocked,code):self.execute()
        self.assertNotIn('mutate',self.driver.events)
        self.assertNotIn('rollback',self.driver.events)
    def test_active_request_blocks_before_backup(self):
        self.driver.active=True;self.blocked('ACTIVE_REQUESTS')
        self.assertEqual(self.driver.events,[])
    def test_stale_head_blocks(self):
        self.driver.head=FOREIGN;self.blocked('STALE_HEAD')
    def test_stale_runtime_blocks(self):
        self.driver.r=replace(self.driver.r,worker_release=FOREIGN)
        self.blocked('STALE_RUNTIME')
    def test_failed_or_old_backup_blocks(self):
        self.driver.b=replace(self.driver.b,sha_match=False);self.blocked('BACKUP_UNVERIFIED')
        self.driver.b=replace(self.driver.b,sha_match=True,age_seconds=27*3600)
        self.blocked('BACKUP_UNVERIFIED')
    def test_bad_rollback_source_or_pin_blocks(self):
        self.driver.p=replace(self.driver.p,previous=FOREIGN);self.blocked('WRONG_ROLLBACK_RELEASE')
        self.driver.p=replace(plan(),image_pins_verified=False);self.blocked('ROLLBACK_UNVERIFIED')
        self.driver.p=plan();self.driver.pins=False;self.blocked('ROLLBACK_IMAGE_MISMATCH')
    def test_concurrent_deployment_blocks(self):
        self.driver.r=replace(self.driver.r,other_deployment=True)
        self.blocked('CONCURRENT_DEPLOYMENT')
        with g.DeploymentLock(self.lock):
            self.blocked('CONCURRENT_DEPLOYMENT')
    def test_second_boundary_active_blocks_before_mutation(self):
        self.driver.active_after_prepare=True;self.blocked('ACTIVE_REQUESTS')
        self.assertEqual(self.driver.events,['backup','prepare'])
    def test_stale_sample_blocks(self):
        self.driver.samples=lambda:[g.RequestSample(time.time()-x,0,0,0,0) for x in (35,34,33)]
        self.blocked('STALE_ACTIVITY')
    def test_success_and_failure_rollback(self):
        self.assertEqual(self.execute(),'DEPLOYMENT_VERIFIED')
        self.assertEqual(self.driver.events,['backup','prepare','backup','mutate'])
        self.driver=Driver();self.driver.ready=False
        self.assertEqual(self.execute(),'ROLLED_BACK_VERIFIED')
        self.assertEqual(self.driver.events[-2:],['mutate','rollback'])

class RecoveryDriver:
    def __init__(self):
        self.pointer=NEW;self.runtime=(NEW,NEW);self.route=ROUTED
        self.pins=True;self.healthy=False;self.public=True;self.events=[]
    def current_pointer(self):return self.pointer
    def runtime_releases(self):return self.runtime
    def route_digest(self):return self.route
    def verify_pins(self,p):return self.pins
    def restore_images(self,argv):
        self.events.append(('restore_images',argv));self.runtime=(OLD,OLD);self.healthy=True
    def previous_runtime_ready(self,p):return self.healthy and self.runtime==(OLD,OLD)
    def switch_pointer_and_revision(self,expected,previous):
        assert self.pointer==expected;self.pointer=previous;self.events.append(('pointer',previous))
    def restore_route_if(self,expected,original):
        assert self.route==expected;self.route=original;self.events.append(('route',original))
    def verify_public_previous(self,p):return self.public and self.pointer==OLD and self.route==ORIGINAL
    def retire_owned_standby_after_drain(self):self.events.append(('retire_owned_standby',))

class RecoveryTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory();self.root=Path(self.tmp.name).resolve()
        self.old=self.root/'releases'/OLD;self.old.mkdir(parents=True)
        self.manifest={}
        for rel in g.REQUIRED_SOURCE:
            path=self.old/rel;path.parent.mkdir(parents=True,exist_ok=True);path.write_text('fixture')
            self.manifest[rel]=hashlib.sha256(b'fixture').hexdigest()
        for rel in g.WEB_ASSETS:
            path=self.old/rel;path.parent.mkdir(parents=True,exist_ok=True);path.write_text('asset')
        self.override=self.old/'.guarded-rollback-compose.json'
        self.p=plan();self.override.write_text(g.rollback_override(self.p))
        self.driver=RecoveryDriver()
        # Placeholder paths whose preservation is essential.
        for name in ('shared','backups'):
            path=self.root/name;path.mkdir();(path/'fixture').write_text(name)
    def tearDown(self):self.tmp.cleanup()
    def execute(self):return g.exact_rollback(self.driver,self.root,self.p,self.manifest,self.override)
    def test_exact_rollback_uses_previous_pinned_images_only(self):
        self.assertEqual(self.execute(),'EXACT_ROLLBACK_VERIFIED')
        argv=self.driver.events[0][1]
        self.assertIn(str(self.old),argv)
        self.assertEqual(argv[-2:],['api','worker'])
        self.assertIn('--no-build',argv);self.assertIn('--no-deps',argv);self.assertIn('--pull',argv)
        self.assertNotIn('--delete',argv);self.assertNotIn('postgres',argv)
        self.assertEqual(self.driver.events[-1],('retire_owned_standby',))
        self.assertEqual((self.root/'shared/fixture').read_text(),'shared')
        self.assertEqual((self.root/'backups/fixture').read_text(),'backups')
    def test_wrong_release_and_foreign_route_fail_closed(self):
        self.driver.pointer=FOREIGN
        with self.assertRaisesRegex(g.GuardBlocked,'FOREIGN_CURRENT_RELEASE'):self.execute()
        self.driver.pointer=NEW;self.driver.route='f'*64
        with self.assertRaisesRegex(g.GuardBlocked,'FOREIGN_ROUTE_CHANGE'):self.execute()
        self.assertEqual(self.driver.events,[])
    def test_source_digest_override_and_pin_mismatch_fail_closed(self):
        self.driver.pins=False
        with self.assertRaisesRegex(g.GuardBlocked,'ROLLBACK_IMAGE_MISMATCH'):self.execute()
        self.driver.pins=True;self.override.write_text('{}')
        with self.assertRaisesRegex(g.GuardBlocked,'WRONG_ROLLBACK_OVERRIDE'):self.execute()
        self.override.write_text(g.rollback_override(self.p))
        (self.old/'backend/docker-entrypoint.sh').write_text('wrong')
        with self.assertRaisesRegex(g.GuardBlocked,'SOURCE_DIGEST_MISMATCH'):self.execute()
        self.assertEqual(self.driver.events,[])
    def test_public_failure_does_not_retire_standby(self):
        self.driver.public=False
        with self.assertRaisesRegex(g.GuardBlocked,'ROLLBACK_NOT_VERIFIED'):self.execute()
        self.assertNotIn(('retire_owned_standby',),self.driver.events)

if __name__=='__main__':unittest.main()
