import importlib.util
import tempfile
import unittest
from pathlib import Path
from unittest.mock import call, patch

path = Path(__file__).resolve().parents[1] / "ensure-server.py"
spec = importlib.util.spec_from_file_location("qwen_server", path)
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)


class EngineSwitchTests(unittest.TestCase):
    def setUp(self):
        location = tempfile.TemporaryDirectory()
        self.addCleanup(location.cleanup)
        config = patch.object(server, "CONFIG", Path(location.name) / "engine")
        config.start()
        self.addCleanup(config.stop)
        server.CONFIG.write_text("splash\n")

    def test_switch_both_directions_and_reuse(self):
        with patch.object(server, "start") as start, patch.object(server, "stop") as stop:
            server.select_engine("llama", ("splash", 12))
            self.assertEqual(server.selected(), "llama")
            server.select_engine("splash", ("llama", 13))
            self.assertEqual(server.selected(), "splash")
            server.select_engine("splash", ("splash", 14))
        self.assertEqual(stop.call_args_list, [call(("splash", 12), idle_only=True),
                                              call(("llama", 13), idle_only=True)])
        self.assertEqual(start.call_args_list, [call("llama", existing=False),
                                               call("splash", existing=False),
                                               call("splash", existing=True)])

    def test_failed_launch_restarts_previous_engine(self):
        with patch.object(server, "start", side_effect=[RuntimeError("failed"), None]) as start, \
             patch.object(server, "stop"), patch.object(server, "listener", return_value=None):
            with self.assertRaisesRegex(RuntimeError, "failed"):
                server.select_engine("llama", ("splash", 12))
        self.assertEqual(server.selected(), "splash")
        self.assertEqual(start.call_args_list, [call("llama", existing=False), call("splash")])

    def test_busy_or_unknown_state_leaves_server_running(self):
        for engine, status in [("splash", {"active_requests":[{}], "admission":{"waiting":0}}),
                               ("splash", {"active_requests":[], "admission":{"waiting":1}}),
                               ("llama", [{"is_processing":True}]), ("llama", None)]:
            with self.subTest(engine=engine, status=status), \
                 patch.object(server, "endpoint", return_value=status), patch.object(server.os, "kill") as kill:
                with self.assertRaisesRegex(RuntimeError, "진행 중"):
                    server.stop((engine, 12), idle_only=True)
                kill.assert_not_called()


if __name__ == "__main__":
    unittest.main()
