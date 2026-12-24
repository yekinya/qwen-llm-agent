import base64
import getpass
import json
import os
from pathlib import Path
import re
import sys
import warnings

sys.path.insert(0,str(Path(__file__).resolve().parent))
from app import public_folder
from engine import rows_from
from service import request
from storage import MIME,credentials,execute,packages,project_key,render

HELP="""qwen life · 프로젝트별 데스크탑 작업
  context | plan | resume | continue   터미널 작업 상태·계획·이전 대화 복원·남은 표시 재시도
  check 플러그인ID | select 순번       연결 확인·현재 목록에서 한 항목 선택
  status | plugins | enable ID | disable ID | connect ID | disconnect ID
  query ID또는그룹 [login]   검색어 숨김 입력, 목록과 비교 결과 확인
  import 그룹               직접 확인한 제목·링크·표시값 입력
  watch ID또는그룹 [분]     변경 감시 등록, 기본 3분
  schedule ID [분]          일정 소스 등록, 기본 3분
  morning 08:00 Asia/Seoul  아침 알림 설정
  remind YYYY-MM-DDTHH:MM | daily HH:MM  일회·매일 알림
  jobs | pause/resume/remove/like/ignore 작업ID
  inbox | agenda | stats | web | find | show [자료ID] | view [자료ID]
  save 자료ID 형식          암호화 저장 후 자동 열기
  reopen 파일명             보호된 문서 다시 보기
  publish 자료ID            직접 검토한 일반 자료만 로컬 공개 목록에 복사
  export 일반자료ID 형식    PDF, XLSX, CSV, JSON, HTML, MD 자동 열기
  send 플러그인ID 일반자료ID 형식   전송 전 확인
  forget 자료ID | stop
view에서 자료ID를 생략하면 터미널에서 선택한 자료를 사용합니다. 명령행에 민감값을 넣지 마세요."""


def hidden(label):
    if not sys.stdin.isatty():
        raise ValueError()
    with warnings.catch_warnings():
        warnings.simplefilter('error',getpass.GetPassWarning)
        value=getpass.getpass(label+' › ').strip()
    if not value:
        raise ValueError()
    return value


def display(result):
    if result.get('message'):
        print(result['message'])
    if result.get('id'):
        print('ID',result['id'])
    for n,row in enumerate(result.get('rows',[]),1):
        print(n,' · '.join(str(row.get(k,'')) for k in ('source','title','value','summary','url') if row.get(k)))
    if result.get('error'):
        raise ValueError()


def main(node,*args):
    if os.environ.get('QWEN4_SANDBOX_MODE'):
        raise ValueError()
    if not args or args[0] in ('help','--help','-h'):
        print(HELP)
        return
    path=Path.cwd().resolve()
    project=project_key(path)
    def call(action,**fields):
        if action in ('query','import','watch','schedule','remind','daily','context','plan','continue','select','check','view','save') or (
                action=='resume' and 'key' not in fields):
            fields['session']='owner-terminal'
        return request(node,path,action,**fields)
    op,*args=args
    key=args[0] if args else 'latest'
    if op in ('context','plan','continue') or (op=='resume' and not args):
        display(call(op))
    elif op=='check':
        display(call(op,selector=key))
    elif op=='select':
        display(call(op,index=int(key),view=True))
    elif op=='control':
        entry=packages().get(key)
        if not entry or entry['capability']!='control':
            sys.exit('설치된 조작 플러그인이 없습니다. qwen life plugins로 확인하세요.')
        argv=args[1:]
        if not argv or argv[0] in ('help','--help','-h'):
            print(entry['help'])
            return
        if argv==['revoke']:
            result=call('disable',selector=key)
        elif argv[0]=='authorize':
            if len(argv)!=2 or argv[1] not in entry['scopes']:
                sys.exit(entry['help'])
            if not sys.stdin.isatty() or not sys.stdout.isatty():
                sys.exit('권한은 소유자가 터미널에서 직접 승인해야 합니다.')
            print(path, key, entry['scopes'][argv[1]], sep=' · ')
            if input('이 프로젝트에 허용하려면 승인 입력 › ').strip()!='승인':
                sys.exit('권한 요청을 취소했습니다.')
            result=call('authorize',selector=key,args=argv[1:])
        else:
            result=call('control',selector=key,args=argv)
        print(result['message'])
        if result.get('error'):
            sys.exit(1)
    elif op in ('enable','disable','connect','disconnect'):
        entry=packages()[key]
        if op=='connect':
            if not entry.get('fields'):
                raise ValueError()
            fields=[hidden(label) for label in entry['fields']]
            data=execute(node,entry,'connect',fields=fields)
            if not data.get('credentials'):
                raise ValueError()
            credentials(node,project,key,data['credentials'])
            op='enable'
        elif op=='disconnect':
            credentials(node,project,key,remove=True)
            op='disable'
        display(call(op,selector=key))
    elif op in ('watch','schedule','query','import'):
        params={'selector':key}
        if op!='schedule':
            params['query']=hidden('외부 검색용 일반 키워드' if op!='import' else '비교 기준')
        if op in ('watch','schedule'):
            params['minutes']=int(args[1]) if len(args)>1 else 3
        elif op=='query':
            params['interactive']=args[1:]==['login']
            if params['interactive']:
                print('별도 창에서 직접 로그인하세요. 최대 2분 후 종료합니다.')
        else:
            items=[]
            for _ in range(24):
                line=hidden('상품명 | HTTPS 링크 | 표시값  (완료는 마침표)')
                if line=='.':
                    break
                title,url,value=line.split('|',2)
                items.append(dict(title=title,url=url,value=value))
            params['rows']=items
        display(call(op,**params))
    elif op in ('remind','daily'):
        display(call(op,key=key,query=hidden('알림 내용')))
    elif op in ('inbox','jobs','stats','agenda'):
        display(call('show',key=op))
    elif op=='find':
        display(call('find',query=hidden('로컬 검색어')))
    elif op=='morning':
        display(call(op,key=key,zone=args[1] if len(args)>1 else 'Asia/Seoul'))
    elif op=='publish':
        display(call('show',key=key))
        if hidden('표시된 제목·값·링크가 일반 정보라면 자료ID 재입력')!=key or not re.fullmatch('[a-f0-9]{12}',key):
            raise ValueError()
        display(call(op,key=key))
    elif op in ('send','export'):
        dest=args.pop(0) if op=='send' else None
        name,fmt=args
        if not re.fullmatch('[a-f0-9]{12}',name) or fmt not in MIME:
            raise ValueError()
        file=public_folder(path)/(name+'.json')
        if file.is_symlink() or file.stat().st_size>500000:
            raise ValueError()
        rows=rows_from(json.loads(file.read_text()))
        if not dest:
            display(call('export',rows=rows,format=fmt))
            return
        entry=packages()[dest]
        if entry['capability']!='send' or dest not in call('plugins')['active']:
            raise ValueError()
        display({'rows':rows})
        if hidden(dest+' 전송 승인 시 일반자료ID 재입력')!=name:
            raise ValueError()
        body=render(node,fmt,rows)
        result=execute(node,entry,'send',credentials=credentials(node,project,dest),
            document=dict(name=name+'.'+fmt,format=fmt,mime=MIME[fmt],bytes=base64.b64encode(body).decode()))
        if not result.get('ok'):
            raise ValueError()
        print('전송 완료')
    elif op in ('view','save','show','reopen','resume','pause','remove','forget','like','ignore'):
        if op=='save' and key in MIME:
            display(call(op,key='latest',view=True,format=key))
        else:
            display(call(op,key=key,view=op=='view',format=args[1] if op=='save' else None))
    elif op in ('status','plugins','stop','web'):
        display(call(op))
    else:
        print(HELP)
        sys.exit(2)


if __name__=='__main__':
    try:
        main(*sys.argv[1:])
    except (Exception,KeyboardInterrupt):
        sys.exit('데스크탑 작업 미완료 · qwen life help / plugins 확인. 연결·전송은 자동 재시도하지 않습니다.')
