"""Index server receipts and older Qwen transcripts on demand, within the caller's workspace."""
import json
import os
import sqlite3
import sys
from datetime import datetime, timedelta
from pathlib import Path


def sources(workspace):
    # Worktree metadata can contain seed copies. Only the live work directory is a source.
    trees = workspace / '.agent/worktree'
    roots = [workspace]
    if trees.is_dir() and not trees.is_symlink():
        roots.extend(p / 'work' for p in sorted(trees.iterdir()) if p.is_dir() and not p.is_symlink())
    for root in roots:
        state = root / '.agent/cli'
        for folder, receipts in [(state / 'usage.noindex', True), (state / 'config/projects', False)]:
            if not folder.is_dir() or folder.resolve() != folder:
                continue
            for path in (folder.glob('*.jsonl') if receipts else folder.rglob('*.jsonl')):
                if not path.is_symlink() and path.is_file() and path.resolve() == path:
                    yield path, receipts


def entry(line, receipt):
    if not receipt and (b'"usage"' not in line or b'"assistant"' not in line):
        return
    try:
        row = json.loads(line)
        if receipt:
            key, date, incoming, outgoing = row['id'], row['at'], row['input'], row['output']
        else:
            msg = row['message']
            if row['type'] != 'assistant' or not str(msg['model']).lower().startswith('qwen4'):
                return
            key = msg['id']
            if key.startswith('msg_qwen4_'):
                return  # authoritative receipts also cover compact, side queries and aborted streams
            date = row['timestamp']
            incoming, outgoing = msg['usage']['input_tokens'], msg['usage']['output_tokens']
            if not incoming and not outgoing:
                return  # old unmeasured/synthetic blocks
        if not isinstance(key, str) or not key or len(key) > 256:
            return
        if not (receipt and incoming is None and outgoing is None):
            if any(type(v) is not int or not 0 <= v < 2**48 for v in (incoming, outgoing)):
                return
        stamp = datetime.fromisoformat(date.replace('Z', '+00:00'))
        if stamp.tzinfo is not None:
            return key, int(stamp.timestamp()), incoming, outgoing
    except (IndexError, KeyError, TypeError, ValueError, AttributeError, OverflowError):
        return


def index(db, workspace):
    # Multiple blocks, resumed sessions and worktree copies can contain the same model reply.
    db.execute('CREATE TABLE IF NOT EXISTS calls (id TEXT PRIMARY KEY, at INTEGER, i INTEGER, o INTEGER)')
    db.execute('CREATE INDEX IF NOT EXISTS calls_at ON calls(at)')
    db.execute('CREATE TABLE IF NOT EXISTS cursors (path TEXT PRIMARY KEY, inode TEXT, pos INTEGER, modified INTEGER)')
    for path, receipt in sources(workspace):
        try:
            f = path.open('rb')
        except FileNotFoundError:
            continue
        with f:
            st = os.fstat(f.fileno())
            identity = f'{st.st_dev}/{st.st_ino}'
            cursor = db.execute('SELECT inode,pos,modified FROM cursors WHERE path=?', (str(path),)).fetchone()
            if cursor == (identity, st.st_size, st.st_mtime_ns):
                continue
            if cursor and cursor[0] == identity and cursor[1] < st.st_size:
                f.seek(cursor[1])
            while True:
                pos = f.tell()
                line = f.readline()
                if not line.endswith(b'\n'):
                    break  # writer may still be appending; reconsider this tail next time
                value = entry(line, receipt)
                if value:
                    db.execute('''INSERT INTO calls VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET
                        at=min(at,excluded.at), i=max(i,excluded.i), o=max(o,excluded.o)''', value)
            db.execute('INSERT OR REPLACE INTO cursors VALUES(?,?,?,?)', (str(path), identity, pos, st.st_mtime_ns))


def windows(mode, now):
    local = datetime.fromtimestamp(now)
    hour = int(now) - local.minute * 60 - local.second
    day = local.replace(hour=0, minute=0, second=0, microsecond=0)
    monday = day - timedelta(days=day.weekday())
    def series(start, days, count, fmt):
        for n in range(count):
            first = start - timedelta(days=n * days)
            yield first.strftime(fmt), int(first.timestamp()), int((first + timedelta(days=days)).timestamp())
    if mode == 'hour':
        for n in range(24):
            start = hour - 3600*n
            yield datetime.fromtimestamp(start).astimezone().strftime('%m-%d %H:00 %z'), start, start + 3600
    elif mode == 'day':
        yield from series(day, 1, 7, '%Y-%m-%d')
    elif mode == 'week':
        yield from series(monday, 7, 8, '%Y-%m-%d 주')
    else:
        yield '이번 시간', hour, hour + 3600
        yield '오늘', int(day.timestamp()), int((day+timedelta(days=1)).timestamp())
        yield '이번 주', int(monday.timestamp()), int((monday+timedelta(days=7)).timestamp())


def report(workspace, mode):
    workspace = workspace.resolve(strict=True)
    cache = workspace / '.agent-local'
    cache.mkdir(exist_ok=True, mode=0o700)
    db = sqlite3.connect(cache / 'token-usage.sqlite3', timeout=30)
    try:
        db.execute('BEGIN IMMEDIATE')
        index(db, workspace)
        db.commit()
        print('Qwen CLI 토큰 · ' + str(workspace) + (' (워크트리 포함)' if (workspace/'.agent/worktree').is_dir() else ''))
        print('구간 · 입력 / 출력 / 합계 · 미측정 호출')
        now = datetime.now().timestamp()
        for label, first, end in windows(mode, now):
            i, o, missing = db.execute('SELECT coalesce(sum(i),0), coalesce(sum(o),0), count(*)-count(i) FROM calls WHERE at>=? AND at<?',
                                       (first, end)).fetchone()
            print(f'{label} · {i:,} / {o:,} / {i+o:,} · {missing:,}')
    finally:
        db.close()


if __name__ == '__main__':
    report(Path(sys.argv[1]), sys.argv[2])
