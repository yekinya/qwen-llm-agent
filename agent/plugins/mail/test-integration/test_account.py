import json
import os
from pathlib import Path
import plistlib
import stat
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
import account


class AccountTests(unittest.TestCase):
    def setUp(self):
        workspace = tempfile.TemporaryDirectory()
        self.addCleanup(workspace.cleanup)
        home = Path(workspace.name)
        base = home / "Library/Application Support"
        base.mkdir(parents=True)
        self.directory = base / "com.qwen.localmail.test"
        self.bundle = home / "MailboxTest.app"
        (self.bundle / "Contents/MacOS").mkdir(parents=True)
        (self.bundle / "Contents/MacOS/velo").touch()
        self.write_info("com.qwen.localmail.test")
        for mock in (patch.object(account, "BUNDLE", self.bundle),
                     patch.object(account.pwd, "getpwuid", return_value=SimpleNamespace(pw_dir=str(home))),
                     patch.object(Path, "home", return_value=home)):
            mock.start()
            self.addCleanup(mock.stop)

    def write_info(self, identifier):
        (self.bundle / "Contents/Info.plist").write_bytes(plistlib.dumps(
            dict(CFBundleIdentifier=identifier, CFBundleExecutable="velo")))

    @patch.object(account.subprocess, "run")
    def test_handoff_matches_rust_protocol(self, launch):
        def simulate(command, **kwargs):
            self.assertEqual(command[0], "node")
            self.assertTrue(command[1].endswith("/mcp/import.mjs"))
            self.assertEqual(kwargs["env"]["MAIL_PROFILE"], "test")
            token = kwargs["input"].decode("ascii")
            self.assertRegex(token, r"^[a-f0-9]{48}$")
            file = self.directory / ("mail-" + token)
            self.assertEqual(stat.S_IMODE(file.stat().st_mode), 0o600)
            self.assertEqual(json.loads(file.read_bytes()), account.ACCOUNT)
            file.unlink()
            reply = file.with_suffix(".result")
            reply.touch(mode=0o600)
            reply.write_bytes(b"connected")
        launch.side_effect = simulate
        self.assertEqual(account.register(), "connected")
        self.assertFalse(list(self.directory.iterdir()))

    @patch.object(account.subprocess, "run")
    def test_reject_other_identifier_before_writing(self, launch):
        self.write_info(account.PRODUCTION)
        with self.assertRaises(RuntimeError):
            account.register()
        self.assertFalse(self.directory.exists())
        launch.assert_not_called()

    @patch.object(account, "IDENTIFIER", account.PRODUCTION)
    def test_real_profile_path_rejected_before_open(self):
        with patch.object(account.os, "open") as opened:
            with self.assertRaises(RuntimeError):
                account.open_directory()
            opened.assert_not_called()

    @patch.object(account.subprocess, "run")
    def test_symlink_rejected(self, launch):
        self.directory.symlink_to(self.directory.parent / "unrelated")
        with self.assertRaises(OSError):
            account.register()
        self.directory.unlink()
        self.directory.mkdir()
        (self.directory / "qwen-mail.db").symlink_to("unrelated")
        with self.assertRaises(RuntimeError):
            account.register()
        launch.assert_not_called()

    @patch.object(account.subprocess, "run", side_effect=OSError())
    def test_cleanup_on_failed_launch(self, _launch):
        with self.assertRaises(OSError):
            account.register()
        self.assertFalse(list(self.directory.iterdir()))


if __name__ == "__main__":
    unittest.main()
