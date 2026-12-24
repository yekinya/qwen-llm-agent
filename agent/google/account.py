"""The owner's Google account, connected once for Gmail, Drive, Calendar, Contacts and Tasks.

Google needs an OAuth client for any program that reads these services. Without
one bundled, the owner makes a desktop client once in Google Cloud and downloads
its JSON; it is found in Downloads, Desktop or Documents and kept in the vault.
The browser consent happens in the owner's default browser. The refresh token
stays in the vault and the worker; sessions get rows, never the token.
"""
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'private'))
import vault

AGENT = Path(__file__).resolve().parent.parent
WORKER = AGENT / 'google' / 'worker.mjs'
CLIENT_NAME = re.compile(r'client_secret_[\w.-]+\.apps\.googleusercontent\.com\.json|client_secret[\w .()-]*\.json|credentials[\w .()-]*\.json')
SERVICES = ('mail', 'drive', 'upload', 'calendar', 'contacts', 'tasks')
SETUP = [
    ('1. 프로젝트 만들기', 'https://console.cloud.google.com/projectcreate'),
    ('2. API 켜기 (Gmail·Drive·Calendar·People·Tasks 한 번에)',
     'https://console.cloud.google.com/flows/enableapi?apiid=gmail.googleapis.com,drive.googleapis.com,calendar-json.googleapis.com,people.googleapis.com,tasks.googleapis.com'),
    ('3. 앱 정보 (앱 이름, 지원 이메일)', 'https://console.cloud.google.com/auth/branding'),
    ('4. 대상 · 외부 · "앱 게시"로 프로덕션 전환 (테스트 상태면 7일마다 다시 승인해야 함)', 'https://console.cloud.google.com/auth/audience'),
    ('5. 클라이언트 만들기 · 유형 "데스크톱 앱" · 만든 뒤 JSON 다운로드', 'https://console.cloud.google.com/auth/clients/create'),
]


def home():
    return vault.ROOT.parent


def client_files():
    """Downloaded desktop clients, newest first. Only the owner's own small JSON files with an 'installed' client."""
    found = []
    for folder in ('Downloads', 'Desktop', 'Documents'):
        base = home() / folder
        try:
            names = os.listdir(base)
        except OSError:
            continue
        for name in names:
            if not CLIENT_NAME.fullmatch(name):
                continue
            path = base / name
            try:
                st = path.lstat()
                if not path.is_file() or path.is_symlink() or st.st_uid != os.getuid() or st.st_size > 32768:
                    continue
                installed = json.loads(path.read_text()).get('installed') or {}
            except (OSError, ValueError, AttributeError):
                continue
            if installed.get('client_id') and installed.get('client_secret'):
                found.append((st.st_mtime, path, {'client_id': installed['client_id'], 'client_secret': installed['client_secret']}))
    return [(p, c) for _, p, c in sorted(found, key=lambda x: -x[0])]


def account(node):
    try:
        with vault.records(node) as db:
            return db.get('google')
    except FileNotFoundError:
        return None


def save(node, row):
    with vault.records(node, True) as db:
        if row is None:
            db.pop('google', None)
        else:
            db['google'] = row


def worker(node, payload, timeout=60):
    proc = subprocess.run([node, str(WORKER)], input=json.dumps(payload).encode(), cwd=str(AGENT),
                          env={**vault.CLEAN, **({'QWEN4_GOOGLE_FAKE': os.environ['QWEN4_GOOGLE_FAKE']} if os.environ.get('QWEN4_GOOGLE_FAKE_TEST') == '1' else {})},
                          capture_output=True, timeout=timeout)
    if proc.returncode or not proc.stdout:
        return {'ok': False, 'reason': 'provider'}
    return json.loads(proc.stdout)


def public(row):
    return {'connected': bool(row and row.get('credentials')), 'email': (row or {}).get('email', ''),
            'services': (row or {}).get('services', []), 'verified': (row or {}).get('verified', ''),
            'client': bool(row and row.get('client'))}


def desktop_app():
    drive = sorted(str(p) for p in (home() / 'Library' / 'CloudStorage').glob('GoogleDrive-*')) if sys.platform == 'darwin' else []
    return {'driveApp': Path('/Applications/Google Drive.app').exists(), 'driveFolders': drive}


def status(server, data):
    row = account(server.node)
    result = {**public(row), **desktop_app(), 'clientFiles': [str(p) for p, _ in client_files()][:3]}
    if row and row.get('credentials'):
        check = worker(server.node, {'op': 'status', 'credentials': row['credentials']})
        if check.get('reason') == 'expired':
            row.pop('credentials', None)
            save(server.node, row)
            result.update(connected=False, expired=True)
        elif check.get('ok'):
            result['checks'] = check['checks']
        else:
            result['reason'] = check.get('reason')
    return result


def setup(server, data):
    # The pages open on the owner's screen at most once in ten minutes, however often a session asks.
    mark = vault.ROOT / 'google-setup-opened'
    recent = mark.exists() and time.time() - mark.stat().st_mtime < 600
    opened = bool(data.get('open', True)) and not recent
    if opened:
        vault.ROOT.mkdir(mode=0o700, exist_ok=True)
        mark.touch()
        for _, url in SETUP:
            subprocess.run(['/usr/bin/open' if sys.platform == 'darwin' else '/usr/bin/xdg-open', url], capture_output=True, timeout=10)
            time.sleep(0.4)
    return {'steps': [{'label': label, 'url': url} for label, url in SETUP], 'opened': opened}


def connect(server, data):
    row = account(server.node) or {}
    client = row.get('client')
    picked = None
    if data.get('new_client') or not client:
        files = client_files()
        if not files:
            return {**public(row), 'ok': False, 'reason': 'setup', **{k: v for k, v in setup(server, {'open': data.get('open_setup', True)}).items() if k in ('steps', 'opened')}}
        picked, client = files[0]
    result = worker(server.node, {'op': 'connect', 'client': client, **({'open': False} if data.get('_test') and os.environ.get('QWEN4_GOOGLE_FAKE_TEST') == '1' else {})}, timeout=200)
    if not result.get('ok'):
        return {**public(row), 'ok': False, 'reason': result.get('reason'), **({'clientFile': str(picked)} if picked else {})}
    row = {'client': client, 'credentials': result['credentials'], 'services': result['services'], 'email': result.get('email', ''),
           'verified': time.strftime('%Y-%m-%dT%H:%M:%S')}
    save(server.node, row)
    with_history(server.node, True, 'connect')
    return {**public(row), 'ok': True, **({'clientFile': str(picked)} if picked else {})}


def with_history(node, ok, method, reason=None):
    try:
        vault.note_access(node, {'kind': 'google', 'target': 'google', 'method': method, 'ok': ok, **({'reason': reason} if reason else {})})
    except Exception:
        pass


def disconnect(server, data):
    row = account(server.node)
    if row:
        row.pop('credentials', None)
        row['services'] = []
        save(server.node, row)
    return {'ok': True, **public(row)}


def use(server, data, op):
    row = account(server.node)
    if not row or not row.get('credentials'):
        return {'ok': False, 'reason': 'connect', **public(row)}
    args = data.get('args') or {}
    if not isinstance(args, dict) or len(json.dumps(args)) > 2000:
        raise ValueError()
    result = worker(server.node, {'op': op, 'credentials': row['credentials'], 'args': args}, timeout=90)
    if result.get('reason') == 'expired':
        row.pop('credentials', None)
        save(server.node, row)
    return result


OPS = {'status': status, 'setup': setup, 'connect': connect, 'disconnect': disconnect,
       **{op: (lambda op: lambda server, data: use(server, data, op))(op)
          for op in ('mail', 'mail-read', 'drive', 'drive-read', 'calendar', 'contacts', 'tasks')}}


def google(server, data):
    op = data.pop('op', None)
    if op not in OPS:
        raise ValueError()
    return OPS[op](server, data)


def shared(node, scope):
    """The connected account's credentials when they cover a scope, for the life plugins of any project."""
    row = account(node)
    if not row or not row.get('credentials'):
        return None
    granted = {'https://www.googleapis.com/auth/' + s for s in (
        {'mail': 'gmail.readonly', 'drive': 'drive.readonly', 'upload': 'drive.file', 'calendar': 'calendar.readonly',
         'contacts': 'contacts.readonly', 'tasks': 'tasks.readonly'}[k] for k in row.get('services', []))}
    return row['credentials'] if scope in granted else None


if __name__ == '__main__':
    # The owner's terminal, outside any session: qwen google works the same there.
    class Owner:
        node = sys.argv[1]
    try:
        print(json.dumps(google(Owner, json.loads(sys.argv[2])), ensure_ascii=False))
    except (ValueError, TypeError):
        print(json.dumps({'ok': False, 'reason': 'input'}))
