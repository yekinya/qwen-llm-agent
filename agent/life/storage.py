"""Host only. A single locked service owns the decrypted working set."""
import base64
import contextlib
import copy
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import threading

AGENT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(AGENT / 'private'))
sys.path.insert(0, str(AGENT / 'google'))
import vault

# Keep the existing encrypted profile and broker only for an in-place rename.
# A separate checkout must keep its own keychain service and socket.
def installation_id(agent):
    def identifier(path):
        return hashlib.sha256(os.fsencode(path)).hexdigest()[:16]
    current = identifier(agent)
    legacy = agent.parent.with_name('qwen4')
    if legacy.is_symlink() and legacy.resolve() == agent.parent:
        previous = identifier(legacy / 'agent')
        if (vault.ROOT / f'life-v1-{previous}.enc').is_file() and not (vault.ROOT / f'life-v1-{current}.enc').exists():
            return previous
    return current


INSTALL = installation_id(AGENT)
PROFILE = 'life-v1-'+INSTALL+'.enc'
SERVICE = 'local.qwen4.life.v1.'+INSTALL
MIME = {'pdf':'application/pdf','xlsx':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'csv':'text/csv','md':'text/markdown','json':'application/json','html':'text/html'}
ID = re.compile('[a-z][a-z0-9-]{0,48}')


def root_fd():
    vault.ROOT.mkdir(mode=0o700, exist_ok=True)
    directory = os.open(vault.ROOT, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
    vault.check(os.fstat(directory), True)
    return directory


def digest(data):
    return hashlib.sha256(data).hexdigest()


def project_key(path):
    return digest(os.fsencode(Path(path).resolve()))


def empty():
    return dict(enabled={},jobs={},reports={},notices=[],sent={},events={},morning='08:00',zone='Asia/Seoul')


class Store:
    def __init__(self, node):
        self.node = node
        self.lock = threading.RLock()
        self.dir = root_fd()
        self.lease = os.open('life-'+INSTALL+'.lock', os.O_RDWR|os.O_CREAT|os.O_NOFOLLOW, 0o600, dir_fd=self.dir)
        vault.check(os.fstat(self.lease))
        fcntl.flock(self.lease, fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            fd = os.open(PROFILE, os.O_RDONLY|os.O_NOFOLLOW|os.O_NONBLOCK, dir_fd=self.dir)
        except FileNotFoundError:
            self.key = vault.keychain(True,SERVICE)
            self.data = {}
            self.persist()
        else:
            with os.fdopen(fd,'rb') as stream:
                vault.check(os.fstat(fd))
                self.raw = stream.read(vault.MAX_SIZE+1)
            if len(self.raw)>vault.MAX_SIZE:
                raise ValueError()
            self.key = vault.keychain(False,SERVICE)
            self.data = self.decode(self.raw)
            if not isinstance(self.data,dict):
                raise ValueError()
            self.signature = self.version()

    def close(self):
        os.close(self.lease)
        os.close(self.dir)

    def version(self):
        st = os.stat(PROFILE, dir_fd=self.dir, follow_symlinks=False)
        vault.check(st)
        return st.st_ino, st.st_size, st.st_mtime_ns

    def encode(self,obj):
        return vault.crypt(self.node,'write',self.key,obj)

    def decode(self,data):
        return json.loads(vault.crypt(self.node,'read',self.key,base64.b64encode(data).decode()))

    def persist(self):
        if hasattr(self,'signature') and self.signature != self.version():
            raise ValueError('storage changed')
        vault.atomic_ciphertext(self.dir,PROFILE,self.encode(self.data))
        self.signature=self.version()

    def read(self,project):
        with self.lock:
            return copy.deepcopy(self.data.get(project,empty()))

    @contextlib.contextmanager
    def edit(self,project):
        with self.lock:
            before = self.data.get(project)
            changed = self.read(project)
            yield changed
            if changed != before:
                self.data[project] = changed
                try:
                    self.persist()
                except BaseException:
                    if before is None:
                        del self.data[project]
                    else:
                        self.data[project]=before
                    raise


def invoke(args,payload,timeout=35,env=None):
    result = subprocess.run(args, input=json.dumps(payload).encode(), cwd=AGENT,
        env=env or vault.CLEAN,capture_output=True,timeout=timeout)
    if result.returncode or not result.stdout or len(result.stdout)>vault.MAX_SIZE:
        raise RuntimeError()
    return result.stdout


def packages(root=AGENT/'addons'):
    result={}
    for path in sorted(root.glob('*/plugin.json')):
        try:
            manifest=json.loads(path.read_text())
            name=manifest['id']
            if not ID.fullmatch(name) or path.parent.name!=name or manifest['capability'] not in (
                'search','analyze','send','agenda','control'):
                continue
            entry=path.parent/'index.mjs'
            if path.parent.is_symlink() or path.is_symlink() or entry.is_symlink():
                continue
            source=path.read_bytes()+entry.read_bytes()
            # Pin the native driver and policy as well as the JS entry point.
            if manifest['capability']=='control':
                for extra in sorted(path.parent.iterdir()):
                    if extra.is_symlink() or not extra.is_file():
                        raise ValueError()
                    if extra not in (path,entry):
                        source+=os.fsencode(extra.name)+digest(extra.read_bytes()).encode()
            manifest['version']=digest(source)
            result[name]=manifest
        except (OSError,ValueError,KeyError,TypeError):
            continue
    return result


def enabled(state,entry):
    pin=state['enabled'].get(entry['id'])
    if pin is not None:
        return pin==entry['version']
    return entry['capability'] in ('search','analyze') and entry.get('default') is True


def credentials(node,project,name,save=None,remove=False):
    key=INSTALL+'/'+project+'/'+name
    with vault.records(node,save is not None or remove) as db:
        entries=db.setdefault('addons',{})
        if remove:
            entries.pop(key,None)
        elif save is not None:
            entries[key]=save
        else:
            return entries[key]


def gui_env():
    return {**vault.CLEAN,**{k:os.environ[k] for k in ('DISPLAY','XAUTHORITY','WAYLAND_DISPLAY','XDG_SESSION_TYPE')
                            if k in os.environ and sys.platform.startswith('linux')}}


def execute(node,entry,action,**payload):
    if packages().get(entry['id'])!=entry:
        raise ValueError('plugin changed')
    payload.update(action=action,id=entry['id'],scope=entry.get('scope'))
    if action=='authorize':
        return json.loads(invoke([node,str(AGENT/'life/worker.mjs')],payload,209,env=gui_env()))
    wait=170 if action=='connect' or payload.get('interactive') else 48
    if entry['capability']=='control':
        return json.loads(invoke([node,str(AGENT/'life/worker.mjs')],payload,100,env=gui_env()))
    return json.loads(invoke([node,str(AGENT/'life/worker.mjs')],payload,wait))


def render(node,fmt,rows):
    if fmt not in MIME:
        raise ValueError()
    return invoke([node,str(AGENT/'visual/documents.mjs')],dict(format=fmt,rows=rows))
