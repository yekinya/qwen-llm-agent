"""Only the local owner bridge can start an interactive grant. Never return credentials."""
import threading

from storage import credentials, enabled, execute, packages


_pending=set()
_lock=threading.Lock()


def link(store,project,name):
    def hold(reason):
        return dict(error=True,message=name+' · '+reason)

    entry=packages().get(name)
    if not entry:
        return hold('미설치 · 배포본의 선택 패키지를 확인하세요.')
    if not entry.get('fields'):
        return hold('계정 연결을 지원하지 않습니다. /life check '+name)
    auth=entry.get('authorization',{})
    if auth.get('method')!='oauth-desktop' or not entry.get('scope'):
        return hold('소유자 터미널의 숨김 입력이 필요합니다. qwen life connect '+name)
    key=(project,name)
    with _lock:
        if key in _pending:
            return hold('이 프로젝트에서 이미 인증을 진행 중입니다.')
        _pending.add(key)
    try:
        state=store.read(project)
        old=None
        shared=None
        if enabled(state,entry):
            try:
                old=credentials(store.node,project,name)
            except (FileNotFoundError,KeyError):
                pass
            except Exception:
                return hold('보관소를 열 수 없습니다. 잠금을 해제한 뒤 다시 연결하세요.')
        if old is None and name.startswith('google-'):
            # The owner's Google account, connected once with qwen google connect, covers this plugin: no second consent.
            try:
                import account
                shared=old=account.shared(store.node,entry['scope'])
            except Exception:
                shared=None
        try:
            result=execute(store.node,entry,'authorize',credentials=old)
        except Exception:
            return hold('인증 결과를 확인하지 못했습니다. 자동 재시도하지 않습니다.')
        if result.get('verified') is not True or not result.get('credentials'):
            return hold({
                'setup':'데스크톱 앱의 OAuth 클라이언트 JSON을 선택해야 합니다. 파일이 없으면 앱 설정 후 qwen life connect '+name+' 명령으로 숨김 입력하세요.',
                'denied':'동의가 취소되었습니다. 새 권한을 저장하지 않았습니다.',
                'timeout':'승인 시간이 지났습니다. 새 연결 요청이 필요합니다.',
                'browser':'기본 브라우저를 열 수 없습니다. 로컬 데스크탑 세션을 확인하세요.',
                'scope':'요청한 접근 범위를 승인받지 못했습니다.',
                'probe':'서비스 접근을 확인하지 못했습니다. API 활성화와 앱 권한을 확인하세요.',
            }.get(result.get('reason'),'인증을 완료하지 못했습니다. 앱 설정과 연결 상태를 확인하세요.'))
        if packages().get(name)!=entry:
            return hold('인증 중 플러그인이 변경되어 중단했습니다.')
        try:
            with store.edit(project) as current:
                if state['enabled'].get(name)!=current['enabled'].get(name):
                    return hold('인증 중 프로젝트의 연결 상태가 변경되었습니다.')
                if not result.get('reused') or shared is not None:
                    credentials(store.node,project,name,result['credentials'])
                if credentials(store.node,project,name)!=result['credentials']:
                    return hold('인증 정보의 저장 상태를 확인하지 못했습니다.')
                current['enabled'][name]=entry['version']
        except Exception:
            return hold('보관소 또는 활성화 상태를 확인하지 못했습니다. /life check '+name)
        message='기존 연결 확인' if result.get('reused') else '승인 및 암호화 저장 확인'
        return dict(message=name+' · '+(auth.get('access') or entry['scope'])+' · '+message+' · 서비스 접근 확인')
    finally:
        with _lock:
            _pending.discard(key)
