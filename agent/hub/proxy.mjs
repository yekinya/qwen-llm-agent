import {Server} from '@modelcontextprotocol/sdk/server/index.js'
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js'
import {ListToolsRequestSchema,CallToolRequestSchema} from '@modelcontextprotocol/sdk/types.js'
import {isDeepStrictEqual} from 'node:util'
import {pathToFileURL} from 'node:url'
import {mask} from '../openclaude/src/local/privacy.mjs'
import {request} from './ipc.mjs'
import {headless} from './view.mjs'
import {modelView} from './pseudonym.mjs'

export const clean=data=>JSON.stringify(data,(_,v)=>typeof v==='string'?mask(v):v)

// Both the interactive proxy and private panel sessions dispatch only tools
// from their own hub-issued view. Session credentials never come from tool input.
function viewServer(list,call,pollMs,close){
  const server=new Server({name:'hub-spokes',version:'1.0.0'},{capabilities:{tools:{listChanged:!!pollMs}}})
  let tools,loading,timer
  async function refresh(){
    let next
    try{next=(await list()).tools}catch{next=[]}
    const changed=pollMs && tools && !isDeepStrictEqual(tools,next)
    tools=next
    if(changed)await server.sendToolListChanged().catch(()=>{})
    return {tools}
  }
  const load=()=>loading??=refresh().finally(()=>{loading=null})
  server.setRequestHandler(ListToolsRequestSchema,()=>{
    if(pollMs && !timer)timer=setInterval(load,pollMs).unref()
    return load()
  })
  server.onclose=()=>{clearInterval(timer);close?.()}
  server.setRequestHandler(CallToolRequestSchema,async({params})=>{
    try{
      if(!tools)await load()
      const spec=tools.find(t=>t.name===params.name)
      if(!spec)throw Error()
      return await call(spec,params.arguments??{})
    }catch{
      return {isError:true,content:[{type:'text',text:'도구 이름, 입력값과 허브 연결·승인 상태를 확인하세요.'}]}
    }
  })
  return server
}

export function createProxyServer(send=request,{cwd=process.cwd(),job=false,pollMs=2000,channel}={}){
  const unattended=job || headless(cwd)
  const view=modelView(send,channel)
  return viewServer(()=>send({op:'spoke_tools',args:{job}}),({name,_meta},input)=>{
    const split=name.indexOf('__')
    const approval=_meta?.['qwen/approval']
    if(split<1 || !['none','owner','owner-each','session'].includes(approval))throw Error()
    const approved=approval!=='none'
    if(approved && unattended)throw Error()
    // PreToolUse has already asked the owner. Never take approval from input.
    return view.call({op:'spoke_call',args:{app:name.slice(0,split),tool:name.slice(split+2),input,approved}})
  },job?0:pollMs,view.close)
}

export function createAssistantServer(send){
  return viewServer(()=>send({}),async({name},input)=>{
    const result=await send({name,input})
    if(name.startsWith('documents__document_session_')&&result?.mcp)return result.mcp
    return {content:[{type:'text',text:JSON.stringify(result)}],_meta:{'qwen/sensitive':true}}
  },0)
}

if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  const [mode,path,token]=process.argv.slice(2)
  const server=mode==='--assistant'
    ? createAssistantServer(args=>request({op:'assistant_tool',args:{token,...args}},path))
    : createProxyServer(payload=>request(payload,path),{job:mode==='--job',channel:process.env.QWEN4_CHANNEL})
  await server.connect(new StdioServerTransport())
  process.stdin.once('end',()=>void server.close())
}
