"""Project one session's status and bounded task reports into the project, outside the CLI sandbox."""
import contextlib
from datetime import datetime, timezone
import errno
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import secrets
import select
import signal
import stat
import subprocess
import sys
import termios
import unicodedata

FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
# What the CLI turns on in the terminal, turned off again: mouse reports, focus
# reports, bracketed paste, extended keys, the alternate screen, a hidden cursor.
TERMINAL_RESET = (b'\x1b[?1006l\x1b[?1003l\x1b[?1002l\x1b[?1000l\x1b[?1004l\x1b[?2004l'
                  b'\x1b[<u\x1b[>4m\x1b[?1049l\x1b[?25h')
SAFE_ID = re.compile(r'[A-Za-z0-9_-]{1,80}\Z')
EVENT = re.compile(r'[0-9]{13}-[0-9]{6}-[0-9a-f-]{36}\.event\Z')


def terminal_state():
    """The terminal's line settings before the CLI starts, or None without a terminal."""
    try:
        fd = os.open('/dev/tty', os.O_RDWR | os.O_NOCTTY)
    except OSError:
        return None
    try:
        return termios.tcgetattr(fd)
    except termios.error:
        return None
    finally:
        os.close(fd)


def restore_terminal(saved, path='/dev/tty'):
    """A CLI killed by a signal (an abort on memory exhaustion, for one) never
    runs its own cleanup, and the terminal then types every mouse movement into
    the owner's shell. Put the terminal back as it was."""
    if saved is None:
        return False
    try:
        fd = os.open(path, os.O_RDWR | os.O_NOCTTY)
    except OSError:
        return False
    try:
        # TCSANOW: waiting for the output to drain could hang on a terminal that stopped reading.
        termios.tcsetattr(fd, termios.TCSANOW, saved)
        os.write(fd, TERMINAL_RESET)
        return True
    except (OSError, termios.error):
        return False
    finally:
        os.close(fd)


@contextlib.contextmanager
def folder(parent, name):
    try:
        os.mkdir(name, 0o700, dir_fd=parent)
    except FileExistsError:
        pass
    fd = os.open(name, FLAGS, dir_fd=parent)
    try:
        yield fd
    finally:
        os.close(fd)


@contextlib.contextmanager
def record_folders(root, agent):
    with contextlib.ExitStack() as stack:
        handles = []
        fcntl.flock(root, fcntl.LOCK_SH)
        try:
            for name, legacy in (('history.noindex', '이력.noindex'), ('knowledge', '지식자산')):
                try:
                    target = os.readlink(name, dir_fd=agent)
                except OSError as error:
                    if error.errno not in (errno.ENOENT, errno.EINVAL):
                        raise
                else:
                    if target != legacy:
                        raise ValueError(f'잘못된 프로젝트 저장 경로 · .agent/{name}')
                    name = legacy
                handles.append(stack.enter_context(folder(agent, name)))
        finally:
            fcntl.flock(root, fcntl.LOCK_UN)
        yield handles


def read_at(parent, name, limit=64000):
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
    with os.fdopen(fd, 'rb') as src:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode) or st.st_nlink != 1 or st.st_size > limit:
            raise ValueError('invalid record')
        return json.loads(src.read(limit + 1))


def atomic(parent, name, value):
    tmp = '.tmp-' + secrets.token_hex(12)
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=parent)
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as dest:
            dest.write(value)
        os.replace(tmp, name, src_dir_fd=parent, dst_dir_fd=parent)
    finally:
        try:
            os.unlink(tmp, dir_fd=parent)
        except FileNotFoundError:
            pass


def clean(value, limit):
    return ' '.join(str(value).split())[:limit] if isinstance(value, str) else ''


def segment(value):
    return re.sub(r'[^\w.-]+', '-', clean(value, 42)).strip('._-') or '일반'


def encode(value):
    return json.dumps(value, ensure_ascii=False, separators=(',', ':'))


def publish_note(assets, history, note, record):
    content = clean(note.get('content'), 420)
    if not content:
        return
    categories = [segment(v) for v in note['category'][:4]]
    digest = hashlib.sha256((' / '.join(categories) + '\n' + content.casefold()).encode()).hexdigest()[:20]
    with contextlib.ExitStack() as stack:
        current = assets
        for name in categories:
            current = stack.enter_context(folder(current, name))
        filename = digest + '.md'
        exists = True
        try:
            os.stat(filename, dir_fd=current, follow_symlinks=False)
        except FileNotFoundError:
            exists = False
        meta = {
            '카테고리': categories, '유용성': clean(note['utility'], 140),
            '핵심키워드': [clean(k, 42) for k in note['keywords'][:8]],
            '출처': [clean(s, 160) for s in note['sources'][:6]],
            '신뢰도': clean(note['confidence'], 100),
            '세션': record['session'], '작업': record['run'], '워크트리': record.get('tree') or 'main',
        }
        if not exists:
            atomic(current, filename, '---\n' + '\n'.join(k + ': ' + encode(v) for k, v in meta.items()) + '\n---\n\n' + content + '\n')
        ref = '/'.join(categories + [filename])
        for term in set(meta['핵심키워드'] + categories):
            key = hashlib.sha256(unicodedata.normalize('NFC', term).lower().encode()).hexdigest()[:24]
            slot = 'key-' + key + '.json'
            try:
                prior = read_at(history, slot)
            except FileNotFoundError:
                prior = []
            if not any(item['path'] == ref for item in prior):
                item = {'path': ref, 'content': content, 'confidence': meta['신뢰도'], 'sources': meta['출처'][:2]}
                atomic(history, slot, encode([item] + prior[:7]))



def persist(history, assets, record):
    session, run = record['session'], record['run']
    if not all(isinstance(v, str) and SAFE_ID.fullmatch(v) for v in (session, run)):
        raise ValueError('invalid session')
    with folder(history, session) as target:
        notes = record.pop('notes', [])
        if record.get('phase') == '완료':
            for note in notes[:3]:
                publish_note(assets, history, note, record)
        atomic(target, run + '.json', encode(record) + '\n')
        evaluation = record.get('evaluation')
        if evaluation:
            if record.get('thread') == 'main':
                summary = clean(evaluation.get('summary'), 800) or ' · '.join([evaluation['quality'], evaluation['next']])
                outcome = record.get('outcome') or {}
                receipt = outcome.get('result')
                atomic(history, 'review-' + session + '.json', encode({'summary': summary,
                       'result': receipt[:1800] if isinstance(receipt, str) else ''}))
            # Per-category bounded feedback shared across concurrent worktrees.
            key = segment(record.get('category', '일반'))
            filename = 'plan-' + key + '.json'
            try:
                baseline = read_at(history, filename)
            except FileNotFoundError:
                baseline = {}
            if baseline.get('run') == run:
                return
            ms = max(0, min(86400000, record['elapsedMs'] - record.get('approvalMs', 0)))
            avg = baseline.get('averageMs', ms)
            advice = clean(evaluation.get('next'), 230)
            rate = evaluation.get('tokensPerSecond')
            previous_rate = baseline.get('rate')
            if isinstance(rate, (int, float)) and rate > 0:
                previous_rate = round((previous_rate or rate) * .75 + rate * .25, 1)
            atomic(history, filename, encode({'rate': previous_rate, 'concise': bool(evaluation.get('causes')), 'run': run, 'samples': baseline.get('samples', 0) + 1,
                   'averageMs': round(avg * .75 + ms * .25), 'next': advice, 'quality': clean(evaluation.get('quality'), 90)}))


def serve(outbox, channel, history, assets, command, env):
    token = env['QWEN4_CHANNEL']
    status_name = token + '.status'
    last_status = None
    active = set()
    def drain():
        nonlocal last_status
        try:
            status = os.stat(status_name, dir_fd=outbox, follow_symlinks=False)
            signature = (status.st_ino, status.st_mtime_ns)
            if signature != last_status:
                value = read_at(outbox, status_name, 131072)
                atomic(channel, 'status.json', encode(value))
                last_status = signature
        # A worker can atomically replace its status between open and fstat.
        # Discard stale/invalid snapshots; never abort work or trust invalid data.
        except (FileNotFoundError, ValueError):
            pass
        queued = sorted(os.listdir(outbox))
        # Only the main workspace can request a managed worker terminal. The
        # host starts a fixed launcher; task text never becomes a shell command.
        if not env.get('QWEN4_TREE') and env['QWEN4_PROJECT'] == env['QWEN4_WORKSPACE']:
            prefix = token + '-'
            for name in queued:
                if not re.fullmatch(re.escape(prefix) + r'[0-9a-f-]{36}\.start', name):
                    continue
                try:
                    record = read_at(outbox, name, 1024)
                    subprocess.run([sys.executable, '-IB', str(Path(__file__).resolve().parents[1] / 'worktree/tree-screen.py'),
                                    'start', env['QWEN4_PROJECT'], record['tree']], check=True,
                                   stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                    answer = {'ok': True}
                except (OSError, ValueError, KeyError, TypeError, subprocess.CalledProcessError) as error:
                    answer = {'error': str(getattr(error, 'stderr', b'') or error)}
                atomic(outbox, name + '.reply', encode(answer))
                os.unlink(name, dir_fd=outbox)
        prefix = token + '.'
        events = [name for name in queued if EVENT.fullmatch(name[len(prefix):] if name.startswith(prefix) else name)]
        if not events:
            return
        # Lock the project history, since several worktrees can publish at once.
        fcntl.flock(history, fcntl.LOCK_EX)
        try:
            for name in events:
                # Each host owns its channel. Unprefixed events are from older clients.
                own = name.startswith(prefix)
                try:
                    record = read_at(outbox, name)
                    persist(history, assets, record)
                    if own:
                        key = record['session'], record['run']
                        if record.get('phase') == '진행':
                            active.add(key)
                        else:
                            active.discard(key)
                    os.unlink(name, dir_fd=outbox)
                except FileNotFoundError:
                    continue
                except (ValueError, TypeError, KeyError):
                    os.rename(name, name + '.invalid', src_dir_fd=outbox, dst_dir_fd=outbox)
                    print('작업 기록 형식 오류 · ' + name, file=sys.stderr)
        finally:
            fcntl.flock(history, fcntl.LOCK_UN)

    with contextlib.closing(select.kqueue()) as queue:
        queue.control([select.kevent(outbox, filter=select.KQ_FILTER_VNODE,
                       flags=select.KQ_EV_ADD | select.KQ_EV_CLEAR, fflags=select.KQ_NOTE_WRITE)], 0)
        # Register in the actual child before sandbox-exec. All subsequent
        # launcher stages replace their process image and keep this PID.
        if command[0] == "/usr/bin/sandbox-exec":
            register = Path(__file__).resolve().parents[1] / "model/gateway_client.py"
            command = [sys.executable, "-IB", str(register), "register", *command]
        terminal = terminal_state()
        child = subprocess.Popen(command, env=env)
        signal.signal(signal.SIGINT, lambda *_: None)  # The foreground CLI receives terminal interrupts.
        signal.signal(signal.SIGTERM, lambda *_: child.terminate() if child.poll() is None else None)
        timeout = None
        try:
            queue.control([select.kevent(child.pid, filter=select.KQ_FILTER_PROC,
                          flags=select.KQ_EV_ADD, fflags=select.KQ_NOTE_EXIT)], 0)
        except ProcessLookupError:
            timeout = 1.0
        try:
            while child.poll() is None:
                drain()
                # Wake at least every few seconds: an exit notice can be missed when the
                # child ends around registration or a signal, and the session must still end.
                queue.control(None, 2, 1.0 if timeout else 3.0)
            drain()
        finally:
            if child.poll() is None:
                child.terminate()
                child.wait()
            if child.returncode < 0:
                restore_terminal(terminal)
            for session, run in active:
                with folder(history, session) as target:
                    record = read_at(target, run + '.json')
                    if record.get('phase') == '진행':
                        started = datetime.fromisoformat(record['started'].replace('Z', '+00:00'))
                        record.update(phase='중단', elapsedMs=max(0, round((datetime.now(timezone.utc) - started).total_seconds() * 1000)))
                        record['milestones'] = (record.get('milestones', []) + ['세션 종료로 작업 중단'])[-16:]
                        if record.get('thread') == 'main':
                            receipt = '중단 · 세션이 종료되어 최종 결과를 확인할 수 없습니다.'
                            record['outcome'] = {'status': '중단', 'result': receipt}
                            atomic(history, 'review-' + session + '.json', encode({'summary': receipt, 'result': receipt}))
                        atomic(target, run + '.json', encode(record) + '\n')
            for fd, name in ((outbox, status_name), (channel, 'status.json')):
                try:
                    os.unlink(name, dir_fd=fd)
                except FileNotFoundError:
                    pass
    return child.returncode if child.returncode >= 0 else 128 - child.returncode


def main():
    env = dict(os.environ)
    project = Path(env['QWEN4_PROJECT'])
    workspace = Path(env['QWEN4_WORKSPACE'])
    channel_name = Path(env['QWEN4_THREAD_DIR']).name
    if not re.fullmatch('[0-9a-f]{32}', channel_name):
        raise ValueError('invalid channel')
    env['QWEN4_CHANNEL'] = channel_name
    env['QWEN4_OUTBOX'] = str(workspace / '.agent-local' / 'outbox.noindex')
    env['QWEN4_LEARNING'] = str(project / '.agent' / 'history.noindex')
    root = os.open(project, FLAGS)
    work = os.open(workspace, FLAGS)
    with folder(root, '.agent') as agent, folder(agent, 'threads') as threads, folder(threads, channel_name) as channel, \
         record_folders(root, agent) as (history, assets), \
         folder(work, '.agent-local') as state, folder(state, 'outbox.noindex') as outbox:
        try:
            fd = os.open('.gitignore', os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=history)
        except FileExistsError:
            pass
        else:
            with os.fdopen(fd, 'w') as out:
                out.write('*\n')
        sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'catalog'))
        sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'private'))
        sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'google'))
        sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'life'))
        from bridge import CONTEXT7_ENV, session_transport
        try:
            with folder(work, '.agent') as metadata, folder(metadata, 'cli') as config_dir:
                config = read_at(config_dir, 'mcp.json')
            context7 = config['mcpServers']['context7']['env']['CONTEXT7_API_URL'] == '${' + CONTEXT7_ENV + '}'
        except (OSError, ValueError, TypeError, KeyError):
            context7 = False
        command = sys.argv[1:]
        with session_transport(command, env, context7=context7):
            result = serve(outbox, channel, history, assets, command, env)
        try:
            os.rmdir(channel_name, dir_fd=threads)
        except OSError:
            pass
        return result


if __name__ == '__main__':
    sys.exit(main())
