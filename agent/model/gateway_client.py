"""QW v1 synchronous management client. No third-party Python packages."""
import ctypes as ct
from functools import lru_cache
import hashlib
import hmac
import json
import os
from pathlib import Path
import secrets
import select
import socket
import struct
import sys
import time

TABLE = {int(k, 16): v for k, v in json.loads((Path(__file__).parent / "gateway/codes.json").read_text()).items()}
C = {v["name"]: k for k, v in TABLE.items()}
HEADER = struct.Struct(">2sBBIII")


def paths():
    base = "Library/Application Support/QwenLocal" if sys.platform == "darwin" else ".local/share/qwen-local"
    root = Path(os.path.abspath(os.environ.get("QWEN_HUB_HOME") or Path.home() / base / "hub"))
    key_dir = root
    if len(os.fsencode(root / "svc" / ("x"*32+".sock"))) >= 103:
        suffix = hashlib.sha256(os.fsencode(root)).hexdigest()[:24]
        root = Path("/private/tmp") / f"qw-{os.getuid()}-{suffix}"
    return {"dir": root, "socket": root / "model.sock", "token": key_dir / "model.token",
            "protected": root / "svc", "admin": key_dir / "model.admin"}


def keys(token, cn, sn):
    prk = hmac.digest(cn+sn, token, "sha256")
    return tuple(hmac.digest(prk, info+b"\1", "sha256") for info in (b"c2s", b"s2c"))


@lru_cache(maxsize=1)
def openssl():
    # macOS system Python -I has no cryptography wheel. Use OpenSSL EVP AEAD.
    for path in ("/opt/homebrew/opt/openssl@3/lib/libcrypto.3.dylib",
                 "/opt/homebrew/opt/openssl/lib/libcrypto.dylib",
                 "/usr/local/opt/openssl@3/lib/libcrypto.3.dylib", "libcrypto.so.3"):
        try:
            lib = ct.CDLL(path)
            break
        except OSError:
            continue
    else:
        raise RuntimeError("OpenSSL libcrypto 필요")
    ptr, num = ct.c_void_p, ct.c_int
    for name, result, args in (
        ("EVP_CIPHER_CTX_new", ptr, []), ("EVP_CIPHER_CTX_free", None, [ptr]),
        ("EVP_chacha20_poly1305", ptr, []), ("EVP_CipherInit_ex", num, [ptr]*5+[num]),
        ("EVP_CipherUpdate", num, [ptr]*4+[num]), ("EVP_CipherFinal_ex", num, [ptr]*3),
        ("EVP_CIPHER_CTX_ctrl", num, [ptr, num, num, ptr])):
        fn = getattr(lib, name)
        fn.restype, fn.argtypes = result, args
    return lib


def aead(key, counter, header, data, seal=True):
    lib = openssl()
    ctx = lib.EVP_CIPHER_CTX_new()
    if not ctx:
        raise MemoryError()
    def check(ok):
        if ok != 1:
            raise ValueError("QW 인증 실패")
    try:
        n = ct.c_int()
        out = ct.create_string_buffer(len(data)+16)
        check(lib.EVP_CipherInit_ex(ctx, lib.EVP_chacha20_poly1305(), None, key, counter.to_bytes(12, "big"), int(seal)))
        if not seal:
            check(lib.EVP_CIPHER_CTX_ctrl(ctx, 0x11, 16, data[-16:]))  # SET_TAG
            data = data[:-16]
        check(lib.EVP_CipherUpdate(ctx, None, ct.byref(n), header, len(header)))
        check(lib.EVP_CipherUpdate(ctx, out, ct.byref(n), data, len(data)))
        end = ct.byref(out, n.value)
        check(lib.EVP_CipherFinal_ex(ctx, end, ct.byref(n)))
        if seal:
            check(lib.EVP_CIPHER_CTX_ctrl(ctx, 0x10, 16, end))  # GET_TAG
        return out.raw[:len(data)+(16 if seal else 0)]
    finally:
        lib.EVP_CIPHER_CTX_free(ctx)


def encode(op, rid, body, key=None, counter=0, kind=0):
    data = json.dumps(body, ensure_ascii=False, separators=(",", ":")).encode()
    length = len(data)+(16 if key else 0)
    if length > TABLE[op]["max"] or kind not in TABLE[op]["kinds"]:
        raise ValueError("QW frame")
    header = HEADER.pack(b"QW", 1, (24 if key else 16)+kind, op, rid, length)
    return header+(aead(key, counter, header, data) if key else data)


class Client:
    def __init__(self, kind="admin", sock=None):
        self.socket = sock or socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.socket.settimeout(10)
        self.tx = self.rx = None
        self.sent = self.received = self.rid = 0
        self.heartbeat = 10
        p = paths()
        try:
            if sock is None:
                self.socket.connect(str(p["socket"]))
            pid = os.getpid()
            cn = secrets.token_bytes(32)
            token = p["token"].read_bytes()
            welcome = self.request("hello", {"proto": 1, "client": {"kind": kind, "pid": pid, "label": "qwen"}, "cn": cn.hex()})
            sn = bytes.fromhex(welcome["sn"])
            if len(sn) != 32 or not hmac.compare_digest(bytes.fromhex(welcome["proof"]), hmac.digest(token, b"qw-srv"+cn+sn, "sha256")):
                raise ValueError("gateway proof")
            self.heartbeat = welcome["heartbeatMs"]/1000
            self.tx, self.rx = keys(token, cn, sn)
            auth = {}
            if kind != "session":
                auth["proof"] = hmac.digest(p["admin"].read_bytes(), f"qw-{kind}-{pid}".encode()+cn+sn, "sha256").hex()
            self.request("auth", auth)
        except BaseException:
            self.close()
            raise

    def close(self):
        self.socket.close()

    def read(self, count):
        buf = bytearray()
        while len(buf) < count:
            part = self.socket.recv(count-len(buf))
            if not part:
                raise ConnectionError("QW EOF")
            buf.extend(part)
        return bytes(buf)

    def send(self, op, data):
        self.rid += 1
        self.socket.sendall(encode(op, self.rid, data, self.tx, self.sent))
        if self.tx:
            self.sent += 1
        return self.rid

    def request(self, name, data=None):
        op = C[name]
        rid = self.send(op, data or {})
        deadline = time.monotonic() + (450 if name == "model.control" else 10)
        while True:
            if time.monotonic() >= deadline:
                self.close()
                raise TimeoutError(name)
            if not select.select([self.socket], [], [], max(0, min(self.heartbeat, deadline-time.monotonic())))[0]:
                if self.tx:
                    self.send(C["ping"], {})
                continue
            header = self.read(16)
            magic, version, flags, code, seq, length = HEADER.unpack(header)
            kind = flags & 3
            if (magic != b"QW" or version != 1 or flags & 0xfc != (24 if self.rx else 16)
                    or code not in TABLE or kind not in (1, 3) or kind not in TABLE[code]["kinds"]
                    or not (16 if self.rx else 0) < length <= TABLE[code]["max"]):
                self.close()
                raise ValueError("QW header")
            raw = self.read(length)
            if self.rx:
                try:
                    raw = aead(self.rx, self.received, header, raw, False)
                except ValueError:
                    self.close()
                    raise
                self.received += 1
            body = json.loads(raw)
            if code == C["ping"] and seq != rid:
                continue
            if (code, seq) != (op, rid):
                raise ValueError("QW rid")
            if kind == 3:
                raise RuntimeError(body["code"])
            return body


if __name__ == "__main__":
    if sys.argv[1:3] != ["register", "/usr/bin/sandbox-exec"]:
        sys.exit("세션 등록 인자 오류")
    client = Client()
    try:
        client.request("model.control", {"action": "register", "pid": os.getpid()})
    finally:
        client.close()
    os.execv(sys.argv[2], sys.argv[2:])
