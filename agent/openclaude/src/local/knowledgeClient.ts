import { fork, type ChildProcess } from 'node:child_process'
import { join } from 'node:path'

export type Reference = {id:string; version:string}
export type Lane = {id:string; needs:string[]; evidence:string; channel?:string}
export type WikiStep = {id:string; label:string; needs:string[]; evidence:string; practice:string[]}
export type Knowledge = {text:string; lanes?:Lane[]; steps?:WikiStep[]; loaded:string[]; notes?:string; refs?:Reference[]}
let worker:ChildProcess|undefined
let next=0
const pending=new Map<number,(value?:unknown,error?:string)=>void>()

// One offline embedding runtime per CLI. Bound cold start and always retain the static fallback.
function client(){
  if(worker?.connected)return worker
  const child=fork(join(process.env.QWEN4_AGENT_DIR!,'knowledge','cli.mjs'),['--ipc'],{
    cwd:process.env.QWEN4_WORKSPACE,execArgv:[],stdio:['ignore','ignore','ignore','ipc']
  })
  worker=child
  function lost(){
    if(worker!==child)return
    worker=undefined
    for(const done of pending.values())done(undefined,'로컬 색인 프로세스 종료')
  }
  child.on('message',({id,value,error})=>pending.get(id)?.(value,error))
  child.once('error',lost)
  child.once('exit',lost)
  child.unref()
  child.channel?.unref()
  return child
}

export async function knowledgeRequest<T>(req:Record<string,unknown>):Promise<T|undefined>{
  if(!process.env.QWEN4_AGENT_DIR||!process.env.QWEN4_WORKSPACE)return
  try{
    const child=client(),id=++next
    return await new Promise<T|undefined>((resolve,reject)=>{
      const timer=setTimeout(()=>{
        pending.delete(id)
        child.kill()
        reject(Error('지식 검색 시간 초과'))
      },req.action==='command'?15000:3500)
      pending.set(id,(value,error)=>{
        clearTimeout(timer)
        pending.delete(id)
        if(error)reject(Error(error))
        else resolve(value as T)
      })
      child.send({id,req},error=>{if(error)pending.get(id)?.(undefined,error.message)})
    })
  }catch(err){
    if(req.action==='command')return ('지식 처리 실패 · '+String(err)) as T
    return undefined
  }
}
