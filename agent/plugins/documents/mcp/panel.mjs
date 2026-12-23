// A connection belongs to one owner request. The window never receives a
// filesystem path or executable code from the spoke, only typed operations.
import {createServer,connect} from 'node:net'
import {once} from 'node:events'
import {randomBytes,randomUUID,timingSafeEqual} from 'node:crypto'
import {chmodSync,lstatSync,readFileSync,unlinkSync,writeFileSync,mkdirSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {digest,requireThat as check} from '../src/workspace.mjs'

const base=process.platform==='darwin'?join(homedir(),'Library/Application Support'):
  process.env.XDG_DATA_HOME||join(homedir(),'.local/share')
export const dataDir=join(base,'com.qwen.localdocuments'+(process.env.QWEN_SPOKE_PROFILE==='test'?'.test':''))
const offline='문서 허브 연결을 확인하세요.'
export function endpoint(dir){
  const folder=Buffer.byteLength(join(dir,'panel.sock'))<103?dir:
    join('/tmp','documents-'+process.getuid()+'-'+digest(dir).slice(0,20))
  return {folder,path:join(folder,'panel.sock'),key:join(folder,'panel.key')}
}
function verify(path,kind,mode){
  const s=lstatSync(path)
  check(s[kind]()&&s.uid===process.getuid()&&(s.mode&0o777)===mode&&
    (kind!=='isFile'||s.nlink===1),'문서 통신 경로의 소유자와 권한을 확인하세요.')
}
function packets(socket,handle){
  let buffer=''
  socket.on('error',()=>socket.destroy())
  socket.setEncoding('utf8').on('data',part=>{
    buffer+=part
    if(buffer.length>12*1024*1024)return socket.destroy()
    for(let i;(i=buffer.indexOf('\n'))>=0;){
      const line=buffer.slice(0,i)
      buffer=buffer.slice(i+1)
      try{handle(JSON.parse(line))}catch{socket.destroy();return}
    }
  })
  return data=>socket.write(JSON.stringify(data)+'\n')
}

export async function listenPanels(dir,publish){
  const {folder,path,key}=endpoint(dir)
  mkdirSync(folder,{recursive:true,mode:0o700})
  verify(folder,'isDirectory',0o700)
  if(lstatSync(path,{throwIfNoEntry:false})){
    verify(path,'isSocket',0o600)
    const probe=connect(path)
    try{await once(probe,'connect');throw Error('문서 서버가 이미 연결되어 있습니다.')}
    catch(e){if(e.code!=='ECONNREFUSED')throw e;unlinkSync(path)}
    finally{probe.destroy()}
  }
  const token=randomBytes(32).toString('hex')
  const routes=new Map(),clients=new Set()
  const server=createServer(socket=>{
    clients.add(socket)
    socket.setTimeout(5000,()=>socket.destroy())
    let route,pending
    const send=packets(socket,packet=>{
      if(!route){
        check(typeof packet.token==='string'&&timingSafeEqual(Buffer.from(packet.token),Buffer.from(token)),offline)
        const {request_id,context,conversation_id,text}=packet.fields
        check([request_id,conversation_id,context.session_hint].every(x=>typeof x==='string'&&/^[a-f0-9-]{36}$/.test(x))&&
          !routes.has(request_id)&&typeof text==='string'&&text.trim()&&text.length<=16000,offline)
        socket.setTimeout(640000)
        route={request_id,context,send,call(method,args){
          check(!pending&&!socket.destroyed,'진행 중인 작업 또는 닫힌 창입니다.')
          const id=randomUUID()
          return new Promise((resolve,reject)=>{
            pending={id,resolve,reject}
            send({id,method,args})
          })
        }}
        routes.set(request_id,route)
        publish('assistant.request',{request_id,conversation_id,text,context,task:'chat'})
      }else if(packet.cancel){
        socket.destroy()
      }else{
        check(pending&&pending.id===packet.id,offline)
        if(packet.error)pending.reject(Error(packet.error))
        else pending.resolve(packet.result)
        pending=null
      }
    })
    socket.once('close',()=>{
      clients.delete(socket)
      if(!route)return
      routes.delete(route.request_id)
      pending?.reject(Error(offline))
      route.dispose?.()
      if(!route.done)publish('assistant.cancel',{request_id:route.request_id})
    })
  })
  server.maxConnections=64
  server.listen(path)
  await once(server,'listening')
  try{
    chmodSync(path,0o600)
    if(lstatSync(key,{throwIfNoEntry:false})){verify(key,'isFile',0o600);unlinkSync(key)}
    writeFileSync(key,token,{flag:'wx',mode:0o600})
  }catch(e){server.close();throw e}
  return {
    find:hint=>[...routes.values()].find(r=>!r.done&&r.context.session_hint===hint),
    reply(packet){
      const route=routes.get(packet.request_id)
      if(!route||route.done)return {delivered:false}
      route.done=!!packet.done
      route.send({reply:packet})
      return {delivered:true}
    },
    close(){
      for(const client of clients)client.destroy()
      server.close()
      try{unlinkSync(key)}catch{}
    }
  }
}

export async function requestPanel({dir=dataDir,fields,session,signal,reply}){
  const {folder,path,key}=endpoint(dir)
  let token
  try{
    verify(folder,'isDirectory',0o700)
    verify(path,'isSocket',0o600)
    verify(key,'isFile',0o600)
    token=readFileSync(key,'utf8')
  }catch{throw Error(offline)}
  signal?.throwIfAborted()
  const socket=connect(path)
  const cancel=()=>socket.destroy()
  signal?.addEventListener('abort',cancel,{once:true})
  try{
    await new Promise((resolve,reject)=>{
      socket.once('close',()=>reject(Error(signal?.aborted?'취소했습니다.':offline)))
      socket.setTimeout(30000,cancel)
      const send=packets(socket,packet=>{
        socket.setTimeout(630000)
        if(packet.reply){
          const p=packet.reply
          if(p.request_id!==fields.request_id)return
          reply(p)
          if(p.error)reject(Error(p.error))
          else if(p.done)resolve()
        }else{
          const {id,method,args}=packet
          session.call(method,args).then(result=>send({id,result}),e=>send({id,error:e.message}))
        }
      })
      send({token,fields})
    })
  }finally{
    signal?.removeEventListener('abort',cancel)
    socket.destroy()
  }
}

export async function askPanel({conversation_id,document_id,question,session,signal,emit=()=>{},
  selection,page,dir,transport=requestPanel}){
  check(typeof question==='string'&&question.trim()&&question.length<=16000,'요청 내용을 확인하세요.')
  const context={document_id,session_hint:randomUUID(),selection:String(selection??session.first?.selection??'').slice(0,500),
    page:page??session.first?.page??1}
  const fields={request_id:randomUUID(),conversation_id,task:'chat',text:question,context}
  let text=''
  try{
    await transport({fields,session,dir,signal,reply(packet){
      if(packet.status)emit({type:'tool-start',label:packet.status})
      if(packet.delta)emit({type:'text',text:text+=packet.delta})
    }})
    signal?.throwIfAborted()
    if(session.unsaved)session.tasks.push({title:'새 버전 저장',status:'failed',reason:'저장을 완료하지 못했습니다.'})
    return {text,tasks:session.tasks,changes:session.changes,stopped:session.unsaved}
  }finally{session.close()}
}

export function panelClient({root,source,transport,emit}){
  const conversation_id=randomUUID()
  const document_id='documents:'+digest(root).slice(0,20)+':'+digest(source.path.slice(root.length+1)).slice(0,12)
  return (session,question,signal,extra)=>askPanel({session,document_id,conversation_id,question,transport,signal,emit,...extra})
}
