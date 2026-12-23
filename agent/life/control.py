"""Project-scoped control. Only the local owner CLI can request a grant."""
import base64
import re
import secrets
import threading

from presentation import desktop, embedded, local_page
from storage import enabled, execute, packages

# All projects share a physical pointer. Never queue an action behind a dialog.
busy=threading.Lock()


def stop(message):
    return dict(error=True,message=message)


def control(store,project,entry,op,args):
    if not entry or entry['capability']!='control':
        return stop('이 조작 플러그인이 설치되어 있지 않습니다.')
    if (not isinstance(args,list) or not 1<=len(args)<=12 or
        any(not isinstance(arg,str) or not re.fullmatch(r'[a-z0-9가-힣,-]{1,32}',arg) for arg in args)):
        return stop(entry['help'])
    name=entry['id']
    def grant():
        state=store.read(project)
        if enabled(state,entry):
            return state.get('controls',{}).get(name)
    if not busy.acquire(blocking=False):
        return stop('다른 조작을 확인 중입니다. 새 요청은 대기열에 넣지 않았습니다.')
    try:
        if op=='authorize':
            if len(args)!=1 or args[0] not in entry['scopes']:
                return stop(entry['help'])
            result=execute(store.node,entry,'authorize',scopeName=args[0])
            if not result.get('ok'):
                return stop(result['message'])
            with store.edit(project) as state:
                state['enabled'][name]=entry['version']
                state.setdefault('controls',{})[name]=dict(scope=args[0],nonce=secrets.token_hex(16))
            return dict(message=entry['scopes'][args[0]]+' · 프로젝트에서 허용했습니다. '+result['message'])
        if op!='control' or args[0] in ('authorize','revoke'):
            return stop('권한 변경은 소유자의 터미널에서만 가능합니다.')
        permission=grant()
        status=args==['status']
        if not permission:
            return dict(error=not status,message='프로젝트 권한 없음 · '+entry['help'].splitlines()[0])
        scope=permission['scope']
        if status:
            result=execute(store.node,entry,'status')
            return dict(error=not result.get('ok'),message=entry['scopes'][scope]+' 허용 · '+result['message'])
        result=execute(store.node,entry,'approve',args=args,scopeName=scope)
        if not result.get('ok') or not result.get('ticket'):
            return stop(result['message'])
        if permission!=grant() or packages().get(name)!=entry:
            return stop('승인 대기 중 권한이나 플러그인이 변경되어 취소했습니다.')
        # Neither the session nor a scheduled task can supply a ticket.
        result=execute(store.node,entry,'perform',args=args,scopeName=scope,ticket=result['ticket'])
        if not result.get('ok'):
            return stop(result['message'])
        message=result['message']
        if 'image' in result:
            content=base64.b64decode(result['image'],validate=True)
            if not content.startswith(b'\xff\xd8\xff') or permission!=grant():
                return stop('미리보기를 열 수 없습니다.')
            url=local_page(content,'image/jpeg',ttl=120)
            if not desktop(url) and not embedded(store.node,url):
                return stop('캡처했지만 미리보기를 열 수 없습니다. 파일은 저장하지 않았습니다.')
            message+=' · 미리보기 열기 요청 완료'
        return dict(message=message)
    except Exception:
        return stop('조작 결과를 확인하지 못했습니다. 화면과 권한을 확인하세요. 자동 재시도하지 않습니다.')
    finally:
        busy.release()
