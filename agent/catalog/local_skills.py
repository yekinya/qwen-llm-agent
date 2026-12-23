"""Find a single named skill without loading unrelated manuals into the prompt."""
import hashlib
import os
import re
import stat
from pathlib import Path

NAME = r'[a-z0-9][a-z0-9._-]{0,99}'
TREES = ('.agents/skills', '.codex/skills', '.claude/skills', '.qwen/skills')


def directories(root, name):
    if not re.fullmatch(NAME, name):
        return
    home = Path(os.environ.get('QWEN4_SKILL_HOME') or Path.home()).resolve()
    seen = set()
    for base, prefix, trees in ((root, './', ('skills', *TREES)), (home, '~/', TREES)):
        for tree in trees:
            folder = base / tree
            try:
                if not folder.is_dir() or folder.resolve() != folder:
                    continue
                # Support both standalone skills and one collection level.
                paths = [folder / name]
                for child in sorted(folder.iterdir()):
                    if re.fullmatch(r'[\w-][\w.-]*', child.name) and child.is_dir() and not child.is_symlink():
                        paths.extend((child / name, child / 'skills' / name))
                for path in paths:
                    if path in seen or not path.is_dir() or path.resolve() != path:
                        continue
                    seen.add(path)
                    yield prefix + str(path.relative_to(base)), path
            except OSError:
                continue


def snapshot(folder, name, dest=None):
    """Hash and optionally stage the same files. Never execute skill scripts."""
    manifest = folder / 'SKILL.md'
    if manifest.is_symlink() or not manifest.is_file() or manifest.stat().st_size > 1024 * 1024:
        raise ValueError('유효한 SKILL.md 없음')
    header = manifest.read_text(encoding='utf-8').split('---', 2)
    if len(header) != 3 or header[0].strip() or re.findall(
            r"""^name:[ \t]*['"]?([^'"\s]+)['"]?[ \t]*$""", header[1], re.M) != [name]:
        raise ValueError('SKILL.md의 name 불일치')
    digest = hashlib.sha256()
    count = size = 0
    def fail(error):
        raise error
    for parent, dirs, files in os.walk(folder, onerror=fail):
        dirs[:] = sorted(d for d in dirs if not d.startswith('.') and d not in ('node_modules', '__pycache__'))
        if any((Path(parent) / d).is_symlink() for d in dirs):
            raise ValueError('스킬 폴더에 링크 포함')
        for file in sorted(files):
            if file.startswith('.') or file.lower().endswith(('.pem', '.key', '.p12', '.pyc')):
                continue
            path = Path(parent) / file
            rel = path.relative_to(folder)
            meta = path.lstat()
            count += 1
            size += meta.st_size
            if not stat.S_ISREG(meta.st_mode) or meta.st_nlink != 1 or path.resolve() != path:
                raise ValueError('일반 파일 외 링크·특수 파일 포함')
            if size > 64 * 1024 * 1024 or count > 2048:
                raise ValueError('공통 스킬 복사 한도 초과')
            data = path.read_bytes()
            mode = 0o700 if meta.st_mode & 0o111 else 0o600
            digest.update(os.fsencode(rel) + b'\0' + bytes([mode >> 6]) + hashlib.sha256(data).digest())
            if dest:
                target = dest / rel
                target.parent.mkdir(parents=True, exist_ok=True)
                target.write_bytes(data)
                target.chmod(mode)
    return digest.hexdigest()


def discover(root, name):
    rows, warnings = [], []
    for origin, folder in directories(root, name):
        try:
            ref = snapshot(folder, name)
            rows.append(dict(kind='skill', local=True, name=name, origin=origin, ref=ref))
        except (OSError, ValueError) as error:
            warnings.append(origin + ' · ' + (str(error) if isinstance(error, ValueError) else '읽기 실패'))
    return rows, warnings


def stage_local(root, row, stage):
    # A project-writable receipt must not be able to supply an arbitrary path.
    for origin, folder in directories(root, row['name']):
        if origin == row['origin']:
            dest = stage / 'skill'
            if snapshot(folder, row['name'], dest) == row['ref']:
                return dest
            break
    raise ValueError('로컬 스킬 원본이 변경되었거나 없습니다. 다시 검색하세요.')
