"""Host-only Keychain access and per-bot exclusive consumer leases."""
import ctypes as C
import fcntl
import hashlib
import getpass
import shutil
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import uuid

TOKENS = {'slack': ['SLACK_APP_TOKEN', 'SLACK_BOT_TOKEN'], 'telegram': ['TELEGRAM_BOT_TOKEN']}
SERVICE = 'QwenLocal.Messenger'
CORE = Path.home() / 'Library/Application Support/QwenLocal/telegram'
HELP = """qwen                                     Qwen 창에서 /messenger telegram 입력
qwen messenger                           등록된 봇과 함께 시작
qwen messenger --resume 세션UUID           대화 이어서 시작
qwen messenger --shared-session 이름       이름이 있는 세션 열기
qwen messenger setup slack|telegram        Mac 셸에서 키체인에 등록
qwen messenger status                     플랫폼별 토큰 등록 상태
qwen messenger list telegram              공용 Telegram 봇 목록"""


def keychain(name, value=False):
    cmd = ['/usr/bin/security', 'find-generic-password', '-s', SERVICE, '-a', name]
    result = subprocess.run(cmd + (['-w'] if value else []), stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=40)
    if result.returncode == 44:  # errSecItemNotFound (-25300 modulo 256)
        return None
    if result.returncode:
        raise RuntimeError('키체인 접근을 확인하세요.')
    return result.stdout.decode().strip() if value else True


def save_telegram(token):
    # Keep the password off command lines, shell history and temporary files.
    if not re.fullmatch(r'[0-9]+:[A-Za-z0-9_-]{20,200}', token):
        raise ValueError('토큰 형식을 확인하세요.')
    api = C.CDLL('/System/Library/Frameworks/Security.framework/Security')
    service, account, password = SERVICE.encode(), ('TELEGRAM_BOT_TOKEN.' + token.split(':')[0]).encode(), token.encode()
    args = [None, len(service), service, len(account), account]
    status = api.SecKeychainAddGenericPassword(*args, len(password), password, None)
    if status == -25299:  # duplicate item
        item = C.c_void_p()
        status = api.SecKeychainFindGenericPassword(*args, None, None, C.byref(item))
        if not status:
            try:
                status = api.SecKeychainItemModifyAttributesAndData(item, None, len(password), password)
            finally:
                cf = C.CDLL('/System/Library/Frameworks/CoreFoundation.framework/CoreFoundation')
                cf.CFRelease(item)
    if status:
        raise RuntimeError('키체인 저장에 실패했습니다.')


def lease(platform, bot=None):
    if bot:
        token = keychain('TELEGRAM_BOT_TOKEN.' + bot, True)
        keys = {'TELEGRAM_BOT_TOKEN': token if token and token.startswith(bot + ':') else None}
    else:
        keys = {k: os.environ.get(k) or keychain(k, True) for k in TOKENS[platform]}
    if not all(keys.values()):
        print(json.dumps({'error': 'missing'}), flush=True)
        return
    directory = Path.home() / 'Library/Application Support/QwenLocal/messenger-locks'
    directory.mkdir(parents=True, exist_ok=True, mode=0o700)
    digest = hashlib.sha256(keys[TOKENS[platform][-1]].encode()).hexdigest()
    fd = os.open(directory / digest, os.O_NOFOLLOW | os.O_RDWR | os.O_CREAT, 0o600)
    try:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            print(json.dumps({'error': 'busy'}), flush=True)
            return
        print(json.dumps({'keys': keys}), flush=True)
        sys.stdin.buffer.read()  # Parent exit or explicit close releases the lease.
    finally:
        os.close(fd)


def launch_core():
    # The retained descriptor serializes startup and stale socket removal after a crash.
    CORE.mkdir(parents=True, exist_ok=True, mode=0o700)
    fd = os.open(CORE / 'core.lock', os.O_NOFOLLOW | os.O_RDWR | os.O_CREAT, 0o600)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        return
    os.set_inheritable(fd, True)
    node = shutil.which('node')
    if not node:
        sys.exit('Node.js가 필요합니다.')
    os.execv(node, [node, str(Path(__file__).with_name('telegram-core.mjs')), str(fd)])


def main(args):
    if args == ['_core']:
        return launch_core()
    if args == ['_legacy']:
        print(json.dumps(keychain('TELEGRAM_BOT_TOKEN', True)))
        return
    if len(args) == 3 and args[:2] == ['_lease','telegram'] and re.fullmatch(r'[0-9]{1,20}', args[2]):
        return lease('telegram', args[2])
    if args == ['list', 'telegram'] or args == ['setup', 'telegram']:
        data = ''
        if args[0] == 'setup':
            if not sys.stdin.isatty():
                sys.exit(HELP)
            data = getpass.getpass('BotFather 토큰 입력 (숨김) · ')
        result = subprocess.run(['node', str(Path(__file__).with_name('telegram-client.mjs')), args[0]],
                                input=data.encode())
        sys.exit(result.returncode)
    if args == ['_lease', 'slack']:
        return lease('slack')
    if args == ['_save-telegram']:
        return save_telegram(sys.stdin.buffer.read(256).decode().strip())
    if args in (['--help'], ['-h'], ['help']):
        print(HELP)
        return
    if args[:1] == ['setup']:
        if len(args) != 2 or args[1] not in TOKENS or not sys.stdin.isatty():
            sys.exit(HELP)
        for name in TOKENS[args[1]]:
            print(name + ' 입력 (숨김)', flush=True)
            subprocess.run(['/usr/bin/security', 'add-generic-password', '-U', '-a', name, '-s', SERVICE, '-w'], check=True)
        return
    if args == ['status']:
        for platform, keys in TOKENS.items():
            if platform == 'telegram' and (CORE / 'catalog.json').is_file():
                bots = json.loads((CORE / 'catalog.json').read_text())['bots']
                if bots:
                    print('telegram · 공용 봇 ' + str(len(bots)) + '개 · qwen messenger list telegram')
                    continue
            present = [bool(os.environ.get(k) or keychain(k)) for k in keys]
            print(platform + ' · ' + ('등록됨' if all(present) else ('일부 토큰 누락' if any(present) else '미등록')))
        return
    if args:
        if len(args) != 2 or args[0] not in ('--resume', '--shared-session') or args[1].startswith('-'):
            sys.exit(HELP)
        if args[0] == '--resume':
            uuid.UUID(args[1])
    if not sys.stdin.isatty() or not sys.stdout.isatty():
        sys.exit('대화형 터미널에서 실행하세요.')
    os.environ['QWEN4_MESSENGER_AUTOSTART'] = '1'
    script = str(Path(__file__).resolve().parent.parent / 'bin/qwen-local-cli.sh')
    os.execv(script, [script, '--workspace', os.getcwd(), *args])


if __name__ == '__main__':
    try:
        main(sys.argv[1:])
    except (RuntimeError, ValueError) as error:
        sys.exit(str(error))
