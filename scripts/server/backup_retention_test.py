import gzip
import hashlib
import importlib.util
import json
import tempfile
import unittest
from pathlib import Path

spec = importlib.util.spec_from_file_location('retention', Path(__file__).with_name('backup_retention.py'))
r = importlib.util.module_from_spec(spec)
spec.loader.exec_module(r)

class RetentionTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        (self.root / 'backups').mkdir()
    def deploy(self, day, complete=True, compressed=False):
        folder = self.root / 'backups' / (f'202611{day:02}-100000-' + 'a'*40)
        folder.mkdir()
        (folder / 'backend.env').write_text('fixture=true')
        raw = b'fixture\n-- PostgreSQL database dump complete\n--\n\n' if complete else b'incomplete'
        (folder / ('postgres.sql.gz' if compressed else 'postgres.sql')).write_bytes(gzip.compress(raw) if compressed else raw)
        return folder
    def test_two_complete_copies_protected_and_incomplete_does_not_displace_them(self):
        old = self.deploy(1, compressed=True)
        a, b = self.deploy(2), self.deploy(3)
        partial = self.deploy(4, complete=False)
        targets, report = r.plan(self.root, minimum_age=0)
        self.assertEqual(set(targets), {old})
        self.assertNotIn(partial, targets)
        self.assertEqual(len(report['deploy_kept']), 2)
        self.assertNotIn(a, targets)
        self.assertNotIn(b, targets)
    def test_current_pg_dump_unrestrict_trailer_is_supported(self):
        folder=self.deploy(1)
        with (folder/'postgres.sql').open('ab') as stream:
            stream.write(b'\\unrestrict Abc123\n')
        self.assertTrue(r.complete_sql(folder/'postgres.sql'))

    def test_footer_followed_by_partial_data_is_not_a_complete_copy(self):
        folder = self.deploy(1)
        with (folder/'postgres.sql').open('ab') as stream:
            stream.write(b'partial data')
        self.assertFalse(r.complete_sql(folder/'postgres.sql'))

    def test_one_verified_copy_never_triggers_deletion(self):
        self.deploy(1)
        self.deploy(2, complete=False)
        self.assertEqual(r.plan(self.root, minimum_age=0)[0], [])
    def test_fresh_partial_and_unknown_folders_are_untouched(self):
        self.deploy(1)
        self.deploy(2)
        partial = self.deploy(3, complete=False)
        (self.root/'backups'/'documents').mkdir()
        self.assertEqual(r.plan(self.root)[0], [])
        self.assertTrue(partial.exists())
    def test_scheduled_files_are_pruned_as_complete_pairs_using_manifest_hashes(self):
        base = self.root/'backups'/'scheduled'
        entries=[]
        for day in range(1,5):
            stamp=f'202611{day:02}T100000Z'
            row={'createdAt':stamp}
            for kind,name in [('postgres',f'domly_{stamp}.sql.gz'),('minio',f'domly_minio_{stamp}.tar.gz')]:
                p=base/kind/name;p.parent.mkdir(parents=True,exist_ok=True)
                raw=gzip.compress(b'fixture');p.write_bytes(raw)
                row[kind]={'sha256':hashlib.sha256(raw).hexdigest(),'bytes':len(raw),'enabled':True}
            entries.append(row)
        (base/'manifest.jsonl').write_text('\n'.join(map(json.dumps,entries)))
        # Latest incomplete set cannot displace either of the last valid pairs.
        (base/'minio'/'domly_minio_20261104T100000Z.tar.gz').write_bytes(b'partial')
        targets,report=r.plan(self.root)
        self.assertEqual(report['scheduled_kept'],['20261103T100000Z','20261102T100000Z'])
        self.assertEqual({p.name for p in targets},{'domly_20261101T100000Z.sql.gz','domly_minio_20261101T100000Z.tar.gz'})
    def test_old_apks_only_removed_within_the_same_product(self):
        base=self.root/'downloads';base.mkdir()
        for name in ['DomLY-Admin-1.0.34-44.apk','DomLY-Admin-1.0.35-45.apk','DomLY-Pro-1.0.22-33.apk','unknown.apk']:
            (base/name).write_bytes(b'fixture')
        targets,_=r.plan(self.root,apk_roots=[base])
        self.assertEqual([p.name for p in targets],['DomLY-Admin-1.0.34-44.apk'])
    def test_symlink_and_manifest_path_cannot_escape_backup_directory(self):
        self.deploy(1);self.deploy(2)
        outside=self.root/'outside';outside.mkdir()
        link=self.root/'backups'/('20261103-100000-'+'a'*40);link.symlink_to(outside,target_is_directory=True)
        self.assertEqual(r.plan(self.root,minimum_age=0)[0],[])
        self.assertTrue(outside.exists())

if __name__ == '__main__':
    unittest.main()
