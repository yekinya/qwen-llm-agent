"""Prepare an independently writable working tree inside the parent sandbox."""
import ctypes
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from tree_files import atomic_json, scratch_tmp, journal, snapshot

root = Path.cwd()
mode = sys.argv[2] if len(sys.argv) > 2 else 'auto'
if mode not in ('auto', 'local', 'git'):
    sys.exit('워크트리 타입은 local 또는 git입니다.')
name = sys.argv[1]
if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,79}', name):
    sys.exit("워크트리 이름은 영문·숫자로 시작하며 점, 밑줄, 하이픈을 사용할 수 있습니다.")
base = root / '.agent' / 'worktree'
legacy = root / '.qwen-worktrees' / name
if not (base / name).exists() and legacy.exists():
    base = legacy.parent
else:
    for directory in (base.parent, base):
        if directory.is_symlink():
            sys.exit("워크트리 보관 경로가 심볼릭 링크입니다.")
        directory.mkdir(mode=0o700, exist_ok=True)
if base.resolve() != base:
    sys.exit("워크트리 보관 경로가 심볼릭 링크입니다.")
version = base / name
work = version / 'work'
git = '/Library/Developer/CommandLineTools/usr/bin/git'
def run_git(*args):
    subprocess.run([git, '-c', 'core.hooksPath=/dev/null', *map(str, args)], check=True,
                   stdin=subprocess.DEVNULL, stdout=sys.stderr)
def internal_git_store():
    # Keep the private Git database in the deletion boundary. The old fetch URL
    # remains a symlink to the same database. APFS swaps the two names atomically.
    old = version / 'repository.git'
    if not old.exists():
        return
    metadata = work / '.agent'
    store = metadata / 'repository.git'
    gitfile = work / '.git'
    if metadata.is_symlink() or gitfile.is_symlink() or not gitfile.is_file():
        raise ValueError("워크트리 Git 경로를 확인하세요.")
    metadata.mkdir(exist_ok=True, mode=0o700)
    if old.is_symlink() and old.resolve() != store:
        raise ValueError("잘못된 버전 저장소 링크입니다.")
    pointer = 'gitdir: .agent/repository.git/worktrees/work'
    actual = gitfile.read_text().strip()
    if actual not in ('gitdir: ' + str(old / 'worktrees/work'), pointer):
        raise ValueError("사용자 지정 Git 경로를 변경할 수 없습니다.")
    if not old.is_symlink():
        if store.exists() or store.is_symlink():
            raise ValueError("워크트리 안에 기존 repository.git 경로가 있습니다.")
        store.symlink_to('work/.agent/repository.git')
        libc = ctypes.CDLL(None, use_errno=True)
        if libc.renamex_np(os.fsencode(old), os.fsencode(store), 2) != 0:
            store.unlink()
            raise OSError(ctypes.get_errno(), 'Git 저장소 경로 교환 실패')
    if actual != pointer:
        with tempfile.NamedTemporaryFile(mode='w', dir=work, delete=False) as tmp:
            tmp.write(pointer + '\n')
        os.replace(tmp.name, gitfile)
        exclude = store / 'info/exclude'
        if exclude.parent.resolve() == store / 'info' and not exclude.is_symlink() and (not exclude.exists() or exclude.stat().st_nlink == 1):
            with exclude.open('a') as out:
                out.write('\n/.agent/repository.git/\n')

# A directory lock also works when a previous launcher was interrupted.
lock = os.open(base, os.O_RDONLY)
fcntl.flock(lock, fcntl.LOCK_EX)
if version.exists() or version.is_symlink():
    if work.resolve() != work or not work.is_dir() or not (version / '.ready').is_file():
        sys.exit("같은 이름의 미완료 경로가 있습니다. 다른 워크트리 이름을 선택하세요.")
    manifest = version / 'tree.json'
    if mode != 'auto' and (not manifest.is_file() or json.loads(manifest.read_text())['type'] != mode):
        sys.exit('이미 다른 타입으로 만든 워크트리입니다.')
    internal_git_store()
    print(version)
    sys.exit(0)
version.mkdir(mode=0o700)
try:
    with tempfile.TemporaryDirectory(dir=scratch_tmp(root), prefix='git-') as tmp:
        os.environ.update(HOME=tmp, TMPDIR=tmp, GIT_CONFIG_NOSYSTEM='1', GIT_TERMINAL_PROMPT='0',
                          GIT_CONFIG_GLOBAL='/dev/null', GIT_CEILING_DIRECTORIES=str(root.parent))
        is_git = (root / '.git').exists()
        if mode == 'auto':
            mode = 'git' if is_git else 'local'
        baseline = version / 'base'
        snapshot(root, baseline)
        has_commit = mode == 'git' and is_git and subprocess.run(
            [git, '-C', str(root), 'rev-parse', '--verify', 'HEAD^{commit}'],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        ).returncode == 0
        if has_commit:
            # Keep the shared object database inside the version's own sandbox.
            store = version / 'repository.git'
            run_git('clone', '--bare', '--no-local', '--', root, store)
            run_git('--git-dir', store, 'worktree', 'add', '--no-checkout', '-B', 'agent/' + name, work, 'HEAD')
            run_git('--git-dir', store, 'remote', 'remove', 'origin')
            run_git('-C', work, 'read-tree', 'HEAD')
        snapshot(baseline, work)
        if mode == 'git' and not has_commit:
            run_git('-C', work, 'init', '-b', 'agent/' + name)
        for rel in ('.agent/cli/profile.json', '.agent/cli/config/settings.json', '.agent/cli/mcp.json',
                    '.agent/cli/config/imported-settings.json', '.agent/cli/config/imported-settings.local.json',
                    '.agent/cli/config/skills', '.agent/cli/config/commands'):
            src = root / rel
            if src.exists() and src.resolve().is_relative_to(root):
                dest = work / rel
                if not dest.resolve().is_relative_to(work):
                    raise ValueError("워크트리 설정 경로가 바깥을 가리킵니다.")
                dest.parent.mkdir(parents=True, exist_ok=True)
                if not dest.exists():
                    if src.is_dir():
                        shutil.copytree(src, dest, symlinks=True)
                    else:
                        shutil.copyfile(src, dest)
    internal_git_store()
    cursor, _ = journal(work)
    atomic_json(version / 'tree.json', {'type': mode, 'cursor': cursor})
    (version / '.ready').touch()
except BaseException:
    shutil.rmtree(version)
    raise
print(version)
