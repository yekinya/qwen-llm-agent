import {createRequire} from 'node:module'
import {appendFileSync,readFileSync,writeFileSync} from 'node:fs'
const require=createRequire(new URL('../../hub/package.json',import.meta.url))
const {Server}=require('@modelcontextprotocol/sdk/server/index.js')
const {StdioServerTransport}=require('@modelcontextprotocol/sdk/server/stdio.js')
const {ListToolsRequestSchema,CallToolRequestSchema,SubscribeRequestSchema}=require('@modelcontextprotocol/sdk/types.js')
const config=()=>JSON.parse(readFileSync('feed.json','utf8'))
const log=(name,args)=>appendFileSync('calls',JSON.stringify({name,args})+'\n')
const server=new Server({name:'fixture',version:'1'},{capabilities:{tools:{},resources:{subscribe:true}}})
const names=['spoke_info','settings_get','changes_list','watch_start','watch_renew','watch_stop','sync_run','window_show','messages_read','compose_send']
server.setRequestHandler(ListToolsRequestSchema,()=>({tools:names.map(name=>({name,inputSchema:{type:'object'},
  annotations:{readOnlyHint:['spoke_info','settings_get','changes_list','messages_read'].includes(name)},
  _meta:{'qwen/approval':name==='compose_send'?'owner-each':'none'}}))}))
let subscription
server.setRequestHandler(SubscribeRequestSchema,({params})=>{
  log('subscribe',params)
  subscription=params.uri
  return {}
})
server.setRequestHandler(CallToolRequestSchema,async({params:{name,arguments:args}})=>{
  const {id,contract,minutes,rows,reset,fail}=config()
  log(name,args)
  if(fail===name)return {isError:true,content:[{type:'text',text:'fixture failure'}]}
  let result={}
  if(name==='spoke_info')result={id,contract,capabilities:['sync','watch','window','changes'],settings_schema:{type:'object'}}
  if(name==='settings_get')result={sync_interval_minutes:minutes}
  if(name==='watch_start'||name==='watch_renew')result={id:'lease1'}
  if(name==='changes_list'){
    if(reset && args.cursor!=null)result={reset:true}
    else{
      const all=rows.filter(e=>e.seq>(args.cursor??0))
      const changes=all.slice(0,2)
      result={changes,next_cursor:changes.at(-1)?.seq??args.cursor??0,has_more:all.length>changes.length}
    }
  }
  if(name==='window_show'&&args.view==='inbox')await server.sendResourceUpdated({uri:subscription})
  return {content:[{type:'text',text:JSON.stringify(result)}],structuredContent:result}
})
writeFileSync('pid',String(process.pid))
await server.connect(new StdioServerTransport())
