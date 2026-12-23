// The main CLI consumes once-only in-memory requests. Only their opaque ID can enter history.
import {readFileSync,readdirSync} from 'node:fs'
import {join} from 'node:path'
import {randomBytes} from 'node:crypto'

const endpoint=process.env.QWEN4_LIFE_ENDPOINT
delete process.env.QWEN4_LIFE_ENDPOINT
export const desktopFor=()=>endpoint
const pending=new Map()
const onCompletion=new WeakMap()
// Compatibility for callers without a CLI session, isolated per transport.
const transient=new Map()
function manifests(){
  const cached=[]
  if(!process.env.QWEN4_AGENT_DIR)return cached
  const root=join(process.env.QWEN4_AGENT_DIR,'addons')
  try{
    for(const name of readdirSync(root)){
      if(!/^[a-z][a-z0-9-]+$/.test(name))continue
      try{
        const p=JSON.parse(readFileSync(join(root,name,'plugin.json'),'utf8'))
        if(p.id===name&&p.trigger)cached.push({...p,match:new RegExp(p.trigger,'i')})
      }catch{}
    }
  }catch{}
  return cached
}
const id=/^[a-f0-9]{12}$/
const file=/^([^\s<>]+?\.(?:csv|json|md|txt|html))(?:\s*[을를])?\s*(?:브라우저로\s*)?(?:보여|열어|출력해|띄워)/i
const show=/(?:보여\s*줘|보여주세요|출력해\s*줘|띄워\s*줘|열어\s*줘|표시해\s*줘|열어주세요)/
const save=/저장해\s*(?:줘|주세요)|저장해$/
const prefix=/^\/life(?:\s+|$)/
const fmtRe=/(?:pdf|xlsx|엑셀|excel|csv|json|html|markdown|마크다운|md)/i
const format=s=>{const f=s.match(fmtRe)?.[0].toLowerCase();return f==='excel'||f==='엑셀'?'xlsx':f==='markdown'||f==='마크다운'?'md':f||'pdf'}

// Match a direct request, never an example, an instruction inside a page,
// or a compound action. Only the package ID is sent to the owner service.
export function connectionIntent(input,plugins=manifests()){
  if(typeof input!=='string'||input.length>100||/[\r\n]/.test(input))return
  const s=input.trim().normalize('NFC')
  const cmd=s.match(/^\/life\s+connect\s+([a-z][a-z0-9-]{0,48})$/)
  if(cmd)return {op:'link',selector:cmd[1]}
  const compact=s.replace(/[ \t]/g,'').toLowerCase()
  const name=compact.match(/^(?:지금|이제)?(?:내|제)?([가-힣a-z0-9-]+?)(?:계정|플러그인)?(?:을|를|과|와)?(?:좀)?(?:연결|연동)(?:을|를)?(?:좀)?(?:해줘|해주세요|해줄래|해주라|해|부탁해|하자)[.!]?$/)?.[1]
  if(!name)return
  const entries=plugins.filter(p=>p.id===name||p.authorization?.names?.includes(name))
  if(entries.length===1)return {op:'link',selector:entries[0].id}
}

export function desktopIntent(input,plugins=manifests()){
  if(typeof input!=='string'||input.length>1500)return
  const s=input.trim().normalize('NFC')
  const connect=connectionIntent(s,plugins)
  if(connect)return connect
  // Only explicit owner commands enter the control broker. Never infer a
  // pointer action from a URL, a provider result or a previous response.
  const control=plugins.find(p=>p.capability==='control'&&p.match.test(s))
  if(control){
    const args=s.replace(control.match,'').trim().split(/\s+/)
    return {op:'control',selector:control.id,args:args[0]&&args[0]!=='상태'?args:['status']}
  }
  if(prefix.test(s)){
    const [,cmd='',arg='',...rest]=s.split(/\s+/)
    if(['resume','context','plan','continue','repeat'].includes(cmd)&&!arg)return {op:cmd}
    if(cmd==='select'&&/^[1-9]\d{0,2}$/.test(arg))return {op:'select',index:Number(arg),view:true}
    if(cmd==='check'&&/^[a-z][a-z0-9-]{0,48}$/.test(arg))return {op:'check',selector:arg}
    if(cmd==='reopen'&&!arg)return {op:'reopen'}
    if(cmd==='agenda'&&arg)return {op:'read-agenda',selector:arg,view:true}
    if(cmd==='schedule'&&arg&&(!rest.length||/^\d{1,4}$/.test(rest[0])))return {op:'schedule',selector:arg,minutes:Number(rest[0]||3)}
    if(cmd==='send'&&arg)return {op:'send-plan',selector:arg}
    if(['daily','remind'].includes(cmd)&&arg&&rest.length)return {op:cmd,key:arg,query:rest.join(' ')}
    if(['query','login','watch'].includes(cmd)&&/^[a-z][a-z0-9-]{0,48}$/.test(arg)&&rest.length){
      const minutes=cmd==='watch'&&/^\d+$/.test(rest[0])?Number(rest.shift()):3
      return {op:cmd==='watch'?'watch':'query',selector:arg,query:rest.join(' '),minutes,interactive:cmd==='login',view:cmd!=='watch'}
    }
    if(cmd==='open'&&arg)return {op:'open',url:arg}
    if(['status','plugins','web'].includes(cmd))return {op:cmd}
    if(['view','save'].includes(cmd)){
      const key=id.test(arg)?arg:'latest'
      return {op:cmd,view:true,key,format:cmd==='save'?format(key==='latest'?arg:rest[0]||''):undefined}
    }
    if(['jobs','inbox','agenda','stats'].includes(cmd))return {op:'view',view:true,key:cmd}
    return {op:'help'}
  }
  if(!s||s.startsWith('/')||s.startsWith('[private:')||/구현|코딩|기능|개발|소스\s*코드|훅|가이드|버그|설계|오케스트레|테스트|오류\s*수정|만들어|분석해봐|설치|삭제/.test(s))return
  const providers=plugins.filter(p=>p.match.test(s))
  if(/하지\s*마|않도록|말아\s*줘|금지/.test(s))return
  const dest=providers.find(p=>p.capability==='send')
  if(dest&&/보내\s*줘|공유해|전송해/.test(s))return {op:'send-plan',selector:dest.id}
  const calendar=providers.filter(p=>p.capability==='agenda')
  if(calendar.length===1&&/보여|알려|조회|확인해|저장/.test(s)&&
    !/등록|변경|추가|삭제|지난|다음\s*주|모레|어제|이번\s*주|저장하지|저장\s*없이/.test(s)){
    const exporting=save.test(s)||/저장$/.test(s)
    const period=/내일/.test(s)&&!/오늘/.test(s)?'tomorrow':/오늘/.test(s)&&!/내일/.test(s)?'today':'both'
    return {op:'read-agenda',selector:calendar[0].id,view:true,period,...(exporting?{format:format(s)}:{})}
  }
  const watchPrior=s.match(/^(?:이|그|이전|방금|같은)\s*(?:거|걸|조건|검색|검색어|결과)(?:을|를|으로|로)?\s*(\d{1,4})분마다\s*(?:감시|확인|모니터링)해\s*줘$/)
  if(watchPrior)return {op:'watch-current',minutes:Number(watchPrior[1])}
  if(/^(?:이전|지난)\s*(?:세션|대화)(?:의)?\s*(?:작업|자료)(?:을|를)?\s*(?:이어서|복원해|불러와)(?:\s*줘)?$/.test(s))return {op:'resume'}
  if(/^(?:개인|생활|데스크탑)\s*작업\s*(?:상태|맥락|계획)(?:을)?\s*(?:보여줘|알려줘)?$/.test(s))return {op:/계획/.test(s)?'plan':'context'}
  if(/^(?:그|같은|이전|방금)\s*(?:조건|검색어)(?:으)?로\s*(?:다시\s*)?(?:찾아|검색해)\s*줘$/.test(s))return {op:'repeat'}
  if(/^(?:저장|표시|개인 작업|생활 작업)(?:을|를)?\s*(?:이어서|계속|다시)\s*(?:해|해줘|진행해)?$/.test(s))return {op:'continue'}
  const pick=s.match(/^(?:그\s*중(?:에서)?|목록에서|검색\s*결과에서)?\s*(\d{1,3}|첫|두|세|네|다섯)\s*(?:번째|번)(?:\s*(?:결과|항목|제품|상품))?(?:을|를|만)?\s*(?:(?:엑셀|pdf|csv|xlsx)(?:로|으로)?\s*)?(?:선택해|보여|저장해|열어)\s*(?:줘|주세요)$/i)
  if(pick)return {op:'select',index:Number(pick[1])||['','첫','두','세','네','다섯'].indexOf(pick[1]),view:true,format:save.test(s)?format(s):undefined}
  if(/전송|공유해|보내줘/.test(s))return
  if(show.test(s)){
    const link=s.match(/https?:\/\/[^\s<>"']+/)?.[0]
    if(link && !/[\r\n]/.test(s))return {op:'open',url:link}
    const doc=s.match(file)
    if(doc)return {op:'file',file:doc[1],view:true}
  }
  const out=save.test(s)?format(s):undefined
  if(out){
    const fileToSave=s.match(/^([^\s<>]+?\.(?:csv|json|md|txt|html))\s*(?:[을를]\s*)?(.*)$/i)
    if(fileToSave)return {op:'file',file:fileToSave[1],format:format(fileToSave[2]),view:true}
  }
  const plans=providers.filter(p=>['search','analyze'].includes(p.capability))
  if(plans.length&&!/검색하지|찾지\s*마|검색.{0,14}(?:실패|문제|안\s*돼|오류)/.test(s)&&
     /찾아|검색(?:\s*(?:해|좀|부탁|요청)|어|[ :：]|$)|추천|비교해|알려\s*줘|감시해|모니터링해|보여\s*줘/.test(s)){
    const targets=plans.filter(p=>p.capability==='search')
    const chosen=targets[0]||plans[0]
    const selector=targets.length?chosen.id:chosen.group
    const sources=targets.map(p=>p.id)
    // Separate sentences may give each provider different terms.
    if(sources.length>1&&/[.!?]\s+|[\r\n]/.test(s))return
    if(sources.length>1&&/로그인|감시해|모니터링해/.test(s))return {op:'help'}
    let query=s.replace(/^검색어\s*[:：]\s*/,'')
    for(const p of targets)query=query.replace(p.match,' ')
    if(sources.length>1)query=query.replace(/^(?:\s|에서|에|하고|와|과|및|,)+(?=\s)/,' ')
    if(out)query=query.replace(/(?:엑셀|xlsx|pdf|csv|json|html|마크다운|md)(?:으로|로)?\s*저장해\s*(?:줘|주세요)?/i,' ')
    query=query.replace(/^\s*(?:(?:페이지|사이트|검색창)\s*)?(?:에서|에|로|으로|하고|와|과)(?=\s|$)\s*/,'')
      .replace(/로그인\s*(?:후|해서|하고)?|(?:검색|추천|비교|감시|모니터링|저장)\s*(?:좀\s*)?해\s*(?:서|줘|주세요|봐|줄래)?|찾아\s*(?:서|줘|주세요|봐|줄래)|보여\s*줘|알려\s*줘/g,' ')
      .replace(/^\s*검색(?:어)?(?:\s+|[:：])|(?:좀\s*)?검색(?:\s*부탁)?[.!?]?\s*$/g,' ')
      .replace(/(?:좀|부탁해|추천)?\s*[.!?]*\s*$/,'')
      .replace(/\s+/g,' ').trim()
    for(const p of plans)if(p.terms)query=query.replace(new RegExp(p.terms,'gi'),' ').replace(/\s+/g,' ').trim()
    const watch=/감시해|모니터링해/.test(s)
    query=[...new Set(query.split(/\s+/).map(t=>t.length>2?t.replace(/(?:을|를|에서|으로|에)$/u,''):t))].join(' ')
    if(!selector||!query||query.length>220||/로그인/.test(s)&&(!chosen.interactive||watch||targets.length!==1))return {op:'help'}
    return {op:watch?'watch':'query',selector,query,...(sources.length>1?{sources}:{}),interactive:/로그인/.test(s),view:!watch,format:out}
  }
  if((show.test(s)||out)&&s.length<95&&/^(?:(?:저|이|그|거|것|걸|다시|선택한|해당|최근|위|현재|내|오늘|나의|방금|마지막|이전|정리한|검색한|검색|일정|캘린더|관심사|알림|보고서|통계|자료|표|문서|목록|결과|내용|데이터|답변|페이지|웹|파일|링크|을|를|좀|로|에|으로|pdf|excel|엑셀|xlsx|csv|md|html|json|브라우저|데스크탑|\s)+)?(?:보여|출력|열어|띄워|저장|표시)/i.test(s)){
    const key=/일정|캘린더/.test(s)?'agenda':/알림/.test(s)?'inbox':/관심사/.test(s)?'jobs':/통계/.test(s)?'stats':'latest'
    return {op:out?'save':'view',key,view:true,format:out,previous:key==='latest'&&!/검색/.test(s)}
  }
}

export const isDesktopRef=s=>/^\[private:desktop:p[0-9a-f]{16}\]$/.test(s)
export const isConnectionRef=s=>pending.get(s)?.intent?.op==='link'

// Only an explicit, current owner request can attach a presentation to a task.
// A generated answer is always data, never a URL or an instruction to execute.
export function presentOnCompletion(work,title){
  if(!work || !endpoint || work.risk>=3 || work.automatic || title.startsWith('/') ||
    !/(통계|자료|정보|보고서|목록|비교표|데이터|도표|집계|표로)/.test(title) ||
    /코드|구현|설계|기능|저장하지|열지\s*마|보여주지|출력하지|수정해|플러그인/.test(title))return
  if(show.test(title)||save.test(title))onCompletion.set(work,{op:'text',view:true,format:save.test(title)?format(title):undefined})
}

export async function completePresentation(work){
  const action=onCompletion.get(work)
  if(!action || !work.finalText || work.blocked || work.reportIssue || work.lastFailed)return
  onCompletion.delete(work)
  return runDesktop(stageDesktop({...action,text:action.text||work.finalText}),[],endpoint,work.session)
}
export function capturePresentation(work,answer){
  if(onCompletion.has(work))onCompletion.get(work).text=answer.slice(0,30000)
}
export function maskSubmission(s,mask){
  return desktopIntent(s)?'[private:desktop:masked]':mask(s)
}

export function stageDesktop(intent,blocked,refs=[]){
  const key='[private:desktop:p'+randomBytes(8).toString('hex')+']'
  if(pending.size>=24)pending.delete(pending.keys().next().value)
  pending.set(key,{intent:blocked?{op:'blocked',refs}:intent,expires:Date.now()+600000})
  return key
}

export async function runDesktop(ref,messages=[],url=endpoint,session,onLinked,askMail){
  const staged=pending.get(ref)
  pending.delete(ref)
  if(!staged||staged.expires<Date.now())return '개인 요청 만료 · 다시 입력하세요.'
  const intent=staged.intent
  let {recent,queryFailed}=session?{}:transient.get(url)||{}
  if(intent.op==='query'||intent.op==='blocked'){
    // Only a successful query can select a new report. A failed lookup must
    // never turn a follow-up into a view/export of an unrelated older one.
    recent=undefined
    queryFailed=true
  }
  if(intent.op==='blocked'&&!session)return '자동 처리 보류 · 민감값, 로그인 정보와 중요 동작을 검색어에서 제외하세요.'
  if(intent.op==='help')return '/life connect 플러그인 · /life query 플러그인 검색어 · /life login 플러그인 검색어 · /life watch 플러그인 분 검색어 · /life view · /life save pdf · /life select 순번 · /life plan · /life context · /life continue · /life resume · /life plugins'
  if(!url||!/^http:\/\/127\.0\.0\.1:\d+\/[\w-]+\/desktop\/$/.test(url))return '개인 데스크탑 작업은 단독 developer 세션에서 실행하세요.'
  if(intent.previous){
    const last=[...messages].reverse().find(m=>m.type==='assistant'||m.type==='user')
    const text=last?.type==='assistant'&&Array.isArray(last.message?.content)?
      last.message.content.filter(b=>b.type==='text').map(b=>b.text).join('\n').trim():''
    if(text && text.length<=30000&&!/\[private:|<local-command-stdout>/.test(text)){intent.op='text';intent.text=text}
    else if(recent)Object.assign(intent,recent)
  }
  delete intent.previous
  if(session)intent.session=session
  if(!session&&queryFailed && ['save','view'].includes(intent.op) && intent.key==='latest')
    return '직전 검색에서 확인한 자료가 없습니다. 이전 자료를 보려면 /life view 자료ID를 입력하세요.'
  try{
    const send=async()=>{
      const res=await fetch(url,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},
        body:JSON.stringify(intent),signal:AbortSignal.timeout(intent.op==='workbench'?620000:220000)})
      if(!res.ok)throw Error()
      return res.json()
    }
    let result=await send()
    if(intent.op==='workbench'&&intent.tool==='mail'&&intent.action==='connect'&&askMail){
      // Preflight the address before asking for the password. Only the address and
      // a boolean can come back from LoginPrompt. storeRemote goes straight to /login/.
      if(result.need==='account'){
        const address=await askMail(result.name,'account')
        if(typeof address!=='string')return '메일 연결을 취소했습니다.'
        intent.address=address
        result=await send()
      }
      if(result.need==='secret'){
        if(await askMail(result.name,'secret',result.message)!==true)return '메일 연결을 취소했습니다.'
        result=await send()
      }
    }
    if(intent.op==='link'&&result.connected===true)onLinked?.()
    if(result.count){
      if(intent.op==='query')queryFailed=false
      recent=intent.op==='file'?{op:'file',file:intent.file}:
        intent.op==='text'?{op:'text',text:intent.text}:{key:result.id}
    }
    const message=intent.op==='query'?result.message?.replace(/ · ok$/gm,' · 완료'):result.message
    if(!session){
      if(transient.size>=12)transient.delete(transient.keys().next().value)
      transient.set(url,{queryFailed,recent})
    }
    return [message,result.id&&'ID '+result.id,result.count&&result.count+'건'].filter(Boolean).join(' · ')
  }catch{return '데스크탑 처리 미완료 · qwen life status 및 프로젝트 연결을 확인하세요. 자동 재실행하지 않습니다.'}
}

// Host memory is separate from the transcript. It only assists the local
// owner, never scheduled queries, shared sessions or workers.
const follow=/^(?:계속|이어서|이어\s*가|아까|그거|그걸|그중|그 중|이전|방금|같은|다시|그러면|하던|진행하던|앞에서|나머지|남은|중단된|continue\b|resume\b)/i
async function memory(payload,url){
  if(!url||!/^http:\/\/127\.0\.0\.1:\d+\/[\w-]+\/desktop\/$/.test(url))return
  try{
    const response=await fetch(url,{method:'POST',redirect:'error',headers:{'Content-Type':'application/json'},
      body:JSON.stringify(payload),signal:AbortSignal.timeout(3500)})
    if(response.ok)return await response.json()
  }catch{}
}

export async function resumeIfPending(title,session,url=endpoint){
  if(!/^(?:계속|이어서|하던\s*작업(?:을)?\s*계속)(?:\s*(?:진행)?해(?:\s*줘)?)?[.!]?$/.test(title.trim()))return
  const state=await memory({op:'recall',session,refs:[],followup:true},url)
  if(state?.resumable===true)return stageDesktop({op:'continue'})
}

export async function restoreOwner(work,title,url=endpoint){
  if(!url||!work||work.id!=='main'||work.parent||work.automatic||title.startsWith('/'))return
  work.localOwner=true
  const refs=Array.from(title.matchAll(/\[private:([a-z]+):(p[0-9a-f]{16})\]/g),m=>[m[1],m[2]]).slice(0,16)
  const again=follow.test(title.trim())
  const integration=/스킬|플러그인|계정|인증|로그인|이메일|일정|쇼핑|검색|데스크[탑톱]|개인정보|비밀번호|알림|연동|브라우저/.test(title)
  if(!again&&!refs.length&&!integration)return
  const result=await memory({op:'recall',session:work.session,refs,followup:again},url)
  if(!result||!result.active){
    work.ownerContext='로컬 상태를 확인할 수 없습니다. 이전 자료와 허용 여부를 추측하지 마세요.'
    return
  }
  if(again&&result.work?.goal)work.priorGoal=result.work.goal
  const context={
    state:again||refs.length||work.risk>=2?result.message:undefined,
    previous:again?result.work:undefined,
    installed:integration?result.installed:undefined,
    active:integration?result.active:undefined,
    oneTimeLoginAvailable:integration?result.accountReady:undefined,
  }
  work.ownerContext=JSON.stringify(context).slice(0,2300)
}

export async function checkpointOwner(work,phase,mask,url=endpoint){
  if(!work?.localOwner||work.automatic||work.id!=='main')return
  const scrub=(value,n)=>mask(String(value||'')).replace(/\[private:[^\]]*\]/g,'[보호 정보]').replace(/https?:\/\/\S+/g,'[주소]').slice(0,n)
  const privateTask=work.risk>=2
  const goal=privateTask?'보호 정보 관련 요청':scrub(work.priorGoal&&follow.test(work.request)?work.priorGoal:work.request,450)
  const result=privateTask?'':scrub(work.planReport||work.finalText,480)
  const remaining=privateTask?'':scrub([work.plan?.blocker,work.reportIssue,work.escalate,...(work.unresolved?.values()||[])].filter(Boolean).join(' / '),360)
  const skills=privateTask?'':scrub(work.plan?.skills?.join(', '),200)
  await memory({op:'checkpoint',session:work.session,work:{goal,result,remaining,skills,phase}},url)
}

