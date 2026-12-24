"""Serialize first launch and configuration changes outside the session sandbox."""
import fcntl
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

sys.path.insert(0, str(Path(__file__).resolve().parent))
from gateway_client import Client
from model_config import ROOT, config_path, load_config, select

LOGS = ROOT / "log/server"
MODEL = ROOT / "agent/model"


def connect(start, kind="admin"):
    try:
        return Client(kind)
    except (FileNotFoundError, ConnectionRefusedError):
        if not start:
            return None
    node = shutil.which("node") or "/opt/homebrew/bin/node"
    # Preserve the former run.sh serve notification bootstrap on first launch.
    boot = subprocess.run([sys.executable, "-IB", str(ROOT / "agent/life/service.py"), "boot", node])
    if boot.returncode:
        print("개인 알림 서비스 초기화 실패 · qwen life status 확인", file=sys.stderr)
    read, write = os.pipe()
    try:
        subprocess.Popen([sys.executable, "-IB", str(MODEL / "log-roll.py"), str(LOGS)], stdin=read,
                         stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True, cwd=ROOT)
        child = subprocess.Popen([node, str(MODEL / "gateway/server.mjs")],
                                 cwd=ROOT, stdin=subprocess.DEVNULL, stdout=write, stderr=write, start_new_session=True,
                                 env={**os.environ, "QWEN4_MODELS_FILE": str(config_path())})
    finally:
        os.close(read)
        os.close(write)
    for _ in range(100):
        if child.poll() is not None:
            break
        time.sleep(0.1)
        try:
            return Client()
        except (FileNotFoundError, ConnectionRefusedError):
            pass
    raise RuntimeError(f"모델 게이트웨이 시작 실패 · {LOGS}")


def save(config, expected):
    path = config_path()
    if load_config() != expected:
        raise RuntimeError("전환 중 설정이 변경되었습니다.")
    with tempfile.NamedTemporaryFile(dir=path.parent, prefix=path.name+".", delete=False, mode="w", encoding="utf-8") as out:
        temp = Path(out.name)
        json.dump(config, out, ensure_ascii=False, indent=2)
        out.write("\n")
        os.fchmod(out.fileno(), path.stat().st_mode & 0o777)
    try:
        temp.replace(path)
    finally:
        temp.unlink(missing_ok=True)


def switch(client, config, target):
    import copy
    updated = copy.deepcopy(config)
    updated["default"] = target.model
    updated["models"][target.model]["connector"]["engine"] = target.engine
    save(updated, config)
    try:
        client.request("model.control", {"action": "default", "model": target.model})
    except Exception as error:
        save(config, updated)
        if str(error) != "busy":
            client.request("model.control", {"action": "default", "model": config["default"]})
        raise


def status(client, config):
    if not client:
        print(f"기본 {select(config)} · 게이트웨이 종료")
        return
    info = client.request("model.status")
    print("기본", info["default"], "· model.sock · 연결", info["connections"], ", ".join(info["clients"]))
    for m in info["models"]:
        print(m["model"], m["engine"], m["status"], m["mode"] or "-", "· 처리", m["active"], "대기", m["queue"],
              "동시", m["concurrency"], "컨텍스트", m["context"],
              "·", str(m["progress"])+"%", m.get("error", ""))


def main(args):
    with (ROOT / "run.sh").open("rb") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        config = load_config()
        query = args[:1] in (["model"], ["engine"]) and args[1:] in ([], ["status"])
        target = None
        if args and not query and args not in (["stop"], ["model", "rotate-key"]):
            if len(args) != 2 or args[0] not in ("model", "engine"):
                raise ValueError("qwen model [status|rotate-key|ID] · qwen engine [status|splash|llama]")
            target = select(config, **{args[0]: args[1]})
        client = connect(False, "status") if query else connect(args != ["stop"])
        try:
            if query:
                status(client, config)
            elif args == ["stop"]:
                if client:
                    client.request("model.control", {"action": "shutdown"})
            elif args == ["model", "rotate-key"]:
                client.request("model.control", {"action": "rotate-key"})
                print("모델 키 교체 완료")
            elif target:
                switch(client, config, target)
                status(client, load_config())
            else:
                info = client.request("model.status")
                if not any(m["status"] in ("ready", "loading", "sleeping") for m in info["models"]):
                    client.request("model.control", {"action": "load"})
        finally:
            if client:
                client.close()


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        sys.exit(str(error))
