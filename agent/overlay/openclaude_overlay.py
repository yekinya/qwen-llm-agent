"""Record local edits or restore them onto a separately supplied, pinned base."""
import argparse
import difflib
import hashlib
import json
from pathlib import Path
import subprocess

REV = "1c53a5ef9dada8261114c2f8c87792305c7a58ef"
ROOT = Path(__file__).resolve().parent
DEST = ROOT.parent / "openclaude"
MANIFEST = ROOT / "openclaude.changes.json"


def digest(data):
    return hashlib.sha256(data).hexdigest()


def tracked_files(base):
    def git(*args):
        return subprocess.check_output(["git", "-C", str(base), *args])

    if git("rev-parse", "HEAD").decode().strip() != REV or git("status", "--porcelain", "-uno"):
        raise SystemExit(f"Expected a clean checkout of {REV}")
    for name in git("ls-files", "-z").decode().split("\0"):
        if not name:
            continue
        src, dst = base / name, DEST / name
        if not src.resolve().is_relative_to(base) or not dst.resolve().is_relative_to(DEST):
            raise SystemExit(f"Invalid path: {name}")
        yield name, src, dst


def changes(old, new):
    # Compare lines without the final newline to avoid copying inline source maps.
    left = old.decode().split("\n")
    right = new.decode().split("\n")
    matcher = difflib.SequenceMatcher(None, left, right, autojunk=False)
    return {"sha256": digest(new), "edits": [
        [i, j, right[a:b]] for tag, i, j, a, b in matcher.get_opcodes() if tag != "equal"
    ]}


def restore(old, patch):
    lines = old.decode().split("\n")
    for start, end, replacement in reversed(patch["edits"]):
        lines[start:end] = replacement
    data = "\n".join(lines).encode()
    if digest(data) != patch["sha256"]:
        raise SystemExit("Overlay checksum mismatch")
    return data


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("export", "restore", "check"))
    parser.add_argument("base", type=Path, help=f"Local OpenClaude checkout at {REV}")
    args = parser.parse_args()
    files = list(tracked_files(args.base.resolve()))
    if args.command == "export":
        patches = {}
        for name, src, dest in files:
            old, new = src.read_bytes(), dest.read_bytes()
            if old != new:
                patches[name] = changes(old, new)
        MANIFEST.write_text(json.dumps(patches, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        print(f"Recorded {len(patches)} modified files")
        return
    patches = json.loads(MANIFEST.read_text(encoding="utf-8"))
    pending = []
    for name, src, dest in files:
        data = src.read_bytes()
        if name in patches:
            data = restore(data, patches.pop(name))
        if dest.exists():
            if dest.read_bytes() != data:
                raise SystemExit(f"Local changes in {dest}. Use a fresh directory or export your edits.")
        elif args.command == "check":
            raise SystemExit(f"Missing {dest}")
        else:
            pending.append((src, dest, data))
    if patches:
        raise SystemExit(f"Unknown files: {list(patches)}")
    for src, dest, data in pending:
        dest.parent.mkdir(parents=True, exist_ok=True)
        with dest.open("xb") as out:
            out.write(data)
        dest.chmod(src.stat().st_mode & 0o777)
    print(f"Verified {len(files)} base files, restored {len(pending)}")


if __name__ == "__main__":
    main()
