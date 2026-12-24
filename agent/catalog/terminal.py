"""Run owner-issued catalog commands with the same workspace limits as the REPL."""
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.request
from pathlib import Path

here = Path(__file__).resolve().parent
sys.path.insert(0, str(here))
from bridge import session_transport
from local_skills import TREES


def brew(args):
    if len(args) != 3 or args[0] not in ('formula','cask') or not re.fullmatch(r'[a-z0-9][a-z0-9@+.-]*', args[1]):
        raise ValueError('qwen catalog brew formula|cask 이름 버전')
    group, name, version = args
    with urllib.request.urlopen(f'https://formulae.brew.sh/api/{group}/{name}.json', timeout=12) as res:
        record = json.load(res)
    if (record['version'] if group == 'cask' else record['versions']['stable']) != version:
        raise ValueError('Homebrew 버전이 바뀌었습니다. 다시 검색하세요.')
    binary = next((p for p in ('/opt/homebrew/bin/brew','/usr/local/bin/brew') if os.access(p, os.X_OK)), None)
    if not binary:
        raise ValueError('이 Mac에서 Homebrew를 찾지 못했습니다.')
    if not sys.stdin.isatty() or not sys.stdout.isatty():
        raise ValueError('Homebrew 설치는 Mac의 대화형 터미널에서 승인하세요.')
    if input(f'Mac 전체에 {name} {version} ({group}) 설치 · 계속할까요? [y/N] ').lower() not in ('y','yes'):
        return 1
    env = dict(os.environ, HOMEBREW_NO_AUTO_UPDATE='1')
    package = ('homebrew/cask/' if group == 'cask' else 'homebrew/core/') + name
    info = subprocess.run([binary, 'info', '--json=v2', '--' + group, package], cwd='/', env=env,
                          capture_output=True, text=True, check=True)
    metadata = json.loads(info.stdout)
    local_version = metadata['casks'][0]['version'] if group == 'cask' else metadata['formulae'][0]['versions']['stable']
    if local_version != version:
        raise ValueError('로컬 Homebrew와 카탈로그의 버전이 다릅니다. brew update 후 다시 검색하세요.')
    return subprocess.run([binary, 'install', '--' + group, package], cwd='/', env=env).returncode


def main():
    args = sys.argv[1:]
    if args[:1] == ['brew']:
        return brew(args[1:])
    root = Path.cwd().resolve()
    node = Path(shutil.which('node') or '/usr/bin/node').resolve()
    scratch = root / '.agent-local'
    home = str(Path.home().resolve())
    # Keep HOME in scratch. Grant read access only to the shared skill roots.
    reads = ''.join('\n(allow file-read* (subpath (string-append (param "SKILL_HOME") "/' + tree + '")))'
                    for tree in TREES)
    env = dict(PATH=f'{node.parent}:/Library/Developer/CommandLineTools/usr/bin:/usr/bin:/bin', HOME=str(scratch),
               LANG='en_US.UTF-8', DEVELOPER_DIR='/Library/Developer/CommandLineTools', OPENSSL_CONF='/dev/null',
               QWEN4_WORKSPACE=str(root), QWEN4_SKILL_HOME=home, TMPDIR=str(scratch / 'tmp'))
    command = ['/usr/bin/sandbox-exec', '-D', 'WORKSPACE=' + str(root), '-D', 'AGENT=' + str(here.parent),
               '-D', 'CONFIG=' + str(here.parent.parent/'config'), '-D', 'NODE=' + str(node), '-D', 'TTY=/dev/null', '-D', 'SKILL_HOME=' + home,
               '-p', (here.parent/'sandbox/workspace.sb').read_text() + reads,
               '/Library/Developer/CommandLineTools/usr/bin/python3', '-IB', str(here/'cli.py'), *args]
    with session_transport(command, env):
        return subprocess.run(command, env=env).returncode


if __name__ == '__main__':
    try:
        sys.exit(main())
    except (OSError, ValueError, KeyError, subprocess.SubprocessError) as exc:
        sys.exit('카탈로그 · ' + str(exc))
