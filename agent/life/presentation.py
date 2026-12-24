"""Owner-only previews. No plaintext private report, URL query or article in local files."""
import base64
import csv
import html
import io
import json
import os
import re
import secrets
import selectors
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler,ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

from storage import AGENT,MIME,digest,render,vault,gui_env


def desktop(target):
    tool='/usr/bin/open' if sys.platform=='darwin' else '/usr/bin/xdg-open'
    try:
        return subprocess.run([tool,str(target)],capture_output=True,timeout=8,env=gui_env()).returncode==0
    except (OSError,subprocess.SubprocessError):
        return False


def embedded(node,url):
    try:
        child=subprocess.Popen([node,str(AGENT/'visual/view.mjs')],stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,env=gui_env(),start_new_session=True)
    except OSError:
        return False
    try:
        child.stdin.write(json.dumps({'url':url}).encode())
        child.stdin.close()
        with selectors.DefaultSelector() as watch:
            watch.register(child.stdout,selectors.EVENT_READ)
            if watch.select(21) and child.stdout.readline()==b'ok\n':
                threading.Thread(target=child.wait,daemon=True).start()
                return True
    except OSError:
        pass
    if child.poll() is None:
        child.terminate()
    child.wait(timeout=5)
    return False


def local_page(content,mime='text/html',ttl=900):
    key='/'+secrets.token_urlsafe(32)
    class Page(BaseHTTPRequestHandler):
        def log_message(self,*args):
            pass

        def do_GET(self):
            if self.path!=key or self.headers.get('Host')!=host or self.headers.get('Origin'):
                return self.send_error(404)
            data=content() if callable(content) else content
            self.send_response(200)
            self.send_header('Content-Type',mime+('; charset=utf-8' if mime.startswith('text/') else ''))
            self.send_header('Cache-Control','private, no-store, max-age=0')
            self.send_header('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
            self.send_header('Referrer-Policy','no-referrer')
            self.send_header('X-Content-Type-Options','nosniff')
            self.send_header('Content-Length',str(len(data)))
            self.end_headers()
            self.wfile.write(data)

    server=ThreadingHTTPServer(('127.0.0.1',0),Page)
    host='127.0.0.1:'+str(server.server_port)
    def run():
        deadline=time.monotonic()+ttl
        server.timeout=1
        with server:
            while time.monotonic()<deadline:
                server.handle_request()
    threading.Thread(target=run,daemon=True).start()
    return 'http://'+host+key


def display(node,content=None,url=None,path=None,mime='text/html'):
    if path and desktop(path):
        return '저장 문서 열기 요청 완료'
    if url:
        u=urlsplit(url)
        if (not u.hostname or u.username or u.password or len(url)>2000 or re.search(r'[\s\\\x00-\x1f]',url)
                or not (u.scheme=='https' or u.scheme=='http' and u.hostname in ('localhost','127.0.0.1'))):
            raise ValueError()
    target=url or local_page(content,mime)
    if desktop(target):
        return '기본 브라우저 열기 요청 완료'
    if embedded(node,target):
        return '내장 브라우저에서 열림'
    if url:
        try:
            result=vault.browse(node,'read',url)
            content=('<meta charset=utf-8><pre style="white-space:pre-wrap">'+html.escape(result['text'])+'</pre>').encode()
        except Exception:
            content=('<meta charset=utf-8>본문을 확인하지 못했습니다. <a rel="noreferrer" href="'+html.escape(url)+'">원문 열기</a>').encode()
        target=local_page(content)
    return '임시 보기 링크 · 15분 · '+target


def table(text,suffix=''):
    if suffix=='.csv':
        records=list(csv.reader(io.StringIO(text)))
    elif suffix=='.json':
        data=json.loads(text)
        if isinstance(data,dict):
            records=list(data.items())
        elif isinstance(data,list) and data and isinstance(data[0],dict):
            keys=list(data[0])
            records=[keys]+[[r.get(k,'') for k in keys] for r in data]
        else:
            records=[[v] for v in data]
    else:
        records=[line.strip('|').split('|') for line in text.splitlines() if line.strip()]
    return [dict(source=str(i+1),title=str(r[0])[:500],value=str(r[1])[:300] if len(r)>1 else '',
             summary=' · '.join(map(str,r[2:]))[:1800],url='') for i,r in enumerate(records[:150]) if r]


def workfile(project,relative):
    path=(Path(project)/relative).resolve(strict=True)
    if (not path.is_relative_to(Path(project)) or path.suffix.lower() not in ('.csv','.json','.md','.txt','.html')
        or any(p.startswith('.') for p in path.relative_to(project).parts) or not path.is_file() or path.stat().st_size>524288):
        raise ValueError()
    return table(path.read_text(encoding='utf-8-sig'),path.suffix.lower())


def public_folder(project):
    root=Path(project)
    for part in ('.agent-local','exports'):
        root=root/part
        root.mkdir(mode=0o700,exist_ok=True)
        if root.is_symlink() or root.stat().st_uid!=os.getuid():
            raise ValueError()
    return root


def save(store,project,key,rows,fmt,public=False):
    blob=render(store.node,fmt,rows)
    if public:
        path=public_folder(project)/(key+'-'+secrets.token_hex(3)+'.'+fmt)
        with os.fdopen(os.open(path,os.O_WRONLY|os.O_EXCL|os.O_NOFOLLOW|os.O_CREAT,0o600),'wb') as stream:
            stream.write(blob)
        name=path.name
    else:
        name=key+'-'+secrets.token_hex(3)+'.'+fmt+'.enc'
        vault.atomic_ciphertext(store.dir,name,store.encode(dict(format=fmt,bytes=base64.b64encode(blob).decode(),
            project=digest(os.fsencode(project)),rows=rows)))
        path=None
    view=blob if fmt in ('html','pdf') else render(store.node,'html',rows)
    return name,display(store.node,content=view,path=path,mime=MIME['pdf'] if fmt=='pdf' else 'text/html')
