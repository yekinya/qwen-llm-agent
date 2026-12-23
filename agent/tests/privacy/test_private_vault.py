"""Synthetic records only. Never access the user's keychain or personal file."""
import http.client
import http.server
import importlib.util
import json
import os
from pathlib import Path
import shutil
import sys
import tempfile
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import patch


def load(relative):
    path = Path(__file__).resolve().parents[2] / relative
    spec = importlib.util.spec_from_file_location(path.stem, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


vault = load('private/vault.py')
bridge = load('catalog/bridge.py')
node = shutil.which('node')


@unittest.skipUnless(node, 'Node required')
class PrivateVault(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name) / 'private'
        vault.ROOT = root
        self.file = root / vault.FILE
        key = patch.object(vault, 'keychain', return_value=os.urandom(32))
        self.key = key.start()
        self.addCleanup(key.stop)
        self.pairs = [['password','synthetic sample 123'],['email','synthetic@example.org']]

    def test_encrypted_randomized_writes_stable_refs(self):
        refs = vault.seal(node, self.pairs)
        first = self.file.read_bytes()
        self.assertEqual(vault.ROOT.stat().st_mode & 0o777, 0o700)
        self.assertEqual(self.file.stat().st_mode & 0o777, 0o600)
        for _, value in self.pairs:
            self.assertNotIn(value.encode(), first)
        self.assertEqual(vault.seal(node, self.pairs), refs)
        self.assertNotEqual(self.file.read_bytes(), first)
        with vault.records(node) as decoded:
            self.assertEqual(list(decoded['items'].values()), self.pairs)

    def test_invalid_key_or_tag_cannot_overwrite(self):
        vault.seal(node, self.pairs)
        first = self.file.read_bytes()
        correct = self.key.return_value
        self.key.return_value = os.urandom(32)
        with self.assertRaises(RuntimeError):
            vault.seal(node, self.pairs)
        self.assertEqual(self.file.read_bytes(), first)
        self.key.return_value = correct
        changed = first[:-1] + bytes([first[-1] ^ 1])
        self.file.write_bytes(changed)
        with self.assertRaises(RuntimeError):
            vault.seal(node, self.pairs)
        self.assertEqual(self.file.read_bytes(), changed)

    def test_permission_and_link_checks_before_decrypt(self):
        vault.ROOT.mkdir(mode=0o700)
        self.file.touch(mode=0o600)
        self.file.chmod(0o644)
        with self.assertRaises(ValueError):
            vault.seal(node, self.pairs)
        target = self.file.rename(vault.ROOT / 'other')
        self.file.symlink_to(target)
        with self.assertRaises(OSError):
            vault.seal(node, self.pairs)
        self.key.assert_not_called()

    def test_host_registration_uses_refs_only_for_same_origin(self):
        password, user = vault.seal(node, self.pairs)
        login = 'https://reader.example.org/auth'
        target = 'https://reader.example.org/news'
        with patch.object(sys.stdin, 'isatty', return_value=True), patch.object(vault.getpass,'getpass',side_effect=[user,password]) as hidden:
            with patch('builtins.input',side_effect=[login,'https://other.example.org/',target]):
                with self.assertRaises(ValueError):
                    vault.register(node,'news')
            hidden.assert_not_called()
            with patch('builtins.input',side_effect=[login,'',target,'#signed-in','news']):
                vault.register(node,'news')
        with vault.records(node) as decoded:
            account = decoded['accounts']['news']
            self.assertEqual(account['password'], self.pairs[0][1])
            self.assertEqual(account['user'], self.pairs[1][1])
            self.assertEqual(account['post'], login)
        for value in (login,target,*[pair[1] for pair in self.pairs]):
            self.assertNotIn(value.encode(),self.file.read_bytes())


class OwnerBroker(unittest.TestCase):
    def test_tokens_are_distinct_and_attempt_is_consumed_on_failure(self):
        with http.server.ThreadingHTTPServer(('127.0.0.1',0), bridge.Handler) as server:
            server.key, server.owner_key, server.seal_key = 'catalog', 'owner', 'seal'
            server.account, server.inspector, server.node = 'news', True, node
            server.checking = threading.Lock()
            server.desktop_key,server.desktop_project='desktopkey','example'
            thread = threading.Thread(target=server.serve_forever, args=(0.02,), daemon=True)
            thread.start()

            def request(route, data, headers=None):
                client = http.client.HTTPConnection(*server.server_address, timeout=2)
                try:
                    client.request('POST', '/' + route + '/', json.dumps(data), headers or {})
                    response = client.getresponse()
                    response.read()
                    return response.status
                finally:
                    client.close()

            try:
                with patch.dict(sys.modules,vault=vault,service=SimpleNamespace(request=lambda *a,**kw:{'message':'ok'})):
                    op={'op':'control','args':['status'],'selector':'desktop'}
                    self.assertEqual(request('catalog/desktop',op),404)
                    self.assertEqual(request('desktopkey/desktop',op),200)
                    self.assertEqual(request('desktopkey/desktop',{**op,'ticket':True}),403)
                    self.assertEqual(request('desktopkey/desktop',{**op,'op':'authorize'}),403)
                    self.assertEqual(request('desktopkey/desktop',op,{'Origin':'https://example.org'}),403)
                    link={'op':'link','selector':'provider'}
                    self.assertEqual(request('desktopkey/desktop',link),403)
                    link['session']='owner'
                    self.assertEqual(request('desktopkey/desktop',link),200)
                    for field in ('scope','credentials','redirect_uri','fields','url'):
                        self.assertEqual(request('desktopkey/desktop',{**link,field:'bad'}),403)
                    self.assertEqual(request('desktopkey/desktop',link,{'Origin':'https://example.org'}),403)
                with patch.dict(sys.modules, vault=vault), patch.object(vault,'browse',side_effect=ValueError) as browse, patch.object(vault,'seal') as seal:
                    alias = {'name':'news'}
                    self.assertEqual(request('catalog/account',alias),404)
                    self.assertEqual(request('catalog/seal',[]),404)
                    self.assertEqual(request('catalog/reader',{'kind':'account','input':'news'}),403)
                    self.assertEqual(request('owner/account',alias,{'Origin':'https://example.org'}),403)
                    self.assertEqual(request('owner/account',{'name':'other'}),403)
                    self.assertEqual(request('owner/account',alias),422)
                    self.assertEqual(request('owner/account',alias),403)
                    browse.assert_called_once_with(node,'account','news')
                    # A public reader exception is a typed outcome, never the
                    # upstream HTTP status or a leaked Playwright exception.
                    client = http.client.HTTPConnection(*server.server_address, timeout=2)
                    try:
                        client.request('POST','/catalog/reader/',json.dumps({'kind':'search','input':'demo'}))
                        response=client.getresponse()
                        self.assertEqual(response.status,200)
                        self.assertEqual(json.loads(response.read()),{'failure':'unavailable'})
                    finally:
                        client.close()
                    seal.assert_not_called()
            finally:
                server.shutdown()
                thread.join(timeout=2)
