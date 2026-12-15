import importlib.util
import os
import signal
import sys
import tempfile
import unittest
from contextlib import ExitStack
from pathlib import Path
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('session_host', Path(__file__).resolve().parents[1] / 'session-host.py')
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
