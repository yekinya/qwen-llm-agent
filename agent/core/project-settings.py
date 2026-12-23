"""Initialize Qwen project settings while preserving older CLI sessions."""
import fcntl
import os
from pathlib import Path
import shutil
import stat
import sys
import tempfile
import unicodedata


def ignore_local_settings(directory):
    path = directory / '.gitignore'
    fd = os.open(path, os.O_RDONLY | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK, 0o600)
    with os.fdopen(fd, 'rb') as src:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or info.st_nlink != 1:
            raise ValueError('잘못된 .agent/.gitignore 파일입니다.')
        previous = src.read()
    legacy = {unicodedata.normalize(form, '/이력.noindex/').encode() for form in ('NFC', 'NFD')}
    updated = b''.join(line for line in previous.splitlines(keepends=True) if line.rstrip(b'\r\n') not in legacy)
    rules = ([] if previous else [b'/threads/', b'/worktree/']) + [b'/history.noindex', b'/settings.local.json']
    missing = [rule for rule in rules if rule not in updated.splitlines()]
    if missing:
        updated += (b'\n' if updated and not updated.endswith(b'\n') else b'') + b'\n'.join(missing) + b'\n'
    if updated != previous:
        tmp = tempfile.NamedTemporaryFile(dir=directory, delete=False)
        try:
            with tmp:
                os.fchmod(tmp.fileno(), stat.S_IMODE(info.st_mode))
                tmp.write(updated)
            os.replace(tmp.name, path)
        finally:
            Path(tmp.name).unlink(missing_ok=True)


def import_settings(workspace, state):
    directory = workspace / '.agent'
    directory.mkdir(mode=0o700, exist_ok=True)
    lock = os.open(directory, os.O_RDONLY | os.O_NOFOLLOW | os.O_DIRECTORY)
    try:
        fcntl.flock(lock, fcntl.LOCK_EX)
        ignore_local_settings(directory)
        legacy = workspace / '.claude'
        if legacy.is_symlink() or not legacy.is_dir():
            return
        for name in ('settings.json', 'settings.local.json'):
            receipt = state / ('imported-' + name)
            source = legacy / name
            if receipt.exists() or source.is_symlink() or not source.is_file():
                continue
            dest = directory / name
            if not os.path.lexists(dest):
                fd = os.open(source, os.O_RDONLY | os.O_NOFOLLOW)
                with os.fdopen(fd, 'rb') as original, tempfile.NamedTemporaryFile(dir=directory) as tmp:
                    shutil.copyfileobj(original, tmp)
                    tmp.flush()
                    try:
                        os.link(tmp.name, dest)
                    except FileExistsError:
                        pass  # A settings editor published the canonical file first.
            # Removing a permission file must not bring back previously revoked rules.
            with receipt.open('xb'):
                pass
    finally:
        os.close(lock)


if __name__ == '__main__':
    import_settings(Path.cwd(), Path(sys.argv[1]))
