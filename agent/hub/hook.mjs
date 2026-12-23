import {readFileSync} from 'node:fs'
import {pathToFileURL} from 'node:url'
import {request} from './ipc.mjs'
import {headless,prefix} from './view.mjs'

export async function hook({session_id:session,hook_event_name:event,tool_name:name,tool_input:input},
  send=payload=>request(payload,undefined,1000),cwd=process.cwd(),env=process.env){
  const job=headless(cwd)
  if(event!=='PreToolUse'){
    if(event==='SessionEnd' && env.QWEN4_CHANNEL)
      await send({op:'model_end',args:{channel:env.QWEN4_CHANNEL}}).catch(()=>{})
    if(!job)await send({op:'owner',args:{session,active:event==='UserPromptSubmit'}}).catch(()=>{})
    return
  }
  let approval
  if(name.startsWith(prefix)){
    // Only the private, token-bound assistant server has unqualified tools.
    if(job==='assistant' && !name.slice(prefix.length).includes('__'))return
    const args=job==='assistant'?{name,cwd,session_id:input?.session_id}:{name}
    const rule=await send({op:'approval',args}).catch(()=>null)
    approval=rule?.approval??'owner'
    if(approval==='session')approval='owner'
  }else if(job==='assistant')approval='owner'
  else if(name.startsWith('mcp__plugin_hub_hub__')){
    approval=/__(hub_policy_set|hub_job_run)$/.test(name)?'owner':'none'
  }
  if(!approval||approval==='none')return
  const deny=job||env.QWEN4_PROGRESS_STDERR==='1'||env.QWEN4_APPROVAL==='never'
  return {hookSpecificOutput:{hookEventName:event,permissionDecision:deny?'deny':'ask',
    permissionDecisionReason:approval==='owner-each'?'이번 실행을 오너가 직접 확인해야 합니다.':'오너 승인이 필요한 작업입니다.'}}
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const result=await hook(JSON.parse(readFileSync(0,'utf8')))
  if(result)console.log(JSON.stringify(result))
}
