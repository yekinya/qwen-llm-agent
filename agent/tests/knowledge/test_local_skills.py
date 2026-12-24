import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'catalog'))
import cli
import providers


class SkillCatalogTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        base = Path(tmp.name).resolve()
        self.home = base / 'home'
        self.root = base / 'project'
        self.root.mkdir()
        self.shared = self.home / '.codex/skills/kit/atlas-map'
        self.target = self.root / '.agent/cli/config/skills/atlas-map'
        env = patch.dict(os.environ, QWEN4_SKILL_HOME=str(self.home))
        env.start()
        self.addCleanup(env.stop)
        self.index = providers.Index(self.root)

    def skill(self, folder, name='atlas-map'):
        folder.mkdir(parents=True)
        (folder / 'SKILL.md').write_text('---\nname: ' + name + '\ndescription: Fixture\n---\nOnly the requested guide.')

    def test_exact_copy_preserves_resources_and_never_invokes_network(self):
        self.skill(self.shared)
        (self.shared / 'references').mkdir()
        (self.shared / 'references/guide.md').write_text('fixture')
        (self.shared / '.env').write_text('excluded')
        with patch.object(cli, 'search', side_effect=AssertionError):
            result = cli.discovery(self.index, 'atlas-map', ['skill'])
            self.assertEqual(result['rows'][0]['label'], 'local')
            self.assertFalse(self.target.exists())
            key = result['selected']
            cli.install(self.index, key)
            self.assertIn('이미 설치됨', cli.install(self.index, key))
        self.assertEqual((self.target / 'references/guide.md').read_text(), 'fixture')
        self.assertFalse((self.target / '.env').exists())
        self.assertTrue((self.shared / '.env').exists())

    def test_changed_or_ambiguous_source_is_not_chosen(self):
        self.skill(self.shared)
        key = cli.discovery(self.index, 'atlas-map', ['skill'])['selected']
        (self.shared / 'new.py').write_text('pass')
        with self.assertRaisesRegex(ValueError, '변경'):
            cli.install(self.index, key)
        self.assertFalse(self.target.exists())
        self.skill(self.root / 'skills/atlas-map')
        result = cli.discovery(self.index, 'atlas-map', ['skill'])
        self.assertIsNone(result['selected'])
        self.assertEqual(len(result['rows']), 2)

    def test_local_probe_rejects_links_mismatch_and_escaped_paths(self):
        self.skill(self.shared)
        self.skill(self.root / '.agents/skills/atlas-map', 'other-name')
        (self.shared / 'escape').symlink_to(self.root)
        with patch.object(cli, 'search', side_effect=AssertionError):
            for query in ['atlas-map', '../atlas-map']:
                result = cli.discovery(self.index, query, ['skill','local'])
                self.assertFalse(result['rows'])
            self.assertEqual(len(cli.discovery(self.index, 'atlas-map', ['skill','local'])['warnings']), 2)

    def test_explicit_git_uses_only_the_requested_repo_and_declared_name(self):
        self.skill(self.shared)
        with patch.object(self.index, 'revision', return_value='a' * 40), \
                patch.object(providers, 'skill_paths', return_value=['skills/atlas-map/SKILL.md']), \
                patch.object(self.index, 'fetch', return_value='---\nname: atlas-map\n---\n') as remote:
            result = cli.discovery(self.index, 'sample/kit#atlas-map', ['skill','git'])
            row = cli.selected(self.index, result['selected'])
            self.assertEqual(row['origin'], 'sample/kit')
            self.assertEqual(row['path'], 'skills/atlas-map')
            self.assertEqual(row['ref'], 'a' * 40)
            remote.return_value = '---\nname: wrong\n---\n'
            self.assertFalse(cli.discovery(self.index, 'sample/kit#atlas-map', ['skill','git'])['rows'])
        with patch.object(cli, 'search', return_value=([], [])):
            self.assertFalse(cli.discovery(self.index, 'atlas-map', ['skill','git'])['rows'])
