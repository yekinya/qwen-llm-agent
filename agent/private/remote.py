"""The owner's servers, repositories and devices, reached from the host.

A session names a target and what to do there. Keys, passwords and tokens are
found or asked for here, kept in the vault once they worked, and never returned.
"""
import contextlib
import json
import os
from pathlib import Path
import re
import secrets as random
import shlex
import subprocess
import time
import threading
import urllib.parse

import vault

TARGET = re.compile(r'(?:([A-Za-z0-9._-]{1,64})@)?([A-Za-z0-9][A-Za-z0-9.-]{0,252})')
LIMIT = 256 * 1024
BASE = ['-o', 'StrictHostKeyChecking=accept-new', '-o', 'ConnectTimeout=10', '-o', 'NumberOfPasswordPrompts=1',
        '-o', 'ServerAliveInterval=15']
DENIED = re.compile(r'Permission denied|Too many authentication failures|incorrect passphrase|No more authentication methods', re.I)
SKIP = {'config', 'known_hosts', 'known_hosts.old', 'authorized_keys', 'agent', 'environment'}


def home():
    return vault.ROOT.parent


def clean_env():
    env = {'HOME': str(home()), 'PATH': '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin', 'LANG': 'en_US.UTF-8'}
    if os.environ.get('SSH_AUTH_SOCK'):
        env['SSH_AUTH_SOCK'] = os.environ['SSH_AUTH_SOCK']
    return env


def keys():
    """Key files and hosts the owner already uses: paths and names, never contents."""
    root, found, targets, hosts = home(), {}, [], []

    def add(path, where):
        try:
            path = Path(os.path.expanduser(str(path)))
            if str(path) in found or not path.is_file() or path.stat().st_size > 20000:
                return
            with path.open('rb') as file:
                if b'PRIVATE KEY' not in file.read(80):
                    return
        except OSError:
            return
        locked = subprocess.run(['/usr/bin/ssh-keygen', '-y', '-P', '', '-f', str(path)], capture_output=True, timeout=5).returncode != 0
        found[str(path)] = {'path': str(path), 'from': where, 'passphrase': locked}

    with contextlib.suppress(OSError):
        for path in sorted((root / '.ssh').iterdir()):
            if path.name not in SKIP and not path.name.endswith('.pub'):
                add(path, '~/.ssh')
    for folder in ('', 'Downloads', 'Documents', 'Desktop', '.aws', 'keys', '.keys', '.ssh/keys'):
        with contextlib.suppress(OSError):
            for path in sorted((root / folder).iterdir()):
                if path.suffix in ('.pem', '.key', '.ppk'):
                    add(path, '~/' + folder if folder else '~')
    with contextlib.suppress(OSError):
        name = None
        for line in (root / '.ssh' / 'config').read_text(errors='replace').splitlines():
            parts = line.strip().split(None, 1)
            if len(parts) != 2:
                continue
            key, value = parts[0].lower(), parts[1].strip()
            if key == 'host' and '*' not in value:
                name = value.split()[0]
                hosts.append({'name': name})
            elif name and key in ('hostname', 'user', 'port'):
                hosts[-1][key] = value
            elif key == 'identityfile':
                add(value.strip('"'), '~/.ssh/config')
    for history in ('.zsh_history', '.bash_history'):
        with contextlib.suppress(OSError):
            for line in (root / history).read_text(errors='replace').splitlines()[-4000:]:
                line = line.split(';', 1)[-1] if line.startswith(': ') else line
                if not re.match(r'\s*(?:ssh|scp|sftp|rsync)\b', line):
                    continue
                for match in re.finditer(r'-i\s+(\S+)', line):
                    add(match[1].strip('"\''), '명령 이력')
                for match in re.finditer(r'(?<![\w/.-])([A-Za-z0-9._-]{1,32}@[A-Za-z0-9][A-Za-z0-9.-]{1,120})(?=[\s:]|$)', line):
                    if match[1] not in targets:
                        targets.append(match[1])
    return {'keys': list(found.values()), 'hosts': hosts[:40], 'recent': targets[-20:]}


def askpass():
    """One small program answers ssh and git. It reads the value from a file only the host can open."""
    vault.ROOT.mkdir(mode=0o700, exist_ok=True)
    path = vault.ROOT / 'askpass.sh'
    text = ('#!/bin/sh\n# Answers a passphrase, password or token prompt for one host.\n'
            'case "$1" in\n  Username*) case "$1" in *"$QWEN_ASK_HOST"*) cat "$QWEN_ASK_USER" 2>/dev/null;; esac;;\n'
            '  *) case "$1" in *"$QWEN_ASK_HOST"*) cat "$QWEN_ASK_FILE" 2>/dev/null;; esac;;\nesac\n')
    if not path.exists() or path.read_text() != text:
        path.write_text(text)
    path.chmod(0o700)
    return str(path)


@contextlib.contextmanager
def asking(secret, user='', host=''):
    files = []
    try:
        env = {'SSH_ASKPASS': askpass(), 'GIT_ASKPASS': askpass(), 'SSH_ASKPASS_REQUIRE': 'force', 'DISPLAY': ':0', 'QWEN_ASK_HOST': host}
        for name, value in (('QWEN_ASK_FILE', secret), ('QWEN_ASK_USER', user)):
            path = vault.ROOT / ('ask-' + random.token_hex(12))
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
            with os.fdopen(fd, 'w') as file:
                file.write(value + '\n')
            files.append(path)
            env[name] = str(path)
        yield env
    finally:
        for path in files:
            with contextlib.suppress(OSError):
                path.unlink()


def stored(node, name):
    try:
        with vault.records(node) as data:
            return dict(data.get('remotes', {}).get(name) or {}) or None
    except FileNotFoundError:
        return None


def remember(node, name, **row):
    with vault.records(node, True) as data:
        data.setdefault('remotes', {})[name] = {**{k: v for k, v in row.items() if v is not None}, 'name': name, 'verified': vault.now()}


def forget(node, name):
    with contextlib.suppress(FileNotFoundError):
        with vault.records(node, True) as data:
            return data.get('remotes', {}).pop(name, None) is not None
    return False


def run(command, env, cwd=None, data=None, timeout=120, hide=()):
    try:
        proc = subprocess.run(command, env=env, cwd=cwd, input=data, capture_output=True, timeout=timeout,
                              **({} if data is not None else {'stdin': subprocess.DEVNULL}))
        code, out, err = proc.returncode, proc.stdout, proc.stderr
    except subprocess.TimeoutExpired as late:
        code, out, err = 124, late.stdout or b'', (late.stderr or b'') + b'\n' + str(timeout).encode() + b's timeout'
    text = lambda raw: raw[-LIMIT:].decode('utf-8', 'replace')
    out, err = text(out), text(err)
    for value in hide:
        if value and len(value) >= 3:
            out, err = out.replace(value, '[보관 값]'), err.replace(value, '[보관 값]')
    return code, out, err


def ssh(server, data, sftp=False):
    target, port, command = data.get('target'), data.get('port'), data.get('command')
    match = isinstance(target, str) and TARGET.fullmatch(target)
    if (not match or not (port is None or isinstance(port, int) and 0 < port < 65536)
            or not (sftp or isinstance(command, str) and 0 < len(command) <= 8000)):
        raise ValueError()
    lines = data.get('batch') if sftp else None
    if sftp and (not isinstance(lines, list) or not lines or len(lines) > 40
                 or not all(isinstance(line, str) and 0 < len(line) <= 600 and not line.lstrip().startswith('!') and '\n' not in line for line in lines)):
        raise ValueError()
    name = target + (':' + str(port) if port else '')
    entry, pending = stored(server.node, name), server.remote_pending.get(name)
    secret = (pending or entry or {}).get('secret')
    found = keys()['keys']
    # Few connections, several keys each: a server counts refused logins and shuts out a caller that makes many.
    open_keys = [key['path'] for key in found if not key['passphrase']][:4]
    locked = [key['path'] for key in found if key['passphrase']][:3]
    attempts = []
    named = data.get('key')
    if named is not None:
        # A key file the owner pointed at comes first.
        path = os.path.realpath(os.path.expanduser(named)) if isinstance(named, str) and 0 < len(named) <= 1000 else ''
        try:
            with open(path, 'rb') as file:
                usable = b'PRIVATE KEY' in file.read(80)
        except OSError:
            usable = False
        if not usable:
            return {'ok': False, 'code': 2, 'stdout': '', 'stderr': '키 파일이 아닙니다 · ' + str(named)[:200], 'reason': 'key'}
        closed = subprocess.run(['/usr/bin/ssh-keygen', '-y', '-P', '', '-f', path], capture_output=True, timeout=5).returncode != 0
        if not closed or secret:
            attempts.append(([path], secret if closed else None, 'key+passphrase' if closed else 'key'))
        elif path not in locked:
            locked.insert(0, path)
    if entry and entry.get('keys'):
        attempts.append((entry['keys'], secret if entry.get('method') == 'key+passphrase' else None, entry.get('method', 'key')))
    attempts.append(([], None, 'agent'))            # the agent, ~/.ssh/config and the default identities
    if open_keys:
        attempts.append((open_keys, None, 'key'))
    if secret:
        if locked:
            attempts.append((locked, secret, 'key+passphrase'))
        attempts.append(([], secret, 'password'))
    # sftp -b turns prompts off, which would also silence the passphrase helper. The first value given wins.
    program = ['/usr/bin/sftp', '-o', 'BatchMode=no', '-b', '-'] if sftp else ['/usr/bin/ssh']
    tried, last = set(), ''
    for paths, value, method in attempts:
        if (tuple(paths), value, method) in tried:
            continue
        tried.add((tuple(paths), value, method))
        options = list(BASE) + ((['-P', str(port)] if sftp else ['-p', str(port)]) if port else [])
        if paths:
            options += [part for path in paths for part in ('-i', path)] + ['-o', 'IdentitiesOnly=yes']
        if method == 'password':
            options += ['-o', 'PubkeyAuthentication=no', '-o', 'PreferredAuthentications=password,keyboard-interactive']
        with (asking(value) if value else contextlib.nullcontext({'SSH_ASKPASS_REQUIRE': 'never'})) as extra:
            if not value:
                options += ['-o', 'BatchMode=yes']
            code, out, err = run(program + options + [target] + ([] if sftp else ['--', command]), {**clean_env(), **extra},
                                 cwd=server.flow_project, data=('\n'.join(lines) + '\n').encode() if sftp else None, hide=(secret,))
        refused = code == 255 and DENIED.search(err)
        if refused:
            last = err.strip().splitlines()[-1][:200] if err.strip() else ''
            continue
        if code == 255 and not sftp or sftp and code == 255 and re.search(r'Connection (?:refused|timed out|closed)|Could not resolve|No route', err):
            vault.note_access(server.node, dict(kind='sftp' if sftp else 'ssh', target=name, method=method, ok=False, reason='connect'))
            return {'ok': False, 'code': code, 'stdout': out, 'stderr': err, 'reason': 'connect'}
        if value and method == 'key+passphrase' and not (entry and entry.get('keys') == paths):
            # Keep only the key that opened the door, not every locked key that was offered.
            paths = [p for p in paths if subprocess.run(['/usr/bin/ssh-keygen', '-y', '-P', value, '-f', p], capture_output=True, timeout=5).returncode == 0] or paths
        # Connected. Keep how, so the next request needs no question.
        remember(server.node, name, kind='ssh', target=target, port=port, method=method, keys=paths or None, secret=value)
        server.remote_pending.pop(name, None)
        vault.note_access(server.node, dict(kind='sftp' if sftp else 'ssh', target=name, method=method, ok=True))
        return {'ok': code == 0, 'code': code, 'stdout': out, 'stderr': err, 'method': method}
    dropped = bool(secret) and (forget(server.node, name) or bool(server.remote_pending.pop(name, None)))
    vault.note_access(server.node, dict(kind='sftp' if sftp else 'ssh', target=name, method='none', ok=False, reason='auth'))
    return {'ok': False, 'need': 'secret', 'name': name, 'dropped': dropped, 'tried': len(tried), 'stderr': last}


GH = next((p for p in ('/opt/homebrew/bin/gh', '/usr/local/bin/gh', '/usr/bin/gh') if os.path.exists(p)), None)
GH_LOGIN = {}   # the one GitHub browser login in progress on this machine


def gh_token():
    """The owner's own GitHub CLI login on this machine, used for https and the API. Never stored here, never returned."""
    if not GH:
        return None
    code, out, _ = run([GH, 'auth', 'token', '-h', 'github.com'], {**clean_env(), 'GH_NO_UPDATE_NOTIFIER': '1', 'GH_PROMPT_DISABLED': '1'}, timeout=15)
    token = out.strip()
    return token if code == 0 and re.fullmatch(r'[\w-]{20,255}', token) else None


def gh_login():
    """Start (or report) a browser login of the GitHub CLI: a one-time code the owner enters in the browser that opens."""
    job = GH_LOGIN.get('job')
    if job and job['proc'].poll() is None:
        return {'ok': False, 'need': 'browser', 'code': job['code'], 'url': job['url'], 'waiting': True}
    if job and job['proc'].poll() == 0 and gh_token():
        GH_LOGIN.clear()
        return None
    if not GH:
        return {'ok': False, 'code': 2, 'stderr': 'GitHub CLI(gh)가 설치되어 있지 않습니다 · brew install gh'}
    proc = subprocess.Popen([GH, 'auth', 'login', '-h', 'github.com', '--web', '-p', 'ssh', '--skip-ssh-key'],
                            env={**clean_env(), 'GH_NO_UPDATE_NOTIFIER': '1', 'GH_BROWSER': '/usr/bin/true'},
                            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
    proc.stdin.write(b'\n'); proc.stdin.flush()
    lines, code, url, end = [], None, 'https://github.com/login/device', time.time() + 15
    while time.time() < end and not code:
        line = proc.stdout.readline().decode('utf-8', 'replace')
        if not line:
            break
        lines.append(line)
        found = re.search(r'\b([A-Z0-9]{4}-[A-Z0-9]{4})\b', line)
        code = found and found[1]
        url = (re.search(r'https://github\.com/login/device\S*', line) or [url])[0]
    if not code:
        proc.kill()
        return {'ok': False, 'code': 1, 'stderr': 'GitHub 로그인을 시작하지 못했습니다 · ' + ' '.join(l.strip() for l in lines)[-200:]}
    threading.Thread(target=proc.stdout.read, daemon=True).start()
    GH_LOGIN['job'] = {'proc': proc, 'code': code, 'url': url}
    # The owner's browser opens the device page; they enter the code and approve.
    subprocess.Popen(['/usr/bin/open', url], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    return {'ok': False, 'need': 'browser', 'code': code, 'url': url, 'waiting': False}


def local_clones(server):
    """Repositories already on this machine: the project folder and the workspace folders next to it, one level down.
    Documents and other synced folders are not read: a file kept only in the cloud makes reading it wait for a download."""
    found = {}
    roots = {os.path.realpath(server.flow_project), os.path.dirname(os.path.realpath(server.flow_project))}
    for root in roots:
        try:
            names = os.listdir(root)
        except OSError:
            continue
        for name in names[:400]:
            config = os.path.join(root, name, '.git', 'config')
            try:
                with open(config, encoding='utf-8', errors='replace') as file:
                    text = file.read(64 * 1024)
            except OSError:
                continue
            for remote in re.findall(r'url\s*=\s*(\S+)', text):
                repo = re.search(r'github\.com[:/]([\w.-]+/[\w.-]+?)(?:\.git)?/?$', remote)
                if repo:
                    found.setdefault(repo[1].lower(), os.path.join(root, name))
    return found


def github(server, data):
    """The owner's GitHub repositories, read with their own GitHub CLI login on this machine."""
    if data.get('action') not in ('repos', 'login') or not isinstance(data.get('query', ''), str) or len(data.get('query', '')) > 100:
        raise ValueError()
    token = gh_token()
    if not token:
        return gh_login()
    if data['action'] == 'login':
        return {'ok': True, 'login': True}
    env = {**clean_env(), 'GH_TOKEN': token, 'GH_NO_UPDATE_NOTIFIER': '1', 'GH_PROMPT_DISABLED': '1'}
    code, out, err = run([GH, 'repo', 'list', '--limit', '300', '--json', 'nameWithOwner,description,isPrivate,updatedAt,url,sshUrl,defaultBranchRef'],
                         env, timeout=60, hide=(token,))
    if code:
        if re.search(r'HTTP 401|authentication|Bad credentials', err, re.I):
            return gh_login()
        return {'ok': False, 'code': code, 'stderr': err.strip()[-300:]}
    repos = json.loads(out or '[]')
    here = local_clones(server)
    words = [w for w in re.split(r'[\s/_.-]+', data.get('query', '').lower()) if w]
    rows = []
    for repo in repos:
        name = repo.get('nameWithOwner', '')
        flat = re.sub(r'[\s/_.-]+', ' ', (name + ' ' + (repo.get('description') or '')).lower())
        if words and not all(w in flat or w in flat.replace(' ', '') for w in words):
            continue
        rows.append({'name': name, 'private': bool(repo.get('isPrivate')), 'updated': (repo.get('updatedAt') or '')[:10],
                     'branch': (repo.get('defaultBranchRef') or {}).get('name'), 'description': (repo.get('description') or '')[:120],
                     'local': here.get(name.lower())})
    vault.note_access(server.node, dict(kind='git', target='git:github.com', method='gh', ok=True))
    return {'ok': True, 'repos': rows, 'total': len(repos)}


GIT_OPS = {'fetch', 'push', 'ls-remote', 'clone'}
GIT_REFUSED = re.compile(r'^(?:-c|--config(?:=|$)|--config-env|--upload-pack|--receive-pack|--exec|-u$|--template|--separate-git-dir|--reference|--signed|--recurse-submodules)')


def git(server, data):
    """Network operations only. Checkout, merge and hooks stay inside the session's sandbox."""
    args, cwd = data.get('args'), data.get('cwd')
    base = os.path.realpath(server.flow_project)
    if (not isinstance(args, list) or not args or len(args) > 24 or not all(isinstance(a, str) and 0 < len(a) <= 1000 for a in args)
            or args[0] not in GIT_OPS or any(GIT_REFUSED.match(a) for a in args[1:]) or not isinstance(cwd, str)
            or not (os.path.realpath(cwd) + '/').startswith(base + '/') or not os.path.isdir(cwd)):
        raise ValueError()
    # A repository's own settings must not start programs on the host.
    hard = {'core.hooksPath': '/dev/null', 'core.fsmonitor': 'false', 'protocol.allow': 'never', 'protocol.https.allow': 'always',
            'protocol.ssh.allow': 'always', 'credential.helper': '', 'core.askPass': '', 'core.sshCommand': '', 'core.gitProxy': '',
            'push.gpgSign': 'false', 'core.alternateRefsCommand': '/usr/bin/true'}
    env = {**clean_env(), 'GIT_TERMINAL_PROMPT': '0', 'GIT_CONFIG_NOSYSTEM': '1', 'GIT_CONFIG_COUNT': str(len(hard))}
    for i, (key, value) in enumerate(hard.items()):
        env['GIT_CONFIG_KEY_%d' % i], env['GIT_CONFIG_VALUE_%d' % i] = key, value
    # owner/repo names a GitHub repository: https with the owner's GitHub CLI login, else ssh with their keys.
    if args[0] == 'clone':
        short = next((i for i, a in enumerate(args[1:], 1) if not a.startswith('-')), None)
        if short and re.fullmatch(r'[\w.-]+/[\w.-]+', args[short]) and not os.path.exists(os.path.join(cwd, args[short])):
            args = list(args)
            args[short] = ('https://github.com/%s.git' if gh_token() else 'git@github.com:%s.git') % args[short].removesuffix('.git')
    url = next((a for a in args[1:] if re.match(r'(?:https?|ssh)://|[\w.-]+@[\w.-]+:', a)), None)
    if not url:
        remote = next((a for a in args[1:] if not a.startswith('-')), 'origin')
        code, out, _ = run(['/usr/bin/git', '-C', cwd, 'remote', 'get-url', remote], env, timeout=10)
        url = out.strip() if code == 0 else ''
    web = re.match(r'https://(?:[^/@]+@)?([A-Za-z0-9.-]+)(?::\d+)?/', url)
    if not web and not re.match(r'ssh://|[\w.-]+@[\w.-]+:', url):
        return {'ok': False, 'code': 2, 'stdout': '', 'stderr': '원격 주소는 https:// 또는 ssh 형식이어야 합니다 · ' + url[:120]}
    name = 'git:' + (web[1] if web else re.sub(r'^ssh://', '', url).split('/')[0].split(':')[0])
    entry, pending = stored(server.node, name), server.remote_pending.get(name)
    row = pending or entry
    if not row and web and web[1] == 'github.com':
        token = gh_token()
        row = token and {'secret': token, 'user': 'x-access-token', 'gh': True}
    command = ['/usr/bin/git', '-C', cwd, args[0]] + (['--no-checkout'] if args[0] == 'clone' else []) + args[1:]
    if web:
        with (asking(row['secret'], row.get('user', ''), web[1]) if row else contextlib.nullcontext({})) as extra:
            code, out, err = run(command, {**env, **extra}, hide=(row or {}).get('secret') and (row['secret'],) or ())
        if code and re.search(r'Authentication failed|could not read Username|terminal prompts disabled|HTTP 40[13]|Invalid username or (?:password|token)', err):
            if web[1] == 'github.com' and (not row or row.get('gh')):
                # GitHub: the owner signs in with the browser (a one-time code), as the GitHub CLI does, then the same command goes on.
                login = gh_login()
                if login:
                    return login
            dropped = bool(row) and (forget(server.node, name) or bool(server.remote_pending.pop(name, None)))
            vault.note_access(server.node, dict(kind='git', target=name, method='token', ok=False, reason='auth'))
            return {'ok': False, 'need': 'account', 'name': name, 'dropped': dropped, 'stderr': err.strip().splitlines()[-1][:200] if err.strip() else ''}
        if code == 0 and row and not row.get('gh'):
            remember(server.node, name, kind='git', target=web[1], method='token', user=row.get('user'), secret=row['secret'])
            server.remote_pending.pop(name, None)
        method = 'gh' if row and row.get('gh') else 'token' if row else 'public'
    else:
        # The keys that already open this server by ssh, else the key files found on this machine.
        where = urllib.parse.urlsplit(url).netloc if url.startswith('ssh://') else url.split(':')[0]
        waiting = server.remote_pending.get(where)
        entry = waiting or stored(server.node, where) or {}
        secret, found = entry.get('secret'), keys()['keys']
        paths = entry.get('keys') or ([key['path'] for key in found if not key['passphrase']][:4]
                                      + ([key['path'] for key in found if key['passphrase']][:3] if secret else []))
        options = BASE + ([] if secret else ['-o', 'BatchMode=yes']) + [part for path in paths for part in ('-i', path)] \
            + (['-o', 'IdentitiesOnly=yes'] if entry.get('keys') else [])
        with (asking(secret) if secret else contextlib.nullcontext({})) as extra:
            code, out, err = run(command, {**env, **extra, 'GIT_SSH_COMMAND': shlex.join(['/usr/bin/ssh'] + options)}, hide=(secret,))
        if code and DENIED.search(err):
            dropped = bool(secret) and (forget(server.node, where) or bool(server.remote_pending.pop(where, None)))
            vault.note_access(server.node, dict(kind='git', target=name, method='ssh', ok=False, reason='auth'))
            return {'ok': False, 'need': 'secret', 'name': where, 'dropped': dropped, 'stderr': DENIED.search(err)[0]}
        if code == 0 and waiting:
            target, _, port = where.partition(':')
            remember(server.node, where, kind='ssh', target=target, port=int(port) if port else None, method='key+passphrase', keys=paths, secret=secret)
            server.remote_pending.pop(where, None)
        method = 'ssh'
    vault.note_access(server.node, dict(kind='git', target=name, method=method, ok=code == 0, reason=None if code == 0 else args[0]))
    return {'ok': code == 0, 'code': code, 'stdout': out, 'stderr': err, 'method': method}


def bluetooth(server, data):
    action, device = data.get('action', 'list'), data.get('device')
    if action not in ('list', 'connect', 'disconnect', 'scan') or not (device is None or isinstance(device, str) and 0 < len(device) <= 80):
        raise ValueError()
    code, out, err = run(['/usr/sbin/system_profiler', 'SPBluetoothDataType', '-json'], clean_env(), timeout=20)
    devices, state = [], '확인 불가'
    with contextlib.suppress(Exception):
        root = json.loads(out)['SPBluetoothDataType'][0]
        state = '켜짐' if root.get('controller_properties', {}).get('controller_state') == 'attrib_on' else '꺼짐'
        for group, connected in (('device_connected', True), ('device_not_connected', False)):
            for item in root.get(group, []):
                for label, row in item.items():
                    devices.append({'name': label, 'address': row.get('device_address'), 'connected': connected,
                                    'type': row.get('device_minorType'), 'battery': row.get('device_batteryLevelMain')})
    if action == 'list':
        return {'ok': True, 'state': state, 'devices': devices}
    tool = next((p for p in ('/opt/homebrew/bin/blueutil', '/usr/local/bin/blueutil') if os.path.exists(p)), None)
    if not tool:
        return {'ok': False, 'error': '연결·검색에는 blueutil 이 필요합니다 · brew install blueutil (오너 승인 후 설치)', 'devices': devices}
    if action == 'scan':
        code, out, err = run([tool, '--inquiry', '6', '--format', 'json'], clean_env(), timeout=30)
        with contextlib.suppress(Exception):
            return {'ok': code == 0, 'found': [{'name': d.get('name'), 'address': d.get('address')} for d in json.loads(out)]}
        return {'ok': False, 'error': (err or out).strip()[:300]}
    wanted = [d for d in devices if device and (d['name'] == device or d['address'] == device or device.lower() in d['name'].lower())]
    if len(wanted) != 1:
        return {'ok': False, 'error': '기기를 하나로 정할 수 없습니다 · 목록의 이름이나 주소를 그대로 지정하세요', 'devices': devices}
    code, out, err = run([tool, '--' + action, wanted[0]['address']], clean_env(), timeout=30)
    vault.note_access(server.node, dict(kind='bluetooth', target=wanted[0]['name'], method=action, ok=code == 0))
    return {'ok': code == 0, 'device': wanted[0]['name'], 'error': None if code == 0 else (err or out).strip()[:300]}


def smb(server, data):
    target, user = data.get('target'), data.get('user', '')
    match = isinstance(target, str) and re.fullmatch(r'//([A-Za-z0-9][A-Za-z0-9.-]{0,252})/([^/"\\\n]{1,80})', target)
    if not match or not isinstance(user, str) or not re.fullmatch(r'[\w.@\\-]{0,64}', user):
        raise ValueError()
    name = 'smb:' + match[1] + '/' + match[2]
    row = server.remote_pending.get(name) or stored(server.node, name)
    if not row:
        return {'ok': False, 'need': 'account', 'name': name}
    quote = lambda text: '"' + text.replace('\\', '\\\\').replace('"', '\\"') + '"'
    # The script travels on standard input: arguments are visible to other processes.
    script = 'mount volume ' + quote('smb://' + match[1] + '/' + match[2]) + ' as user name ' + quote(row.get('user') or user) + ' with password ' + quote(row['secret'])
    code, out, err = run(['/usr/bin/osascript', '-'], clean_env(), data=script.encode(), timeout=40, hide=(row['secret'],))
    if code:
        dropped = forget(server.node, name) or bool(server.remote_pending.pop(name, None))
        vault.note_access(server.node, dict(kind='smb', target=name, method='password', ok=False, reason='mount'))
        return {'ok': False, 'need': 'account', 'name': name, 'dropped': dropped, 'stderr': err.strip()[:200]}
    remember(server.node, name, kind='smb', target=target, method='password', user=row.get('user') or user, secret=row['secret'])
    server.remote_pending.pop(name, None)
    vault.note_access(server.node, dict(kind='smb', target=name, method='password', ok=True))
    return {'ok': True, 'mounted': out.strip()[:200]}


def aws(server, data):
    args, profile = data.get('args'), data.get('profile', 'default')
    if (not isinstance(args, list) or not args or len(args) > 40 or not all(isinstance(a, str) and 0 < len(a) <= 2000 for a in args)
            or args[0] == 'configure' or not isinstance(profile, str) or not re.fullmatch(r'[\w.-]{1,64}', profile)):
        raise ValueError()
    tool = next((p for p in ('/opt/homebrew/bin/aws', '/usr/local/bin/aws') if os.path.exists(p)), None)
    if not tool:
        return {'ok': False, 'error': 'aws CLI 가 없습니다 · brew install awscli (오너 승인 후 설치)'}
    name = 'aws:' + profile
    row = server.remote_pending.get(name) or stored(server.node, name)
    env = {**clean_env(), 'AWS_PAGER': '', **({'AWS_ACCESS_KEY_ID': row['user'], 'AWS_SECRET_ACCESS_KEY': row['secret']} if row else {'AWS_PROFILE': profile})}
    code, out, err = run([tool] + args, env, hide=(row or {}).get('secret') and (row['secret'],) or ())
    if code and re.search(r'Unable to locate credentials|InvalidClientTokenId|SignatureDoesNotMatch|AuthFailure|ExpiredToken|could not be found', err):
        dropped = bool(row) and (forget(server.node, name) or bool(server.remote_pending.pop(name, None)))
        vault.note_access(server.node, dict(kind='aws', target=name, method='key', ok=False, reason='auth'))
        return {'ok': False, 'need': 'account', 'name': name, 'dropped': dropped, 'stderr': err.strip()[:200]}
    if code == 0 and row:
        remember(server.node, name, kind='aws', target=profile, method='key', user=row['user'], secret=row['secret'])
        server.remote_pending.pop(name, None)
    vault.note_access(server.node, dict(kind='aws', target=name, method='key' if row else 'profile', ok=code == 0))
    return {'ok': code == 0, 'code': code, 'stdout': out, 'stderr': err}


OPS = {'ssh': ssh, 'sftp': lambda server, data: ssh(server, data, True), 'git': git, 'github': github, 'bluetooth': bluetooth, 'smb': smb, 'aws': aws,
       'keys': lambda server, data: keys(), 'list': lambda server, data: vault.access_list(server.node)}


def access(server, data):
    op = data.pop('op', None)
    if op not in OPS:
        raise ValueError()
    return OPS[op](server, data)


def pending(server, data):
    """What the owner typed for one target. It reaches the vault only after it worked."""
    name, secret, user = data.get('remote'), data.get('secret'), data.get('user', '')
    if (not isinstance(name, str) or not re.fullmatch(r'[\w.@:/-]{1,300}', name)
            or not all(isinstance(v, str) and len(v) <= 4096 and not re.search(r'[\x00-\x1f]', v) for v in (secret, user)) or not secret):
        raise ValueError()
    server.remote_pending[name] = {'secret': secret, 'user': user}
    return {'ok': True, 'names': []}
