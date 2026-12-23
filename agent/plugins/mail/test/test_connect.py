"""Run with python3 -IB plugins/mail/test/test_connect.py. No native processes or network."""
import contextlib
import json
import os
from pathlib import Path
import stat
import sys
import tempfile
import threading
import types
import unittest
from unittest.mock import patch, MagicMock

HERE = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(HERE), str(HERE.parents[1] / 'catalog')]
import connect
import bridge


class Connection(unittest.TestCase):
    def setUp(self):
        self.request = dict(tool='mail', action='connect', provider='gmail')
        self.owner = dict(user='tester@example.org', secret='fixture-only')
        self.storage = {}
        self.ops = []

        @contextlib.contextmanager
        def records(*_):
            self.ops.append('vault')
            yield self.storage

        def fake_exchange(_, payload):
            self.ops.append(payload['kind'])
            return 'missing' if payload['kind'] == 'check' else 'connected'

        for obj, name, value in [
            (connect.vault, 'records', records), (connect, 'exchange', fake_exchange),
            (connect.ssl, 'create_default_context', MagicMock()),
            (connect.imaplib, 'IMAP4_SSL', MagicMock()),
            (connect.smtplib, 'SMTP_SSL', MagicMock()), (connect.smtplib, 'SMTP', MagicMock()),
        ]:
            substitute = patch.object(obj, name, value)
            substitute.start()
            self.addCleanup(substitute.stop)
        self.imap = connect.imaplib.IMAP4_SSL.return_value.__enter__.return_value
        self.smtp = connect.smtplib.SMTP_SSL.return_value
        self.imap.login.side_effect = lambda *_: self.ops.append('imap')
        self.smtp.login.side_effect = lambda *_: self.ops.append('smtp')

    def run_request(self, owner=None):
        return connect.connect('node', 'mock', self.request, owner)

    def test_required_fields(self):
        self.assertEqual(self.run_request()['need'], 'account')
        self.request.update(address='tester@example.org')
        self.assertEqual(self.run_request()['need'], 'secret')
        self.assertEqual(self.ops, ['check'])

    def test_already_present(self):
        self.request.update(address='tester@example.org')
        with patch.object(connect, 'exchange', return_value='exists'):
            self.assertIn('이미 연결', self.run_request()['message'])
        self.assertFalse(self.ops)

    def test_both_verified_before_persist(self):
        output = self.run_request(self.owner)
        self.assertIn('연결됨', output['message'])
        self.assertNotIn(self.owner['secret'], str(output))
        self.assertEqual(self.ops, ['check', 'imap', 'smtp', 'vault', 'import'])
        self.assertIn('mail:tester@example.org', self.storage['mail'])
        self.assertEqual(connect.imaplib.IMAP4_SSL.call_args.args, ('imap.gmail.com', 993))
        self.assertEqual(connect.smtplib.SMTP_SSL.call_args.args, ('smtp.gmail.com', 465))
        self.assertLessEqual(connect.smtplib.SMTP_SSL.call_args.kwargs['timeout'], 10)
        self.smtp.sendmail.assert_not_called()

    def test_starttls_before_auth(self):
        self.request.update(provider='naver')
        self.owner.update(user='fixture@naver.com')
        client = connect.smtplib.SMTP.return_value
        client.starttls.side_effect = lambda **_: self.ops.append('starttls')
        client.login.side_effect = lambda *_: self.ops.append('smtp')
        self.run_request(self.owner)
        self.assertEqual(self.ops, ['check', 'imap', 'starttls', 'smtp', 'vault', 'import'])
        self.assertEqual(client.login.call_args.args[0], 'fixture')
        self.assertEqual(connect.smtplib.SMTP.call_args.args, ('smtp.naver.com', 587))

    def test_auth_errors_are_static_and_do_not_save(self):
        for client, error in [(self.imap, connect.imaplib.IMAP4.error(self.owner['secret'])),
                              (self.smtp, connect.smtplib.SMTPAuthenticationError(535, self.owner['secret']))]:
            client.login.side_effect = error
            with self.assertRaises(connect.Problem) as result:
                self.run_request(self.owner)
            self.assertNotIn(self.owner['secret'], str(result.exception))
            self.assertIn('앱 비밀번호', str(result.exception))
            client.login.side_effect = None
        self.assertFalse(self.storage)
        self.assertNotIn('import', self.ops)

    def test_provider_selection(self):
        for domain, host in [('gmail.com','gmail.com'), ('naver.com','naver.com'), ('daum.net','daum.net'),
                             ('hanmail.net','daum.net'), ('kakao.com','kakao.com'), ('example.org','example.org')]:
            config = connect.settings('all', 'owner@' + domain)[1]
            self.assertEqual(config['imapHost'], 'imap.' + host)
            self.assertEqual(config['smtpHost'], 'smtp.' + host)
        self.assertEqual(connect.settings('outlook','a@live.com')[1]['smtpPort'], 587)
        self.assertEqual(connect.settings('icloud','a@icloud.com')[1]['imapHost'], 'imap.mail.me.com')
        for value in ['a@naver.com', 'a@../', 'a@b.co\n']:
            with self.assertRaises(connect.Problem):
                connect.settings('gmail', value)

    def test_missing_ack_cannot_claim_success(self):
        with patch.object(connect, 'exchange', return_value='missing'):
            with self.assertRaises(connect.Problem):
                self.run_request(self.owner)

    def test_owner_only(self):
        server = types.SimpleNamespace(remote_pending={}, desktop_project=str(HERE), node='mock', checking=threading.Lock())
        with self.assertRaises(ValueError):
            bridge.workbench(server, dict(self.request, owner=self.owner))
        bridge.owner_login(server, dict(remote='mail:gmail', **self.owner))
        with patch.object(bridge.subprocess, 'run', return_value=types.SimpleNamespace(stdout=b'{}')) as runner:
            bridge.workbench(server, self.request)
            self.assertFalse(server.remote_pending)
            self.assertNotIn(self.owner['secret'], str(runner.call_args.args))
            self.assertTrue(json.loads(runner.call_args.kwargs['input'])['owner'] == self.owner)
            bridge.workbench(server, self.request)
            self.assertNotIn('owner', json.loads(runner.call_args.kwargs['input']))


class Handoff(unittest.TestCase):
    def test_private_file_and_receipt(self):
        with tempfile.TemporaryDirectory() as root:
            def launch(_, arg):
                self.assertRegex(arg, r'^[a-f0-9]{48}$')
                path = Path(root) / ('mail-' + arg)
                self.assertEqual(stat.S_IMODE(path.stat().st_mode), 0o600)
                self.assertEqual(json.loads(path.read_text())['kind'], 'import')
                path.unlink()
                with os.fdopen(os.open(path.with_suffix('.result'), os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600), 'w') as result:
                    result.write('connected')
            with patch.object(connect, 'launch', launch):
                self.assertEqual(connect.exchange('mock', dict(kind='import'), Path(root)), 'connected')
            self.assertFalse(list(Path(root).iterdir()))

    def test_mcp_handle_only_on_stdin(self):
        with patch.object(connect.subprocess, 'run') as run:
            token = 'a' * 48
            connect.launch('/fixture/node', token)
            argv = run.call_args.args[0]
            self.assertEqual(argv[0], '/fixture/node')
            self.assertTrue(argv[1].endswith('/mcp/import.mjs'))
            self.assertNotIn(token, str(argv))
            self.assertEqual(run.call_args.kwargs['input'], token.encode('ascii'))

    def test_cleanup_on_launch_failure(self):
        with tempfile.TemporaryDirectory() as root, patch.object(connect, 'launch', side_effect=OSError):
            with self.assertRaises(OSError):
                connect.exchange('mock', dict(kind='import'), Path(root))
            self.assertFalse(list(Path(root).iterdir()))


if __name__ == '__main__':
    unittest.main()
