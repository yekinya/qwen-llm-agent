// node hub/scripts/assistant-probe.mjs
// Only the model is real. Neither the real hub nor a mail engine is opened.
import {randomUUID} from 'node:crypto'
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {performance} from 'node:perf_hooks'
import {Assistant} from '../assistant.mjs'
import {Spoke} from '../spoke.mjs'
import {listen} from '../ipc.mjs'
import {agent,socketPath} from '../paths.mjs'
import {gateway} from '../../model/gateway/client.mjs'
import {tools} from '../../plugins/mail/mcp/server.mjs'

const messages=Array.from({length:20},(_,i)=>({
  id:'mail:demo:'+(i+1),from:'sender'+(i+1)+'@example.org',to:'owner@example.org',
  date:Date.now()-i*3600000,folder:'INBOX',body_status:'cached',
  subject:i%4===0?'전시 준비 '+(i+1):'일반 소식 '+(i+1),
  body:i%4===0?'전시 준비 회의는 금요일 오후 3시입니다. 목요일까지 작품 '+(i+1)+' 사진을 보내 주세요.':'주간 소식입니다.'
}))

async function run(){
  // Fail fast in review sandboxes instead of waiting for a slot indefinitely.
  try{await gateway('hub').request('model.status',{},{timeout:2500})}
  catch(error){
    if(!['ECONNREFUSED','ENOENT'].includes(error.code))throw Error('로컬 모델 소켓 접속 실패 · '+(error.cause?.code??error.name))
  }
  const dir=mkdtempSync(join(tmpdir(),'assistant-probe-'))
  const calls=[]
  const start=performance.now()
  let firstStatus,firstText,answer='',stop
  const {promise,resolve}=Promise.withResolvers()
  const mail={id:'mail',options:{enabled:true},ready:true,capabilities:['assistant'],
    tools:new Map(tools.filter(t=>['messages_search','messages_read','bodies_fetch','folders_list'].includes(t.name))
      .map(t=>[t.name,t])),readable:Spoke.prototype.readable,
    async call(name,args){
      if(name==='assistant_reply'){
        if(args.status)firstStatus??=Math.round(performance.now()-start)
        if(args.delta){
          firstText??=Math.round(performance.now()-start)
          answer+=args.delta
        }
        if(args.done)resolve(args.error)
        return {delivered:true}
      }
      calls.push(name)
      switch(name){
        case 'folders_list':return {folders:[{account:'demo',id:'INBOX',name:'받은 편지함'}]}
        case 'messages_search':{
          const rows=messages.filter(m=>!args.terms.length||args.terms.some(q=>
            [m.subject,m.body,m.from,m.to].some(value=>value.includes(q))))
          const offset=Number(args.cursor??0),end=offset+(args.limit??100)
          return {messages:rows.slice(offset,end).map(({body,...m})=>m),next_cursor:end<rows.length?end:null}
        }
        case 'messages_read':return {messages:messages.filter(m=>args.ids.includes(m.id))}
        case 'bodies_fetch':return {job_id:'demo'}
        default:throw Error()
      }
    }}
  const assistant=new Assistant({dir,root:join(dir,'.agent-local/hub/assistant'),spokes:new Map([['mail',mail]]),
    handle:async({op})=>{
      calls.push(op)
      return {hub_activity:{activity:[]},hub_search:{items:[]},hub_status:{spokes:[{id:'mail',connected:true}]},
        hub_jobs:{jobs:[]},hub_policy_get:{policy:{}}}[op]
    }})
  try{
    // Disable live owner hooks. The probe handles only private session requests.
    const conversation_id=randomUUID()
    const cli=join(assistant.root,conversation_id,'.agent/cli')
    mkdirSync(cli,{recursive:true,mode:0o700})
    const profile=JSON.parse(readFileSync(join(agent,'../config/profile.json'),'utf8'))
    profile.disabledPlugins=['mail','hub','calendar','contacts']
    writeFileSync(join(cli,'profile.json'),JSON.stringify(profile),{mode:0o600})
    // The scoped stdio MCP proxy connects only to this temporary test socket.
    stop=await listen(({op,args})=>{
      if(op!=='assistant_tool')throw Error()
      return assistant.tool(args)
    },socketPath(dir))
    assistant.accept(mail,{kind:'assistant.request',fields:{request_id:randomUUID(),conversation_id,
      task:'chat',context:{refs:[],screen:'메일',mailbox:{id:'INBOX'}},
      text:'전체 메일에서 전시 준비 관련 메일을 messages_search로 검색하고 messages_read로 읽어서 기한과 할 일을 근거 ref와 함께 요약해 주세요.'}})
    const error=await promise
    console.log(JSON.stringify({first_delta_ms:firstText??null,first_status_ms:firstStatus??null,
      first_text_ms:firstText??null,total_ms:Math.round(performance.now()-start),tools:calls,answer,error},null,2))
    if(error||!answer||!calls.includes('messages_read'))process.exitCode=1
  }finally{
    await assistant.close()
    await stop?.()
    rmSync(dir,{recursive:true,force:true})
  }
}

await run().catch(error=>{console.error(error.message);process.exitCode=1})
