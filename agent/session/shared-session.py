"""Keep one active writer per named conversation while OpenClaude owns the terminal."""
import fcntl
import os
from pathlib import Path
import re
import sys
import uuid

name, node, entry, *args = sys.argv[1:]
if not re.fullmatch(r'[\w.-]{1,80}', name) or name in {'.', '..'}:
    sys.exit("공용 세션 이름은 문자, 숫자, 점, 밑줄, 하이픈으로 지정하세요.")
root = Path(os.environ['QWEN4_WORKSPACE'])
registry = root / '.agent/cli' / 'shared-sessions'
registry.mkdir(mode=0o700, exist_ok=True)
if registry.is_symlink():
    sys.exit("공용 세션 보관 경로가 심볼릭 링크입니다.")
fd = os.open(registry / name, os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW, 0o600)
try:
    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
except BlockingIOError:
    sys.exit("같은 공용 세션이 다른 터미널에 열려 있습니다. /exit 후 이어서 열 수 있습니다.")
value = os.read(fd, 64).decode()
if value:
    session = str(uuid.UUID(value))
else:
    session = str(uuid.uuid4())
    os.write(fd, session.encode())
    os.fsync(fd)
os.set_inheritable(fd, True)
os.environ['QWEN4_SHARED_SESSION'] = name
projects = Path(os.environ['CLAUDE_CONFIG_DIR']) / 'projects'
flag = '--resume' if any(projects.glob('*/' + session + '.jsonl')) else '--session-id'
os.execve(node, [node, entry, flag, session, *args], os.environ)
