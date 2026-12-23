import importlib.util
import os
import signal
import sys
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('session_host', Path(__file__).resolve().parents[2] / 'session/session-host.py')
host = importlib.util.module_from_spec(spec)
spec.loader.exec_module(host)


@unittest.skipUnless(sys.platform == 'darwin', 'macOS kqueue')
class SessionStatusTest(unittest.TestCase):
    def test_stale_status_does_not_terminate_or_publish_untrusted_records(self):
        with tempfile.TemporaryDirectory() as tmp, ExitStack() as stack:
            root = Path(tmp)
            def opened(name):
                path = root / name
                path.mkdir()
                fd = os.open(path, host.FLAGS)
                stack.callback(os.close, fd)
                return fd
            out, channel, history, assets = map(opened, ['out','channel','history','assets'])
            env = dict(os.environ, QWEN4_CHANNEL='abc', QWEN4_PROJECT=tmp, QWEN4_WORKSPACE=tmp)
            for sig in [signal.SIGINT,signal.SIGTERM]:
                stack.callback(signal.signal, sig, signal.getsignal(sig))
            (root / 'out/abc.status').write_text('{}')
            original = os.fstat
            replaced = []
            def swap_after_open(fd):
                if not replaced:
                    replaced.append(fd)
                    host.atomic(out,'abc.status','{"at":1,"jobs":[]}')
                    assert original(fd).st_nlink == 0
                return original(fd)
            with patch.object(host.os,'fstat',swap_after_open):
                code = host.serve(out, channel, history, assets,
                    [sys.executable,'-c','import time; time.sleep(0.1)'],env)
            self.assertTrue(replaced)
            self.assertEqual(code,0)
            host.atomic(out,'bad','{}')
            os.link(root / 'out/bad',root / 'out/hard-link')
            with self.assertRaises(ValueError):
                host.read_at(out,'bad')

    def test_terminal_is_restored_only_after_the_cli_is_killed_by_a_signal(self):
        import pty
        import termios
        master, slave = pty.openpty()
        self.addCleanup(os.close, master)
        self.addCleanup(os.close, slave)
        saved = termios.tcgetattr(slave)
        raw = termios.tcgetattr(slave)
        raw[3] &= ~(termios.ECHO | termios.ICANON)
        termios.tcsetattr(slave, termios.TCSANOW, raw)
        self.assertTrue(host.restore_terminal(saved, os.ttyname(slave)))
        written = os.read(master, 4096)
        for mode in [b'\x1b[?1000l', b'\x1b[?1002l', b'\x1b[?1003l', b'\x1b[?1006l', b'\x1b[?1049l', b'\x1b[?25h']:
            self.assertIn(mode, written)
        self.assertTrue(termios.tcgetattr(slave)[3] & termios.ECHO)
        self.assertFalse(host.restore_terminal(None))

        with tempfile.TemporaryDirectory() as tmp, ExitStack() as stack:
            root = Path(tmp)
            def opened(name):
                path = root / name
                path.mkdir()
                fd = os.open(path, host.FLAGS)
                stack.callback(os.close, fd)
                return fd
            out, channel, history, assets = map(opened, ['out','channel','history','assets'])
            env = dict(os.environ, QWEN4_CHANNEL='abc', QWEN4_PROJECT=tmp, QWEN4_WORKSPACE=tmp)
            for sig in [signal.SIGINT,signal.SIGTERM]:
                stack.callback(signal.signal, sig, signal.getsignal(sig))
            calls = []
            with patch.object(host,'terminal_state',lambda: 'saved'), patch.object(host,'restore_terminal',calls.append):
                clean = host.serve(out, channel, history, assets, [sys.executable,'-c','pass'],env)
                self.assertEqual((clean, calls), (0, []))
                failed = host.serve(out, channel, history, assets, [sys.executable,'-c','raise SystemExit(3)'],env)
                self.assertEqual((failed, calls), (3, []))
                # Killed by a signal, as when the runtime aborts on memory exhaustion.
                killed = host.serve(out, channel, history, assets,
                    [sys.executable,'-c','import os,signal; os.kill(os.getpid(),signal.SIGKILL)'],env)
                self.assertEqual((killed, calls), (128 + signal.SIGKILL, ['saved']))
