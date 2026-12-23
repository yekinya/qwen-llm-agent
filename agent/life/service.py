"""One user-local scheduler. No HTTP gateway for management or secrets."""
import json
import os
from pathlib import Path
import socket
import socketserver
import subprocess
import sys
import threading
import time

sys.path.insert(0,str(Path(__file__).resolve().parent))
from app import operate
from engine import Scheduler
from storage import AGENT,Store,root_fd,vault,INSTALL,PROFILE,gui_env

sys.path.insert(0,str(AGENT/'hub'))
from supervisor import Supervisor

SOCKET=str(vault.ROOT/('life-'+INSTALL+'.sock'))
LIMIT=2*1024*1024


def alert():
    try:
        if sys.platform=='darwin':
            args=['/usr/bin/osascript','-e','display notification "새 알림이 있습니다. qwen life inbox" with title "Qwen"']
        else:
            args=['/usr/bin/notify-send','Qwen','새 알림이 있습니다. qwen life inbox']
        subprocess.run(args,capture_output=True,timeout=5)
    except (OSError,subprocess.SubprocessError):
        pass


class Handler(socketserver.StreamRequestHandler):
    def handle(self):
        try:
            self.request.settimeout(12)
            raw=self.rfile.readline(LIMIT+1)
            if len(raw)>LIMIT:
                raise ValueError()
            req=json.loads(raw)
            if req['op']=='stop':
                answer={'message':'알림 서비스 종료'}
                self.server.done.set()
            elif req['op']=='hub':
                answer=self.server.hub.receive(req,self.server.store,alert)
            else:
                answer=operate(self.server.store,req)
                if req['op']=='status':
                    answer['message']+='\n'+self.server.hub.status()
        except Exception:
            answer={'error':True,'message':'처리 실패 · 플러그인 활성화, 입력, 자료 ID와 저장소 상태를 확인하세요.'}
        self.wfile.write(json.dumps(answer,ensure_ascii=False).encode()+b'\n')


class Server(socketserver.ThreadingUnixStreamServer):
    daemon_threads=True
    def handle_error(self,*args):
        pass


def serve(node):
    os.umask(0o077)
    store=Store(node)
    scheduler=Scheduler(store,alert)
    Path(SOCKET).unlink(missing_ok=True)
    with Server(SOCKET,Handler) as srv:
        os.chmod(SOCKET,0o600)
        srv.store=store
        srv.timeout=1
        srv.done=threading.Event()
        srv.hub=Supervisor(node,SOCKET)
        due=0
        try:
            while not srv.done.is_set():
                srv.hub.tick()
                if time.monotonic()>=due:
                    due=time.monotonic()+15
                    scheduler.tick()
                srv.handle_request()
        finally:
            srv.hub.close()
            scheduler.pool.shutdown(wait=True,cancel_futures=True)
    Path(SOCKET).unlink(missing_ok=True)
    store.close()


def connect(node,start=True):
    os.close(root_fd())
    for i in range(40):
        sock=socket.socket(socket.AF_UNIX)
        sock.settimeout(215)
        try:
            sock.connect(SOCKET)
            return sock
        except (FileNotFoundError,ConnectionRefusedError):
            sock.close()
            if not start:
                raise
            if i==0:
                subprocess.Popen([sys.executable,'-IB',str(AGENT/'life/service.py'),'serve',node],
                    start_new_session=True,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL,
                    cwd=AGENT,env={**gui_env(),**{k:os.environ[k] for k in
                    ('XDG_RUNTIME_DIR','DBUS_SESSION_BUS_ADDRESS') if k in os.environ}})
            time.sleep(.1)
    raise RuntimeError()


def request(node,workspace,op,**fields):
    payload=json.dumps(dict(fields,op=op,workspace=str(workspace)),ensure_ascii=False).encode()+b'\n'
    if len(payload)>LIMIT:
        raise ValueError()
    with connect(node,op!='stop') as sock:
        sock.sendall(payload)
        return json.loads(sock.makefile('rb').readline(LIMIT))


if __name__=='__main__':
    try:
        if sys.argv[1]=='serve':
            serve(sys.argv[2])
        elif sys.argv[1]=='boot' and (vault.ROOT/PROFILE).is_file():
            request(sys.argv[2],AGENT,'status')
    except Exception:
        sys.exit(1)
