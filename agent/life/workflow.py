"""Owner session checkpoints live in the encrypted project store, never in the wiki."""
import copy
import re
import threading
import time

from engine import clean, report
from storage import AGENT, ID, credentials, digest, enabled, packages, vault

# Short bounded histories. Never hold the store's global write lock across I/O.
locks=[threading.Lock() for _ in range(64)]
keys={'stats','inbox','jobs','agenda'}
labels={'email':'이메일','phone':'전화번호','name':'이름','address':'주소','identity':'식별번호',
        'card':'카드 정보','user':'계정명','password':'비밀번호','token':'인증 토큰','private':'보호 정보'}
cards={'link':'connect','query':'search','repeat':'search','view':'view','file':'view','text':'view','open':'view',
       'save':'save','select':'select','watch':'watch','schedule':'agenda','remind':'remind',
       'daily':'remind','control':'control','send-plan':'send','account-result':'privacy',
       'check':'plugin','blocked':'privacy','web':'agenda','continue':'resume','reopen':'view',
       'read-agenda':'agenda','import':'compare'}


def guide(name):
    if name not in set(cards.values())|{'resume','compare','plugin'}:
        raise ValueError()
    # Bundled cards supply guidance, not executable input or authorization.
    path=AGENT/'defaults/wiki/workflows'/(name+'.md')
    return path.read_text().split('\n# ',1)[1].splitlines()[1]


def connect_hint(entry):
    name=entry['id']
    manual='qwen life connect '+name
    return '/life connect '+name+' · 터미널 숨김 입력은 '+manual if entry.get('authorization') else manual


def capability(entry,state):
    if not entry:
        return '미설치 · 배포본의 선택 패키지 확인'
    name=entry['id']
    if enabled(state,entry):
        return '활성'
    if entry.get('fields'):
        return '연결 필요 · '+connect_hint(entry)
    if entry['capability']=='control':
        return '개별 승인 필요 · qwen '+name+' help'
    return '비활성 · qwen life enable '+name


def reference_state(store,refs):
    if not refs:
        return []
    # No secret, alias, URL or opaque ID is returned to model inference.
    try:
        with vault.records(store.node) as db:
            return sorted({labels.get(kind,'보호 정보')+(' 보관됨' if db['items'].get(ref,[None])[0]==kind else ' 재확인 필요')
                           for kind,ref in refs})
    except Exception:
        return ['개인 보관소 확인 필요']


def describe(store,state,rec):
    lines=[]
    if rec.get('work',{}).get('phase'):
        lines.append('최근 메인 작업 · '+rec['work']['phase'])
    steps=rec.get('steps',[])
    trail=[s for i,s in enumerate(steps) if not i or s!=steps[i-1]]
    if len(trail)>1:
        lines.append('최근 작업 · '+' → '.join(trail[-5:]))
    if rec.get('stage'):
        lines.append('현재 단계 · '+rec['stage'])
    if rec.get('pending'):
        lines.append('남은 작업 · '+rec['pending'])
    key=rec.get('key')
    if key and not rec.get('blocked'):
        if key in keys:
            lines.append('대상 · '+key)
        elif key in state['reports']:
            lines.append('선택 자료 · '+key+' · '+str(len(state['reports'][key]['rows']))+'건')
        else:
            lines.append('선택 자료 만료 · 원본 재선택 필요')
    registry=packages()
    for name in rec.get('plugins',[]):
        line=name+' · '+capability(registry.get(name),state)
        if not any(step.startswith(name+' · ') for step in rec.get('pending','').splitlines()):
            lines.append(line)
    lines.extend(reference_state(store,rec.get('refs',[])))
    if rec.get('document') and not rec.get('blocked'):
        lines.append('저장 문서 · '+rec['document'])
    return '\n'.join(lines) or '이 세션에 연결된 작업이 없습니다.'


def dispatch(store,project,req,run):
    session=req.pop('session')
    if not isinstance(session,str) or not re.fullmatch(r'[\w-]{1,128}',session,re.ASCII):
        raise ValueError()
    sid=digest(session.encode())
    lock=locks[int(sid[:4],16)%len(locks)]
    if not lock.acquire(blocking=False):
        return dict(error=True,message='이 세션에서 이전 작업을 처리 중입니다. 중복 실행하지 않았습니다.')
    try:
        return process(store,project,sid,req,run)
    finally:
        lock.release()


def process(store,project,sid,req,run):
    state=store.read(project)
    sessions=state.get('sessions',{})
    rec=sessions.get(sid,{})
    op=req['op']
    def commit():
        rec['plan']=list(dict.fromkeys(rec.get('plan',[])))
        rec['outline']=[guide(name) for name in rec['plan']]
        rec['updated']=time.time_ns()
        with store.edit(project) as s:
            current=s.setdefault('sessions',{})
            current[sid]=copy.deepcopy(rec)
            while len(current)>32:
                del current[min(current,key=lambda k:current[k]['updated'])]
    def mark(stage,pending=''):
        rec.update(stage=stage,pending=pending)
        if rec.get('steps',[])[-1:]!=[stage]:
            rec['steps']=(rec.get('steps',[])+[stage])[-6:]
        commit()
    def hold(message):
        mark('보류',message)
        return dict(message=message,error=True)
    def target():
        key=rec.get('key')
        if not rec.get('blocked') and (key in keys or key in state['reports']):
            return key
    if op=='resume':
        # Explicit cross-session selection within this project. Never copy authority.
        prior=max((v for k,v in sessions.items() if k!=sid and v.get('stage')),default=None,key=lambda v:v['updated'])
        if not prior:
            return dict(message='이 프로젝트에서 복원할 이전 세션이 없습니다.')
        rec=copy.deepcopy(prior)
        commit()
        op='context'
    if op=='context':
        return dict(message=describe(store,state,rec))
    if op=='plan':
        plan=rec.get('plan') or ['resume']
        return dict(message='\n'.join(rec.get('outline') or [guide(card) for card in dict.fromkeys(plan)])+'\n'+describe(store,state,rec))
    if op in ('recall','blocked'):
        refs=req.get('refs',[])
        if not isinstance(refs,list) or len(refs)>16:
            raise ValueError()
        if refs:
            for pair in refs:
                if not isinstance(pair,list) or len(pair)!=2 or pair[0] not in vault.KINDS or not re.fullmatch('p[a-f0-9]{16}',pair[1]):
                    raise ValueError()
            rec['refs']=[list(x) for x in dict.fromkeys(tuple(x) for x in rec.get('refs',[])+refs)][-16:]
        if op=='blocked':
            rec.update(blocked=True,plan=['privacy'])
            rec.pop('search',None)
            rec.pop('retry',None)
            rec.pop('deferred',None)
            rec.pop('work',None)
            return hold('민감값이나 추가 승인이 필요한 요청입니다. 이전 자료는 자동 선택하지 않습니다.')
        if refs:
            commit()
        registry=packages()
        result=dict(message=describe(store,state,rec) if rec else '',
                    resumable=bool(not rec.get('work') and (rec.get('deferred') or (rec.get('retry') and target()))),
                    active=[p['id'] for p in registry.values() if enabled(state,p)],
                    installed=list(registry))
        if req.get('followup') and rec.get('work'):
            result['work']=rec['work']
        return result
    if op=='checkpoint':
        work=req['work']
        rec['work']={k:clean(work.get(k),limit) for k,limit in
                     [('goal',450),('result',480),('remaining',360),('skills',200),('phase',20)]}
        commit()
        return dict(message='기록 완료')
    if op=='reopen':
        if not rec.get('document') or not target():
            return hold('현재 자료와 연결된 저장 문서가 없습니다.')
        return run(dict(op='reopen',key=rec['document'],workspace=req['workspace']))
    if op=='watch-current':
        prior=rec.get('search')
        if not target() or not prior or prior.get('interactive') or prior.get('sources'):
            return hold('감시하려면 로그인 없이 조회한 하나의 검색 조건을 선택하세요.')
        req.update(op='watch',selector=prior['selector'],query=prior['query'])
        op='watch'
    if op=='repeat':
        previous=rec.get('search')
        if not previous or previous.get('interactive') or not target():
            return hold('다시 사용할 공개 검색 조건이 없습니다. 로그인은 새 요청이 필요합니다.')
        req=dict(previous,op='query',workspace=req['workspace'],view=True)
        op='query'
    if op=='continue':
        if rec.get('deferred'):
            req=dict(rec['deferred'],workspace=req['workspace'])
            op=req['op']
        elif rec.get('retry') and target():
            req=dict(rec['retry'],workspace=req['workspace'],key=target())
            op=req['op']
        else:
            return dict(message=describe(store,state,rec))
    if op=='link':
        name=req.get('selector','')
        if not ID.fullmatch(name) or set(req)!={'op','selector','workspace'}:
            raise ValueError()
        # Keep an unfinished read. Never persist a grant, login attempt or
        # pointer action as something a later "continue" can replay.
        deferred=rec.get('deferred',{})
        matching=deferred.get('selector')==name and deferred.get('op') in ('read-agenda','query')
        resume=matching and not rec.get('work') and deferred.get('op')=='read-agenda'
        rec['plan']=['plugin','connect']+(rec.get('plan',[]) if matching else [])
        rec['plugins']=[name]
        mark('연결 조건 확인','앱 설정 확인 및 소유자 승인')
        result=run(req)
        if result.get('error'):
            return hold(result['message'])
        mark('계정 연결 확인','/life continue로 조회 재개' if matching and not resume else '')
        if resume:
            follow=process(store,project,sid,dict(op='continue',workspace=req['workspace']),run)
            follow['message']=result['message']+'\n'+follow['message']
            return dict(follow,connected=True)
        return dict(result,connected=True)
    if op not in cards:
        return run(req)
    if op=='check' and rec.get('stage'):
        name=req.get('selector','')
        if not ID.fullmatch(name):
            raise ValueError()
        entry=packages().get(name)
        status=capability(entry,state)
        if entry and entry.get('fields') and enabled(state,entry):
            try:
                credentials(store.node,project,name)
            except Exception:
                status='계정 연결 필요 · '+connect_hint(entry)
        return dict(message=name+' · '+status)
    if op!='check':
        rec.pop('work',None)
    rec.pop('deferred',None)
    related=op in ('select','send-plan') or (op in ('view','save') and req.get('key','latest') in ('latest',rec.get('key')))
    restored=req.get('selector') in rec.get('plugins',[]) and rec.get('stage')=='계정 연결 확인'
    rec['plan']=(rec.get('plan',[]) if related or restored else [])+[cards[op]]
    if not related:
        rec.pop('retry',None)
    picking=op=='select'
    if op=='control' and req.get('args')==['status']:
        return run(req)
    selector=req.get('selector','')
    registry=packages()
    if op in ('check','send-plan','schedule','watch','query','read-agenda'):
        if not ID.fullmatch(selector):
            raise ValueError()
        role={'schedule':'agenda','read-agenda':'agenda','send-plan':'send','query':'search','watch':'search'}.get(op)
        selected=req.get('sources',[])
        if (not isinstance(selected,list) or len(selected)>8 or any(not ID.fullmatch(k) for k in selected)
            or selected and (op!='query' or selector not in selected or req.get('interactive'))):
            raise ValueError()
        sources=[p for p in registry.values() if (not role or p['capability']==role)
                 and (p['id'] in selected if selected else selector==p['id'] or role=='search' and selector==p.get('group'))]
        rec['plugins']=selected or [p['id'] for p in sources] or [selector]
        if op!='check':
            rec['plan'].insert(0,'plugin')
        if op in ('query','read-agenda'):
            rec.pop('search',None)
            rec.pop('document',None)
            if op=='query':
                rec['search']={k:req[k] for k in ('selector','query','interactive','sources') if k in req}
            rec.update(blocked=True)
            rec.pop('retry',None)
            if op=='query' and any(p.get('group') and any(a.get('group')==p['group'] and a['capability']=='analyze' and enabled(state,a)
                  for a in registry.values()) for p in sources):
                rec['plan'].append('compare')
            # A connection pause must still show the requested downstream deliverable.
            if req.get('format'):
                rec['plan'].append('save')
            elif req.get('view'):
                rec['plan'].append('view')
        info='\n'.join(name+' · '+capability(registry.get(name),state) for name in rec['plugins'])
        def wait_for_connection(reason):
            if op!='check' and any(p.get('authorization') for p in sources):
                rec['plan'].insert(1,'connect')
            # The owner can resume an explicitly requested read after connecting.
            # Never save an automatic retry for logins, writes, sends or pointer input.
            if op in ('read-agenda','query') and not req.get('interactive') and not rec.get('work'):
                rec['deferred']={k:v for k,v in req.items() if k in
                    ('op','query','selector','sources','period','format','view')}
            return hold(reason)
        if not any(enabled(state,p) for p in sources):
            return wait_for_connection(info)
        for source in sources:
            if enabled(state,source) and source.get('fields'):
                try:
                    credentials(store.node,project,source['id'])
                except Exception:
                    return wait_for_connection('계정 연결 필요 · '+connect_hint(source))
        if op=='read-agenda' and req.get('period','both') not in ('today','tomorrow','both'):
            raise ValueError()
        if op=='check':
            mark('플러그인 확인')
            return dict(message=info)
        if op=='send-plan':
            key=target()
            if not key or key in keys or state['reports'][key]['private']:
                return hold('직접 검토 가능한 공개 검색 결과를 먼저 선택하세요. 개인 자료는 전송하지 않습니다.')
            return hold(info+' · 공개 열 검토 후 qwen life publish '+key+' → qwen life send '+selector+' 일반자료ID 형식')
    if op in ('view','save','select'):
        key=req.get('key','latest')
        if key=='latest':
            key=target()
            if not key:
                return hold('직전 검색 또는 선택 자료를 확인할 수 없습니다. /life view 자료ID로 선택하세요.')
        req['key']=key
        if key=='agenda':
            rec['plan']=['agenda']
        if key not in keys and key not in state['reports']:
            rec['blocked']=True
            return hold('자료가 만료되었거나 이 프로젝트에 없습니다.')
        if op=='select':
            rows=run(dict(op='show',workspace=req['workspace'],key=key)).get('rows',[])
            index=req.get('index')
            if type(index)!=int or not 1<=index<=len(rows):
                rec['blocked']=True
                return hold('요청한 순번에 자료가 없습니다. 원본 자료를 다시 선택하세요.')
            with store.edit(project) as s:
                key=report(s,dict(rows=[rows[index-1]],private=state['reports'].get(key,{}).get('private',True),
                                  created=int(time.time()),plan=['선택'],results={}))
            req.update(op='view',key=key)
            op='view'
    if op in ('view','save','query','text','file','account-result','read-agenda','import'):
        # Collect first. A display/conversion failure must not repeat a search or login.
        fmt=req.pop('format',None)
        view=req.pop('view',False)
        if op in ('text','file','query','account-result','read-agenda','import'):
            rec.update(blocked=True)
            rec.pop('retry',None)
            rec.pop('document',None)
        if picking:
            rec.pop('document',None)
        elif op in ('file','text','account-result','import') or op in ('save','view') and req.get('key')!=rec.get('key'):
            rec.pop('search',None)
            rec.pop('document',None)
            rec.pop('plugins',None)
        if fmt and 'save' not in rec['plan']:
            rec['plan'].append('save')
        elif view and 'view' not in rec['plan'] and not fmt:
            rec['plan'].append('view')
        mark('자료 확인 중')
        if op=='account-result':
            req.update(op='text')
        try:
            first=run(req)
        except Exception:
            if op=='read-agenda':
                return hold('일정 조회 권한과 연결을 확인하세요. qwen life connect '+selector)
            return hold('자료 확인을 완료하지 못했습니다. 연결과 입력 조건을 확인하세요.')
        if not first.get('count'):
            rec.update(blocked=True)
            return hold(first.get('message') or '자료 없음')
        key=first['id']
        if op in ('text','file','account-result'):
            with store.edit(project) as s:
                key=report(s,dict(rows=first['rows'],private=True,created=int(time.time()),plan=[op],results={}))
        rec.update(blocked=False,key=key)
        rec.pop('retry',None)
        if not fmt and not view:
            mark('자료 확인 완료')
            return dict(first,id=key)
        follow=dict(op='save' if fmt else 'view',view=True,format=fmt)
        rec['retry']=follow
        mark('자료 선택 완료','저장' if fmt else '표시')
        try:
            last=run(dict(follow,workspace=req['workspace'],key=key))
            if not last.get('count'):
                return hold('원본 자료를 확인할 수 없습니다.')
        except Exception:
            return hold('원본은 보관했습니다. /life continue로 '+('저장' if fmt else '표시')+' 단계만 다시 시도하세요.')
        rec.pop('retry',None)
        if last.get('document'):
            rec['document']=last['document']
        mark('문서 저장 완료' if fmt else '미리보기 요청 완료')
        last['message']='\n'.join(filter(None,[first.get('message'),last['message']]))
        return last
    mark('요청 확인 중')
    try:
        result=run(req)
    except Exception:
        return hold('실행 결과를 확인할 수 없습니다. 입력과 등록 상태를 확인하세요. 자동 재실행하지 않습니다.')
    if result.get('error'):
        return hold(result['message'])
    mark('처리 완료' if op not in ('watch','schedule','remind','daily') else '등록 완료 · '+str(result.get('id','')))
    return result
