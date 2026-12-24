"""The life process owns this child and its short-lived inbox capability."""
import hmac
import os
from pathlib import Path
import secrets
import subprocess
import time

from engine import notify, report, rows_from
from storage import AGENT, gui_env, project_key


class Supervisor:
    def __init__(self, node, socket_path, clock=time.monotonic):
        self.node, self.socket_path, self.clock = node, socket_path, clock
        self.child = None
        self.failures = self.retry = 0
        self.project = project_key(AGENT.parent)
        self.token = secrets.token_hex(32)

    def failed(self, now):
        self.child = None
        self.retry = now + min(300, 2 ** min(self.failures, 9))
        self.failures += 1

    def tick(self):
        now = self.clock()
        if self.child:
            if self.child.poll() is None:
                if now - self.started >= 60:
                    self.failures = 0
            else:
                self.failed(now)
            return
        if now < self.retry:
            return
        env = gui_env()
        env['PATH'] = str(Path(self.node).parent) + ':/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin'
        for name in ('XDG_RUNTIME_DIR', 'DBUS_SESSION_BUS_ADDRESS', 'QWEN_HUB_HOME', 'QWEN_SPOKE_PROFILE'):
            if name in os.environ:
                env[name] = os.environ[name]
        self.token = secrets.token_hex(32)
        env.update(QWEN_HUB_LIFE_SOCKET=self.socket_path, QWEN_HUB_LIFE_TOKEN=self.token)
        try:
            self.child = subprocess.Popen([self.node, str(AGENT/'hub/hub.mjs')], env=env, cwd=AGENT,
                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
            self.started = now
        except OSError:
            self.failed(now)

    def status(self):
        if self.child and self.child.poll() is None:
            return '허브 실행 중 · PID ' + str(self.child.pid)
        return '허브 재시작 대기 · %d초' % max(0, self.retry - self.clock() + 0.99)

    def close(self):
        if self.child and self.child.poll() is None:
            self.child.terminate()
            try:
                self.child.wait(timeout=8)
            except subprocess.TimeoutExpired:
                self.child.kill()
                self.child.wait()

    def receive(self, req, store, alert):
        if not hmac.compare_digest(req['token'], self.token):
            raise ValueError()
        if req['action'] == 'clock':
            state = store.read(self.project)
            return dict(zone=state['zone'], morning=state['morning'])
        if req['action'] != 'notify' or len(req['key']) != 64:
            raise ValueError()
        now = int(time.time())
        with store.edit(self.project) as state:
            state['sent'] = {k:v for k,v in state['sent'].items() if now-v < 8*86400}
            key = 'hub/'+req['key']
            if key in state['sent']:
                return dict(ok=True)
            rows = rows_from(req.get('details', []))
            ref = report(state, dict(private=True, created=now, rows=rows, plan=['업무 분류'], results={})) if rows else None
            changed = notify(state, key, req['title'], now, ref)
        if changed:
            alert()
        return dict(ok=True)
