// Data only. A blocked step never grants permission to retry it or run a dependent step.
type Step={state:string; after:Set<string>}
export class RemainingWork {
  private steps=new Map<string,Step>()
  private holds=new Set<string>()
  private prompted=false
  note(name:string,input:Record<string,unknown>,result:unknown) {
    if(name!=='TaskCreate'&&name!=='TaskUpdate')return
    const data=result as {task?:{id?:string}; success?:boolean;taskId?:string}|undefined
    if(data?.success===false)return
    const id=String(name==='TaskCreate'?data?.task?.id??'':data?.taskId??input.taskId??'')
    if(!/^[\w-]{1,48}$/.test(id))return
    const step=this.steps.get(id)??{state:'pending',after:new Set<string>()}
    if(typeof input.status==='string')step.state=input.status
    if(Array.isArray(input.addBlockedBy))for(const dep of input.addBlockedBy)step.after.add(String(dep))
    if(Array.isArray(input.addBlocks))for(const next of input.addBlocks)this.steps.get(String(next))?.after.add(id)
    this.steps.set(id,step)
    if(step.state==='completed'||step.state==='deleted')this.holds.delete(id)
  }
  holdCurrent(){
    const current=[...this.steps].filter(([,s])=>s.state==='in_progress')
    if(current.length===1)this.holds.add(current[0]![0])
  }
  get hasSteps(){return this.steps.size>0}
  held(){return [...this.holds]}
  ready(){
    return [...this.steps].filter(([id,s])=>!this.holds.has(id)&&['pending','in_progress'].includes(s.state)&&
      [...s.after].every(dep=>this.steps.get(dep)?.state==='completed')).map(([id])=>id)
  }
  followUp(hasMultiple:boolean){
    if(this.prompted)return
    const ready=this.ready()
    if(!ready.length&&(!hasMultiple||this.steps.size))return
    this.prompted=true
    return '메인 일정 재개 · 오너 조치가 필요한 단계와 그 의존 작업만 보류하세요. '+
      (ready.length?'선행 조건이 충족된 작업 후보 ID '+ready.slice(0,12).join(', ')+'를 검토하세요. ':'원 요청에서 남은 항목을 대조하세요. ')+
      '원래 승인 범위의 미완료 독립 작업만 실행하세요. 완료한 작업이나 실패 호출을 반복하지 마세요. 더 진행할 항목이 없으면 완료한 내용과 오너에게 필요한 조치를 분리해 보고하세요.'
  }
}

// Bind a receipt only to a single explicit local verification in this tool call.
// Do not extract commands or URLs from output, arbitrary pages, or prior sessions.
export function verification(input:Record<string,unknown>, output:unknown, native:unknown){
  const result=native as {backgroundTaskId?:string;interrupted?:boolean;stdout?:string;stderr?:string}|undefined
  if(input.run_in_background||result?.backgroundTaskId||result?.interrupted)return
  const command=String(input.command??'')
  const starts=command.match(/(?:^|&&|[;\n])\s*(?:\/[\w./-]+\/)?qwen\s+verify\s+/gi)
  if(starts?.length!==1)return
  const calls=[...command.matchAll(/(?:^|&&|[;\n])\s*(?:\/[\w./-]+\/)?qwen\s+verify\s+(['"]?)(http:\/\/(?:127\.0\.0\.1|localhost)(?::\d{1,5})?(?:\/[a-z0-9_./%-]*)?)\1\s+(detail|landscape|game|website|cave)(?=\s|$|[;|&])/gi)]
  if(calls.length!==1)return
  const [, ,target,kind]=calls[0]!
  let url:URL
  try{url=new URL(target!)}catch{return}
  const summary=[Array.isArray(output)?output.map(x=>x?.text).join('\n'):output,result?.stdout,result?.stderr]
    .filter(v=>typeof v==='string').join('\n')
  const mode=kind==='cave'?'detail':kind!
  const failed=summary.includes('브라우저 검사 실패 · '+mode+' ·')||summary.includes('브라우저 검증 미완료 ·')
  const passed=summary.includes('브라우저 검사 통과 · '+mode+' · .agent-local/quality/')
  if(!failed&&!passed)return
  return {target:url.href,mode,failed}
}

export function missingObservation(answer:string){
  const lines=answer.replace(/[*_]/g,'').split('\n')
  return lines.filter(line=>/미검증|미확인|확인\s*(불가|못)|검증\s*불가|분별\s*불가|볼 수 없/.test(line))
    .map(line=>line.trim().replace(/^[-•]\s*/, '')).slice(0,2).join(' · ')
}
