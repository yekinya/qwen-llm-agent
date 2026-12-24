// AgentToolDef has no read/write metadata. Only these document readers can
// run in 질문만. In particular apply_ops (even dryRun) and read_url are out.
const docsReaders=new Set(['get_document_context','read_blocks','read_revisions','read_comments','read_notes','list_styles'])
// Slides: the page dump, review comments and the static op reference are
// local, non-mutating reads. No scripts, transactions (even dry runs), URLs,
// generation, templates or comment replies in 질문만. View tools are separate.
const slidesReaders=new Set(['read_slide','read_comments','load_guide'])
export const readsDocument=(name,kind='docs')=>(kind==='slides'?slidesReaders:docsReaders).has(name)

export async function liveSkill(frameFn,{readOnly=false,beforeWrite}={}){
  // Freeze the upstream selection once per ask and refresh the state after writes.
  const run=await frameFn().evaluate(async()=>{
    const agent=window.qwenAgent
    const tools=await agent.tools()
    if(!tools.length)return null
    return {kind:agent.kind,tools,systemPrompt:await agent.systemPrompt(),context:await agent.buildContext?.(),state:await agent.state()}
  })
  if(!run)return null
  const tools=run.tools.filter(t=>!readOnly||readsDocument(t.name,run.kind))
  return {
    id:'live',tools,
    systemPrompt:run.systemPrompt+(readOnly?'\n\n지금은 질문만 받는 모드다. 문서를 바꾸지 말고 읽고 답한다.':''),
    buildContext:()=>run.context??'',
    documentState:()=>run.state,
    async executeTool({name,input},signal){
      if(!tools.some(t=>t.name===name))
        return {output:'이 모드에서 사용할 수 없는 도구입니다.',isError:true,mutated:false,summary:name}
      signal?.throwIfAborted()
      if(!readsDocument(name,run.kind))await beforeWrite?.()
      signal?.throwIfAborted()
      const {result,state}=await frameFn().evaluate(async({name,input})=>{
        const agent=window.qwenAgent
        const result=await agent.execute(name,input)
        return {result,state:result.mutated?await agent.state():undefined}
      },{name,input})
      if(result.mutated)run.state=state
      return result
    },
  }
}
