"""Install a named skill from a workspace directory in one publication step."""
import os
import re
import shutil
import sys
import tempfile
from pathlib import Path

def install(name, source):
    root = Path(os.environ['QWEN4_WORKSPACE']).resolve(strict=True)
    source = Path(source).resolve(strict=True)
    source.relative_to(root)
    if not re.fullmatch(r'[a-z0-9][a-z0-9._-]*', name):
        raise ValueError('지원하지 않는 스킬 이름입니다.')
    target = root / '.agent/cli/config/skills'
    if target.resolve(strict=True) != target or target.is_relative_to(source):
        raise ValueError('잘못된 설치 경로입니다.')
    with tempfile.TemporaryDirectory(dir=target, prefix='.install-') as stage:
        copy = Path(stage) / name
        shutil.copytree(source, copy, symlinks=True)
        # Preserve a self-contained skill and do not publish links outside its tree.
        for entry in copy.rglob('*'):
            if entry.is_symlink():
                entry.resolve(strict=True).relative_to(copy)
        header = (copy/'SKILL.md').read_text(encoding='utf-8').split('---', 2)
        if len(header) != 3 or header[0].strip() or not re.search(
                r'^name:[ \t]*[\'"]?' + re.escape(name) + r'[\'"]?[ \t]*$', header[1], re.M):
            raise ValueError('SKILL.md의 name이 요청한 스킬과 일치하지 않습니다.')
        dest = target / name
        if os.path.lexists(dest):
            raise ValueError('같은 이름의 설치 경로가 이미 있습니다.')
        copy.rename(dest)
        print(dest / 'SKILL.md')

if __name__ == '__main__':
    try:
        install(*sys.argv[1:])
    except (OSError, ValueError) as error:
        sys.exit(str(error))
