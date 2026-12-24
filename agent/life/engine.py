"""Plan execution and notification scheduling. Providers are discovered at runtime."""
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from hashlib import sha256
import json
import re
import secrets
import threading
import time
from urllib.parse import urlsplit
from zoneinfo import ZoneInfo

from storage import credentials, enabled, execute, packages


def uid():
    return secrets.token_hex(6)


def clean(value,size=180):
    return re.sub(r'[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]', ' ', str(value or '')).strip()[:size]


def rows_from(rows,source=None):
    result=[]
    for row in rows[:40]:
        title=clean(row.get('title'))
        url=clean(row.get('url'),1200)
        if not title:
            continue
        if url:
            u=urlsplit(url)
            if u.scheme!='https' or not u.hostname or u.username or u.password or u.port not in (None,443):
                continue
        result.append(dict(title=title,url=url,value=clean(row.get('value')),
            source=source or clean(row.get('source'),50),summary=clean(row.get('summary'),500)))
    return result


def available(state,cap):
    return [p for p in packages().values() if p['capability']==cap and enabled(state,p)]


def run_plan(node,state,selector,query,interactive=False,imported=None,selected=None):
    sources=[p for p in available(state,'search') if
             (p['id'] in selected if selected else selector in (p['id'],p.get('group')))]
    groups={s['id']:s.get('group') for s in sources}
    analysis=[p for p in available(state,'analyze') if p.get('group') and p['group'] in
              {selector,*groups.values()}]
    if not sources and imported is None:
        raise ValueError('unavailable')
    if interactive and (len(sources)!=1 or not sources[0].get('interactive')):
        raise ValueError('interactive')
    plan=['검색 조건 확인']+[s['id'] for s in sources]+[p['id'] for p in analysis]+['암호화 색인']
    def collect(p):
        try:
            options={'allowed':[s['id'] for s in available(state,'search')]} if p.get('publicSearch') else {}
            data=execute(node,p,'search',query=query,interactive=interactive,**options)
            rows=rows_from(data['rows'],p['id'])
            return p['id'],clean(data.get('status') or 'ok',60),rows
        except Exception:
            return p['id'],'검색 제한 또는 실행 실패',[]
    rows,results=[],{}
    for name in selected or []:
        if name not in groups:
            results[name]='미설치 또는 비활성 · 조회 제외'
    if imported is not None:
        rows=rows_from(imported,'import')
        plan=['직접 입력 검증']+[p['id'] for p in analysis]+['암호화 색인']
        results['import']='ok'
    else:
        with ThreadPoolExecutor(max_workers=3) as pool:
            for name,status,part in pool.map(collect,sources):
                rows.extend(part)
                results[name]=status
    for p in analysis:
        if not rows:
            break
        try:
            relevant=[r for r in rows if imported is not None or groups.get(r['source'])==p['group']]
            if not relevant:
                continue
            data=execute(node,p,'analyze',query=query,rows=relevant)
            ranked=rows_from(data['rows'])
            links={(r['source'],r['url'],r['title']) for r in relevant}
            accepted=[r for r in ranked if (r['source'],r['url'],r['title']) in links]
            rows=accepted+[r for r in rows if r not in relevant]
            results[p['id']]='ok' if accepted else '선정 조건 불충족'
        except Exception:
            results[p['id']]='분석 실패 · 원본 목록 유지'
    return dict(rows=rows,results=results,plan=plan,created=int(time.time()),private=interactive)


def read_agenda(node,project,entry,zone,now,period='both'):
    start=datetime.fromtimestamp(now,zone).replace(hour=0,minute=0,second=0,microsecond=0)
    if period=='tomorrow':
        start+=timedelta(days=1)
    end=start+timedelta(days=2 if period=='both' else 1)
    data=execute(node,entry,'agenda',credentials=credentials(node,project,entry['id']),
                 **{'from':start.isoformat(),'to':end.isoformat()})
    if not isinstance(data.get('events'),list):
        raise ValueError()
    return data


def score(job,now):
    # No background writes just to age a preference.
    return max(0.05,job.get('weight',1)*2**(-max(0,now-job['feedback'])/(45*86400)))


def report(state,result):
    key=uid()
    state['reports'][key]=result
    while len(state['reports'])>50:
        del state['reports'][next(iter(state['reports']))]
    return key


def notify(state,key,title,now,ref=None):
    if key in state['sent']:
        return False
    state['sent'][key]=now
    state['notices'].append(dict(id=uid(),title=clean(title,700),at=now,ref=ref))
    state['notices']=state['notices'][-100:]
    return True


def event_list(events,zone):
    out=[]
    for e in events[:1200]:
        try:
            start=e['start']
            all_day=len(start)==10
            dt=datetime.fromisoformat(start.replace('Z','+00:00'))
            if all_day:
                dt=dt.replace(tzinfo=zone)
            if not dt.tzinfo:
                continue
            out.append(dict(id=clean(e['id']),title=clean(e['title']),at=int(dt.timestamp()),all_day=all_day))
        except (TypeError,KeyError,ValueError):
            continue
    return out


def reminders(state,now):
    zone=ZoneInfo(state['zone'])
    local=datetime.fromtimestamp(now,zone)
    current=local.date()
    state['sent']={k:v for k,v in state['sent'].items() if now-v<8*86400}
    events=sorted((e for group in state['events'].values() for e in group),key=lambda e:e['at'])
    seen=set()
    today=[]
    changed=False
    for e in events:
        when=datetime.fromtimestamp(e['at'],zone)
        key=(e['title'].casefold(),e['at'])
        if key in seen:
            continue
        seen.add(key)
        label=('종일' if e['all_day'] else when.strftime('%H:%M'))+' '+e['title']
        if when.date()==current:
            today.append(label)
        if not e['all_day'] and 0<e['at']-now<=3600:
            changed |= notify(state,'before/'+str(key),'일정 예정 · '+label,now)
    if state['events'] and local.strftime('%H:%M')>=state['morning']:
        changed |= notify(state,'morning/'+str(current),'오늘 일정 '+str(len(today))+'건 · '+
            (' / '.join(today) or '등록된 일정 없음'),now)
    return changed


def register(state,kind,selector,query='',minutes=3,now=None):
    now=int(time.time()) if now is None else now
    if kind not in ('watch','agenda') or not 1<=minutes<=1440:
        raise ValueError()
    if kind=='watch' and not 1<=len(query)<=220:
        raise ValueError()
    for name,job in state['jobs'].items():
        if (job['kind'],job['selector'],job['query'])==(kind,selector,query):
            job.update(minutes=minutes,due=now)
            return name
    if len(state['jobs'])>=40:
        raise ValueError()
    name=uid()
    state['jobs'][name]=dict(kind=kind,selector=selector,query=query,minutes=minutes,
        due=now,feedback=now,weight=1,failures=0,updated=now)
    return name


def apply_result(state,name,data,now):
    job=state['jobs'][name]
    job.update(updated=now,due=now+job['minutes']*60)
    if data is None:
        job['failures']+=1
        job['due']=now+min(3600,job['minutes']*60*2**min(4,job['failures']))
        if job['failures']>=3:
            job['paused']=True
        return notify(state,'error/'+name+'/'+str(job['failures']),job['selector']+
            (' · 3회 실패, 일시 정지' if job.get('paused') else ' · 확인 실패, 재확인 예정'),now)
    job['failures']=0
    if job['kind']=='agenda':
        state['events'][name]=event_list(data['events'],ZoneInfo(state['zone']))
        return False
    signature=sha256(json.dumps(sorted((r['url'],r['title'],r['value']) for r in data['rows'])).encode()).hexdigest()
    if signature==job.get('signature'):
        return False
    ref=report(state,data)
    job.update(signature=signature,latest=ref)
    return notify(state,'update/'+ref,job['selector']+' · 자료 '+str(len(data['rows']))+'건 갱신',now,ref)


class Scheduler:
    def __init__(self,store,announce):
        self.store=store
        self.announce=announce
        self.running=set()
        self.pool=ThreadPoolExecutor(max_workers=4)
        self.guard=threading.Lock()

    def tick(self,now=None):
        now=int(time.time()) if now is None else now
        with self.store.lock:
            projects=list(self.store.data)
        for project in projects:
            state=self.store.read(project)
            pending=sorted(state['jobs'].items(),key=lambda pair:(pair[1]['kind']!='agenda',-score(pair[1],now)))
            for name,job in pending:
                if job.get('paused') or now<job['due']:
                    continue
                with self.guard:
                    if (project,name) in self.running:
                        continue
                    self.running.add((project,name))
                self.pool.submit(self.run,project,name,job)
            if state['events'] and not any(j['kind']=='agenda' and not j.get('paused') and j['due']<=now for _,j in pending):
                with self.store.edit(project) as current:
                    changed=reminders(current,now)
                if changed:
                    self.announce()

    def run(self,project,name,job):
        try:
            state=self.store.read(project)
            if state['jobs'].get(name)!=job:
                return
            if job['kind'] in ('remind','daily'):
                now=int(time.time())
                with self.store.edit(project) as current:
                    if current['jobs'].get(name)!=job:
                        return
                    changed=notify(current,name+'/'+str(job['due']),job['query'],now)
                    if job['kind']=='daily':
                        zone=ZoneInfo(current['zone'])
                        due=datetime.fromtimestamp(job['due'],zone)
                        next_date=datetime.fromtimestamp(now,zone).date()+timedelta(days=1)
                        current['jobs'][name]['due']=int(datetime.combine(next_date,due.timetz()).timestamp())
                    else:
                        del current['jobs'][name]
                if changed:
                    self.announce()
                return
            try:
                if job['kind']=='agenda':
                    p=next(p for p in available(state,'agenda') if p['id']==job['selector'])
                    data=read_agenda(self.store.node,project,p,ZoneInfo(state['zone']),time.time())
                    if not isinstance(data.get('events'),list):
                        raise ValueError()
                else:
                    data=run_plan(self.store.node,state,job['selector'],job['query'])
                    if not data['rows']:
                        data=None
            except Exception:
                data=None
            now=int(time.time())
            with self.store.edit(project) as current:
                if current['jobs'].get(name)!=job:
                    return
                changed=apply_result(current,name,data,now)
                if job['kind']=='agenda' and not any(j['kind']=='agenda' and not j.get('paused') and j['due']<=now
                                                   for j in current['jobs'].values()):
                    changed |= reminders(current,now)
            if changed:
                self.announce()
        finally:
            with self.guard:
                self.running.discard((project,name))
