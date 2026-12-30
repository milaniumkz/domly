"""Synthetic production-proposal negative controls; no live adapter invocation."""
import sys,time,tempfile,hashlib,json,datetime as dt
from pathlib import Path
import unittest
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
import guarded_production_adapter as p
import guarded_startup_release as g

def route(hosts,address):
    return {"match":[{"host":hosts}],"handle":[{"handler":"subroute","routes":[{"handle":[{"handler":"reverse_proxy","upstreams":[{"dial":address}]}]}]}]}
def config(protocols):
    server={"routes":[route(["domly.kz"],"127.0.0.1:8080"),route(["other.example"],"127.0.0.1:8080")]}
    if protocols is not None:server["protocols"]=protocols
    return {"apps":{"http":{"servers":{"srv0":server}}}}

class ProductionProposalTests(unittest.TestCase):
    def test_only_exact_domly_host_changed(self):
        initial=config(["h1","h2"]);target=p.route_domly_only(initial)
        self.assertEqual(initial["apps"]["http"]["servers"]["srv0"]["routes"][1],target["apps"]["http"]["servers"]["srv0"]["routes"][1])
        self.assertIn("18081",json.dumps(target));self.assertNotIn("18081",json.dumps(initial))
    def test_http3_default_and_explicit_fail_closed(self):
        for protocols in (None,["h1","h2","h3"]):
            with self.assertRaisesRegex(g.GuardBlocked,"HTTP3_DRAIN_UNVERIFIED"):p.route_domly_only(config(protocols))
    def test_ambiguous_hosts_rejected(self):
        c=config(["h1"]);c["apps"]["http"]["servers"]["srv0"]["routes"][0]["match"][0]["host"].append("unknown.example")
        with self.assertRaisesRegex(g.GuardBlocked,"AMBIGUOUS_DOMLY_ROUTE"):p.route_domly_only(c)
    def test_cli_always_refuses_unreviewed_promotion(self):
        with self.assertRaisesRegex(SystemExit,"PRODUCTION_ADAPTER_REVIEW_REQUIRED"):p.main()
    def test_newest_backup_pair_hash_and_missing_manifest(self):
        with tempfile.TemporaryDirectory() as tmp:
            root=Path(tmp).resolve();base=root/"backups/scheduled";base.mkdir(parents=True)
            stamp=dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
            row={"createdAt":stamp}
            for kind,name in (("postgres",f"domly_{stamp}.sql.gz"),("minio",f"domly_minio_{stamp}.tar.gz")):
                f=base/kind/name;f.parent.mkdir();f.write_bytes(b"synthetic")
                row[kind]={"path":"/backups/"+kind+"/"+name,"bytes":9,"sha256":hashlib.sha256(b"synthetic").hexdigest()}
            row["minio"]["enabled"]=True
            manifest=base/"manifest.jsonl";manifest.write_text(json.dumps(row)+"\n")
            self.assertTrue(p.verify_latest_pair(root).sha_match)
            (base/"minio"/f"domly_minio_{stamp}.tar.gz").write_bytes(b"corrupted")
            with self.assertRaisesRegex(g.GuardBlocked,"BACKUP_SHA_MISMATCH"):p.verify_latest_pair(root)
            (base/"minio"/f"domly_minio_{stamp}.tar.gz").write_bytes(b"synthetic")
            newer=dict(row,createdAt=(dt.datetime.now(dt.timezone.utc)+dt.timedelta(seconds=1)).strftime("%Y%m%dT%H%M%SZ"),minio={})
            manifest.write_text(json.dumps(row)+"\n"+json.dumps(newer)+"\n")
            with self.assertRaises(g.GuardBlocked):p.verify_latest_pair(root,now=time.time()+2)
    def test_workflow_main_push_interlock_is_hard_closed(self):
        text=(Path(__file__).resolve().parents[3]/".github/workflows/deploy.yml").read_text()
        deploy=text.split("\n  deploy:\n",1)[1]
        self.assertIn("if: ${{ false }}",deploy)
        interlock=text.split("\n  deployment-interlock:\n",1)[1].split("\n  deploy:\n",1)[0]
        self.assertIn("UNGUARDED_DEPLOY_DISABLED",interlock)
        self.assertIn("PRODUCTION_ADAPTER_REVIEW_REQUIRED",interlock)
        self.assertNotIn("secrets.",interlock);self.assertNotIn("ssh ",interlock)

if __name__=="__main__":unittest.main()
