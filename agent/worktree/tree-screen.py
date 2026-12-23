"""Start or attach to the persistent terminal for one worktree."""
import fcntl
import hashlib
import os
from pathlib import Path
import re
import subprocess
import sys
import time

def screen_for(project, name, attach=False):
    if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,79}', name):
        raise ValueError('잘못된 워크트리 ID')
    version = project/'.agent/worktree'/name
    if not version.exists():
        version = project/'.qwen-worktrees'/name
    if (version.resolve() != version or not (version/'.ready').is_file()
            or (version/'work').resolve() != version/'work'):
        raise ValueError('준비된 워크트리를 찾을 수 없습니다.')
    token = 'qwen-' + hashlib.sha256(os.fsencode(version)).hexdigest()[:20]
    screen = ['/usr/bin/screen', '-c', '/dev/null']
    env = {k:v for k,v in os.environ.items() if k in ('PATH','HOME','TERM','LANG','LC_ALL','TMPDIR')}
    env['LC_ALL'] = 'en_US.UTF-8'
    # screen must use the same per-user socket directory from the host and
    # from a new login shell, independently of the sandbox workspace HOME.
    env.pop('TMPDIR', None)
    def running():
        result = subprocess.run(screen + ['-ls',token], env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        return bool(re.search(rb'\d+\.' + token.encode() + rb'\s+\((?:Attached|Detached|Multi)', result.stdout))
    lock = os.open(version, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if not running():
            cli = str(Path(__file__).resolve().parents[1]/'bin/qwen-local-cli.sh')
            subprocess.run(screen + ['-U','-dmS',token,cli,'--workspace',str(project),'-w',name,
                                     '--shared-session','worktree'], env=env, cwd='/', check=True)
            for _ in range(50):
                if running(): break
                time.sleep(.05)
            else: raise RuntimeError('워크트리 터미널을 시작하지 못했습니다.')
    finally:
        os.close(lock)
    if attach:
        os.execve(screen[0],screen + ['-U','-x',token],env)
    return token

if __name__ == '__main__':
    try:
        screen_for(Path(sys.argv[2]),sys.argv[3],attach=sys.argv[1]=='attach')
    except (ValueError, RuntimeError, OSError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
