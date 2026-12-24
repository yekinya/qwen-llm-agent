import {AsyncLocalStorage} from 'node:async_hooks'

// Scope only the model iterator, not consumers of its output (tools, hooks,
// transcript, compaction). Never append a private instruction to shared history.
const current=new AsyncLocalStorage()
export function ownerStream(stream,style){
  if(!style)return stream
  return (async function*(){
    const it=stream[Symbol.asyncIterator]()
    try{
      for(;;){
        const result=await current.run(style,()=>it.next())
        if(result.done)return
        yield result.value
      }
    }finally{await it.return?.()}
  })()
}
// OpenAI closes a text block just before it announces a tool block.
// Mark that text while the shim still knows why the block is closing.
export function toolContinuation(){
  const scope=current.getStore()
  if(scope)scope.intermediate=true
}
export function appendLocalStyle(body){
  const text=current.getStore()?.text
  if(text && body.role==='main' && Array.isArray(body.messages))
    body.messages=[...body.messages,{role:'user',content:'<system-reminder>\n'+text+'\n</system-reminder>'}]
}
