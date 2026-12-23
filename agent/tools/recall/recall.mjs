#!/usr/bin/env node
// qwen recall: what the owner asked before, what just finished, what is running now,
// what the manuals and the project's knowledge hold, and what qwen can do.
// It reads the records the harness already keeps in this project; it changes nothing.
import {existsSync,readFileSync,readdirSync,statSync} from 'node:fs'
import {basename,dirname,join,relative} from 'node:path'
import {fileURLToPath} from 'node:url'
import {execFileSync} from 'node:child_process'
import {request} from '../../hub/ipc.mjs'

const agent=join(dirname(fileURLToPath(import.meta.url)),'../..')
const manuals=join(agent,'defaults','manuals')
const read=(p,fallback=null)=>{try{return JSON.parse(readFileSync(p,'utf8'))}catch{return fallback}}
const list=p=>{try{return readdirSync(p)}catch{return []}}
const clip=(t,n)=>{const s=String(t??'').replace(/\s+/g,' ').trim();return s.length>n?s.slice(0,n-1)+'…':s}
const when=iso=>{const d=new Date(iso);if(isNaN(d))return '';const p=n=>String(n).padStart(2,'0');return `${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`}
const span=ms=>!ms?'':ms<60000?Math.round(ms/1000)+'초':Math.round(ms/60000)+'분'

export function workspaceOf(){
  return process.env.QWEN4_PROJECT||process.env.QWEN4_WORKSPACE||process.cwd()
}

// The owner's requests as typed, by session, to pair with the run records (whose titles are shortened).
function prompts(ws){
  const file=join(ws,'.agent','cli','config','history.jsonl')
  const by=new Map()
  let text=''
  try{text=readFileSync(file,'utf8')}catch{return by}
  for(const line of text.split('\n')){
    if(!line)continue
    try{
      const r=JSON.parse(line)
      if(r.project&&r.project!==ws)continue
      if(!r.display||/^\//.test(r.display.trim()))continue
      if(!by.has(r.sessionId))by.set(r.sessionId,[])
      by.get(r.sessionId).push({at:r.timestamp,text:r.display})
    }catch{}
  }
  return by
}

const same=t=>String(t||'').replace(/\[private:[^\]]*\]|[\s…]+/g,'').slice(0,80)

export function runs(ws=workspaceOf()){
  const root=join(ws,'.agent','history.noindex')
  const asked=prompts(ws)
  const out=[]
  for(const session of list(root)){
    const dir=join(root,session)
    let st;try{st=statSync(dir)}catch{continue}
    if(!st.isDirectory())continue
    for(const name of list(dir)){
      if(!name.endsWith('.json'))continue
      const r=read(join(dir,name))
      if(!r||r.thread!=='main'||!r.started)continue
      const started=Date.parse(r.started)
      // The prompt this run was for: the same session, and the same text as the shortened title. A prompt typed while
      // another run was busy waits in a queue, so time alone pairs the wrong ones.
      const key=same(r.title)
      const typed=(asked.get(r.session)||[]).filter(p=>p.at<=started+5000&&key&&same(p.text).startsWith(key.slice(0,Math.min(40,key.length-1)))).sort((a,b)=>b.at-a.at)[0]
      out.push({session:r.session,run:r.run,started:r.started,at:started,phase:r.phase,request:typed?.text||r.title,title:r.title,
        elapsedMs:r.elapsedMs,result:r.outcome?.result,status:r.outcome?.status,issues:r.outcome?.issues,remaining:r.outcome?.remaining,
        ownerActions:r.outcome?.ownerActions,written:r.written||[],automatic:r.automatic})
    }
  }
  return out.sort((a,b)=>b.at-a.at)
}

function live(ws){
  const out=[]
  for(const channel of list(join(ws,'.agent','threads'))){
    const s=read(join(ws,'.agent','threads',channel,'status.json'))
    if(!s?.jobs||Date.now()-Date.parse(s.at)>60000)continue
    for(const j of s.jobs)if(!j.end)out.push({channel,title:j.title,phase:j.phase,tool:j.tool,progress:j.progress,start:j.start})
  }
  return out
}

// The stored result opens with the phase and the request again, and ends with tool counts: keep only the report.
function report(text,request){
  return String(text||'').split('\n').map(l=>l.trim()).filter((l,i)=>l&&!/^[-=#*`]+$/.test(l)&&
    !(i===0&&/^(?:완료|중단|오류|오너 조치|진행)\s*·/.test(l))&&!/^실제 도구 호출 \d+건/.test(l)).map(l=>l.replace(/^보고\s*·\s*/,''))
}
function firstResult(text,n=260){
  const lines=report(text)
  return clip(lines.slice(0,4).join(' · '),n)
}

export function requests({ws=workspaceOf(),query='',max=15}={}){
  const all=runs(ws).filter(r=>!r.automatic)
  const q=query.toLowerCase()
  const hit=q?all.filter(r=>[r.request,r.title,r.result].some(v=>String(v||'').toLowerCase().includes(q))):all
  const lines=[`## 지난 요청 · 전체 ${all.length}건${q?` 중 "${query}" ${hit.length}건`:''} · 최근 ${Math.min(max,hit.length)}건`]
  for(const r of hit.slice(0,max)){
    lines.push(`- ${when(r.started)} · ${r.phase||''}${r.elapsedMs?' · '+span(r.elapsedMs):''}`)
    lines.push(`  요청: ${clip(r.request,220)}`)
    if(r.result)lines.push(`  결과: ${firstResult(r.result)}`)
  }
  if(!hit.length)lines.push('- 기록된 요청이 없습니다')
  return lines.join('\n')
}

export function last({ws=workspaceOf(),skip}={}){
  const done=runs(ws).filter(r=>!r.automatic&&r.phase&&r.phase!=='진행'&&r.run!==skip)
  const r=done[0]
  if(!r)return '## 방금 끝난 작업\n- 기록된 작업이 없습니다'
  const lines=['## 방금 끝난 작업',`- ${when(r.started)} · ${r.phase}${r.elapsedMs?' · '+span(r.elapsedMs):''}`,`- 요청: ${clip(r.request,400)}`]
  if(r.result)lines.push('- 결과:\n'+report(r.result).slice(0,14).map(l=>'  '+clip(l,300)).join('\n'))
  if(r.written?.length)lines.push('- 바꾼 파일: '+r.written.slice(0,10).join(', ')+(r.written.length>10?` 외 ${r.written.length-10}개`:''))
  if(r.issues?.length)lines.push('- 남은 문제: '+r.issues.slice(0,4).map(i=>clip(typeof i==='string'?i:JSON.stringify(i),120)).join(' / '))
  if(r.ownerActions?.length)lines.push('- 오너가 할 일: '+r.ownerActions.slice(0,4).map(i=>clip(typeof i==='string'?i:JSON.stringify(i),120)).join(' / '))
  return lines.join('\n')
}

export function now({ws=workspaceOf()}={}){
  const lines=['## 지금 진행 중인 작업']
  const jobs=live(ws)
  for(const j of jobs)lines.push(`- ${j.channel} · ${clip(j.title,160)} · ${j.phase||''}${j.tool?' · '+j.tool:''}`)
  // Runs still marked as running, from the last six hours (a session that closed rewrites them as stopped).
  const open=runs(ws).filter(r=>r.phase==='진행'&&Date.now()-r.at<6*3600000)
  for(const r of open.slice(0,5))lines.push(`- ${when(r.started)} 시작 · ${clip(r.request,200)}`)
  if(!jobs.length&&!open.length)lines.push('- 진행 중인 작업이 없습니다 (지금 이 질문 제외)')
  return lines.join('\n')
}

function title(file){
  const text=readFileSync(file,'utf8')
  const fm=/^---\n([\s\S]*?)\n---/.exec(text)
  const desc=fm&&/description:\s*(.+)/.exec(fm[1])?.[1]
  const head=/^#\s+(.+)$/m.exec(text)?.[1]
  return {head:head||basename(file,'.md'),desc}
}
function notes(ws){
  const root=join(ws,'.agent','knowledge')
  const out=[]
  const walk=dir=>{for(const n of list(dir)){const p=join(dir,n);let st;try{st=statSync(p)}catch{continue}
    if(st.isDirectory())walk(p);else if(n.endsWith('.md'))out.push({path:p,at:st.mtimeMs})}}
  walk(root)
  return out.sort((a,b)=>b.at-a.at).map(n=>{
    const text=readFileSync(n.path,'utf8')
    const body=text.replace(/^---[\s\S]*?---\n/,'').trim()
    return {...n,category:relative(root,dirname(n.path)),confidence:/신뢰도:\s*(\S+)/.exec(text)?.[1]||'',body}
  })
}

export function manualsReport({ws=workspaceOf(),query=''}={}){
  const lines=[]
  const groups=list(manuals).filter(n=>existsSync(join(manuals,n,'SKILL.md')))
  const q=query.toLowerCase()
  if(q){
    lines.push(`## 매뉴얼에서 "${query}" 찾기`)
    let found=0
    const files=[]
    const walk=dir=>{for(const n of list(dir)){const p=join(dir,n);let st;try{st=statSync(p)}catch{continue}
      if(st.isDirectory())walk(p);else if(n.endsWith('.md'))files.push(p)}}
    walk(manuals)
    for(const f of files){
      const hits=readFileSync(f,'utf8').split('\n').filter(l=>l.toLowerCase().includes(q))
      if(!hits.length)continue
      found++
      if(found<=12)lines.push(`- ${relative(manuals,f)} · ${title(f).head}\n  ${hits.slice(0,2).map(h=>clip(h,180)).join('\n  ')}`)
    }
    const kept=notes(ws).filter(n=>(n.category+' '+n.body).toLowerCase().includes(q))
    lines.push(`- 매뉴얼 ${found}개 파일${found>12?' (12개 표시)':''} · 프로젝트 지식 노트 ${kept.length}건`)
    for(const n of kept.slice(0,6))lines.push(`  · ${n.category} · ${clip(n.body,200)}`)
    return lines.join('\n')
  }
  lines.push(`## 매뉴얼 · ${groups.length}개 분야 (qwen manual 주제 로 내용 보기)`)
  for(const g of groups){
    const {desc}=title(join(manuals,g,'SKILL.md'))
    const refs=list(join(manuals,g,'references')).filter(n=>n.endsWith('.md'))
    lines.push(`- ${g}: ${clip(desc||'',110)}${refs.length?` · 세부 ${refs.length}개`:''}`)
  }
  const kept=notes(ws)
  const by={}
  for(const n of kept)by[n.category.split('/')[0]||'기타']=(by[n.category.split('/')[0]||'기타']||0)+1
  lines.push(`## 이 프로젝트에 저장된 지식 노트 · ${kept.length}건${kept.length?' · '+Object.entries(by).map(([k,v])=>k+' '+v).join(', '):''}`)
  for(const n of kept.slice(0,6))lines.push(`- ${new Date(n.at).toISOString().slice(0,10)} · ${n.category}${n.confidence?' · 신뢰도 '+n.confidence:''} · ${clip(n.body,180)}`)
  return lines.join('\n')
}

const offline='## 문서 기록 · 0건\n- 허브가 실행 중이 아닙니다.'

// events.mjs and overview join report strings synchronously. Keep their API
// while leaving the CLI itself free to await the hub socket on its event loop.
export function documentsReport({ws=workspaceOf(),query='',max=12}={}){
  try{
    return execFileSync(process.execPath,[fileURLToPath(import.meta.url),'documents',query,'--max',String(max)],{
      env:{...process.env,QWEN4_PROJECT:ws},encoding:'utf8',timeout:5000,stdio:['ignore','pipe','ignore']
    }).trimEnd()
  }catch{return offline}
}

export async function hubDocuments({ws=workspaceOf(),query='',max=12}={},send=request){
  const input={workspace:ws,include_history:true,limit:Math.min(500,Math.max(1,Math.trunc(max))),
    ...(query?{query}:{})}
  let data
  try{
    const response=await send({op:'spoke_call',args:{app:'documents',tool:'documents_list',input}})
    if(response.isError)throw Error()
    data=response.structuredContent??JSON.parse(response.content[0].text)
    if(!Array.isArray(data.documents))throw Error()
  }catch(e){
    if(['ENOENT','ECONNREFUSED','closed'].includes(e.code??e.message))return offline
    return '## 문서 기록 · 0건\n- 허브 연결과 문서 앱 상태를 확인하세요.'
  }
  const lines=[`## 문서 기록${query?` · "${query}"`:''} · ${data.total??data.documents.length}건 (qwen doc history 문서 로 이력, qwen doc restore 문서 v번호|원본 으로 되살리기)`]
  for(const d of data.documents){
    lines.push(`- ${d.path??d.title} · ${d.version_count?d.version_count+"개 버전":"새로 만듦"} · 최근 ${when(d.updated)}${d.request?' · '+clip(d.request,90):''}`)
    const done=(d.tasks??[]).map(t=>(t.status==='done'?'(완료) ':'(실패) ')+t.title)
    if(done.length)lines.push('  '+clip(done.join(' · '),200))
  }
  if(data.unreadable)lines.push(`- 본문을 확인하지 못한 문서 ${data.unreadable}건`)
  if(!data.documents.length)lines.push(query?'- 찾는 문서가 없습니다':'- 아직 기록된 문서가 없습니다')
  return lines.join('\n')
}

export function features(){
  try{return readFileSync(join(agent,'tools/recall','features.md'),'utf8').trim()}catch{return '## 기능 문서를 찾지 못했습니다'}
}

export function overview({ws=workspaceOf(),skip}={}){
  return [requests({ws,max:8}),last({ws,skip}),now({ws}),documentsReport({ws,max:5}),manualsReport({ws}),
    '## Qwen 핵심 기능 · 전체는 qwen recall features\n'+features().split('\n').filter(l=>/^## /.test(l)).map(l=>'- '+l.slice(3)).join('\n')].join('\n\n')
}

// Questions about the owner's own work, the manuals or qwen itself.
export function recallIntent(text){
  const t=String(text||'').slice(0,400)
  if(/(?:그간|그동안|지금까지|최근|이전|예전|어제|오늘|지난\s*\S*|아까)\s*.{0,16}(?:했던|한|요청한|시킨|물어본|질문한|부탁한)\s*(?:작업|일|것|거|질문|요청|내용|업무)/.test(t))return 'requests'
  if(/(?:작업|요청|질문|업무)\s*(?:이력|기록|내역|히스토리|목록)/.test(t))return 'requests'
  if(/방금\s*.{0,8}(?:뭐|무엇|무슨|한\s*(?:일|작업|거)|했던|끝난)/.test(t))return 'last'
  if(/(?:지금|현재)\s*(?:하던|하는|하고\s*있는|진행\s*중인?|돌고\s*있는)\s*(?:일|작업|업무|거)/.test(t))return 'now'
  if(/(?:작성|만든|편집|수정|고친|작업)\s*(?:했던|한|하던)?\s*(?:문서|서류|파일)\s*(?:들|목록|기록|이력)?\s*(?:보여|찾아|꺼내|목록|뭐|있|알려|열어)|(?:지난|예전|이전)\s*(?:문서|서류)|문서\s*(?:기록|이력|히스토리)/.test(t))return 'documents'
  if(/매뉴얼.{0,12}(?:저장|내용|뭐|무엇|목록|있는|정리)|(?:저장된|쌓인)\s*(?:지식|매뉴얼|노트)/.test(t))return 'manuals'
  if(/핵심\s*기능|qwen\s*(?:기능|사용법|매뉴얼)|에이전트\s*(?:기능|사용법)|(?:뭘|무엇을|어떤\s*걸)\s*할\s*수\s*있/i.test(t))return 'features'
  return null
}

if(import.meta.url==='file://'+process.argv[1]){
  const [op='all',...rest]=process.argv.slice(2)
  const at=rest.indexOf('--max'), max=at>=0?Number(rest[at+1]):undefined
  const query=rest.filter((_,i)=>at<0||i!==at&&i!==at+1).join(' ').trim()
  const usage='qwen recall [requests [검색어] [--max N] | last | now | documents [검색어] | manuals [검색어] | features]'
  const out={all:()=>overview(),requests:()=>requests({query,...(max?{max}:{})}),last:()=>last(),now:()=>now(),
    manuals:()=>manualsReport({query}),documents:()=>hubDocuments({query,...(max?{max}:{})}),features}[op]
  console.log(out?await out():usage)
}
