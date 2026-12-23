"""The work browser on the host: one live browser per site, kept open between the session's commands.

A command reaches the browser of its site (or of the site used last), and the browser state it sends back after
each command is kept in the vault, so a login lasts beyond the browser and the session. Nothing secret is typed here.
"""
import json
import queue
import re
import subprocess
import threading
import time
from pathlib import Path

OPS = {'open', 'do', 'look', 'find', 'show', 'hide', 'close'}
MOST = 3                      # live browsers at once; the one used longest ago closes first
SECRET = re.compile(r'secret:[A-Za-z][A-Za-z0-9_-]{0,39}\.(?:user|password)|\[private:(?:user|password|email|phone):p[0-9a-f]{16}\]')


class Live:
    def __init__(self, server, site, url, show):
        import vault
        self.server, self.site, self.used, self.lock = server, site, time.time(), threading.Lock()
        self.replies, self.ids = queue.Queue(), 0
        try:
            state = vault.read_state(server.node, vault.site_state(site))
        except Exception:
            state = None
        self.saved = bool(state and state.get('cookies'))
        self.verified = None
        try:
            with vault.records(server.node) as stored:
                self.verified = (stored.get('sites', {}).get(site) or {}).get('verified')
        except Exception:
            pass
        runner = Path(__file__).resolve().parents[1] / 'visual/live.mjs'
        self.proc = subprocess.Popen([server.inspector, str(runner)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, cwd=str(runner.parent), env={'HOME': server.home, 'PATH': '/usr/bin:/bin:/usr/sbin:/sbin',
                'QWEN4_RUNTIME': getattr(server, 'runtime_profile', '')})
        self.write({'url': url, **({'state': state} if state else {}), **({'show': True} if show else {})})
        self.reader = threading.Thread(target=self.read, daemon=True)
        self.reader.start()

    def write(self, message):
        self.proc.stdin.write((json.dumps(message, ensure_ascii=False) + '\n').encode())
        self.proc.stdin.flush()

    def read(self):
        import vault
        for line in self.proc.stdout:
            try:
                message = json.loads(line)
            except ValueError:
                continue
            if message.get('event') == 'state' and isinstance(message.get('state'), dict):
                # Kept after every command and on the keep-alive visits: the login outlives this browser.
                try:
                    vault.write_state(self.server.node, vault.site_state(self.site), message['state'])
                    if '://127.0.0.1' not in message.get('url', '') and '://localhost' not in message.get('url', ''):
                        vault.note_page(self.server.node, self.site, message['url'], message.get('title'))
                except Exception:
                    pass
            elif message.get('event') == 'failed':
                self.replies.put({'ok': False, 'error': message.get('error') or '작업 브라우저를 시작하지 못했습니다'})
            elif 'id' in message:
                self.replies.put(message)
        self.replies.put({'ok': False, 'error': '작업 브라우저가 닫혔습니다 · 같은 사이트를 qwen browser open 으로 다시 여세요', 'closed': True})

    def call(self, message, timeout=170):
        with self.lock:
            self.used = time.time()
            self.ids += 1
            ident = self.ids
            try:
                self.write({**message, 'id': ident})
            except (OSError, ValueError):
                return {'ok': False, 'error': '작업 브라우저가 닫혔습니다 · qwen browser open 으로 다시 여세요', 'closed': True}
            end = time.time() + timeout
            while True:
                try:
                    reply = self.replies.get(timeout=max(0.1, end - time.time()))
                except queue.Empty:
                    return {'ok': False, 'error': '작업 브라우저 응답 시간 초과'}
                if reply.get('id') in (ident, None):
                    self.used = time.time()
                    return reply

    def alive(self):
        return self.proc.poll() is None

    def close(self):
        if self.alive():
            self.call({'op': 'close'}, timeout=20)
        try:
            self.proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            self.proc.kill()
        # The state sent just before the browser ended is written by the reader; let it finish.
        if self.reader.is_alive():
            self.reader.join(timeout=5)


def live_request(server, data, site_of):
    """One command of the session for a work browser. Returns what the session may see: no state, no values."""
    op = data.get('op')
    if op not in OPS or not set(data) <= {'op', 'url', 'steps', 'text', 'target', 'show'}:
        raise ValueError()
    if SECRET.search(json.dumps(data.get('steps', []), ensure_ascii=False)):
        return {'ok': False, 'error': '작업 브라우저에는 보관 값을 입력하지 않습니다 · 로그인은 qwen browser login 주소'}
    browsers = server.__dict__.setdefault('live', {})
    for key in [k for k, b in browsers.items() if not b.alive()]:
        browsers.pop(key)
    if op == 'open':
        url = data.get('url')
        site = site_of(url, True) if isinstance(url, str) and len(url) <= 2048 and re.match(r'https?://', url) else None
        if not site:
            raise ValueError()
        if site not in browsers:
            while len(browsers) >= MOST:
                oldest = min(browsers, key=lambda k: browsers[k].used)
                browsers.pop(oldest).close()
            browsers[site] = Live(server, site, url, data.get('show') is True)
        server.live_last = site
        reply = browsers[site].call({'op': 'open', 'url': url})
        reply['login'] = {'saved': browsers[site].saved, **({'verified': browsers[site].verified} if browsers[site].verified else {})}
        if data.get('show') is True and reply.get('ok') and not reply.get('shown'):
            reply = {**reply, **browsers[site].call({'op': 'show'})}
    else:
        site = getattr(server, 'live_last', None)
        if not site or site not in browsers:
            return {'ok': False, 'error': '열린 작업 브라우저가 없습니다 · 먼저 qwen browser open 주소 로 여세요'}
        if op == 'close':
            browsers.pop(site).close()
            return {'ok': True, 'site': site, 'closed': True}
        reply = browsers[site].call({k: v for k, v in data.items() if k != 'show'})
    if reply.get('closed'):
        browsers.pop(site, None)
    return {**{k: v for k, v in reply.items() if k not in ('id', 'state')}, 'site': site}


def live_cookies(server, site, state):
    """A login finished elsewhere (the owner's own browser): the open work browser of that site takes its cookies."""
    browser = getattr(server, 'live', {}).get(site)
    if browser and browser.alive() and state:
        threading.Thread(target=browser.call, args=({'op': 'cookies', 'state': state}, 30), daemon=True).start()
