import {McpServer} from '@modelcontextprotocol/sdk/server/mcp.js'
import {StdioServerTransport} from '@modelcontextprotocol/sdk/server/stdio.js'
import {pathToFileURL} from 'node:url'
import {modelView} from './pseudonym.mjs'
import {request} from './ipc.mjs'
import {tools} from './tools.mjs'
import {jobTools} from './view.mjs'

export function createHubServer(send=request,{job=false,channel}={}){
  const server=new McpServer({name:'hub',version:'1.0.0'})
  const view=modelView(send,channel)
  server.server.onclose=view.close
  for(const [name,[description,inputSchema,approval='none']] of Object.entries(tools)){
    if(job && !jobTools.includes(name))continue
    const sensitive=['hub_search','hub_activity'].includes(name)
    const _meta={'qwen/approval':approval,'qwen/sensitive':sensitive}
    server.registerTool(name,{description,inputSchema,_meta,
      annotations:{readOnlyHint:approval==='none',destructiveHint:false,idempotentHint:name!=='hub_job_run',openWorldHint:false}
    },async args=>{
      try{
        const result=await (sensitive?view.call:send)({op:name,args})
        return {content:[{type:'text',text:JSON.stringify(result)}],structuredContent:result,_meta}
      }catch{
        return {isError:true,content:[{type:'text',text:'허브에 요청하지 못했습니다. qwen life status와 qwen hub status를 확인하세요.'}]}
      }
    })
  }
  return server
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const [mode,path]=process.argv.slice(2)
  const server=createHubServer(payload=>request(payload,path),{job:mode==='--job',channel:process.env.QWEN4_CHANNEL})
  await server.connect(new StdioServerTransport())
  process.stdin.once('end',()=>void server.close())
}
