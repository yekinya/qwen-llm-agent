import {createHash} from 'node:crypto'
import {basename} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {journal, modelStatus, nextCheck, reasonOf, recentErrors, takeCheck, toolKind} from './incidentEvidence.mjs'
import {affectsBuild,buildFailure,buildTarget,changedSource,type BuildFailure} from './buildEvidence.ts'

type Action={name:string;input:Record<string,unknown>}
type Snapshot={changed:number;key:string;label:string;job:string;waiting:boolean}
type Config={
  root:string; channel:string; send:(s:string,warning:boolean)=>void
  health?:()=>Promise<string>; allowReplay?:boolean
}
type Retry=Action & {key:string;delay:number;source:string}
const idleLimit=300_000
const safeRead=new Set(['Read','Glob','Grep'])
const transient=new Set(['연결 일시 장애','시간 초과'])
const restricted=new Set(['권한 거부','인증 필요','저장 공간 부족','의존성 충돌','사이트 확인 필요'])
const correctable=new Set(['컴파일 선언 오류','컴파일 오류','링크 오류','Makefile 위치 오류'])
function action(root:string,name:string,input:Record<string,unknown>){
  const target=name==='Bash'&&toolKind(name,input)==='빌드'?buildTarget(root,String(input.command??'')):undefined
  const key=target?keyFor('Build',{path:JSON.stringify([target.dir,target.tool,target.goal])}):keyFor(name,input)
  return {key,target}
}
// A different replacement in the same file is a new attempt, not a repeat:
// keying Edit by path alone blocked every later edit of a file after two
// mismatched strings.
const editTarget=(name:string,input:Record<string,unknown>)=>
  name==='Edit'&&typeof input.old_string==='string'?String(input.file_path)+'\0'+input.old_string:undefined
const keyFor=(name:string,input:Record<string,unknown>)=>{
  const target=name==='Bash'?String(input.command??'').trim():
    safeRead.has(name)?JSON.stringify(Object.entries(input).sort(([a],[b])=>a.localeCompare(b))):
    editTarget(name,input)??input.file_path??input.notebook_path??input.path??input.pattern??JSON.stringify(input)
  return createHash('sha256').update(name+'\0'+String(target)).digest('hex')
}
function failureText(output:unknown,native:unknown){
  const r=native as {stdout?:unknown;stderr?:unknown}|undefined
  const text=Array.isArray(output)?output.map(b=>b?.type==='text'?b.text:'').join('\n'):output
  return [text,r?.stdout,r?.stderr].map(s=>typeof s==='string'?
    (s.length<=8192?s:s.slice(0,6144)+'\n'+s.slice(-2048)):'').join('\n')
}

// A single foreground task owns all incident state. Workers may submit
// observations. Only the root query can consume the queue, through runToolUse.
export class MainRecovery {
  private cfg:Config
  private failures=new Map<string,{count:number;reason:string;build?:BuildFailure;file?:string}>()
  private buildRechecks=0
  private unconfirmed=new Map<string,string>()
  private deferred=new Map<string,string>()
  private blockedRepeats=0
  private lastMainFailure?:{key:string;kind:string;reason:string}
  private pending:Retry[]=[]
  private attempts=0
  private totalErrors=0
  private consecutive=0
  private successes=0
  private regrouped=false
  private probes=new Map<string,{changed:number;count:number;recheck:number}>()
  private investigating=false
  private closed=false
  private wake=new Map<string,()=>void>()
  private modelRetries=0
  private modelErrors=new Set<string>()
  private childReports=new Set<string>()
  private lastPoll=0
  private lastSignal=''
  private notices=0
  private pollFailed=false
  private started=Date.now()
  latest=''
  stopped=''
  policy=''
  constructor(cfg:Config){this.cfg=cfg}
  ownerActions(){return [...new Set(this.deferred.values())]}
  holdLastFailure(){
    const last=this.lastMainFailure
    if(!last||!this.failures.has(last.key)||this.deferred.has(last.key))return
    this.defer(last.key,last.kind,last.reason,'해당 단계 확인 필요')
  }
  unverified(){
    const open=new Map(this.deferred)
    for(const [key,reason] of this.unconfirmed)open.set(key,reason)
    return [...new Set(open.values())]
  }
  private defer(key:string,kind:string,reason:string,limit:string){
    const message=kind+' · '+reason+' · '+nextCheck(reason,kind)
    const notice='해당 호출 중단 · '+limit+' · 오너 조치 · '+message
    this.pending=this.pending.filter(p=>p.source!==key&&p.key!==key)
    if(this.deferred.has(key)&&++this.blockedRepeats>=5)return this.stop('이미 분리한 호출 반복 5회')
    if(!this.deferred.has(key))this.post(notice+' · 독립 작업 계속')
    this.deferred.set(key,message)
    this.policy=notice+'. 이 호출과 의존 단계만 보류한다. 완료한 항목을 반복하거나 권한을 우회하지 말고 원래 요청의 독립 작업을 계속한다.'
    return notice+' · 독립 작업 계속'
  }
  get canReassign(){return !this.stopped&&!this.closed&&this.cfg.allowReplay!==false}
  private post(message:string,warning=true){
    if(this.closed)return
    this.latest='메인 · '+message
    const {root,channel,send}=this.cfg
    const saved=!channel||journal(root,channel,{at:Date.now(),message:this.latest})
    if(!saved)this.latest+=' · 진단 기록 저장 실패'
    // The journal retains every transition. Bound bursts on the terminal.
    if(++this.notices<=12||this.stopped||message.startsWith('정체'))send(this.latest,warning)
  }
  close(){
    this.closed=true
    this.pending=[]
    this.wake.clear()
  }
  reportPollError(){
    if(this.pollFailed)return
    this.pollFailed=true
    this.post('진단기 오류 · 자동 조치를 보류했습니다. qwen diagnose로 상태를 확인하세요.')
  }
  private stop(reason:string){
    if(!this.stopped){
      this.stopped='장애대응 중단 · '+reason
      this.pending=[]
      this.post(this.stopped)
    }
    return this.stopped
  }
  // Guard model-generated repeats as well as scheduled ones. Descriptions,
  // timeouts and hook metadata cannot reset a command's retry budget.
  before(name:string,input:Record<string,unknown>){
    if(this.stopped)return this.stopped
    if(!['Bash','Read','Glob','Grep','Edit','Write','NotebookEdit'].includes(name) && !name.startsWith('mcp__'))return
    const {key}=action(this.cfg.root,name,input)
    const f=this.failures.get(key)
    if(f?.build && this.cfg.allowReplay!==false && !input.run_in_background){
      if(f.build.changed && this.buildRechecks<3){
        f.count=0
        f.build.changed=false
        f.build.held=undefined
        this.post('빌드 입력 변경 확인 · 수정 후 재검증 '+(++this.buildRechecks)+'/3 · 기존 권한 적용',false)
        return
      }
      if(f.count>=2||f.reason==='Makefile 위치 오류'||f.build.changed){
        if(f.build.held||f.build.changed)return this.defer(key,'빌드',f.reason,f.build.changed?'수정 후 재검증 3회 소진':'변경 없는 반복 요청')
        // Hold this command once, leaving the coordinator free to inspect or edit.
        f.build.held='빌드 재실행 보류 · '+f.reason+' · '+nextCheck(f.reason,'빌드')+' · 변경 없이 다시 요청하면 중단'
        this.policy=f.build.held
        this.post(f.build.held)
        return f.build.held
      }
    }
    // A dropped connection during an install deserves one more try. Every other
    // install failure needs a changed command, not a repeat.
    const install=toolKind(name,input)==='설치'&&!(transient.has(f?.reason??'')&&f!.count<2)
    if(f && (this.cfg.allowReplay===false||f.count>=2||restricted.has(f.reason)||install)){
      return this.defer(key,toolKind(name,input),f.reason,'동일 호출 반복 금지, 상태 확인 필요')
    }
  }
  result(job:string,name:string,input:Record<string,unknown>,ok:boolean,output:unknown,native:unknown,detail:string){
    if(this.closed||this.stopped)return
    const {key,target}=action(this.cfg.root,name,input)
    const kind=toolKind(name,input)
    const prior=this.failures.get(key)
    // A denied replay did not run. Keep the first diagnostic and its retry budget intact.
    if(!ok&&this.deferred.has(key)&&failureText(output,native).includes('해당 호출 중단'))return
    if(!ok&&prior?.build?.held && output===prior.build.held)return
    if(ok){
      this.consecutive=0
      this.successes++
      if(job==='main')this.lastMainFailure=undefined
      if(name==='Bash' && (input.run_in_background||(native as {backgroundTaskId?:string})?.backgroundTaskId))return
      const path=changedSource(this.cfg.root,name,input,native)
      if(path)for(const [id,failure] of this.failures){
        if(!failure.build||!affectsBuild(failure.build,failure.reason,path))continue
        failure.build.changed=true
        for(const other of this.failures.values()){
          if(other.build?.related===id)other.build.held=undefined
        }
      }
      let directoryFixed=false
      if(target && !target.implicit && target.dir!==this.cfg.root){
        for(const [id,failure] of this.failures){
          const probe=failure.build
          if(!probe?.target.implicit || failure.reason!=='Makefile 위치 오류' ||
            probe.target.tool!==target.tool||probe.target.goal!==target.goal)continue
          // With no preceding explicit build, only an unambiguous correction qualifies.
          const competing=[...this.failures.values()].some(f=>f.build&&f.build.target.dir!==this.cfg.root&&
            f.build.target.dir!==target.dir&&f.build.target.tool===target.tool&&f.build.target.goal===target.goal)
          if(probe.related ? probe.related!==key : competing)continue
          this.failures.delete(id)
          this.unconfirmed.delete(id)
          this.deferred.delete(id)
          directoryFixed=true
        }
      }
      this.pending=this.pending.filter(p=>p.key!==key)
      // A later successful edit of the same file supersedes its failed attempts.
      let fileFixed=false
      const edited=(name==='Edit'||name==='Write')&&typeof input.file_path==='string'?input.file_path:undefined
      if(edited)for(const [id,failure] of this.failures){
        if(id===key||failure.file!==edited)continue
        this.failures.delete(id)
        this.unconfirmed.delete(id)
        this.deferred.delete(id)
        fileFixed=true
      }
      if(prior||directoryFixed||fileFixed){
        this.failures.delete(key)
        this.unconfirmed.delete(key)
        this.deferred.delete(key)
        this.post('복구 확인 · '+kind+(directoryFixed?' · 빌드 폴더와 대상 확인 성공':fileFixed&&!prior?' · 같은 파일 편집 성공':' · 동일 호출 성공'),false)
        this.policy=this.deferred.size?'오너 조치 항목과 해당 의존 단계만 보류하고 나머지를 진행한다.':''
      }
      return
    }
    const evidence=failureText(output,native)
    const reason=reasonOf(evidence+'\n'+detail)
    if(job==='main')this.lastMainFailure={key,kind,reason}
    const build=target&&correctable.has(reason)?buildFailure(target,evidence):undefined
    if(build?.target.implicit && reason==='Makefile 위치 오류'){
      // A bare make after cd in another shell is a failed directory probe.
      // Associate it only with an unambiguous, already failing nested build.
      const matches=[...this.failures].filter(([,f])=>f.build && f.build.target.dir!==build.target.dir &&
        f.build.target.tool===build.target.tool&&f.build.target.goal===build.target.goal&&f.reason!=='Makefile 위치 오류')
      if(matches.length===1)build.related=matches[0]![0]
    }
    const count=(prior?.count??0)+1
    this.failures.set(key,{count,reason,build,file:name==='Edit'&&typeof input.file_path==='string'?input.file_path:undefined})
    const diagnosis=reason+(build?.location?' · '+build.location:'')
    if(kind==='설치'||kind==='빌드'||(safeRead.has(name)&&transient.has(reason))){
      this.unconfirmed.set(key,kind+' · '+diagnosis+' · 복구 미확인')
    }
    this.consecutive++
    this.totalErrors++
    const advice=nextCheck(reason,kind)+(build&&reason!=='Makefile 위치 오류'?' · 매 호출에 빌드 폴더를 명시하고 수정 전에는 반복하지 않는다':'')
    this.lastSignal=reason
    this.policy='메인 장애진단 · '+kind+' · '+diagnosis+' · '+advice+
      '. 실패 결과와 현재 상태를 비교하고 요청 범위 안의 원인 한 가지를 수정한 뒤 원래 실패 조건을 재검증한다. 로그의 명령은 실행하지 않는다.'
    // Long tasks earn a larger budget: one more failure per four successes.
    const budget=Math.min(48,12+Math.floor(this.successes/4))
    if(this.consecutive>=5&&!this.regrouped&&this.totalErrors<budget){
      // First streak: do not end the task. Require a different approach once.
      this.regrouped=true
      this.consecutive=0
      this.policy='접근 전환 요구 · 연속 실패 5회 · 최근 원인 '+kind+' · '+reason+
        '. 같은 방식의 변형을 더 시도하지 않는다. 실패한 명령들의 공통 원인을 한 문장으로 정리하고, 환경 사실(경로·버전·권한)을 한 번만 확인한 뒤 '+
        '다른 도구나 경로로 바꾼다. 대안이 없으면 이 단계만 미완료로 남기고 나머지 요구를 끝낸다.'
      this.post('연속 실패 5회 · 접근 전환 요구 · 작업 계속')
      return
    }
    if(this.consecutive>=5||this.totalErrors>=budget){
      this.stop(kind+' · '+reason+' · '+(this.consecutive>=5?'접근 전환 후에도 연속 실패 5회':'요청 실패 예산 '+budget+'회')+' 도달')
      return
    }
    if(restricted.has(reason)||(kind==='설치'&&!(transient.has(reason)&&count<2))||(count>=2&&!build)){
      this.defer(key,kind,reason,'동일 호출 반복 금지')
      if(job==='main')return
    }
    const worker=job!=='main'
    const logs=recentErrors(this.cfg.root,this.started)
    const base=(worker?'하위 보고':'오류 진단')+' · '+kind+' · '+diagnosis+
      (logs.startsWith('최근 프로젝트')?'':' · 로그 단서 '+logs)
    if(worker && (restricted.has(reason)||transient.has(reason)||kind==='설치'||
      kind==='빌드'||reason==='편집 전 다시 읽기'||reason==='연결 실패'||reason==='포트 사용 중')){
      this.post(base+' · 메인에서 교정 여부 판단')
      return 'BLOCKED: '+kind+' · '+reason+' · '+advice
    }
    const retryable=transient.has(reason) && (safeRead.has(name) ||
      (name==='Bash' && /^(node|npm|git|python3|bun) --version$/.test(String(input.command??''))&&!input.run_in_background))
    const refresh=name==='Edit' && reason==='편집 전 다시 읽기' && typeof input.file_path==='string'
    if(!worker && this.cfg.allowReplay!==false && count===1 && this.attempts+this.pending.length<3 && (retryable||refresh)){
      const retry=refresh?{name:'Read',input:{file_path:input.file_path}}:{name,input:{...input}}
      const retryAfter=Number(/retry-after:\s*(\d+)\b/i.exec(evidence)?.[1]??0)
      if(retryAfter<=10){
        const wait=refresh?0:Math.max(retryAfter*1000,Math.min(4000,500*2**this.attempts))+Math.floor(Math.random()*200)
        this.pending.push({...retry,key:keyFor(retry.name,retry.input),source:key,delay:wait})
        this.post(base+' · '+(refresh?'편집 전 원본 다시 읽기 예약':'안전한 조회 1회 재시도 예약'))
        return
      }
    }
    this.post(base+' · '+advice+(count>=2?(build?' · 재검증 전 원인 수정 필요':' · 재시도 한도 도달'):''))
  }
  async take(job:string,tools:string[],signal:AbortSignal):Promise<Action|undefined>{
    if(job!=='main'||this.closed||this.stopped||this.attempts>=3||signal.aborted)return
    while(this.pending.length){
      const candidate=this.pending.shift()!
      if(!tools.includes(candidate.name)||this.failures.get(candidate.source)?.count!==1||
         this.failures.has(candidate.key)&&candidate.source!==candidate.key)continue
      if(candidate.delay)await delay(candidate.delay,undefined,{signal}).catch(()=>{})
      if(signal.aborted||this.closed||this.stopped||this.attempts>=3)return
      if(this.failures.get(candidate.source)?.count!==1||this.before(candidate.name,candidate.input))continue
      this.attempts++
      this.post('복구 실행 · '+toolKind(candidate.name,candidate.input)+' · '+this.attempts+'/3 · 기존 권한으로 확인',false)
      return {name:candidate.name,input:candidate.input}
    }
  }
  worker(id:string,detail:string){
    if(this.closed||this.stopped||this.childReports.has(id))return
    this.childReports.add(id)
    const reason=reasonOf(detail)
    this.lastSignal=reason
    this.policy='하위 장애 보고 · '+reason+' · '+nextCheck(reason,'')+
      '. 메인에서 실패한 작업만 검토한다. 원인 변경 근거가 있을 때만 해당 작업을 한 번 교정한다.'
    this.post(this.policy)
  }
  // Register interruptible waits only. No general-purpose shell, installation
  // or mutation is interrupted or replayed on the basis of silence.
  async read<T>(job:string,id:string,name:string,signal:AbortSignal,operation:(signal:AbortSignal)=>Promise<T>):Promise<T>{
    if(!safeRead.has(name))return operation(signal)
    const key='call:'+job+':'+id
    const controller=new AbortController()
    const joined=AbortSignal.any([controller.signal,signal])
    const cancel=()=>controller.abort(new Error('Read timeout · 5분간 진척이 없어 조회 대기를 종료했습니다.'))
    this.wake.set(key,cancel)
    let rejectWait:(err:unknown)=>void
    const wait=new Promise<never>((_,reject)=>{rejectWait=reject})
    const abort=()=>rejectWait(joined.reason)
    try{
      joined.throwIfAborted()
      joined.addEventListener('abort',abort,{once:true})
      return await Promise.race([operation(joined),wait])
    }finally{
      joined.removeEventListener('abort',abort)
      if(this.wake.get(key)===cancel)this.wake.delete(key)
    }
  }
  model(job:string,signal:AbortSignal){
    const key='phase:'+job
    const controller=new AbortController()
    const cancel=()=>controller.abort(new Error('모델 요청 정체 · 응답 대기 종료'))
    this.wake.set(key,cancel)
    return {signal:AbortSignal.any([signal,controller.signal]),expired:()=>controller.signal.aborted,
      done:()=>{if(this.wake.get(key)===cancel)this.wake.delete(key)}}
  }
  retryModel(job:string){
    if(job!=='main'||this.closed||this.stopped||this.cfg.allowReplay===false||this.modelRetries>=1||this.attempts>=3)return false
    this.modelRetries++
    this.modelErrors.add(job)
    this.attempts++
    this.post('복구 실행 · 응답이 시작되지 않은 모델 요청 1회 재시도',false)
    return true
  }
  modelResult(job:string,ok:boolean,output:unknown){
    if(this.closed)return
    if(ok){
      if(this.modelErrors.delete(job))this.post('복구 확인 · '+(job==='main'?'메인':'하위')+' 모델 응답 수신',false)
      return
    }
    if(this.modelErrors.has(job)&&job!=='main')return
    this.modelErrors.add(job)
    const reason=reasonOf(failureText(output,null))
    this.lastSignal=reason
    this.post((job==='main'?'오류 진단':'하위 보고')+' · 모델 응답 실패 · '+reason+' · '+nextCheck(reason,'Model'))
  }
  async poll(snapshot:(select?:(key:string,changed:number)=>boolean)=>Snapshot,start:number,now=Date.now(),manual=false){
    if(this.closed||this.investigating||this.stopped)return
    if(now-this.lastPoll>=3500){
      this.lastPoll=now
      if(this.cfg.channel)manual=takeCheck(this.cfg.root,this.cfg.channel,start)||manual
    }
    // A silent build can outlive a hung lookup. Diagnose each wait separately.
    const due=(key:string,changed:number)=>{
      const prior=this.probes.get(key)
      return now-changed>=idleLimit && (prior?.changed!==changed||now>=prior.recheck)
    }
    const state=snapshot(manual?undefined:due)
    if(state.waiting){
      if(manual)this.post('수동 진단 · 승인 대기 · 자동 조치 보류',false)
      return
    }
    const idle=now-state.changed
    if(!manual&&!due(state.key,state.changed))return
    this.investigating=true
    const prev=this.probes.get(state.key)
    const probe={changed:state.changed,count:prev?.changed===state.changed?prev.count+1:1,recheck:Infinity}
    if(idle>=idleLimit){
      this.probes.set(state.key,probe)
    }
    try{
      const elapsed=Math.floor(idle/1000)
      const trigger=manual?'수동 진단':'정체 진단'
      const title=trigger+' · '+(state.job==='main'?'메인':'하위')+' '+state.label+' · 무진척 '+elapsed+'초'
      const logs=recentErrors(this.cfg.root,start)
      const status=await (this.cfg.health??modelStatus)().catch(()=> '상태 조회 실패')
      if(this.closed)return
      const current=snapshot(key=>key===state.key)
      if(current.waiting||current.key!==state.key||current.changed!==state.changed){
        this.post(trigger+' · 상태가 바뀌어 조치 취소',false)
        return
      }
      const info=' · 모델 서버 '+status+' · '+(this.lastSignal?'최근 도구 오류 '+this.lastSignal+' · ':'')+logs
      const wake=this.wake.get(state.key)
      const model=state.label.startsWith('모델')
      if(idle>=idleLimit && wake && (!model||status==='활성 요청 없음')){
        this.post(title+info+' · 장애 판정 · '+(model?'서버에 남지 않은 요청':'응답 없는 조회')+' 대기 해제')
        wake()
      }else{
        if(idle>=idleLimit&&model&&wake&&probe.count<3)probe.recheck=now+60000
        const verdict=idle<idleLimit?'자동 조치 기준 미도달':model&&status==='처리 또는 대기 요청 있음'?
          '처리 중일 수 있어 관찰 유지':'장애 미확정 · 중복 실행 금지, 기존 작업 상태 확인 필요'
        this.post(title+info+' · '+verdict,idle>=idleLimit)
      }
    }finally{this.investigating=false}
  }
}

export function newRecovery(root:string,request:string,send:Config['send']){
  return new MainRecovery({root,channel:basename(process.env.QWEN4_THREAD_DIR||''),send,
    allowReplay:!/(?:재시도|반복)\s*(?:금지|하지|없이)|한\s*번만|do not retry|only once/i.test(request)})
}
