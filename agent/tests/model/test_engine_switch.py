import importlib.util
import json
import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

path = Path(__file__).resolve().parents[2] / "model/ensure-server.py"
spec = importlib.util.spec_from_file_location("qwen_server", path)
server = importlib.util.module_from_spec(spec)
spec.loader.exec_module(server)


class EngineSwitchTests(unittest.TestCase):
    def setUp(self):
        location = tempfile.TemporaryDirectory()
        self.addCleanup(location.cleanup)
        self.file = Path(location.name) / "models.json"
        env = patch.dict(os.environ, QWEN4_MODELS_FILE=str(self.file), QWEN4_SPLASH_CONCURRENCY="")
        env.start()
        self.addCleanup(env.stop)
        self.config = json.loads((path.parents[2] / "config/models.json").read_text())
        # Switching mechanics must not depend on which models the owner turned off.
        for model in self.config["models"].values():
            model.pop("enabled", None)
        self.config["default"] = "qwen4"
        self.config["models"]["qwen4"]["connector"]["engine"] = "splash"
        self.file.write_text(json.dumps(self.config))
        self.splash = server.select(self.config)
        self.llama = server.select(self.config, engine="llama")
        self.glimmer = server.select(self.config, "muse-glimmer")
        self.client = Mock()
        self.client.request.return_value = {"default": "qwen4", "connections": 1, "clients": ["admin"], "models": []}
        guard = patch.object(server, "connect", return_value=self.client)
        guard.start()
        self.addCleanup(guard.stop)

    def test_switch_both_directions(self):
        for model in ("muse-glimmer", "qwen4"):
            previous = self.file.stat().st_ino
            server.main(["model", model])
            self.assertNotEqual(self.file.stat().st_ino, previous)
            self.assertEqual(server.load_config()["default"], model)
            self.client.request.assert_any_call("model.control", {"action": "default", "model": model})

    def test_busy_preserves_original(self):
        self.client.request.side_effect = RuntimeError("busy")
        with self.assertRaisesRegex(RuntimeError, "busy"):
            server.switch(self.client, self.config, self.glimmer)
        self.assertEqual(server.load_config(), self.config)
        self.client.request.assert_called_once()

    def test_failure_restores_config_and_engine(self):
        self.client.request.side_effect = [RuntimeError("startup"), {}]
        with self.assertRaisesRegex(RuntimeError, "startup"):
            server.switch(self.client, self.config, self.llama)
        self.assertEqual(server.load_config(), self.config)
        self.assertEqual(self.client.request.call_count, 2)

    def test_engine_and_rotation(self):
        server.main(["engine", "llama"])
        self.assertEqual(server.select(server.load_config()), self.llama)
        server.main(["model", "rotate-key"])
        self.client.request.assert_called_with("model.control", {"action": "rotate-key"})

    def test_legacy_key_read_only(self):
        self.config["active"] = self.config.pop("default")
        self.file.write_text(json.dumps(self.config))
        server.main(["model", "muse-glimmer"])
        self.assertNotIn("active", json.loads(self.file.read_text()))
        with self.assertRaisesRegex(ValueError, "connector.engine"):
            server.main(["engine", "splash"])

    def test_status_does_not_launch(self):
        with patch.object(server, "connect", return_value=None) as connect:
            server.main(["model", "status"])
            connect.assert_called_once_with(False, "status")

    def test_disabled_model_is_refused(self):
        off = json.loads(json.dumps(self.config))
        off["models"]["muse-glimmer"]["enabled"] = False
        self.file.write_text(json.dumps(off))
        before = self.file.read_text()
        with self.assertRaisesRegex(ValueError, "꺼져 있는 모델"):
            server.main(["model", "muse-glimmer"])
        self.assertEqual(self.file.read_text(), before)
        off["default"] = "muse-glimmer"
        self.file.write_text(json.dumps(off))
        with self.assertRaisesRegex(ValueError, "꺼진 모델은 기본 모델이 될 수 없습니다"):
            server.load_config()
