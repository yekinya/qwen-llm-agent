"""Local, in-memory mail fixture. All connections stay on the IPv4 loopback."""
import argparse
import base64
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from email.policy import SMTP
from email.utils import format_datetime
import fcntl
import imaplib
import os
from pathlib import Path
import random
import re
import signal
import smtplib
import socket
import ssl
import struct
import subprocess
import sys
import time
import zlib

BASE = Path(__file__).resolve().parents[1] / ".local/greenmail"
JAVA = "/opt/homebrew/opt/openjdk@21/bin/java"
JAR = BASE / "greenmail-standalone-2.1.18.jar"
RUN = BASE / "run"
PID = RUN / "greenmail.pid"
LOG = RUN / "greenmail.log"
HOST = "127.0.0.1"
PORTS = {"smtp": 3025, "smtps": 3465, "imap": 3143, "imaps": 3993}
OWNER, COLLEAGUE, NEWS = "owner@example.org", "colleague@example.org", "news@example.com"
PASSWORD = "test-pass"
WIRE = SMTP.clone(cte_type="7bit")
FOLDERS = ("Sent", "Drafts", "Junk", "Trash", "Archive", "업무", "업무/2026",
           "개인", "광고", "세무", "업무.회의", "업무.계약", "여행", "가족",
           "영수증", "프로젝트", "배송", "알림", "자료실")
FILES = (("회의록.hwp", "application/x-hwp"),
         ("기획서.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document"),
         ("안내서.pdf", "application/pdf"), ("도표.png", "image/png"),
         ("예산.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"),
         ("자료.zip", "application/zip"))


def server_pid():
    if not PID.exists():
        return None
    pid = int(PID.read_text())
    if pid <= 1:
        raise RuntimeError("PID 파일이 올바르지 않습니다.")
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return None
    cmd = subprocess.run(["/bin/ps", "-ww", "-p", str(pid), "-o", "command="],
                         capture_output=True, text=True)
    if cmd.returncode or not cmd.stdout.strip().endswith("-jar " + str(JAR)):
        raise RuntimeError("PID가 이 테스트 서버인지 확인할 수 없습니다. 종료하지 않습니다.")
    return pid


def ready():
    # Probe the actual protocols. Opening a TCP socket alone can race user setup.
    tls = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    tls.check_hostname = False
    tls.verify_mode = ssl.CERT_NONE
    try:
        with imaplib.IMAP4(HOST, PORTS["imap"], timeout=2) as client:
            client.login(OWNER, PASSWORD)
        with imaplib.IMAP4_SSL(HOST, PORTS["imaps"], ssl_context=tls, timeout=2) as client:
            client.login(OWNER, PASSWORD)
        with smtplib.SMTP(HOST, PORTS["smtp"], local_hostname="localhost", timeout=2):
            pass
        with smtplib.SMTP_SSL(HOST, PORTS["smtps"], context=tls, local_hostname="localhost", timeout=2):
            pass
        return True
    except (OSError, imaplib.IMAP4.error, smtplib.SMTPException):
        return False


def server_command():
    users = ",".join(address.replace("@", ":" + PASSWORD + "@")
                     for address in (OWNER, COLLEAGUE, NEWS))
    args = [JAVA, "-Djava.awt.headless=true", "-Dgreenmail.hostname=" + HOST,
            "-Dgreenmail.users.login=email", "-Dgreenmail.users=" + users]
    for protocol, port in PORTS.items():
        args.extend([f"-Dgreenmail.{protocol}.hostname={HOST}", f"-Dgreenmail.{protocol}.port={port}"])
    return args + ["-jar", str(JAR)]


def start():
    if server_pid():
        return status()
    for port in PORTS.values():
        with socket.socket() as probe:
            probe.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            probe.bind((HOST, port))
    with LOG.open("wb") as output:
        server = subprocess.Popen(server_command(), cwd=RUN, start_new_session=True,
                                  stdin=subprocess.DEVNULL, stdout=output, stderr=subprocess.STDOUT)
    try:
        PID.write_text(f"{server.pid}\n")
        for _ in range(100):
            if server.poll() is not None:
                break
            if ready():
                print(f"GreenMail 시작 · PID {server.pid} · {HOST} · {PORTS}")
                return
            time.sleep(.1)
        raise RuntimeError(f"서버 시작 실패. {LOG} 확인")
    except BaseException:
        if server.poll() is None:
            server.terminate()
            server.wait(timeout=10)
        PID.unlink(missing_ok=True)
        raise


def stop():
    pid = server_pid()
    if pid:
        os.kill(pid, signal.SIGTERM)
        for _ in range(100):
            try:
                os.kill(pid, 0)
            except ProcessLookupError:
                break
            time.sleep(.1)
        else:
            raise RuntimeError("서버가 10초 안에 종료되지 않았습니다.")
    PID.unlink(missing_ok=True)
    print("GreenMail 중지")


def status():
    pid = server_pid()
    if not pid or not ready():
        raise RuntimeError("GreenMail 중지 또는 포트 준비 안 됨")
    print(f"GreenMail 실행 중 · PID {pid} · {HOST} · {PORTS}")


def imap_name(name):
    """RFC 3501 modified UTF-7. Leave hierarchy separators in ASCII."""
    def encode(match):
        text = match.group()
        if text == "&":
            return "&-"
        b64 = base64.b64encode(text.encode("utf-16-be")).decode("ascii")
        return "&" + b64.rstrip("=").replace("/", ",") + "-"
    return re.sub(r"&|[^ -~]+", encode, name)


def png():
    def chunk(tag, data):
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data))
    header = struct.pack(">IIBBBBB", 60, 18, 8, 2, 0, 0, 0)
    row = b"\0" + b"\x19\x73\xb9" * 45 + b"\xd5\xe7\xf4" * 15
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) +
            chunk(b"IDAT", zlib.compress(row * 18)) + chunk(b"IEND", b""))


def message(index, date, folder):
    """A four-message conversation per ten messages, with stable IDs and MIME boundaries."""
    rng = random.Random(2026 + index)
    group, offset = divmod(index, 10)
    topic = ("일정 조율", "검토 요청", "자료 공유")[group % 3]
    subject = f"{topic} {group + 1:03d}"
    msg = EmailMessage(policy=WIRE)
    msg["Date"] = format_datetime(date)
    msg["Message-ID"] = f"<seed-{index}@example.org>"
    msg["From"] = f"김동료 <{COLLEAGUE}>"
    msg["To"] = f"이주인 <{OWNER}>"
    if folder in ("Sent", "Drafts"):
        msg.replace_header("From", f"이주인 <{OWNER}>")
        msg.replace_header("To", f"김동료 <{COLLEAGUE}>")
    elif folder in ("Junk", "광고") or offset == 8:
        msg.replace_header("From", f"소식지 <{NEWS}>")
    if offset == 0:
        msg["Cc"] = "한기획 <plan@example.org>, 최지원 <help@example.com>"
    if 1 <= offset <= 3:
        subject = "Re: " + subject
        msg["In-Reply-To"] = f"<seed-{index - 1}@example.org>"
        msg["References"] = " ".join(f"<seed-{n}@example.org>" for n in range(index-offset, index))
    elif offset > 3:
        theme = "경품 당첨 광고" if folder == "Junk" else rng.choice(
            ("주간 소식", "상품 배송 안내", "프로젝트 소식", "회의 자료", "할인 행사"))
        subject = f"{theme} {index + 1:04d}"
    msg["Subject"] = subject
    text = f"안녕하세요. {subject} 관련 내용입니다.\n확인 후 알려 주세요."
    if 1 <= offset <= 3:
        text += "\n\n> 지난번에 보낸 자료를 확인해 주세요."
    msg.set_content(text)
    if index % 3 == 0:
        cid = f"chart-{index}@example.org"
        msg.add_alternative(
            f'<p>{text}</p><table><tr><th>항목</th><th>진행률</th></tr>'
            f'<tr><td>검토</td><td>75%</td></tr></table><img src="cid:{cid}" alt="진행률">'
            '<img src="https://example.com/pixel.png" width="1" height="1" alt="">',
            subtype="html")
        msg.get_payload()[1].add_related(png(), maintype="image", subtype="png",
                                        cid=f"<{cid}>", disposition="inline")
    if index % 4 == 0:
        filename, mime = FILES[(index // 4) % len(FILES)]
        data = png() if mime == "image/png" else f"fixture {index} {filename}\n".encode()
        main, sub = mime.split("/")
        msg.add_attachment(data, maintype=main, subtype=sub, filename=filename)
    for part, item in enumerate(msg.walk()):
        if item.is_multipart():
            item.set_boundary(f"=_seed_{index}_{part}")
    return msg


def fixtures(count, today=None):
    end = (today or datetime.now(timezone.utc)).replace(hour=0, minute=0, second=0, microsecond=0)
    for index in range(count):
        # Monotonically increasing INTERNALDATE and UID. Keep conversations in INBOX.
        group, offset = divmod(index, 10)
        folder = "INBOX"
        if offset == 4:
            folder = FOLDERS[group % len(FOLDERS)]
        elif offset == 9:
            folder = ("Sent", "Archive", "Junk", "업무/2026", "개인")[group % 5]
        date = end - timedelta(days=729 * (count-1-index) / max(1, count-1))
        date = date.replace(microsecond=0)
        flags = []
        if index % 3:
            flags.append(r"\Seen")
        if index % 13 == 0:
            flags.append(r"\Flagged")
        if folder == "Drafts":
            flags.append(r"\Draft")
        yield folder, date, ("(" + " ".join(flags) + ")" if flags else None), message(index, date, folder)


def seed(count, inbox_only=False):
    status()
    with imaplib.IMAP4(HOST, PORTS["imap"], timeout=15) as client:
        client.login(OWNER, PASSWORD)
        for folder in FOLDERS:
            name = imap_name(folder)
            if client.create(name)[0] != "OK" and not any(client.list('""', name)[1]):
                raise RuntimeError(f"폴더 생성 실패 · {folder}")
        for folder, date, flags, msg in fixtures(count):
            if inbox_only:
                folder = "INBOX"
            result, _ = client.append(imap_name(folder), flags, date, msg.as_bytes())
            if result != "OK":
                raise RuntimeError(f"메일 추가 실패 · {folder}")
    print(f"폴더 {len(FOLDERS) + 1}개 · 메일 {count}통 추가")


def live():
    status()
    while True:
        now = datetime.now(timezone.utc)
        msg = EmailMessage(policy=WIRE)
        msg["From"] = f"김동료 <{COLLEAGUE}>"
        msg["To"] = OWNER
        msg["Date"] = format_datetime(now)
        msg["Message-ID"] = f"<live-{time.time_ns()}@example.org>"
        msg["Subject"] = f"실시간 수신 확인 {now:%H:%M:%S} UTC"
        msg.set_content("새 메일이 목록 맨 위에 나타나는지 확인해 주세요.")
        with smtplib.SMTP(HOST, PORTS["smtp"], local_hostname="localhost", timeout=10) as client:
            client.login(COLLEAGUE, PASSWORD)
            client.send_message(msg)
        print("발송 완료", now.isoformat(), flush=True)
        time.sleep(30)


def main():
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(required=True, dest="command")
    for name in ("start", "stop", "status", "live"):
        commands.add_parser(name)
    seed_parser = commands.add_parser("seed")
    seed_parser.add_argument("--inbox-only", action="store_true")
    seed_parser.add_argument("--count", type=int, default=300)
    args = parser.parse_args()
    os.umask(0o077)
    RUN.mkdir(exist_ok=True)
    if args.command == "live":
        return live()
    with (RUN / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if args.command == "seed":
            if args.count < 1:
                parser.error("--count 값은 1 이상이어야 합니다.")
            return seed(args.count, args.inbox_only)
        return {"start": start, "stop": stop, "status": status}[args.command]()


if __name__ == "__main__":
    try:
        main()
    except KeyboardInterrupt:
        pass
    except (OSError, RuntimeError, ValueError, imaplib.IMAP4.error, smtplib.SMTPException) as error:
        sys.exit(str(error))
