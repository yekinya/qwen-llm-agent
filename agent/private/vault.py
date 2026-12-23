"""Host-only, per-OS-user encrypted records. No unseal RPC or secret CLI arguments."""
import base64
import contextlib
import ctypes as C
import fcntl
import getpass
import hashlib
import json
import os
from pathlib import Path
import pwd
import shutil
import re
import secrets
import stat
import subprocess
import sys
import urllib.parse
import warnings

ROOT = Path(pwd.getpwuid(os.getuid()).pw_dir) / '.qwen4-private'
FILE = 'scret.enc'
SERVICE = 'local.qwen4.scret.v1'
ALIAS = re.compile(r'[a-zA-Z][a-zA-Z0-9_-]{0,39}')
KINDS = {'email', 'phone', 'name', 'address', 'identity', 'card', 'user', 'password', 'token', 'private'}
MAX_SIZE = 8 * 1024 * 1024
SCRIPTS = Path(__file__).resolve().parent
CLEAN = {'PATH': '/usr/bin:/bin', 'HOME': str(ROOT.parent), 'LANG': 'en_US.UTF-8'}

def keychain(create, service=SERVICE):
    if sys.platform == 'darwin':
        api = C.CDLL('/System/Library/Frameworks/Security.framework/Security')
        api.SecKeychainSetUserInteractionAllowed(False)
        service, account = service.encode(), b'aes-256'
        args = [None, len(service), service, len(account), account]
        length, data = C.c_uint32(), C.c_void_p()
        status = api.SecKeychainFindGenericPassword(*args, C.byref(length), C.byref(data), None)
        if status == -25300 and create:
            key = secrets.token_bytes(32)
            if api.SecKeychainAddGenericPassword(*args, len(key), key, None) == 0:
                return key
        if status != 0:
            raise RuntimeError('macOS 키체인 잠금 또는 접근 권한을 확인하세요.')
        try:
            key = C.string_at(data, length.value)
        finally:
            api.SecKeychainItemFreeContent(None, data)
    elif sys.platform == 'linux':
        args = ['application', service, 'account', 'aes-256']
        read = subprocess.run(['/usr/bin/secret-tool','lookup',*args], capture_output=True, timeout=15)
        if read.returncode and create and not read.stderr:
            key = secrets.token_bytes(32)
            subprocess.run(['/usr/bin/secret-tool','store','--label=Qwen private vault',*args],
                           input=base64.b64encode(key), capture_output=True, check=True, timeout=20)
        else:
            key = base64.b64decode(read.stdout.strip(), validate=True)
    else:
        raise RuntimeError('지원하지 않는 시스템 키 저장소')
    if len(key) != 32:
        raise RuntimeError('키 저장소를 열 수 없습니다.')
    return key

def crypt(node, mode, key, data):
    payload = json.dumps(dict(key=base64.b64encode(key).decode(), mode=mode, data=data)).encode()
    result = subprocess.run([node, str(SCRIPTS / 'crypt.mjs')], input=payload, cwd=SCRIPTS,
                            env=CLEAN, capture_output=True, timeout=8)
    if result.returncode or not result.stdout:
        raise RuntimeError('암호화 또는 무결성 검증 실패')
    return result.stdout

def check(st, directory=False):
    if (st.st_uid != os.getuid() or st.st_mode & 0o077 or
        not (stat.S_ISDIR(st.st_mode) if directory else stat.S_ISREG(st.st_mode) and st.st_nlink == 1)):
        raise ValueError('저장소 권한 오류')

@contextlib.contextmanager
def records(node, write=False):
    if write:
        ROOT.mkdir(mode=0o700, exist_ok=True)
    directory = os.open(ROOT, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        check(os.fstat(directory), True)
        fcntl.flock(directory, fcntl.LOCK_EX if write else fcntl.LOCK_SH)
        try:
            fd = os.open(FILE, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
        except FileNotFoundError:
            if not write:
                raise
            key = keychain(True)
            vault = {'items': {}, 'accounts': {}}
        else:
            with os.fdopen(fd,'rb') as file:
                check(os.fstat(fd))
                raw = file.read(MAX_SIZE + 1)
            if len(raw) > MAX_SIZE:
                raise ValueError()
            key = keychain(False)
            vault = json.loads(crypt(node, 'read', key, base64.b64encode(raw).decode()))
        yield vault
        if write:
            atomic_ciphertext(directory, FILE, crypt(node, 'write', key, vault))
    finally:
        os.close(directory)

def atomic_ciphertext(directory, name, blob):
    if len(blob) > MAX_SIZE:
        raise ValueError('저장소 크기 초과')
    tmp = 'tmp-' + secrets.token_hex(16)
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=directory)
    try:
        with os.fdopen(fd,'wb') as file:
            file.write(blob)
            file.flush()
            os.fsync(file.fileno())
        os.replace(tmp, name, src_dir_fd=directory, dst_dir_fd=directory)
    finally:
        with contextlib.suppress(FileNotFoundError):
            os.unlink(tmp, dir_fd=directory)

def seal(node, pairs):
    if not isinstance(pairs, list) or not 1 <= len(pairs) <= 128:
        raise ValueError()
    refs = []
    with records(node, True) as vault:
        items = vault['items']
        for kind, value in pairs:
            if kind not in KINDS or not isinstance(value, str) or not 1 <= len(value) <= 16384:
                raise ValueError()
            # Random references prevent offline guessing of emails and short identifiers.
            name = next((k for k,v in items.items() if v == [kind, value]), None)
            if not name:
                name = 'p' + secrets.token_hex(8)
                items[name] = [kind, value]
            refs.append('[private:' + kind + ':' + name + ']')
    return refs

def site(value):
    url = urllib.parse.urlsplit(value)
    if (url.scheme != 'https' or not url.hostname or url.username is not None or url.password is not None
        or url.fragment or url.query or re.search(r'[\s\\\x00-\x1f]', value)):
        raise ValueError()
    return url.hostname, url.port or 443

def register(node, name):
    if not sys.stdin.isatty() or not ALIAS.fullmatch(name):
        raise ValueError()
    login = input('로그인 페이지 HTTPS URL › ').strip()
    post = input('폼 POST URL [로그인 페이지와 같으면 Enter] › ').strip() or login
    target = input('로그인 후 읽을 페이지 HTTPS URL › ').strip()
    if not site(login) == site(post) == site(target):
        raise ValueError()
    selector = input('로그인 성공을 확인할 CSS 선택자 (예: a.logout) › ').strip()
    if not 1 <= len(selector) <= 200:
        raise ValueError()
    with warnings.catch_warnings():
        warnings.simplefilter('error', getpass.GetPassWarning)
        user = getpass.getpass('아이디 또는 보관한 참조 ID (입력 숨김) › ')
        password = getpass.getpass('비밀번호 또는 보관한 참조 ID (입력 숨김) › ')
    if not user or not password or max(len(user),len(password)) > 4096:
        raise ValueError()
    print('이 주소의 지정한 폼에 한 번 로그인하고 등록한 페이지의 본문을 읽습니다.')
    if input('저장하고 사용을 허용하려면 별칭을 다시 입력하세요 › ').strip() != name:
        raise ValueError()
    with records(node, True) as vault:
        if name in vault['accounts'] or re.fullmatch(r'p[0-9a-f]{16}',name):
            raise ValueError('이미 등록된 별칭')
        def resolve(value, kinds):
            match = re.fullmatch(r'(?:\[private:[a-z]+:)?(p[0-9a-f]{16})\]?',value)
            if not match:
                return value
            kind, original = vault['items'][match[1]]
            if kind not in kinds:
                raise ValueError()
            return original
        vault['accounts'][name] = dict(login=login, post=post, target=target, selector=selector,
                                       user=resolve(user, {'user','email','phone'}), password=resolve(password, {'password'}))

def project_key(path):
    return hashlib.sha256(os.path.realpath(path).encode()).hexdigest()[:24]

def store_login(node, name, project, user, password):
    # A test login for one project's local app. It is typed by the host browser
    # into a local page and is never returned to a session.
    if (not isinstance(name, str) or not ALIAS.fullmatch(name) or not isinstance(user, str) or not isinstance(password, str)
            or not user or not password or max(len(user), len(password)) > 4096 or re.search(r'[\x00-\x1f]', user + password)):
        raise ValueError()
    with records(node, True) as vault:
        vault.setdefault('logins', {}).setdefault(project_key(project), {})[name] = dict(
            user=user, password=password, project=os.path.basename(os.path.realpath(project)))

def add_login(node, name, project):
    if not sys.stdin.isatty() or not ALIAS.fullmatch(name):
        raise ValueError()
    with warnings.catch_warnings():
        warnings.simplefilter('error', getpass.GetPassWarning)
        user = getpass.getpass('아이디 (입력 숨김) › ')
        password = getpass.getpass('비밀번호 (입력 숨김) › ')
    store_login(node, name, project, user, password)

SEALED = re.compile(r'\[private:(user|password|email|phone):(p[0-9a-f]{16})\]')

def sealed_values(node, refs):
    """Host use only: values the owner gave in a conversation, for typing into a local login form."""
    with records(node) as vault:
        out = {}
        for ref in refs:
            kind, name = SEALED.fullmatch(ref).groups()
            item = vault['items'].get(name)
            if not item or item[0] != kind:
                raise KeyError(ref)
            out[ref] = item[1]
        return out

def login_names(node, project):
    """Aliases only. Names are not secret; values never leave the host."""
    try:
        with records(node) as vault:
            return sorted(vault.get('logins', {}).get(project_key(project), {}))
    except FileNotFoundError:
        return []

def login_values(node, project, names):
    """Host use only: {'secret:alias.user': value, ...} for the named logins of one project."""
    try:
        with records(node) as vault:
            table = vault.get('logins', {}).get(project_key(project), {})
    except FileNotFoundError:
        table = {}
    missing = sorted(n for n in names if n not in table)
    if missing:
        raise KeyError(', '.join(missing))
    return {f'secret:{n}.{field}': table[n][field] for n in names for field in ('user', 'password')}

def session_file(project, name):
    """Saved browser state of a passed flow: cookies and storage, encrypted with the vault key."""
    if not ALIAS.fullmatch(name):
        raise ValueError()
    return ROOT / 'sessions' / project_key(project) / (name + '.enc')

def load_state(node, project, name):
    return read_state(node, session_file(project, name))

def save_state(node, project, name, state):
    write_state(node, session_file(project, name), state)

def read_state(node, path):
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    except FileNotFoundError:
        return None
    with os.fdopen(fd, 'rb') as file:
        check(os.fstat(fd))
        raw = file.read(MAX_SIZE + 1)
    if len(raw) > MAX_SIZE:
        raise ValueError()
    return json.loads(crypt(node, 'read', keychain(False), base64.b64encode(raw).decode()))

def write_state(node, path, state):
    if not isinstance(state, dict):
        raise ValueError()
    ROOT.mkdir(mode=0o700, exist_ok=True)
    (ROOT / 'sessions').mkdir(mode=0o700, exist_ok=True)
    path.parent.mkdir(mode=0o700, exist_ok=True)
    directory = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        check(os.fstat(directory), True)
        atomic_ciphertext(directory, path.name, crypt(node, 'write', keychain(True), state))
    finally:
        os.close(directory)

# Sites the owner logs in to. One login per site, kept only after the site accepted it.
SITE = re.compile(r'[a-z0-9](?:[a-z0-9.-]{0,251}[a-z0-9])?(?::\d{2,5})?')

def site_state(site):
    if not SITE.fullmatch(site):
        raise ValueError()
    return ROOT / 'sessions' / 'site' / (hashlib.sha256(site.encode()).hexdigest()[:24] + '.enc')

def site_profile(site):
    """The browser profile the owner logs in with for this site. It stays in the vault folder, which no session can read."""
    if not SITE.fullmatch(site):
        raise ValueError()
    return ROOT / 'profiles' / hashlib.sha256(site.encode()).hexdigest()[:24]

def site_login(node, site):
    try:
        with records(node) as vault:
            row = vault.get('sites', {}).get(site)
    except FileNotFoundError:
        return None
    return {'user': row['user'], 'password': row['password']} if row and row.get('user') and row.get('password') else None

def site_window(node, site):
    """Whether this site is opened in a window the owner can see: it turns a windowless browser away, or asks for a human check."""
    try:
        with records(node) as vault:
            row = vault.get('sites', {}).get(site) or {}
            return 'own' if row.get('own') else bool(row.get('window'))
    except FileNotFoundError:
        return False

def mark_window(node, site, url=None, own=False):
    with records(node, True) as vault:
        row = vault.setdefault('sites', {}).setdefault(site, {})
        row['window'] = True
        if own:
            row['own'] = True       # the owner logs in with their own browser, with no automation attached
        if url and not row.get('login'):
            row['login'] = url

def store_site(node, site, user, password, url, second=None, window=False, own=False):
    """What the site accepted replaces whatever was kept for it. Without an account only the way in is kept."""
    account = user is not None or password is not None
    if (not SITE.fullmatch(site) or account and not all(isinstance(v, str) and 0 < len(v) <= 4096 and not re.search(r'[\x00-\x1f]', v)
                                                        for v in (user, password)) or not isinstance(url, str) or len(url) > 2048):
        raise ValueError()
    with records(node, True) as vault:
        pages = (vault.get('sites', {}).get(site) or {}).get('pages')
        vault.setdefault('sites', {})[site] = dict(**(dict(user=user, password=password) if account else {}), login=url,
                                                   method='window' if window else 'form', second=second, verified=now(),
                                                   **({'window': True} if window or own else {}), **({'own': True} if own else {}),
                                                   **({'pages': pages} if pages else {}))

def site_self(node, site):
    """Whether the owner logs in to this site themselves: the window opens with nothing filled in."""
    try:
        with records(node) as vault:
            return bool((vault.get('sites', {}).get(site) or {}).get('self'))
    except FileNotFoundError:
        return False

def mark_self(node, site, url=None):
    """The owner chose to log in to this site themselves, now and from now on. An account kept for it stays as it is."""
    if not SITE.fullmatch(site) or url is not None and (not isinstance(url, str) or len(url) > 2048):
        raise ValueError()
    with records(node, True) as vault:
        row = vault.setdefault('sites', {}).setdefault(site, {})
        row.update(self=True, window=True, own=True)
        if url and not row.get('login'):
            row['login'] = url

def self_logged_in(node, site, url):
    """The owner finished logging in in the window. Nothing they typed was seen, so only the date and the way in are kept."""
    mark_self(node, site, url)
    with records(node, True) as vault:
        row = vault['sites'][site]
        row.update(method='self', verified=now())

def drop_site(node, site):
    """A login the site refused is not kept, and neither is the browser state that went with it."""
    with contextlib.suppress(OSError, ValueError):
        site_state(site).unlink()
    try:
        with records(node, True) as vault:
            return vault.get('sites', {}).pop(site, None) is not None
    except FileNotFoundError:
        return False

def now():
    import datetime
    return datetime.datetime.now().astimezone().isoformat(timespec='seconds')

def note_access(node, entry):
    """What was reached, how, and whether it worked. No value that opens anything."""
    with records(node, True) as vault:
        log = vault.setdefault('history', [])
        if entry.get('ok'):
            # A target that works now is not described by the attempts that failed before.
            log[:] = [row for row in log if row.get('ok') or row.get('target') != entry.get('target')]
        log.append({**{k: v for k, v in entry.items() if v is not None}, 'at': now()})
        del log[:-200]

def clear_failures(node, target):
    """The owner gave new information for this target: earlier failures say nothing about it."""
    try:
        with records(node, True) as vault:
            log = vault.get('history', [])
            log[:] = [row for row in log if row.get('ok') or row.get('target') != target]
    except FileNotFoundError:
        pass

PAGE_SECRET = re.compile(r'(?:^|&)[^=&]*(?:token|session|sess|auth|code|key|sig|ticket|pass)[^=&]*=', re.I)

def note_page(node, site, url, title):
    """A page a flow reached on a logged-in site: its address and title, so the next request can go straight there.
    Addresses that carry a token, a session or a code are not kept."""
    try:
        parts = urllib.parse.urlsplit(url)
    except ValueError:
        return
    path = parts.path or '/'
    if parts.query:
        if PAGE_SECRET.search(parts.query) or len(parts.query) > 160:
            return
        path += '?' + parts.query
    if not SITE.fullmatch(site) or len(path) > 240 or re.search(r'sign-?in|log-?in|logout|auth|challenge', path, re.I):
        return
    title = re.sub(r'\s+', ' ', str(title or ''))[:80]
    with records(node, True) as vault:
        row = vault.setdefault('sites', {}).get(site)
        if row is None:
            return
        pages = [p for p in row.get('pages', []) if p.get('path') != path]
        row['pages'] = ([{'path': path, 'title': title, 'at': now()}] + pages)[:15]

def access_list(node):
    """Names, methods and dates only: what the session may know about the owner's connections."""
    try:
        with records(node) as vault:
            sites = [dict(site=k, login=v.get('login'), second=v.get('second'), verified=v.get('verified'), window=bool(v.get('window')), own=bool(v.get('own')),
                          account=bool(v.get('user')), session=site_state(k).exists(), pages=v.get('pages', [])[:15], self=bool(v.get('self'))) for k, v in sorted(vault.get('sites', {}).items())]
            return {'sites': sites, 'remotes': [{k: v for k, v in row.items() if k not in ('secret', 'password', 'passphrase')}
                                               for row in vault.get('remotes', {}).values()],
                    'history': vault.get('history', [])[-30:]}
    except FileNotFoundError:
        return {'sites': [], 'remotes': [], 'history': []}

def browse(node, kind, value, allowed=None):
    if kind == 'account':
        with records(node) as vault:
            payload = {'kind':kind, 'account':vault['accounts'][value]}
    elif kind in ('read','search') and isinstance(value,str) and len(value)<=2048:
        payload = {'kind':kind, 'input':value, 'allowed':allowed}
    else:
        raise ValueError()
    worker = SCRIPTS.parent / 'visual' / 'read-worker.mjs'
    result = subprocess.run([node, str(worker)], cwd=worker.parent, env=CLEAN, timeout=43,
                            input=json.dumps(payload).encode(), capture_output=True)
    if result.returncode or len(result.stdout) > 100000:
        raise RuntimeError()
    return json.loads(result.stdout)

def main(node, command='help', *args):
    if os.environ.get('QWEN4_SANDBOX_MODE'):
        raise ValueError()
    if command == 'browse' and len(args)==1 and ALIAS.fullmatch(args[0]):
        try:
            result = browse(node, 'account', args[0])
        except Exception:
            sys.exit('L2 로그인 미확인 · 등록 주소, 폼, 추가 인증과 성공 표시를 확인하세요. 자동 재시도하지 않습니다.')
        print(result['source'], result['text'], sep='\n')
    elif command == 'init' and not args:
        with records(node, True):
            pass
        print('암호화 저장소 준비 완료 ·',ROOT / FILE)
    elif command in ('list','status') and not args:
        with records(node) as vault:
            print('개인정보', len(vault['items']), '· 계정', len(vault['accounts']))
            if command == 'list':
                for name, (kind, _) in vault['items'].items():
                    print(name, kind)
                for name in vault['accounts']:
                    print(name, 'account')
                for table in vault.get('logins', {}).values():
                    for name, row in table.items():
                        print(name, 'login', '·', row.get('project', ''))
    elif command == 'add' and len(args)==1 and args[0] in KINDS and sys.stdin.isatty():
        with warnings.catch_warnings():
            warnings.simplefilter('error', getpass.GetPassWarning)
            value = getpass.getpass('보관할 값 (입력 숨김) › ')
        print(seal(node, [[args[0],value]])[0])
    elif command == 'login' and len(args) == 1:
        add_login(node, args[0], os.getcwd())
        print('로그인 보관 완료 · 이 프로젝트의 qwen browser flow 에서 secret:' + args[0] + '.user / secret:' + args[0] + '.password 로 참조')
    elif command == 'account' and len(args) == 1:
        register(node, args[0])
        print('계정 등록 완료')
    elif command == 'forget' and len(args) == 1 and sys.stdin.isatty():
        if input('지울 참조 ID 또는 계정 별칭을 다시 입력하세요 › ') != args[0]:
            raise ValueError()
        with records(node, True) as vault:
            logins = vault.get('logins', {}).get(project_key(os.getcwd()), {})
            table = next((t for t in (logins, vault['accounts'], vault['items']) if args[0] in t), None)
            if table is not None:
                table.pop(args[0])
            elif args[0] not in vault.get('sites', {}):
                raise KeyError(args[0])
        if table is None:
            # A site kept by qwen browser login: its account, saved browser
            # state and the browser profile the owner logged in with.
            drop_site(node, args[0])
            shutil.rmtree(site_profile(args[0]), ignore_errors=True)
        else:
            for path in (session_file(os.getcwd(), args[0]), session_file(os.getcwd(), args[0]).with_suffix('.json')):
                with contextlib.suppress(OSError, ValueError):
                    path.unlink()
        print('삭제 완료')
    else:
        print('qwen secret init | status | list | add 종류 | account 별칭 | login 별칭 | forget 참조ID·별칭·사이트')
        print('login · 이 프로젝트의 로컬 앱 테스트용 아이디와 비밀번호 · 프로젝트 폴더에서 실행')
        print('종류 ·', ' · '.join(sorted(KINDS)))
        if command not in ('help','-h','--help'):
            return 2

if __name__ == '__main__':
    try:
        sys.exit(main(*sys.argv[1:]))
    except (Exception, KeyboardInterrupt):
        sys.exit('개인 저장소 처리 실패 · 키체인·권한·등록값·별칭 중복 확인. 원문은 출력하지 않습니다.')
