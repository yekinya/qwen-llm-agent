"""Create one private publication directory per running CLI in this project."""
import os
from pathlib import Path
import sys
import uuid

root = Path(sys.argv[1])
flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
parent = os.open(root, flags)
for name in ('.agent', 'threads', uuid.uuid4().hex):
    try:
        os.mkdir(name, mode=0o700, dir_fd=parent)
    except FileExistsError:
        if name not in ('.agent', 'threads'):
            raise
    child = os.open(name, flags, dir_fd=parent)
    os.close(parent)
    parent = child
    if name == '.agent':
        try:
            ignore = os.open('.gitignore', os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=parent)
        except FileExistsError:
            pass
        else:
            with os.fdopen(ignore, 'w') as out:
                out.write('/threads/\n/worktree/\n/history.noindex\n')
print(name)
