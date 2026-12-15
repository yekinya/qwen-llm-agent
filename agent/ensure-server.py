"""Manage the selected local inference service before entering the agent sandbox."""
import fcntl
import json
import os
import signal
import socket
import subprocess
import sys
import time
from http.client import HTTPConnection, HTTPException
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PORT = 40401
CONFIG = ROOT / "runtime/engine"
MODEL = "Qwen4-35B-A3B-Q4_K_M"
SHARD = MODEL + "-00001-of-00003.gguf"
ENGINES = ("splash", "llama")


def selected():
    engine = CONFIG.read_text().strip()
    if engine not in ENGINES:
        raise ValueError(f"{CONFIG} 값은 splash 또는 llama여야 합니다.")
    return engine


def endpoint(path):
    conn = HTTPConnection("127.0.0.1", PORT, timeout=3)
    try:
        conn.request("GET", path)
        response = conn.getresponse()
        if response.status != 200:
            return None
        return json.load(response)
    finally:
        conn.close()


def listener():
    result = subprocess.run(["/usr/sbin/lsof", "-nP", "-t", "-a", f"-iTCP:{PORT}", "-sTCP:LISTEN"],
                            capture_output=True, text=True)
    if result.returncode == 1 and not result.stderr and not result.stdout:
        return None
    result.check_returncode()
    pids = set(result.stdout.split())
    if len(pids) == 1:
        pid = int(pids.pop())
        command = subprocess.run(["ps", "-ww", "-p", str(pid), "-o", "command="],
                                 capture_output=True, text=True).stdout.strip()
        if command.startswith(str(ROOT / "runtime/llama-server") + " "):
            return "llama", pid
        if " -m server.server " in command and " --served-model-name=qwen4" in command:
            prepared, marker, _ = command.split(" -m server.server ", 1)[1].partition(f" --model local/{MODEL} ")
            if marker and (Path(prepared) / "target" / SHARD).resolve() == ROOT / "models" / SHARD:
                return "splash", pid
    raise RuntimeError(f"{PORT} 포트를 이 프로젝트 밖의 프로세스가 사용 중입니다.")


def ready(engine):
    if engine == "splash":
        if (endpoint("/ready") or {}).get("status") != "ready":
            return False
        rows = (endpoint("/v1/models") or {}).get("data", [])
        return any(row.get("id") == "qwen4" and row.get("owned_by") == "splash" for row in rows)
    return (endpoint("/props") or {}).get("model_alias") == "qwen4"


def stop(server, idle_only=False):
    engine, pid = server
    if idle_only:
        if engine == "splash":
            status = endpoint("/status") or {}
            idle = status.get("active_requests") == [] and status.get("admission", {}).get("waiting") == 0
        else:
            slots = endpoint("/slots?no_wake=1")
            # Some llama builds omit slot data while asleep. Ask for a fresh
            # snapshot before deciding whether a switch can proceed.
            if not isinstance(slots, list):
                slots = endpoint("/slots")
            idle = bool(slots) and isinstance(slots, list) and all(s.get("is_processing") is False for s in slots)
        if not idle:
            raise RuntimeError("진행 중인 요청 또는 확인되지 않은 서버 상태가 있습니다. 작업이 끝난 뒤 전환하세요.")
    if listener() != server:
        raise RuntimeError("포트 소유 프로세스가 바뀌었습니다. 상태를 다시 확인하세요.")
    os.kill(pid, signal.SIGTERM)
    for _ in range(150):
        try:
            os.kill(pid, 0)
        except ProcessLookupError:
            return
        time.sleep(0.1)
    raise TimeoutError(f"{engine} 서버 종료를 기다리는 중입니다 (PID {pid}).")


def start(engine, existing=False):
    child = None
    if not existing:
        print(f"Qwen4 {engine} 서버 시작 · 127.0.0.1:{PORT}", file=sys.stderr, flush=True)
        with (ROOT / "server.log").open("ab") as log:
            child = subprocess.Popen([str(ROOT / "run.sh"), "serve"], cwd=ROOT, stdin=subprocess.DEVNULL,
                                     stdout=log, stderr=log, start_new_session=True,
                                     env={**os.environ, "QWEN4_SERVE_ENGINE": engine})
    try:
        deadline = time.monotonic() + 180
        while time.monotonic() < deadline:
            if child is not None and child.poll() is not None:
                break
            try:
                if ready(engine):
                    owner = listener()
                    if owner and owner[0] == engine and (child is None or owner[1] == child.pid):
                        return
                    raise RuntimeError("추론 포트의 서버 소유자를 확인할 수 없습니다.")
            except (ConnectionError, socket.timeout, TimeoutError, HTTPException):
                pass
            time.sleep(0.4)
        raise RuntimeError(f"{engine} 서버 준비 실패 · {ROOT / 'server.log'}")
    except BaseException:
        if child is not None and child.poll() is None:
            child.terminate()
            child.wait(timeout=20)
        raise


def select_engine(engine, current):
    previous = selected()
    if current and current[0] != engine:
        stop(current, idle_only=True)
    reuse = bool(current and current[0] == engine)
    try:
        start(engine, existing=reuse)
        if engine != previous:
            temp = CONFIG.with_suffix(".tmp")
            temp.write_text(engine + "\n")
            temp.replace(CONFIG)
    except Exception:
        if current and not reuse:
            running = listener()
            if running and running[0] == engine:
                stop(running, idle_only=True)
            start(current[0])
        raise


def main(args):
    with (ROOT / "run.sh").open("rb") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        current = listener()
        if args == ["stop"]:
            if current:
                stop(current)
            return
        if args in (["engine"], ["engine", "status"]):
            print(f"기본 엔진 {selected()} · 실행 엔진 {current[0] if current else '종료'} · 127.0.0.1:{PORT}")
            return
        if not args:
            engine = selected()
            if current and current[0] != engine:
                raise RuntimeError(f"실행 중인 엔진은 {current[0]}입니다. Mac 터미널에서 qwen engine {engine} 명령으로 전환하세요.")
            start(engine, existing=bool(current))
        elif len(args) == 2 and args[0] == "engine" and args[1] in ENGINES:
            select_engine(args[1], current)
            print(f"기본 엔진 {args[1]} · 실행 엔진 {args[1]} · 127.0.0.1:{PORT}")
        else:
            raise ValueError("사용법: qwen engine [status|splash|llama]")


if __name__ == "__main__":
    try:
        main(sys.argv[1:])
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError, HTTPException) as error:
        sys.exit(str(error))
