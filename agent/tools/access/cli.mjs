#!/usr/bin/env node
// qwen access: the owner's servers, repositories and devices. The session names
// a target; the host finds or asks for the key, password or token, keeps it in
// the encrypted vault once it worked, and returns only what the command printed.
import {readFileSync} from 'node:fs'
import {resolve} from 'node:path'

const usage=`qwen access list                         로그인한 사이트, 등록된 접속, 최근 접속 이력 (값은 표시하지 않음)
qwen access keys                         오너의 키 파일(.pem 등), ~/.ssh/config 의 호스트, 명령 이력의 접속 대상
qwen access ssh 사용자@호스트 [-p 포트] [-i 키파일] -- 명령     서버에서 명령 실행 · 리눅스 서버, AWS EC2 등
qwen access sftp 사용자@호스트 [-p 포트] -- "ls" "get 원격 로컬" "put 로컬 원격"
qwen access github repos [검색어]                 오너의 GitHub 저장소 목록 (이 컴퓨터에 이미 받은 위치 표시)
qwen access git clone 소유자/저장소 [폴더]         지금 프로젝트 폴더 아래로 받고 파일까지 꺼냄 (체크아웃)
qwen access git fetch|push|ls-remote|clone [인자]   저장소 네트워크 작업 · ssh 키 또는 https 토큰 · merge 는 세션에서 git 으로
  GitHub 로그인이 필요하면 오너의 브라우저에 GitHub 로그인 페이지와 일회용 코드가 뜨고, 승인되면 같은 명령이 이어집니다.
qwen access smb //호스트/공유 [--user 이름]         공유 폴더를 /Volumes 에 연결
qwen access aws [--profile 이름] -- sts get-caller-identity
qwen access bluetooth list | scan | connect 이름 | disconnect 이름
  키는 에이전트, ~/.ssh/config, 찾은 키 파일 순서로 시도합니다. 모두 거절되면 세션이 오너에게 비밀번호·키 암호·토큰 입력 창을 띄우고
  같은 명령을 다시 실행합니다. 접속에 성공한 방법은 암호화 보관소에 저장해 다음부터 묻지 않고, 거절된 값은 폐기합니다.`

async function call(payload){
  const endpoint=process.env.QWEN4_INSPECT_ENDPOINT
  if(!endpoint)throw Error('qwen access 는 qwen 세션 안에서 사용합니다.')
  const reply=await fetch(new URL('../access/',endpoint),{method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify(payload),signal:AbortSignal.timeout(170000)})
  if(!reply.ok)throw Error('접속 서비스 HTTP '+reply.status+(reply.status===400?' · 대상이나 인자 형식을 확인하세요 · qwen access --help':reply.status===503?' · 개인 보관소를 열 수 없습니다':''))
  return reply.json()
}
const day=text=>String(text||'').slice(0,16).replace('T',' ')
function split(args){
  const at=args.indexOf('--')
  return at<0?[args,[]]:[args.slice(0,at),args.slice(at+1)]
}
function printed(r){
  const out=[r.stdout,r.stderr].filter(Boolean).map(s=>s.trimEnd()).join('\n')
  if(out)console.log(out)
}
// The session shows the owner an input dialog when it reads this line.
function need(r,what){
  console.log('접속 인증 필요 · '+r.name+' · '+(r.need==='account'?'account':'secret')+' · '+what+
    (r.dropped?' · 보관했던 값은 거절되어 폐기했습니다':'')+(r.stderr?'\n'+r.stderr:''))
  console.log('세션이 오너에게 입력 창을 띄우고 같은 명령을 다시 실행합니다. 값을 대화로 묻거나 명령에 넣지 마세요.')
  process.exitCode=1
}

// GitHub asks the owner to sign in with the browser: the page opens with a one-time code, and the command waits for it.
async function browserLogin(r){
  console.log('GitHub 로그인 필요 · 오너의 브라우저에 '+r.url+' 를 열었습니다 · 코드 '+r.code+' 를 입력하고 승인하세요 (코드는 클립보드에도 복사됨)')
  const end=Date.now()+150000
  while(Date.now()<end){
    await new Promise(done=>setTimeout(done,3000))
    const state=await call({op:'github',action:'login'})
    if(state.ok){console.log('GitHub 로그인 완료 · 이어서 진행합니다');return true}
    if(!state.need){printed(state);return false}
  }
  console.log('브라우저 로그인 대기 중 · 승인한 뒤 같은 명령을 다시 실행하면 이어집니다')
  process.exitCode=1
  return false
}

const [op,...args]=process.argv.slice(2)
try{
  if(!op||['-h','--help','help'].includes(op))console.log(usage)
  else if(op==='list'){
    const {sites,remotes,history}=await call({op})
    console.log('로그인 보관 사이트 · '+(sites.length||'없음'))
    for(const s of sites)console.log('  '+s.site+' · 마지막 확인 '+day(s.verified)+(s.second?' · 2차 인증 '+s.second:'')+(s.session?' · 로그인 상태 보관':''))
    console.log('등록된 접속 · '+(remotes.length||'없음'))
    for(const r of remotes)console.log('  '+r.name+' · '+r.kind+' · '+(r.method||'')+(r.keys?' · '+r.keys.join(', '):'')+(r.user?' · '+r.user:'')+' · 마지막 확인 '+day(r.verified))
    if(history.length)console.log('최근 접속 이력')
    for(const h of history.slice(-15))console.log('  '+day(h.at)+' · '+h.kind+' · '+h.target+' · '+(h.method||'')+' · '+(h.ok?'성공':'실패'+(h.reason?' '+h.reason:'')))
  }else if(op==='keys'){
    const {keys,hosts,recent}=await call({op})
    console.log('키 파일 · '+(keys.length||'없음'))
    for(const k of keys)console.log('  '+k.path+' · '+k.from+(k.passphrase?' · 암호 있음':''))
    console.log('~/.ssh/config 호스트 · '+(hosts.length||'없음'))
    for(const h of hosts)console.log('  '+h.name+(h.user||h.hostname?' · '+[h.user,h.hostname].filter(Boolean).join('@'):'')+(h.port?' · 포트 '+h.port:''))
    if(recent.length)console.log('명령 이력의 접속 대상 · '+recent.join(', '))
  }else if(op==='ssh'||op==='sftp'){
    const [head,tail]=split(args)
    const target=head[0], at=head.indexOf('-p'), ki=Math.max(head.indexOf('-i'),head.indexOf('--key'))
    const port=at>0?Number(head[at+1]):undefined, key=ki>0?head[ki+1]:undefined
    if(!target||!tail.length||head.length!==1+(at>0?2:0)+(ki>0?2:0)||at>0&&!port||ki>0&&!key)throw Error(usage)
    const r=await call({op,target,...(port?{port}:{}),...(key?{key:resolve(key.replace(/^~(?=\/)/,process.env.HOME||'~'))}:{}),...(op==='ssh'?{command:tail.join(' ')}:{batch:tail})})
    if(r.need)need(r,'비밀번호 또는 키 암호')
    else if(r.reason==='key'){console.log(r.stderr);process.exitCode=1}
    else{
      printed(r)
      console.log((r.reason==='connect'?'접속 실패 · 서버에 연결하지 못했습니다':'접속 성공 · '+(r.method||'')+' · 종료 코드 '+r.code))
      if(!r.ok)process.exitCode=1
    }
  }else if(op==='github'){
    if(args[0]!=='repos'&&args[0]!=='login')throw Error(usage)
    let r=await call({op,action:args[0],query:args.slice(1).join(' ')})
    if(r.need==='browser'&&await browserLogin(r))r=await call({op,action:args[0],query:args.slice(1).join(' ')})
    if(r.repos){
      console.log('GitHub 저장소 · '+r.repos.length+'개'+(args[1]?' ("'+args.slice(1).join(' ')+'" 검색, 전체 '+r.total+'개 중)':''))
      for(const x of r.repos)console.log('  '+x.name+(x.private?' · 비공개':' · 공개')+(x.branch?' · 기본 브랜치 '+x.branch:'')+' · 수정 '+x.updated+
        (x.local?' · 이 컴퓨터에 있음: '+x.local:'')+(x.description?'\n     '+x.description:''))
      if(!r.repos.length)console.log('  찾는 이름이 없습니다 · 검색어 없이 qwen access github repos 로 전체 목록을 보세요')
      console.log('받기 · qwen access git clone 소유자/저장소  (지금 프로젝트 폴더 아래에 받습니다)')
    }else if(r.ok)console.log('GitHub 로그인 상태 확인')
    else if(!r.need){printed(r);process.exitCode=1}
  }else if(op==='git'){
    if(!args.length)throw Error(usage)
    let r=await call({op,args,cwd:process.cwd()})
    if(r.need==='browser'&&await browserLogin(r))r=await call({op,args,cwd:process.cwd()})
    if(r.need==='browser'){}
    else if(r.need)need(r,'저장소 계정 이름과 액세스 토큰(PAT)')
    else{
      printed(r)
      if(args[0]==='clone'&&r.ok){
        // The host fetched the repository without its files; they are taken out here, inside the session.
        const {execFileSync}=await import('node:child_process')
        const {existsSync}=await import('node:fs')
        const named=args.slice(1).filter(a=>!a.startsWith('-'))
        const dir=resolve(named[1]||named[0].replace(/\.git$/,'').split(/[/:]/).pop())
        const git=(...a)=>execFileSync('git',['-C',dir,...a],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()
        if(existsSync(dir)){
          try{
            git('checkout')
            console.log('체크아웃 완료 · '+dir+' · 브랜치 '+git('branch','--show-current')+' · 최근 커밋 '+git('log','-1','--format=%h %s').slice(0,80))
          }catch(e){console.log('저장소는 받았지만 파일을 꺼내지 못했습니다 · '+String(e.stderr||e.message).trim().slice(0,200));process.exitCode=1}
        }
      }else console.log('git '+args[0]+(r.ok?' 완료':' 실패')+' · '+(r.method||''))
      if(!r.ok)process.exitCode=1
    }
  }else if(op==='smb'){
    const at=args.indexOf('--user')
    const r=await call({op,target:args[0],...(at>0?{user:args[at+1]}:{})})
    if(r.need)need(r,'공유 폴더 계정 이름과 비밀번호')
    else console.log('공유 폴더 연결 · '+(r.mounted||args[0]))
  }else if(op==='aws'){
    const [head,tail]=split(args)
    const at=head.indexOf('--profile')
    if(!tail.length)throw Error(usage)
    const r=await call({op,args:tail,...(at>=0?{profile:head[at+1]}:{})})
    if(r.need)need(r,'액세스 키 ID와 비밀 액세스 키')
    else if(r.error){console.log(r.error);process.exitCode=1}
    else{printed(r);if(!r.ok)process.exitCode=1}
  }else if(op==='bluetooth'){
    const action=args[0]||'list'
    const r=await call({op,action,...(args[1]?{device:args.slice(1).join(' ')}:{})})
    if(r.state)console.log('블루투스 '+r.state)
    for(const d of r.devices??[])console.log('  '+(d.connected?'연결됨':'등록됨')+' · '+d.name+(d.type?' · '+d.type:'')+(d.battery?' · 배터리 '+d.battery:'')+' · '+d.address)
    for(const d of r.found??[])console.log('  검색됨 · '+(d.name||'이름 없음')+' · '+d.address)
    if(r.device)console.log((action==='connect'?'연결':'연결 해제')+(r.ok?' 완료':' 실패')+' · '+r.device)
    if(r.error){console.log(r.error);process.exitCode=1}
  }else throw Error(usage)
}catch(e){
  console.error(e.message)
  process.exitCode=1
}
