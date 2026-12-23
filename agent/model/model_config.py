"""Managed model configuration and argv generation. No server or model I/O."""
import json
import os
import re
import sys
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DEFAULT = ROOT / "config/models.json"
ENGINES = ("llama", "splash")
TRANSPORTS = ("template-effort", "enable-thinking", "openai-effort")
CACHE_TYPES = ("f16", "bf16", "q8_0", "q4_0", "q4_1", "q5_0", "q5_1", "iq4_nl")
SPEC_TYPES = ("none", "ngram-mod", "ngram-map-k", "ngram-cache", "ngram-simple")
RESERVED = ("--host", "--port", "--model", "-m", "--alias", "--model-dir", "--served-model-name")


def config_path():
    return Path(os.environ.get("QWEN4_MODELS_FILE") or DEFAULT).absolute()


def check(condition, key, message="값을 확인하세요."):
    if not condition:
        raise ValueError(f"{config_path()} · {key} · {message}")


def fields(obj, key, required, optional=""):
    check(isinstance(obj, dict), key, "객체가 필요합니다.")
    allowed = (required + " " + optional).split()
    for name in obj:
        check(name in allowed, f"{key}.{name}", "알 수 없는 키입니다.")
    for name in required.split():
        check(name in obj, f"{key}.{name}", "필수 키가 없습니다.")


def text(value):
    return isinstance(value, str) and bool(value.strip()) and "\0" not in value


def unique(values):
    return (isinstance(values, list) and bool(values) and all(map(text, values))
            and len(set(values)) == len(values))


def number(value, key, low, high):
    check(type(value) in (int, float) and low <= value <= high and int(value) == value,
          key, f"{low}~{high} 범위의 정수가 필요합니다.")


def relative(value, key):
    check(text(value) and not re.match(r"^([a-zA-Z]:|/)", value) and "\\" not in value
          and not any(part in ("", ".", "..") for part in value.split("/")),
          key, "models/ 아래 상대 경로가 필요합니다.")


def per_engine(value, key, engines, validate):
    if isinstance(value, dict):
        fields(value, key, " ".join(engines))
        for engine in engines:
            validate(value[engine], key + "." + engine)
    else:
        validate(value, key)


def validate_model(model, key, names, sockets):
    fields(model, key, "label connector files aliases memory reasoning", "engines legacyOptions enabled")
    check(text(model["label"]), key + ".label")
    check(isinstance(model.get("enabled", True), bool), key + ".enabled")
    check(isinstance(model.get("legacyOptions", False), bool), key + ".legacyOptions")
    c = model["connector"]
    fields(c, key + ".connector", "engine socket alias")
    check(c["engine"] in ENGINES, key + ".connector.engine")
    engines = model.get("engines", [c["engine"]])
    check(unique(engines) and all(e in ENGINES for e in engines), key + ".engines")
    check(c["engine"] in engines, key + ".connector.engine")
    sock = c["socket"]
    check(text(sock) and re.fullmatch(r"[a-zA-Z0-9_-]{1,32}\.sock", sock) and sock.lower() not in sockets, key + ".connector.socket")
    sockets.add(sock.lower())
    aliases = model["aliases"]
    check((unique(aliases) or aliases == []) and not names.intersection(aliases), key + ".aliases")
    names.update(aliases)
    check(text(c["alias"]) and re.fullmatch(r"[a-zA-Z0-9][a-zA-Z0-9._:/+-]{0,159}", c["alias"]),
          key + ".connector.alias")
    files = model["files"]
    fields(files, key + ".files", "model", "draft mmproj")
    for name, value in files.items():
        if name == "mmproj":
            per_engine(value, key + ".files.mmproj", engines, relative)
        else:
            relative(value, key + ".files." + name)

    memory = model["memory"]
    fields(memory, key + ".memory", "solo coresident idleReleaseSeconds fallback")
    number(memory["idleReleaseSeconds"], key + ".memory.idleReleaseSeconds", 0, 86400)
    check(memory["fallback"] == "swap", key + ".memory.fallback")
    for mode in ("solo", "coresident"):
        k, s = key + ".memory." + mode, memory[mode]
        fields(s, k, "context parallel sleepIdleSeconds", "kvUnified flashAttention batch ubatch cacheType speculative args maxMemory")
        number(s["context"], k + ".context", 4096, 16777216)
        per_engine(s["parallel"], k + ".parallel", engines, lambda v, p: number(v, p, 1, 32))
        number(s["sleepIdleSeconds"], k + ".sleepIdleSeconds", 0, 86400)
        check(isinstance(s.get("kvUnified", False), bool), k + ".kvUnified")
        check(s.get("flashAttention", "auto") in ("on", "off", "auto"), k + ".flashAttention")
        for name in ("batch", "ubatch"):
            if name in s:
                number(s[name], k + "." + name, 1, 65536)
        check(s.get("ubatch", 1) <= s.get("batch", 65536), k + ".ubatch", "batch 이하여야 합니다.")
        cache = s.get("cacheType", {})
        fields(cache, k + ".cacheType", "", "k v")
        for name, value in cache.items():
            check(value in CACHE_TYPES, k + ".cacheType." + name)
        spec = s.get("speculative", {"type": "none"})
        fields(spec, k + ".speculative", "type", "ngramMatch ngramMin ngramMax")
        check(spec["type"] in SPEC_TYPES, k + ".speculative.type")
        for name in ("ngramMatch", "ngramMin", "ngramMax"):
            if name in spec:
                number(spec[name], k + ".speculative." + name, 1, 64 if name == "ngramMatch" else 2147483647)
        check(spec.get("ngramMin", 1) <= spec.get("ngramMax", 2147483647), k + ".speculative.ngramMax")
        args = s.get("args", [])
        check(isinstance(args, list), k + ".args")
        for index, arg in enumerate(args):
            check(isinstance(arg, str) and "\0" not in arg and arg.split("=", 1)[0] not in RESERVED,
                  f"{k}.args[{index}]", "문자열만 허용하며 커넥터와 모델 인자는 지정할 수 없습니다.")

        if "maxMemory" in s:
            check(text(s["maxMemory"]) and re.fullmatch("[1-9][0-9]{0,4}[GM]", s["maxMemory"]), k + ".maxMemory")
    r = model["reasoning"]
    k = key + ".reasoning"
    fields(r, k, "transport levels off default background server", "preset")
    per_engine(r["transport"], k + ".transport", engines, lambda v, p: check(v in TRANSPORTS, p))
    levels = r["levels"]
    check(unique(levels), k + ".levels")
    check(r["default"] in levels, k + ".default")
    check(r["off"] is None or r["off"] in levels, k + ".off")
    check(r["background"] in levels + [None, "off"], k + ".background")
    check(r["server"] in levels + ["off"], k + ".server")
    check(r.get("preset", "balanced") in ("fast", "balanced", "deep"), k + ".preset")


def load_config():
    try:
        data = json.loads(config_path().read_text(encoding="utf-8"))
    except (OSError, ValueError) as error:
        raise ValueError(f"{config_path()} · JSON 파일을 읽을 수 없습니다. {error}") from error
    if isinstance(data, dict) and "default" not in data and "active" in data:
        data["default"] = data.pop("active")
    fields(data, "$", "default gateway models")
    g = data["gateway"]
    fields(g, "gateway", "heartbeatMs timeoutMs resumeSec maxBufferedDeltas")
    number(g["heartbeatMs"], "gateway.heartbeatMs", 1, 600000)
    number(g["timeoutMs"], "gateway.timeoutMs", g["heartbeatMs"]+1, 3600000)
    number(g["resumeSec"], "gateway.resumeSec", 0, 3600)
    number(g["maxBufferedDeltas"], "gateway.maxBufferedDeltas", 1, 65536)
    models = data["models"]
    check(isinstance(models, dict), "models")
    names, sockets = set(models), {"model.sock", "hub.sock"}
    check(text(data["default"]) and data["default"] in models, "default")
    for name, model in models.items():
        check(re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._+-]{0,159}", name) and name not in ("status", "rotate-key"), f"models.{name}")
        validate_model(model, "models." + name, names, sockets)
    check(models[data["default"]].get("enabled", True), "default", "꺼진 모델은 기본 모델이 될 수 없습니다.")
    return data


def for_engine(value, engine):
    return value[engine] if isinstance(value, dict) else value


@dataclass(frozen=True)
class Target:
    model: str
    engine: str
    socket: str
    alias: str
    files: dict
    server: dict
    reasoning: dict

    def __str__(self):
        return f"{self.model} ({self.engine})"

    @property
    def local_name(self):
        stem = Path(self.files["model"]).stem
        return "local/" + re.sub(r"-\d{5}-of-\d{5}$", "", stem)


def select(config, model=None, engine=None, mode="solo"):
    name = config["default"] if model is None else model
    check(name in config["models"], f"models.{name}", "알 수 없는 모델입니다.")
    entry = config["models"][name]
    check(entry.get("enabled", True), f"models.{name}.enabled", "꺼져 있는 모델입니다. config/models.json에서 enabled를 켜세요.")
    c = entry["connector"]
    engine = c["engine"] if engine is None else engine
    check(engine in entry.get("engines", [c["engine"]]), f"models.{name}.connector.engine",
          f"지원하지 않는 엔진입니다. {engine}")
    files = {key: ROOT / "models" / for_engine(val, engine) for key, val in entry["files"].items()}
    server = dict(entry["memory"][mode])
    server["parallel"] = for_engine(server["parallel"], engine)
    if mode == "solo" and engine == "splash" and os.environ.get("QWEN4_SPLASH_CONCURRENCY"):
        override = os.environ["QWEN4_SPLASH_CONCURRENCY"]
        check(re.fullmatch("[0-9]{1,2}", override), "QWEN4_SPLASH_CONCURRENCY")
        server["parallel"] = int(override)
        number(server["parallel"], "QWEN4_SPLASH_CONCURRENCY", 1, 32)
    reasoning = dict(entry["reasoning"])
    reasoning["transport"] = for_engine(reasoning["transport"], engine)
    return Target(name, engine, c["socket"], c["alias"], files, server, reasoning)


def llama_model_args(target):
    args = ["--model", target.files["model"]]
    if "mmproj" in target.files:
        args += ["--mmproj", target.files["mmproj"]]
    effort = target.reasoning["server"]
    if effort == "off":
        args += ["--reasoning", "off", "--chat-template-kwargs", '{"reasoning_effort":"off"}']
    else:
        args += ["--reasoning-effort", effort]
    return args + ["--ctx-size", target.server["context"], "--offline"]


def serve_args(target):
    s, files = target.server, target.files
    sock = os.environ.get("QWEN_ENGINE_SOCKET")
    if not sock:
        sys.path.insert(0, str(Path(__file__).resolve().parent))
        from gateway_client import paths
        sock = str(paths()["protected"] / target.socket)
    check(sock.startswith("/") and Path(sock).name == target.socket and len(os.fsencode(sock)) < 104, "connector.socket")
    address = ["--host", ("unix:" if target.engine == "splash" else "") + sock]
    if target.engine == "splash":
        args = ["serve", "--model", target.local_name, "--served-model-name", target.alias,
                "--model-dir", files["model"]]
        for key, flag in (("draft", "--draft-model"), ("mmproj", "--mmproj")):
            if key in files:
                args += [flag, files[key]]
        effort = target.reasoning["server"]
        if "maxMemory" in s:
            args += ["--max-memory", s["maxMemory"]]
        args += address + ["--max-context", s["context"], "--max-concurrent-requests", s["parallel"],
                           "--default-reasoning-effort", "none" if effort == "off" else effort,
                           "--idle-release", s["sleepIdleSeconds"], "--offline"]
    else:
        args = llama_model_args(target) + ["--alias", target.alias] + address + ["--parallel", s["parallel"]]
        if "kvUnified" in s:
            args.append("--kv-unified" if s["kvUnified"] else "--no-kv-unified")
        for key, flag in (("flashAttention", "-fa"), ("batch", "-b"), ("ubatch", "-ub")):
            if key in s:
                args += [flag, s[key]]
        cache = s.get("cacheType", {})
        for key in ("k", "v"):
            if key in cache:
                args += ["-ct" + key, cache[key]]
        spec = s.get("speculative", {})
        if spec.get("type", "none") != "none":
            args += ["--spec-type", spec["type"]]
            for name in ("Match", "Min", "Max"):
                if "ngram" + name in spec:
                    args += ["--spec-ngram-mod-n-" + name.lower(), spec["ngram" + name]]
        args += ["--sleep-idle-seconds", s["sleepIdleSeconds"], "--ui-config-file", ROOT / "runtime/qwen-ui.json"]
    return args + s.get("args", [])


def main(args):
    if len(args) not in (1, 2) or args[0] != "serve-args":
        sys.exit("사용법 · model_config.py serve-args [모델 ID]")
    target = select(load_config(), args[1] if len(args) == 2 else None,
                    os.environ.get("QWEN4_SERVE_ENGINE"), os.environ.get("QWEN_MEMORY_MODE", "solo"))
    values = [target.engine] + serve_args(target)
    sys.stdout.buffer.write(b"".join(os.fsencode(str(int(v) if isinstance(v, float) else v)) + b"\0" for v in values))


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except ValueError as error:
        sys.exit(str(error))
