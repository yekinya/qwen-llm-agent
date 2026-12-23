"""Return the index key through a private pipe. Never put the key in argv."""
import ctypes as C
import secrets
import shutil
import subprocess
import sys

SERVICE = 'QwenLocal.Hub'
ACCOUNT = 'index-v1'


def mac_key(create):
    api = C.CDLL('/System/Library/Frameworks/Security.framework/Security')
    api.SecKeychainSetUserInteractionAllowed(False)
    args = [None, len(SERVICE), SERVICE.encode(), len(ACCOUNT), ACCOUNT.encode()]
    length, data = C.c_uint32(), C.c_void_p()
    status = api.SecKeychainFindGenericPassword(*args, C.byref(length), C.byref(data), None)
    if status == -25300 and create:
        key = secrets.token_hex(32).encode()
        if api.SecKeychainAddGenericPassword(*args, len(key), key, None) == 0:
            return key
    if status:
        raise RuntimeError('키체인 접근 실패')
    try:
        return C.string_at(data, length.value)
    finally:
        api.SecKeychainItemFreeContent(None, data)


def linux_key(create):
    tool = shutil.which('secret-tool')
    if not tool:
        sys.exit(42)
    args = ['service', SERVICE, 'account', ACCOUNT]
    result = subprocess.run([tool, 'lookup', *args], capture_output=True, timeout=10)
    if result.returncode == 1 and not result.stderr and create:
        key = secrets.token_hex(32).encode()
        subprocess.run([tool, 'store', '--label=로컬 허브 색인', *args], input=key,
                       capture_output=True, timeout=15, check=True)
        return key
    result.check_returncode()
    return result.stdout.strip()


if __name__ == '__main__':
    read = mac_key if sys.platform == 'darwin' else linux_key
    sys.stdout.buffer.write(read(sys.argv[1] == 'create'))
