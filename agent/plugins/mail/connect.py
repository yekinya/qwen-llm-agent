"""Host only. The owner login travels on stdin, never through argv or stdout."""
import getpass
import imaplib
import json
import os
from pathlib import Path
import re
import secrets
import smtplib
import ssl
import stat
import subprocess
import sys
import time
import warnings

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / 'private'))
import vault

# Provider name, accepted domains, IMAP, SMTP, submission port. Keep in sync
# with autoDiscovery.ts. Explicit Google can also mean a Workspace address.
PROVIDERS = {
    'gmail': ('지메일', ('gmail.com', 'googlemail.com'), 'imap.gmail.com', 'smtp.gmail.com', 465),
    'naver': ('네이버', ('naver.com',), 'imap.naver.com', 'smtp.naver.com', 587),
    'kakao': ('카카오', ('kakao.com',), 'imap.kakao.com', 'smtp.kakao.com', 465),
    'daum': ('다음', ('daum.net', 'hanmail.net'), 'imap.daum.net', 'smtp.daum.net', 465),
    'outlook': ('아웃룩', ('outlook.com', 'hotmail.com', 'live.com', 'msn.com', 'outlook.co.uk', 'hotmail.co.uk'),
                'imap-mail.outlook.com', 'smtp-mail.outlook.com', 587),
    'icloud': ('아이클라우드', ('icloud.com', 'me.com', 'mac.com'), 'imap.mail.me.com', 'smtp.mail.me.com', 587),
}
TIMEOUT = 8
ADDRESS = re.compile(r'[A-Za-z0-9._+-]{1,64}@(?:[A-Za-z0-9][A-Za-z0-9-]{0,62}\.)+[A-Za-z]{2,63}')


class Problem(Exception):
    """Only static, owner-safe messages."""


def settings(provider, email):
    if len(email) > 254 or not ADDRESS.fullmatch(email):
        raise Problem('메일 주소를 확인해 주세요.')
    user, domain = email.split('@')
    known = next((p for p, (_, domains, *_) in PROVIDERS.items() if domain in domains), None)
    if provider == 'hanmail':
        provider = 'daum'
    if provider in ('all', 'imap'):
        provider = known or 'imap'
    if known and provider != known:
        raise Problem('메일 주소와 선택한 서비스를 확인해 주세요.')
    if provider == 'imap':
        name, incoming, outgoing, port = 'IMAP', 'imap.' + domain, 'smtp.' + domain, 587
    else:
        name, _, incoming, outgoing, port = PROVIDERS[provider]
    return name, dict(email=email, imapUsername=user if provider in ('naver', 'daum') else email,
                      imapHost=incoming, imapPort=993, imapSecurity='ssl',
                      smtpHost=outgoing, smtpPort=port, smtpSecurity='ssl' if port == 465 else 'starttls')


def verify(account):
    tls = ssl.create_default_context()
    user, password = account['imapUsername'], account['password']
    phase = 'IMAP'
    try:
        with imaplib.IMAP4_SSL(account['imapHost'], account['imapPort'], ssl_context=tls, timeout=TIMEOUT) as client:
            client.login(user, password)
        phase = 'SMTP'
        host, port = account['smtpHost'], account['smtpPort']
        if account['smtpSecurity'] == 'ssl':
            client = smtplib.SMTP_SSL(host, port, timeout=TIMEOUT, context=tls)
        else:
            client = smtplib.SMTP(host, port, timeout=TIMEOUT)
        with client:
            if account['smtpSecurity'] == 'starttls':
                client.starttls(context=tls)
            client.login(user, password)
    except (imaplib.IMAP4.error, smtplib.SMTPAuthenticationError):
        if account['imapHost'] == 'imap-mail.outlook.com':
            raise Problem('로그인이 거절됐습니다. 조직의 IMAP과 SMTP 인증 정책을 확인해 주세요. OAuth 전용 계정은 앱 비밀번호로 연결할 수 없습니다.')
        raise Problem(phase + ' 로그인이 거절됐습니다. IMAP 사용과 2단계 인증을 켜고 앱 비밀번호를 다시 발급해 주세요.')
    except (OSError, smtplib.SMTPException, UnicodeError):
        raise Problem(phase + ' 보안 연결에 실패했습니다. 서버 주소와 포트, 인증서와 네트워크를 확인해 주세요.')


def data_dir():
    base = Path.home() / 'Library/Application Support' if sys.platform == 'darwin' else Path(
        os.environ.get('XDG_DATA_HOME') or Path.home() / '.local/share')
    return base / 'com.qwen.localmail'


def launch(node, token):
    # Only the single-use handle travels through MCP, via stdin.
    helper = Path(__file__).resolve().parent / 'mcp' / 'import.mjs'
    subprocess.run([node, str(helper)], input=token.encode('ascii'), check=True, timeout=50,
                   env={**os.environ, 'MAIL_PROFILE': 'production'},
                   stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


def exchange(node, payload, directory=None):
    directory = directory or data_dir()
    directory.mkdir(mode=0o700, exist_ok=True, parents=True)
    info = directory.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o022:
        raise Problem('메일 앱 데이터 폴더 권한을 확인해 주세요.')
    token = secrets.token_hex(24)
    request = directory / ('mail-' + token)
    reply = directory / ('mail-' + token + '.result')
    fd = os.open(request, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600)
    try:
        with os.fdopen(fd, 'w') as stream:
            json.dump(payload, stream)
        deadline = time.monotonic() + 55
        launch(node, token)
        while time.monotonic() < deadline:
            try:
                fd = os.open(reply, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
            except FileNotFoundError:
                time.sleep(.1)
                continue
            with os.fdopen(fd, 'rb') as stream:
                info = os.fstat(fd)
                if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
                    break
                result = stream.read(32)
            if result in (b'exists', b'missing', b'connected'):
                return result.decode()
            if result:
                break
            time.sleep(.1)
    finally:
        request.unlink(missing_ok=True)
        reply.unlink(missing_ok=True)
    raise Problem('메일 앱에서 저장 상태를 확인하지 못했습니다. 앱을 업데이트하고 계정 목록을 확인해 주세요.')


def prompt(label):
    # Same TTY fallback as vault.add_login, only outside the harness.
    with warnings.catch_warnings():
        warnings.simplefilter('error', getpass.GetPassWarning)
        value = getpass.getpass(label + ' › ')
    if not value:
        raise Problem('연결을 취소했습니다.')
    return value


def connect(node, executable, request, owner=None, terminal=False):
    provider = request['provider']
    address = request.get('address')
    alias = 'mail:' + provider + (':' + address.replace('+', '/') if address else '')
    email = address or (owner or {}).get('user')
    if not email and terminal:
        email = prompt('메일 주소')
    if not email:
        return dict(need='account', name=alias, message='소유자 입력 창에서 메일 주소를 입력해 주세요.')
    email = email.strip().lower()
    name, account = settings(provider, email)
    exists = dict(message=f'{email} · {name} · 이미 연결된 계정입니다.')
    check = exchange(node, dict(kind='check', email=email))
    if check == 'exists':
        return exists
    if check != 'missing':
        raise Problem('메일 앱에서 계정 목록을 확인해 주세요.')
    password = (owner or {}).get('secret')
    hosts = account['imapHost'] + ' · ' + account['smtpHost']
    if name == '지메일':
        hosts += ' · 2단계 인증 후 https://myaccount.google.com/apppasswords 에서 발급하세요.'
    if not password and terminal:
        password = prompt(hosts + ' · 서버를 확인하고 앱 비밀번호를 입력해 주세요')
    if not password:
        return dict(need='secret', name=alias, message=hosts + ' · 소유자 입력 창에 앱 비밀번호를 입력해 주세요.')
    if name == '지메일':
        password = password.replace(' ', '')
    if not password or len(password) > 4096 or re.search(r'[\x00-\x1f]', password):
        raise Problem('앱 비밀번호를 확인해 주세요.')
    account['password'] = password
    verify(account)
    try:
        with vault.records(node, True) as records:
            records.setdefault('mail', {})['mail:' + email] = dict(user=email, password=password)
    except Exception:
        raise Problem('암호화 보관소를 열 수 없습니다. 잠금 상태와 권한을 확인해 주세요.')
    result = exchange(node, dict(kind='import', **account))
    if result == 'exists':
        return exists
    if result != 'connected':
        raise Problem('메일 계정 저장 여부를 앱에서 확인해 주세요.')
    return dict(message=f'{email} · {name} · 연결됨 · 받은편지함에서 새 메일을 확인하세요.')


if __name__ == '__main__':
    try:
        args = json.load(sys.stdin)
        output = connect(sys.argv[1], sys.argv[2], **args)
    except Problem as error:
        output = dict(error=True, message=str(error))
    except (KeyboardInterrupt, EOFError):
        output = dict(error=True, message='연결을 취소했습니다.')
    except Exception:
        output = dict(error=True, message='연결을 완료하지 못했습니다. 메일 앱과 서버 설정을 확인해 주세요.')
    print(json.dumps(output, ensure_ascii=False))
