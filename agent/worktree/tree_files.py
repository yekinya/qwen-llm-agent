"""Snapshot and journal helpers shared by tree creation and merge."""
import ctypes
import errno
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unicodedata

EVENTS = Path(__file__).parent.parent / 'bin/tree-events'
STATE_DIRS = {'cli', '분석', 'threads', 'worktree', 'history.noindex', 'knowledge', '이력.noindex', '지식자산', 'repository.git'}

def tracked(rel):
    parts = [unicodedata.normalize('NFC', part).casefold() for part in rel.parts]
    return bool(parts) and not ('.git' in parts or parts[0] in ('.agent-local', '.qwen-local', '.qwen-worktrees')
        or parts[0].startswith('.qwen-sync.') or (parts[0] == '.agent' and len(parts) > 1 and parts[1] in STATE_DIRS))

def scratch_tmp(root):
    local = root / '.agent-local'
    temp = local / 'tmp'
    if temp.resolve() != temp:
        raise ValueError('작업용 임시 폴더가 외부 경로를 가리킵니다.')
    temp.mkdir(parents=True, exist_ok=True, mode=0o700)
    return temp

def copy_entry(src, dest):
    libc = ctypes.CDLL(None, use_errno=True)
    if libc.clonefile(os.fsencode(src), os.fsencode(dest), 1) == 0:
        return
    reason = ctypes.get_errno()
    if reason not in (errno.ENOTSUP, errno.EXDEV, errno.EINVAL, errno.EISDIR, errno.EPERM):
        raise OSError(reason, os.strerror(reason), str(src))
    if src.is_symlink():
        dest.symlink_to(os.readlink(src))
    elif src.is_dir():
        shutil.copytree(src, dest, symlinks=True, copy_function=shutil.copy2)
    else:
        shutil.copy2(src, dest)

def snapshot(root, dest):
    dest.mkdir(exist_ok=True)
    for path in root.iterdir():
        rel = path.relative_to(root)
        if not tracked(rel):
            continue
        if path.name.casefold() == '.agent':
            if path.is_symlink() or not path.is_dir():
                raise ValueError('.agent 보관 경로를 확인하세요.')
            (dest / rel).mkdir(exist_ok=True)
            for child in path.iterdir():
                if tracked(child.relative_to(root)):
                    copy_entry(child, dest / rel / child.name)
        else:
            copy_entry(path, dest / rel)

def journal(work, cursor=None):
    command = [str(EVENTS), str(work)]
    if cursor:
        command.append(cursor)
    result = subprocess.check_output(command).split(b'\0')
    if len(result) < 2 or result[-1]:
        raise ValueError('FSEvents 결과를 확인할 수 없습니다.')
    return result[-2].decode('ascii'), result[:-2]

def atomic_json(path, data):
    with tempfile.NamedTemporaryFile(mode='w', dir=path.parent, delete=False) as tmp:
        json.dump(data, tmp, ensure_ascii=False)
        tmp.flush()
        os.fsync(tmp.fileno())
    os.replace(tmp.name, path)
