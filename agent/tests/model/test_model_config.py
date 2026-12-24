import copy
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

AGENT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(AGENT / "model"))
import model_config as mc
from gateway_client import paths

FIXTURE = json.loads((AGENT / "tests/fixtures/model-config.json").read_text())
MODELS = mc.ROOT / "models"
UI = str(mc.ROOT / "runtime/qwen-ui.json")


class ModelConfigTests(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.file = Path(tmp.name) / "models.json"
        self.file.write_text(json.dumps(FIXTURE["base"]))
        env = patch.dict(os.environ, QWEN4_MODELS_FILE=str(self.file))
        env.start()
        self.addCleanup(env.stop)
        for key in ("QWEN4_SPLASH_CONCURRENCY", "QWEN4_SERVE_ENGINE"):
            os.environ.pop(key, None)

    def test_shared_validation(self):
        self.assertEqual(mc.load_config(), FIXTURE["base"])
        for kind in ("valid", "invalid"):
            for path, value in FIXTURE[kind]:
                with self.subTest(path=path, value=value):
                    data = copy.deepcopy(FIXTURE["base"])
                    obj = data["models"]["sample"]
                    *keys, name = path.split(".")
                    for key in keys:
                        obj = obj[key]
                    obj[name] = value
                    self.file.write_text(json.dumps(data))
                    if kind == "valid":
                        self.assertEqual(mc.load_config(), data)
                    else:
                        with self.assertRaises(ValueError) as caught:
                            mc.load_config()
                        self.assertIn(str(self.file), str(caught.exception))
                        self.assertIn(path, str(caught.exception))
        for field, value in (("active", "missing"), ("unknown", 1)):
            self.file.write_text(json.dumps({**FIXTURE["base"], field: value}))
            with self.assertRaisesRegex(ValueError, field):
                mc.load_config()

    def argv(self, *args, **env):
        raw = subprocess.check_output([sys.executable, "-IB", str(AGENT / "model/model_config.py"), *args],
                                      env={**os.environ, **env})
        self.assertTrue(raw.endswith(b"\0"))
        return raw.decode()[:-1].split("\0")

    def test_custom_model_no_shell_split_or_expansion(self):
        args = self.argv("serve-args")
        self.assertEqual(args[2], str(MODELS / "local files/example-00001-of-00002.gguf"))
        self.assertEqual(args[-4:], ["--example", "a b", "$HOME", ""])
        self.assertIn("--no-kv-unified", args)
        self.assertIn("--spec-ngram-mod-n-min", args)
        self.assertIn("--spec-ngram-mod-n-max", args)
        self.assertTrue(args[args.index("--host")+1].endswith("/sample.sock"))
        self.assertNotIn("--port", args)

    def test_all_shipped_argv(self):
        shipped = json.loads(Path(mc.DEFAULT).read_text())
        for model in shipped["models"].values():
            model.pop("enabled", None)
        location = tempfile.TemporaryDirectory()
        self.addCleanup(location.cleanup)
        copy_file = Path(location.name) / "models.json"
        copy_file.write_text(json.dumps(shipped))
        os.environ["QWEN4_MODELS_FILE"] = str(copy_file)
        root = paths()["protected"]
        address = ["--host", str(root / "muse-glimmer.sock")]
        tail = ["--sleep-idle-seconds", "300", "--ui-config-file", UI]
        self.assertEqual(self.argv("serve-args", "muse-glimmer"), [
            "llama", "--model", str(MODELS / "muse-glimmer/Muse-Glimmer-1.5-30B-Uncensored-Q6_K.gguf"),
            "--reasoning-effort", "low", "--ctx-size", "500000", "--offline", "--alias", "muse-glimmer",
            *address, "--parallel", "4", "--kv-unified", "-fa", "auto", "-b", "2048", "-ub", "512",
            "-ctk", "f16", "-ctv", "f16", "--spec-type", "ngram-mod", "--spec-ngram-mod-n-match", "8", *tail])
        folder = MODELS / "qwen4"
        shard = str(folder / "Qwen4-35B-A3B-Q4_K_M-00001-of-00003.gguf")
        address = ["--host", "unix:" + str(root / "qwen4.sock")]
        splash = ["splash", "serve", "--model", "local/Qwen4-35B-A3B-Q4_K_M", "--served-model-name", "qwen4",
                  "--model-dir", shard, "--draft-model", str(folder / "Qwen4-35B-A3B-DFlash2"),
                  "--mmproj", str(folder / "mmproj-Qwen4-35B-A3B-BF16.gguf"), *address, "--max-context",
                  "500000", "--max-concurrent-requests", "2", "--default-reasoning-effort", "none",
                  "--idle-release", "300", "--offline"]
        self.assertEqual(self.argv("serve-args", "qwen4", QWEN4_SERVE_ENGINE="splash"), splash)
        splash[splash.index("2")] = "5"
        self.assertEqual(self.argv("serve-args", "qwen4", QWEN4_SPLASH_CONCURRENCY="5",
                                   QWEN4_SERVE_ENGINE="splash"), splash)
        address = ["--host", str(root / "qwen4.sock")]
        llama = ["llama", "--model", shard, "--mmproj", str(folder / "mmproj-Qwen4-35B-A3B-Q8_0.gguf"),
                 "--reasoning", "off", "--chat-template-kwargs", '{"reasoning_effort":"off"}',
                 "--ctx-size", "500000", "--offline"]
        self.assertEqual(self.argv("serve-args", "qwen4", QWEN4_SERVE_ENGINE="llama"),
                         llama + ["--alias", "qwen4", *address, "--parallel", "1", *tail])
        for model, ctx in (("qwen4", "262144"), ("muse-glimmer", "131072")):
            args = self.argv("serve-args", model, QWEN_MEMORY_MODE="coresident")
            self.assertIn(ctx, args)
            self.assertNotIn("--port", args)
            if model == "qwen4":
                self.assertEqual(args[args.index("--max-memory")+1], "30G")
            else:
                self.assertEqual(args[args.index("--parallel")+1], "2")
