"""Writes the model server's output into one file per day: log/server/YYYY-MM-DD.log.

The server keeps writing to a pipe; this process is on the other end, starts a new
file when the date changes, keeps 14 days, and exits when the server does.
"""
import os
from pathlib import Path
import sys
import time

KEEP = 14


def main(folder):
    folder = Path(folder)
    folder.mkdir(parents=True, exist_ok=True)
    day, out = None, None
    stream = sys.stdin.buffer
    while True:
        chunk = stream.readline(65536)
        if not chunk:
            break
        today = time.strftime('%Y-%m-%d')
        if today != day:
            if out:
                out.close()
            day = today
            out = open(folder / (today + '.log'), 'ab', buffering=0)
            for old in sorted(folder.glob('????-??-??.log'))[:-KEEP]:
                try:
                    old.unlink()
                except OSError:
                    pass
        out.write(chunk)
    if out:
        out.close()


if __name__ == '__main__':
    main(sys.argv[1])
