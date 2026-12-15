"""Read-only HTTPS transport for public registries from an otherwise offline CLI."""
import contextlib
import http.client
import http.server
import re
import secrets
import socket
import threading
import urllib.parse
import json
from pathlib import Path
import subprocess

HOSTS = {'npm': 'registry.npmjs.org', 'api': 'api.github.com', 'raw': 'raw.githubusercontent.com',
         'brew': 'formulae.brew.sh', 'git': 'github.com',
         'web': 'lite.duckduckgo.com', 'skillsearch': 'www.skills.sh'}
SEARCH_PATHS = {'web': 'lite/', 'skillsearch': 'api/search'}
CONTEXT7_ENV = 'QWEN4_CONTEXT7_API_URL'
CONTEXT7_READS = ('/api/v2/libs/search', '/api/v2/context')
REPO = r'[a-zA-Z0-9_.-]+/[a-zA-Z0-9_.-]+'
LIMIT = 128 * 1024 * 1024


class Handler(http.server.BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def relay(self):
        parts = self.path.split('/', 3)
        if len(parts) != 4 or parts[1] != self.server.key:
            return self.send_error(404)
        provider, path = parts[2:]
        # The project server runs inside Seatbelt. The host accepts only a
        # local URL and an inspection recipe, never a path, JS, or a command.
        if provider == 'inspect' and not path and self.command == 'POST' and self.server.inspector:
            try:
                size = int(self.headers.get('Content-Length', '0'))
                if not 0 < size < 2048:
                    raise ValueError()
                data = json.loads(self.rfile.read(size))
                if not isinstance(data, dict) or set(data) != {'url','kind'} or not all(isinstance(x, str) for x in data.values()):
                    raise ValueError()
            except (ValueError, TypeError):
                return self.send_error(400)
            if not self.server.checking.acquire(blocking=False):
                return self.send_error(429)
            try:
                runner = Path(__file__).resolve().parents[1] / 'visual/inspect.mjs'
                result = subprocess.run([self.server.inspector, str(runner), json.dumps(data)],
                    cwd=str(runner.parent), env={'HOME':self.server.home, 'PATH':'/usr/bin:/bin:/usr/sbin:/sbin'},
                    stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=44)
                if result.returncode or len(result.stdout)>4*1024*1024:
                    return self.send_error(502)
                self.send_response(200)
                self.send_header('Content-Type','application/json')
                self.end_headers()
                self.wfile.write(result.stdout)
            except (OSError, subprocess.TimeoutExpired):
                self.send_error(504)
            finally:
                self.server.checking.release()
            return
        url = urllib.parse.urlsplit('/' + path)
        if any(s in ('.', '..') for s in urllib.parse.unquote(url.path).split('/')):
            return self.send_error(400)
        host = HOSTS.get(provider)
        if provider in SEARCH_PATHS:
            if (self.command != 'GET' or path.partition('?')[0] != SEARCH_PATHS[provider]
                    or self.headers.get('Content-Length', '0') != '0' or len(path) > 1024):
                return self.send_error(403)
        if provider == 'context7' and self.server.context7:
            if (self.command != 'GET' or '/' + path.partition('?')[0] not in CONTEXT7_READS
                    or '#' in path or self.headers.get('Content-Length', '0') != '0'):
                return self.send_error(403)
            host = 'context7.com'
        if not host:
            return self.send_error(404)
        git = provider == 'git'
        if git and not re.fullmatch(REPO + r'\.git/(info/refs\?service=git-upload-pack|git-upload-pack)', path):
            return self.send_error(403)
        if self.command == 'POST' and not (git and path.endswith('/git-upload-pack')):
            return self.send_error(405)
        conn = http.client.HTTPSConnection(host, timeout=20)
        try:
            size = int(self.headers.get('Content-Length', '0'))
            if not 0 <= size <= 1024 * 1024:
                return self.send_error(413)
            headers = {'User-Agent': 'qwen-local-catalog/1', 'Accept': self.headers.get('Accept', '*/*')}
            for key in ('Git-Protocol', 'Content-Type'):
                if git and key in self.headers:
                    headers[key] = self.headers[key]
            if git and self.headers.get('Content-Encoding') == 'gzip':
                headers['Content-Encoding'] = 'gzip'
            conn.request(self.command, '/' + path, self.rfile.read(size) if size else None, headers)
            res = conn.getresponse()
            if 300 <= res.status < 400 or int(res.getheader('Content-Length') or 0) > LIMIT:
                return self.send_error(502)
            self.send_response(res.status)
            for key in ('Content-Type', 'Content-Length', 'Cache-Control', 'ETag'):
                if res.getheader(key):
                    self.send_header(key, res.getheader(key))
            self.end_headers()
            total = 0
            while True:
                block = res.read(65536)
                if not block:
                    break
                total += len(block)
                if total > LIMIT:
                    break
                self.wfile.write(block)
        except (OSError, ValueError, http.client.HTTPException):
            self.close_connection = True
        finally:
            conn.close()

    do_GET = do_POST = relay


@contextlib.contextmanager
def session_transport(command, env, context7=False):
    # Non-sandbox test harnesses do not need the relay.
    if '-p' not in command or command[0] != '/usr/bin/sandbox-exec':
        yield
        return
    with http.server.ThreadingHTTPServer(('127.0.0.1', 0), Handler) as server:
        server.key = secrets.token_urlsafe(24)
        server.context7 = context7
        server.inspector = None
        if env.get('QWEN4_SANDBOX_MODE') in ('developer', 'danger-full-access'):
            server.inspector = next((v[5:] for v in command if v.startswith('NODE=')),None)
            server.home = env['HOME']
            server.checking = threading.Lock()
            env['QWEN4_INSPECT_ENDPOINT'] = f'http://127.0.0.1:{server.server_port}/{server.key}/inspect/'
        port = server.server_port
        env['QWEN4_CATALOG_ENDPOINT'] = f'http://127.0.0.1:{port}/{server.key}'
        if context7:
            env[CONTEXT7_ENV] = env['QWEN4_CATALOG_ENDPOINT'] + '/context7/api'
        command[command.index('-p') + 1] += f'\n(allow network-outbound (remote tcp "localhost:{port}"))'
        stopped = threading.Event()

        def serve():
            while not stopped.is_set():
                server.handle_request()

        thread = threading.Thread(target=serve, daemon=True)
        thread.start()
        try:
            yield
        finally:
            stopped.set()
            with socket.create_connection(server.server_address, timeout=1):
                pass
            thread.join()
