"""Prepare project state and scratch space. Preserve open file descriptors on upgrades."""
import contextlib
import ctypes
import fcntl
import os
import select
import stat
import subprocess
import sys

DIRECTORY = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
LEGACY = '.qwen-local'
STATE_LINK = '.agent/cli'
RECORD_DIRS = (('이력.noindex', 'history.noindex'), ('지식자산', 'knowledge'))
SCRATCH = ('tmp', '.npm', '.npmrc', 'Library', '.cache', '.gradle', '.cargo', '.bun',
           '.gitconfig', '.config', '.local', 'outbox.noindex')
ATOMIC_SWAP = 2
EXCLUSIVE = 4
rename_at = ctypes.CDLL(None, use_errno=True).renameatx_np
rename_at.argtypes = [ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint]


@contextlib.contextmanager
def directory(parent, name):
    try:
        os.mkdir(name, 0o700, dir_fd=parent)
    except FileExistsError:
        pass
    fd = os.open(name, DIRECTORY, dir_fd=parent)
    try:
        yield fd
    finally:
        os.close(fd)


def kind(fd, name):
    try:
        return os.stat(name, dir_fd=fd, follow_symlinks=False).st_mode
    except FileNotFoundError:
        return 0


def points_to(fd, name, target):
    return stat.S_ISLNK(kind(fd, name)) and os.readlink(name, dir_fd=fd) == target


def rename(src, name, dst, target, flags):
    if rename_at(src, os.fsencode(name), dst, os.fsencode(target), flags):
        num = ctypes.get_errno()
        raise OSError(num, os.strerror(num), name)


def transfer(src, name, dst, target, link, keep_link):
    """Swap a live directory with its forwarding link in a single APFS operation."""
    if not keep_link:
        # A previous process may have stopped between creating the link and
        # swapping it into place. Remove only that exact, unfinished link.
        if points_to(dst, target, link):
            os.unlink(target, dir_fd=dst)
        rename(src, name, dst, target, EXCLUSIVE)
        return
    if not points_to(dst, target, link):
        os.symlink(link, target, dir_fd=dst)
    rename(src, name, dst, target, ATOMIC_SWAP)


def holders(*paths):
    if not paths:
        return []
    p = subprocess.run(['/usr/sbin/lsof', '-t', '--', *paths], capture_output=True)
    if p.returncode not in (0, 1) or (p.returncode and p.stderr):
        raise OSError('이전 세션의 사용 여부를 확인할 수 없습니다.')
    return [int(pid) for pid in p.stdout.splitlines() if pid.isdigit()]


def client_pids(workspace):
    outbox = os.path.join(workspace, LEGACY, 'outbox.noindex')
    return holders(outbox) if os.path.isdir(outbox) else []


def remove_links(root, state):
    for name in SCRATCH:
        if points_to(state, name, '../../.agent-local/' + name):
            os.unlink(name, dir_fd=state)
    if points_to(root, LEGACY, STATE_LINK):
        os.unlink(LEGACY, dir_fd=root)


def wait_for_clients(root, lock, pids, cleanup):
    # Fork while holding verified directory handles. Only this small watcher
    # stays alive. It has no terminal and owns no application state files.
    reader, writer = os.pipe()
    if os.fork() == 0:
        os.close(reader)
        try:
            os.setsid()
            with open(os.devnull, 'r+b', buffering=0) as sink:
                for stream in (0, 1, 2):
                    os.dup2(sink.fileno(), stream)
            fcntl.flock(lock, fcntl.LOCK_EX)
            with contextlib.closing(select.kqueue()) as queue:
                pending = set()
                for pid in pids:
                    try:
                        queue.control([select.kevent(pid, filter=select.KQ_FILTER_PROC,
                                      flags=select.KQ_EV_ADD | select.KQ_EV_ONESHOT, fflags=select.KQ_NOTE_EXIT)], 0)
                        pending.add(pid)
                    except ProcessLookupError:
                        pass
                os.write(writer, b'1')
                os.close(writer)
                while pending:
                    pending.difference_update(e.ident for e in queue.control(None, len(pending)))
            # flock is inherited on the same open-file description. Acquire a
            # distinct description for cleanup after the parent's unlock.
            with directory(root, '.') as cleanup_lock:
                fcntl.flock(cleanup_lock, fcntl.LOCK_EX)
                cleanup()
        except Exception as error:
            try:
                os.write(writer, str(error).encode())
            except OSError:
                pass
        finally:
            os._exit(0)
    os.close(writer)
    try:
        reply = os.read(reader, 1024)
        if reply != b'1':
            raise OSError('이전 세션 경로 정리를 시작할 수 없습니다. ' + reply.decode(errors='replace'))
    finally:
        os.close(reader)


def migrate_records(workspace, root, agent):
    pending = []
    for old, new in RECORD_DIRS:
        mode = kind(agent, old)
        if not mode:
            continue
        if points_to(agent, old, old) and stat.S_ISDIR(kind(agent, new)):
            os.unlink(old, dir_fd=agent)  # Recover a promotion interrupted after the swap.
            continue
        if not stat.S_ISDIR(mode) or (kind(agent, new) and not points_to(agent, new, old)):
            raise ValueError(f'.agent/{old} → {new} 이전 경로가 겹칩니다. 기존 자료를 보존했습니다.')
        pending.append((old, new))
    if not pending:
        return

    def promote():
        for old, new in pending:
            if points_to(agent, new, old):
                rename(agent, old, agent, new, ATOMIC_SWAP)
                os.unlink(old, dir_fd=agent)
            else:
                rename(agent, old, agent, new, EXCLUSIVE)

    with directory(agent, 'threads') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return  # A watcher already owns this migration.
        pids = holders(*(os.path.join(workspace, '.agent', old) for old, _ in pending))
        if not pids:
            promote()
            return
        # Running worktree sandboxes can read only the original physical path.
        # New clients open the same directories until the last older host exits.
        for old, new in pending:
            if not kind(agent, new):
                os.symlink(old, new, dir_fd=agent)
        wait_for_clients(root, lock, pids, promote)


def prepare(workspace):
    root = os.open(workspace, DIRECTORY)
    try:
        fcntl.flock(root, fcntl.LOCK_EX)
        with directory(root, '.agent') as agent, directory(root, '.agent-local') as local:
            migrate_records(workspace, root, agent)
            old = kind(root, LEGACY)
            bridge = points_to(root, LEGACY, STATE_LINK)
            if old and not bridge and not stat.S_ISDIR(old):
                raise ValueError('이전 상태 폴더가 일반 디렉터리가 아닙니다.')
            clients = client_pids(workspace) if old and not bridge else []
            if old and not bridge:
                transfer(root, LEGACY, agent, 'cli', STATE_LINK, bool(clients))
            with directory(agent, 'cli') as state:
                for name in SCRATCH:
                    relative = '../../.agent-local/' + name
                    if kind(state, name) and not points_to(state, name, relative):
                        transfer(state, name, local, name, relative, bool(clients or bridge))
                    elif clients and name in ('tmp', '.npm', 'Library', '.cache', 'outbox.noindex') and not kind(state, name):
                        with directory(local, name):
                            pass
                        os.symlink(relative, name, dir_fd=state)
                if clients:
                    wait_for_clients(root, local, clients, lambda: remove_links(root, state))
                elif bridge:
                    # Recover a bridge left by a terminated watcher or a reboot.
                    try:
                        fcntl.flock(local, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    except BlockingIOError:
                        pass
                    else:
                        fcntl.flock(local, fcntl.LOCK_UN)
                        remaining = client_pids(workspace)
                        if remaining:
                            wait_for_clients(root, local, remaining, lambda: remove_links(root, state))
                        else:
                            remove_links(root, state)
            with directory(local, 'tmp'):
                pass
            try:
                fd = os.open('.gitignore', os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=local)
            except FileExistsError:
                pass
            else:
                with os.fdopen(fd, 'w') as out:
                    out.write('*\n')
    finally:
        fcntl.flock(root, fcntl.LOCK_UN)
        os.close(root)


if __name__ == '__main__':
    try:
        prepare(os.path.realpath(sys.argv[1]))
    except (OSError, ValueError) as error:
        sys.exit('프로젝트 저장 경로 초기화 실패 · ' + str(error))
