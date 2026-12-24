import os
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'private'))
import vault


class ForgetSiteTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name) / 'vault'
        patches = [mock.patch.object(vault, 'ROOT', self.root),
                   mock.patch.object(vault, 'keychain', lambda create, service=None: bytes(range(32)))]
        for p in patches:
            p.start()
            self.addCleanup(p.stop)
        self.node = os.environ.get('NODE', '/opt/homebrew/bin/node')

    def forget(self, name, typed=None):
        with mock.patch.object(sys.stdin, 'isatty', return_value=True), \
             mock.patch('builtins.input', return_value=name if typed is None else typed), \
             mock.patch('builtins.print'):
            return vault.main(self.node, 'forget', name)

    def test_site_login_state_and_profile_are_removed_only_for_that_site(self):
        for site in ('buy.example.com', 'shop.example.com'):
            vault.store_site(self.node, site, 'owner', 'pw-' + site, 'https://' + site + '/login')
            vault.write_state(self.node, vault.site_state(site), {'cookies': [{'name': 'a', 'value': 'b'}], 'origins': []})
            profile = vault.site_profile(site)
            profile.mkdir(parents=True)
            (profile / 'Cookies').write_bytes(b'x')
        self.forget('buy.example.com')
        self.assertIsNone(vault.site_login(self.node, 'buy.example.com'))
        self.assertFalse(vault.site_state('buy.example.com').exists())
        self.assertFalse(vault.site_profile('buy.example.com').exists())
        # Another site is untouched.
        self.assertEqual(vault.site_login(self.node, 'shop.example.com')['user'], 'owner')
        self.assertTrue(vault.site_state('shop.example.com').exists())
        self.assertTrue(vault.site_profile('shop.example.com').exists())

    def test_mistyped_confirmation_or_unknown_name_removes_nothing(self):
        vault.store_site(self.node, 'buy.example.com', 'owner', 'pw', 'https://buy.example.com/login')
        with self.assertRaises(ValueError):
            self.forget('buy.example.com', typed='buy.example.co')
        with self.assertRaises(KeyError):
            self.forget('none.example.com')
        self.assertIsNotNone(vault.site_login(self.node, 'buy.example.com'))


if __name__ == '__main__':
    unittest.main()
