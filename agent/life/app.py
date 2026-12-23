"""Owner operations. A separate, narrower allowlist is used by the session bridge."""
import base64
import html
import json
import os
from pathlib import Path
import re
import time
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from engine import available, clean, register, report, run_plan, score, uid, read_agenda, event_list
from control import control
from authorization import link
from workflow import dispatch
from presentation import display, public_folder, save, table, workfile
from storage import enabled, packages, project_key, render, vault, invoke, AGENT


def text_rows(state,kind,now):
    zone=ZoneInfo(state['zone'])
    def date(t):
        return datetime.fromtimestamp(t,zone).strftime('%m-%d %H:%M')
    if kind=='agenda':
        return [dict(title=e['title'],value=date(e['at']),source='일정') for e in
                sorted((e for group in state['events'].values() for e in group),key=lambda e:e['at'])]
    if kind=='inbox':
        return [dict(title=n['title'],value=date(n['at']),source=n['ref'] or '알림')
                for n in reversed(state['notices'])]
    if kind=='jobs':
        return [dict(title=j['query'] or j['selector'],value='멈춤' if j.get('paused') else date(j['due']),
                     source=k,summary='중요도 %.2f'%score(j,now))
                for k,j in sorted(state['jobs'].items(),key=lambda item:-score(item[1],now))]
    if kind=='stats':
        return [dict(source='요약',title=v,value=str(len(state[k]))) for k,v in (('reports','저장 자료'),('jobs','등록 작업'),('notices','누적 알림'))]+[
            dict(source='알림',title='예정된 이벤트',value=str(sum(len(g) for g in state['events'].values())))]
    return []


def lookup(state,key):
    if key in ('jobs','agenda','inbox','stats'):
        return key,text_rows(state,key,int(time.time()))
    if key=='latest':
        key=next(reversed(state['reports']),'')
    result=state['reports'].get(key)
    if result is None:
        return 'empty',[]
    return key,result['rows']


def agenda_page(store,project):
    def page():
        state=store.read(project)
        rows=text_rows(state,'inbox',int(time.time()))+text_rows(state,'agenda',int(time.time()))
        parts=['<!doctype html><html lang=ko><meta charset=utf-8><meta http-equiv=refresh content=50>',
            '<title>Qwen · 알림</title><style>body{max-width:780px;margin:6vw auto;padding:24px;color:#20374c;font:16px/1.7 system-ui}article{border-top:1px solid #ddd;padding:18px 0}time{color:#146558;margin-right:20px}</style>',
            '<h1>알림과 일정</h1>']
        for row in rows:
            parts.append('<article><time>'+html.escape(row['value'])+'</time>'+html.escape(row['title'])+'</article>')
        if not rows:
            parts.append('<p>아직 알림과 일정이 없습니다.</p>')
        return ''.join(parts).encode()
    return page


def operate(store,request):
    if 'session' in request:
        project=project_key(Path(request['workspace']).resolve(strict=True))
        return dispatch(store,project,dict(request),lambda req:operation(store,req))
    return operation(store,request)


def operation(store,request):
    path=Path(request['workspace']).resolve(strict=True)
    project=project_key(path)
    state=store.read(project)
    node=store.node
    now=int(time.time())
    op=request['op']
    key=request.get('key','latest')
    query=request.get('query','')
    view=request.get('view',False)
    fmt=request.get('format')
    selector=request.get('selector','')
    manifests=packages()
    if op=='link' and set(request)=={'op','workspace','selector'}:
        return link(store,project,selector)
    if op in ('control','authorize'):
        return control(store,project,manifests.get(selector),op,request.get('args'))
    if op=='status':
        return dict(message='메모리 로드 완료 · 작업 %d · 자료 %d · 알림 %d · 아침 %s %s'%(
            len(state['jobs']),len(state['reports']),len(state['notices']),state['morning'],state['zone']))
    if op=='plugins':
        return dict(active=[p['id'] for p in manifests.values() if enabled(state,p)],message='\n'.join(p['id']+' · '+p['capability']+' · '+('활성' if enabled(state,p) else '비활성')
               for p in manifests.values()) or '설치된 플러그인 없음')
    if op in ('enable','disable'):
        entry=manifests[selector]
        if entry['capability']=='control' and op=='enable':
            return dict(error=True,message='터미널에서 qwen life control '+selector+' authorize 범위를 실행하세요.')
        with store.edit(project) as s:
            s['enabled'][selector]=entry['version'] if op=='enable' else False
            if op=='disable':
                s.get('controls',{}).pop(selector,None)
                for name,job in s['jobs'].items():
                    if job['selector']==selector:
                        job['paused']=True
                        s['events'].pop(name,None)
        return dict(message=selector+' · '+op)
    if op=='morning':
        zone=request['zone']
        ZoneInfo(zone)
        if not re.fullmatch(r'(?:[01]\d|2[0-3]):[0-5]\d',key):
            raise ValueError()
        with store.edit(project) as s:
            s.update(morning=key,zone=zone)
        return dict(message='아침 알림 설정 · '+key+' '+zone)
    if op in ('watch','schedule'):
        agenda=op=='schedule'
        if not any(selector in (p['id'],p.get('group') if not agenda else p['id'])
                   for p in available(state,'agenda' if agenda else 'search')):
            return dict(message='활성 플러그인 없음 · qwen life plugins 확인')
        if not agenda:
            invoke([node,str(AGENT/'life/worker.mjs')],dict(id=selector,action='validate',query=query))
        with store.edit(project) as s:
            name=register(s,'agenda' if agenda else 'watch',selector,query,request.get('minutes',3))
            s['jobs'][name].pop('paused',None)
            s['jobs'][name]['failures']=0
        return dict(message='일정 등록' if agenda else '관심사 등록',id=name)
    if op in ('remind','daily'):
        zone=ZoneInfo(state['zone'])
        if op=='daily':
            target=datetime.strptime(key,'%H:%M')
            due=datetime.fromtimestamp(now,zone).replace(hour=target.hour,minute=target.minute,second=0,microsecond=0)
            if due.timestamp()<=now:
                due+=timedelta(days=1)
        else:
            due=datetime.fromisoformat(key)
            if due.tzinfo is None:
                due=due.replace(tzinfo=zone)
        if not query.strip() or len(query)>240 or due.timestamp()<=now:
            raise ValueError()
        name=uid()
        with store.edit(project) as s:
            for existing,job in s['jobs'].items():
                if job['kind']==op and job['query']==query and job['due']==int(due.timestamp()):
                    return dict(message='이미 등록된 알림',id=existing)
            if len(s['jobs'])>=40:
                raise ValueError()
            s['jobs'][name]=dict(kind=op,selector='알림',query=query,due=int(due.timestamp()),
                                 weight=1,feedback=now,updated=now,failures=0)
        return dict(message='알림 등록',id=name)
    if op in ('pause','resume','remove','like','ignore'):
        with store.edit(project) as s:
            job=s['jobs'][key]
            if op=='remove':
                del s['jobs'][key]
            elif op=='pause':
                job['paused']=True
            elif op=='resume':
                job.update(paused=False,failures=0)
                if job['kind'] not in ('daily','remind'):
                    job['due']=now
            else:
                job.update(weight=min(5,max(0.05,score(job,now)*(1.5 if op=='like' else 0.5))),feedback=now)
            if op in ('pause','remove'):
                s['events'].pop(key,None)
        return dict(message='작업 변경 · '+op)
    if op=='forget':
        with store.edit(project) as s:
            del s['reports'][key]
        return dict(message='자료 삭제 완료')
    if op=='web':
        return dict(message=display(node,content=agenda_page(store,project)))
    if op=='open':
        return dict(message=display(node,url=request['url']))
    if op=='reopen':
        if not re.fullmatch(r'[a-z0-9]+-[a-f0-9]{6}\.[a-z0-9]+\.enc',key):
            raise ValueError()
        fd=os.open(key,os.O_RDONLY|os.O_NOFOLLOW,dir_fd=store.dir)
        with os.fdopen(fd,'rb') as f:
            vault.check(os.fstat(fd))
            doc=store.decode(f.read(vault.MAX_SIZE))
        if doc['project']!=project:
            raise ValueError()
        if doc['format']=='pdf':
            return dict(message=display(node,content=base64.b64decode(doc['bytes']),mime='application/pdf'))
        return dict(message=display(node,content=render(node,'html',doc['rows'])))
    message=[]
    if op=='export':
        name,info=save(store,path,uid(),request['rows'],fmt,True)
        return dict(message='일반 문서 · .agent-local/exports/'+name+' · '+info)
    if op=='read-agenda':
        entry=next(p for p in available(state,'agenda') if p['id']==selector)
        zone=ZoneInfo(state['zone'])
        data=read_agenda(node,project,entry,zone,now,request.get('period','both'))
        events=sorted(event_list(data['events'],zone),key=lambda e:e['at'])
        rows=[dict(title=e['title'],value=datetime.fromtimestamp(e['at'],zone).strftime('%m-%d %H:%M'),
                   source=selector,summary='종일' if e['all_day'] else '',url='') for e in events]
        if not rows:
            return dict(message='해당 기간에 확인된 일정이 없습니다.')
        with store.edit(project) as s:
            key=report(s,dict(private=True,created=now,rows=rows,plan=['일정 조회'],results={}))
    elif op in ('query','import'):
        result=run_plan(node,state,selector,query,request.get('interactive',False),request.get('rows'),request.get('sources'))
        rows=result['rows']
        message+=['계획 · '+' → '.join(result['plan'])]+[name+' · '+status for name,status in result['results'].items()]
        if not rows:
            return dict(message='\n'.join(message+['확인된 후보 없음 · 직접 입력은 qwen life import '+selector]))
        with store.edit(project) as s:
            key=report(s,result)
    elif op in ('file','text'):
        rows=workfile(path,request['file']) if op=='file' else table(request['text'])
        key=uid()
    elif op=='find':
        terms=query.casefold().split()
        rows=[r for rec in reversed(list(state['reports'].values())) for r in rec['rows']
              if all(t in ' '.join(r.values()).casefold() for t in terms)][:100]
        key=uid()
    elif op in ('view','show','save','publish'):
        key,rows=lookup(state,key)
    else:
        raise ValueError()
    if not rows:
        return dict(message='확인할 자료가 없습니다.')
    if op=='publish':
        if key not in state['reports'] or state['reports'][key]['private']:
            raise ValueError()
        # Only reviewed public columns. Never include the owner query, job, feedback or auth state.
        rows=[{k:r.get(k,'') for k in ('source','title','url','value')} for r in rows]
        filename=uid()+'.json'
        dest=public_folder(path)/filename
        with os.fdopen(os.open(dest,os.O_WRONLY|os.O_CREAT|os.O_EXCL|os.O_NOFOLLOW,0o600),'w') as f:
            json.dump(rows,f,ensure_ascii=False)
        return dict(message='일반 자료 · .agent-local/exports/'+filename)
    if fmt:
        name,info=save(store,path,key,rows,fmt)
        message.append('저장 · '+name+' · '+info)
    elif view:
        message.append(display(node,content=render(node,'html',rows)))
    return dict(message='\n'.join(message),id=key,count=len(rows),rows=rows,document=name if fmt else None)
