"""Merge journal-selected working paths against their common snapshot."""
import filecmp
import fcntl
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parent))
from tree_files import atomic_json, scratch_tmp, copy_entry, journal, tracked

class Conflict(Exception):
    pass

def kind(path):
    try:
        mode = path.lstat().st_mode
    except (FileNotFoundError, NotADirectoryError):
        return 'absent'
    for test, name in ((stat.S_ISREG, 'file'), (stat.S_ISDIR, 'dir'), (stat.S_ISLNK, 'link')):
        if test(mode):
            return name
    raise Conflict('지원하지 않는 파일 종류 · ' + str(path))

def inside(root, rel):
    if rel.is_absolute() or not tracked(rel) or '..' in rel.parts:
        raise Conflict('작업 파일 경로를 확인하세요 · ' + str(rel))
    path = root / rel
    if path.parent.resolve() != path.parent:
        raise Conflict('부모 경로가 심볼릭 링크입니다 · ' + str(rel))
    return path

def disk_name(path):
    # Darwin O_SYMLINK opens a link itself; F_GETPATH gives the on-disk case
    # without enumerating a large parent directory.
    fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | 0x00200000)
    try:
        raw = fcntl.fcntl(fd, fcntl.F_GETPATH, bytes(1024)).split(b'\0', 1)[0]
        return Path(os.fsdecode(raw)).name
    finally:
        os.close(fd)

def same(a, b):
    ka, kb = kind(a), kind(b)
    if ka != kb:
        return False
    if ka == 'absent':
        return True
    if ka == 'link':
        return os.readlink(a) == os.readlink(b)
    return stat.S_IMODE(a.stat().st_mode) == stat.S_IMODE(b.stat().st_mode) and (
        ka == 'dir' or filecmp.cmp(a, b, shallow=False))

def capture(src, dest):
    k = kind(src)
    if k == 'dir':
        dest.mkdir()
        dest.chmod(stat.S_IMODE(src.stat().st_mode))
    elif k != 'absent':
        copy_entry(src, dest)

def combined(main, base, work, out):
    if same(main, base) or same(main, work):
        capture(work, out)
        return
    if {kind(main), kind(base), kind(work)} != {'file'}:
        raise Conflict('양쪽에서 생성·삭제 또는 종류 변경')
    def merge_value(original, left, right):
        if left == original or left == right:
            return right
        if right == original:
            return left
        raise Conflict('양쪽에서 파일 권한 변경')
    mode = merge_value(*[stat.S_IMODE(p.stat().st_mode) for p in (base, main, work)])
    for path in (main, base, work):
        with path.open('rb') as stream:
            if b'\0' in stream.read(8192):
                raise Conflict('양쪽에서 바이너리 변경')
    with out.open('wb') as dest:
        result = subprocess.run(['/usr/bin/diff3', '-m', str(main), str(base), str(work)], stdout=dest)
    if result.returncode:
        raise Conflict('같은 구간 편집 또는 diff3 병합 실패')
    out.chmod(mode)

def candidates(base, work, records):
    found = set()
    expanded = set()
    renames = set()
    def visit(rel, expand):
        if not tracked(rel):
            return
        before, after = inside(base, rel), inside(work, rel)
        kb, kw = kind(before), kind(after)
        found.add(rel)
        if rel not in expanded and (expand or kb != kw) and 'dir' in (kb, kw):
            expanded.add(rel)
            for parent in (before, after):
                if kind(parent) == 'dir':
                    for name in os.listdir(parent):
                        visit(rel / name, True)
    for record in records:
        flags, path = record.split(b':', 1)
        item = Path(os.fsdecode(path))
        if item == work: continue
        rel = item.relative_to(work)
        if not tracked(rel): continue
        renamed = bool(int(flags) & 0x800)
        if renamed:
            before, after = inside(base, rel), inside(work, rel)
            if kind(before) != 'absent' and kind(after) != 'absent':
                old, new = disk_name(before), disk_name(after)
                if old != new:
                    renames.add((str(rel.with_name(old)), str(rel.with_name(new))))
        visit(rel, renamed)  # A renamed directory carries its descendants.
        found.update(parent for parent in rel.parents if parent.parts)
    return found, sorted(renames)

def place(src, dest):
    k, old = kind(src), kind(dest)
    if old == 'dir' and k != 'dir':
        dest.rmdir()  # Never remove a main-only child recursively.
    if k == 'absent':
        if old not in ('dir','absent'): dest.unlink()
    elif k == 'dir':
        if old not in ('dir','absent'): dest.unlink()
        dest.mkdir(exist_ok=True)
        dest.chmod(stat.S_IMODE(src.stat().st_mode))
    else:
        with tempfile.TemporaryDirectory(dir=dest.parent, prefix='.qwen-sync.') as tmp:
            staged = Path(tmp) / 'value'
            copy_entry(src, staged)
            os.replace(staged, dest)

def merge(root, version):
    work, base = version/'work', version/'base'
    state = version/'tree.json'
    if not state.is_file() or not base.is_dir():
        raise Conflict('생성 당시 기준본이 없는 기존 워크트리입니다. 새 워크트리에서 증분 병합을 사용할 수 있습니다.')
    for path in (version, work, base, state):
        if path.resolve() != path: raise Conflict('워크트리 보관 경로를 확인하세요.')
    meta = json.loads(state.read_text())
    pending = version/'merge.pending'
    if pending.is_symlink(): raise Conflict('잘못된 병합 보관 경로')
    if not pending.exists():
        cursor, records = journal(work, meta['cursor'])
        entries, conflicts = [], []
        with tempfile.TemporaryDirectory(dir=scratch_tmp(root), prefix='git-') as temp:
            stage = Path(temp)/'plan'
            stage.mkdir()
            paths, renames = candidates(base, work, records)
            for old, new in renames:
                dest = inside(root, Path(old))
                if kind(dest) == 'absent' or disk_name(dest) not in (Path(old).name, Path(new).name):
                    conflicts.append(old + ' · 메인에서 이름을 변경하거나 삭제했습니다')
            for rel in sorted(paths):
                if rel.parts == ('.agent',):
                    continue  # The main launcher owns this directory and its mode.
                slot = stage/str(len(entries))
                try:
                    before, after, dest = (inside(folder, rel) for folder in (base, work, root))
                    if same(before, after): continue
                    slot.mkdir()
                    for src, name in ((dest,'main'),(before,'base'),(after,'work')):
                        capture(src, slot/name)
                    combined(slot/'main',slot/'base',slot/'work',slot/'result')
                    if kind(dest) == 'dir' and kind(after) != 'dir':
                        if set(os.listdir(dest)) - set(os.listdir(before)):
                            raise Conflict('메인에 추가한 하위 파일이 있습니다')
                    entries.append(str(rel))
                except Conflict as err:
                    conflicts.append(str(rel) + ' · ' + str(err))
                    if slot.exists():
                        shutil.rmtree(slot)
            if conflicts:
                raise Conflict('병합 충돌\n' + '\n'.join(conflicts))
            atomic_json(stage/'plan.json', {'cursor':cursor, 'paths':entries, 'renames':renames})
            stage.rename(pending)
    plan = json.loads((pending/'plan.json').read_text())
    # Replaying a partially applied plan is safe. Each destination must still
    # match either the captured input or its intended result.
    for folder, old, new in ((root,'main','result'), (base,'base','work')):
        changes = []
        for i, name in enumerate(plan['paths']):
            rel = Path(name)
            dest = inside(folder, rel)
            slot = pending/str(i)
            if same(dest, slot/new): continue
            if not same(dest, slot/old): raise Conflict('병합 중 파일이 바뀌었습니다 · ' + name)
            k = kind(slot/new)
            order = (0,-len(rel.parts)) if k == 'absent' else (1 if k == 'dir' else 2,len(rel.parts))
            changes.append((order, slot/new, dest, slot/old))
        for _, src, dest, expected in sorted(changes):
            if not same(dest, expected): raise Conflict('병합 중 파일이 바뀌었습니다 · ' + str(dest))
            place(src, dest)
        for old_name, new_name in plan.get('renames', []):
            src, dest = (inside(folder, Path(name)) for name in (old_name, new_name))
            actual = disk_name(src)
            if actual == dest.name: continue
            if actual != src.name: raise Conflict('병합 중 이름이 바뀌었습니다 · ' + old_name)
            src.rename(dest)
    meta['cursor'] = plan['cursor']
    atomic_json(state, meta)
    shutil.rmtree(pending)
    renamed = plan.get('renames', [])
    print('병합 완료 · ' + str(len(set(plan['paths']) | {new for _, new in renamed})) + '개 경로')
    for path in plan['paths'][:40]: print(path)
    for old, new in renamed[:40]: print(old + ' → ' + new)

if __name__ == '__main__':
    try:
        root = Path.cwd()
        name = sys.argv[1]
        if not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,79}', name): raise Conflict('잘못된 워크트리 ID')
        parent = root/'.agent/worktree'
        if not (parent/name/'tree.json').is_file():
            raise Conflict('생성 당시 기준본이 있는 워크트리 ID를 확인하세요. 구버전 워크트리는 기존 방식으로 열 수 있습니다.')
        if parent.resolve() != parent: raise Conflict('잘못된 워크트리 보관 경로')
        lock = os.open(parent, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        fcntl.flock(lock, fcntl.LOCK_EX)
        merge(root, parent/name)
    except (Conflict, OSError, ValueError, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
