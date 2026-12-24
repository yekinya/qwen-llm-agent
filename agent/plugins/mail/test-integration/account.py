"""Register only the local GreenMail fixture in the isolated macOS bundle."""
import json
import os
from pathlib import Path
import plistlib
import pwd
import secrets
import stat
import subprocess
import sys
import time

IDENTIFIER = "com.qwen.localmail.test"
PRODUCTION = "com.qwen.localmail"
BUNDLE = Path(__file__).resolve().parents[1] / ".local/MailboxTest.app"
ACCOUNT = dict(kind="import", email="owner@example.org", password="test-pass",
               imapUsername="owner@example.org", imapHost="127.0.0.1",
               smtpHost="127.0.0.1", imapPort=3993, smtpPort=3465,
               imapSecurity="ssl", smtpSecurity="ssl", acceptInvalidCerts=True)


def check_bundle():
    contents = BUNDLE / "Contents"
    info = contents / "Info.plist"
    if BUNDLE.name != "MailboxTest.app" or any(p.is_symlink() for p in
            (BUNDLE.parent, BUNDLE, contents, info, contents / "MacOS")):
        raise RuntimeError("테스트 앱 경로를 확인하세요.")
    with info.open("rb") as stream:
        metadata = plistlib.load(stream)
    binary = contents / "MacOS/velo"
    if (metadata.get("CFBundleIdentifier") != IDENTIFIER or
            metadata.get("CFBundleExecutable") != binary.name or
            binary.is_symlink() or not binary.is_file()):
        raise RuntimeError("테스트 앱 식별자 또는 실행 파일이 일치하지 않습니다.")


def open_directory():
    home = Path(pwd.getpwuid(os.getuid()).pw_dir)
    base = home / "Library/Application Support"
    directory = base / IDENTIFIER
    if (Path.home() != home or PRODUCTION in directory.parts or
            directory != base / "com.qwen.localmail.test"):
        raise RuntimeError("테스트 전용 데이터 경로가 아닙니다.")
    # Do not follow even a dangling symlink to a production profile.
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    fd = os.open(home, flags)
    try:
        for component in ("Library", "Application Support", IDENTIFIER):
            if component == IDENTIFIER:
                try:
                    os.mkdir(component, mode=0o700, dir_fd=fd)
                except FileExistsError:
                    pass
            child = os.open(component, flags, dir_fd=fd)
            os.close(fd)
            fd = child
        info = os.fstat(fd)
        if info.st_uid != os.getuid() or info.st_mode & 0o022:
            raise RuntimeError("테스트 데이터 폴더 소유자와 권한을 확인하세요.")
        for suffix in ("", "-journal", "-wal", "-shm"):
            try:
                db = os.stat("qwen-mail.db" + suffix, dir_fd=fd, follow_symlinks=False)
            except FileNotFoundError:
                continue
            if not stat.S_ISREG(db.st_mode) or db.st_nlink != 1 or db.st_uid != os.getuid():
                raise RuntimeError("테스트 DB 파일이 안전하지 않습니다.")
        return fd
    except BaseException:
        os.close(fd)
        raise


def register():
    check_bundle()
    token = secrets.token_hex(24)
    request = "mail-" + token
    reply = request + ".result"
    directory = open_directory()
    try:
        fd = os.open(request, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
                     0o600, dir_fd=directory)
        try:
            with os.fdopen(fd, "w") as stream:
                json.dump(ACCOUNT, stream)
            helper = Path(__file__).resolve().parents[1] / "mcp" / "import.mjs"
            subprocess.run(["node", str(helper)], input=token.encode("ascii"), check=True, timeout=50,
                           env={**os.environ, "MAIL_PROFILE": "test"})
            deadline = time.monotonic() + 55
            while time.monotonic() < deadline:
                time.sleep(.1)
                try:
                    fd = os.open(reply, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK,
                                 dir_fd=directory)
                except FileNotFoundError:
                    continue
                with os.fdopen(fd, "rb") as stream:
                    info = os.fstat(fd)
                    if (not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or
                            info.st_mode & 0o077 or info.st_nlink != 1):
                        break
                    result = stream.read(32)
                if result in (b"connected", b"exists"):
                    return result.decode()
                if result:
                    break
            raise RuntimeError("테스트 앱에서 계정 등록을 확인하지 못했습니다.")
        finally:
            for name in (request, reply):
                try:
                    os.unlink(name, dir_fd=directory)
                except FileNotFoundError:
                    pass
    finally:
        os.close(directory)


if __name__ == "__main__":
    if sys.platform != "darwin":
        sys.exit("macOS에서만 실행할 수 있습니다.")
    try:
        print(register())
    except (OSError, subprocess.SubprocessError, RuntimeError, plistlib.InvalidFileException) as error:
        sys.exit(str(error))
