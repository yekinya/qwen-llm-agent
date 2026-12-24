import {posix} from 'node:path'
import {workflows} from './workflow.mjs'
import {inferStep} from './curriculum.mjs'

// Add constraints only to the accepted sibling graph. A worker cannot use a
// category to create jobs, bypass tool policy, or modify the scope of a retry.
export function bindAssignments(jobs, lanes=[], steps=[]) {
  if (jobs.some(j=>j.childIds?.length || j.plannedChildren?.length || j.delegate)) return jobs
  const roles=new Map(lanes.map(l=>[l.id,l]))
  const available=new Map(steps.map(s=>[s.id,s]))
  const bound=jobs.map(job=>{
    const {lane,step,...rest}=job
    if (/(?:^|[\s:_-])(?:red|green|tdd)(?=$|[\s:_-])|테스트\s*우선/i.test(job.id+' '+job.title))return rest
    const assigned=available.has(step)?step:inferStep(job.title,available)
    if(assigned)rest.step=assigned
    const matches=workflows(job.title,undefined,Infinity).filter(id=>roles.has(id))
    const id=roles.has(lane) ? lane : roles.has(job.id) ? job.id : matches.length===1 ? matches[0] : undefined
    if(id==='inspect'&&roles.has(id)){
      const allowed=['Read','Glob','Grep','LSP']
      return {...rest,lane:id,tools:(job.tools??allowed).filter(tool=>allowed.includes(tool)),delegate:false}
    }
    return roles.has(id) ? {...rest,lane:id} : rest
  })
  const byId=new Map(bound.map(job=>[job.id,job]))
  function depends(job,id,seen=new Set()) {
    if (!job||seen.has(job.id)) return false
    seen.add(job.id)
    return job.id===id || job.after?.some(key=>depends(byId.get(key),id,seen))
  }
  function link(job,source) {
    if(!depends(job,source.id)&&!depends(source,job.id))
      job.after=[...new Set([...(job.after??[]),source.id])]
  }
  // Preserve the order even if one worker covers multiple intermediate steps.
  function ancestors(id,seen=new Set()){
    for(const parent of available.get(id)?.needs??[]){
      if(!seen.has(parent))ancestors(parent,seen.add(parent))
    }
    return seen
  }
  for(const job of bound){
    const prior=ancestors(job.step)
    for(const source of bound)if(prior.has(source.step)){
      if(depends(source,job.id))throw Error('세부 계획 선행 조건 충돌 · '+source.id+' → '+job.id)
      link(job,source)
    }
  }
  for(const job of bound){
    const role=roles.get(job.lane)
    if(!role)continue
    for(const source of bound)if(!(job.step&&source.step)&&role.needs.includes(source.lane))link(job,source)
  }
  // Writes are declarations for scheduling only. Never resolve or open them.
  const files=job=>(job.writes??[]).map(path=>posix.normalize(path.normalize('NFC')).toLowerCase())
  for(const [i,job] of bound.entries()){
    const paths=files(job)
    for(const earlier of bound.slice(0,i)){
      if(paths.length && files(earlier).some(path=>paths.includes(path)) ||
        job.lane==='control'&&earlier.lane==='control')link(job,earlier)
    }
  }
  return bound
}

// Look at names only. No connection, package activation, or credential access.
export function capabilityHints(lanes=[],names=[],text='',env=process.env){
  const channels=new Set(lanes.map(l=>l.channel))
  const hints=[]
  const shell=names.includes('Bash')
  if(channels.has('mcp')||channels.has('browser')||channels.has('schedule')){
    const words=[...new Set(text.toLowerCase().match(/[a-z0-9]{3,}/g)??[])].slice(0,24)
    if(channels.has('browser'))words.push('browser','playwright','screenshot')
    if(channels.has('schedule'))words.push('schedule','workflow')
    const score=name=>words.filter(w=>w!=='mcp'&&name.toLowerCase().includes(w)).length
    const candidates=names.filter(n=>/^mcp__[a-z0-9_-]{1,70}__[a-z0-9_.-]{1,80}$/i.test(n))
      .filter(n=>channels.has('mcp')||score(n)).sort((a,b)=>score(b)-score(a))
    if(candidates.length)hints.push('MCP 후보 · '+candidates.slice(0,4).join(', ')+' · 연결과 권한은 별도 확인')
    else if(channels.has('mcp'))hints.push('현재 도구 목록에 MCP 후보 없음 · 등록·인증·허용 목록 구분')
  }
  if(channels.has('browser'))hints.push(shell&&env.QWEN4_INSPECT_ENDPOINT?
    '로컬 화면 · qwen browser status 확인 후 capture':'내장 캡처 경로 미확인 · 접근 권한 확인')
  if(channels.has('schedule'))hints.push(shell?'반복 실행 · qwen life jobs 로 중복 확인 후 승인 범위 내 등록':'일정 등록 도구 확인 필요')
  if(channels.has('desktop'))hints.push('실제 화면 조작은 메인에서 별도 1회 승인')
  return hints.join('\n')
}
