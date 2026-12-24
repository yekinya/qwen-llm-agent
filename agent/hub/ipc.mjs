import {connect,createServer} from 'node:net'
import {chmodSync,lstatSync,unlinkSync} from 'node:fs'
import {dirname} from 'node:path'
import {once} from 'node:events'
import {privateDir,socketPath} from './paths.mjs'

function line(socket,limit,timeout){
  return new Promise((resolve,reject)=>{
    let raw=''
    socket.setTimeout(timeout,()=>socket.destroy(Error('timeout')))
    socket.on('error',reject)
    socket.once('close',()=>reject(Error('closed')))
    socket.setEncoding('utf8')
    socket.on('data',part=>{
      raw+=part
      if(raw.length>limit)return socket.destroy(Error('limit'))
      if(raw.includes('\n')){
        socket.pause()
        try{resolve(JSON.parse(raw))}catch(error){reject(error)}
      }
    })
  })
}
export async function request(payload,path=socketPath(),timeout=35000){
  const st=lstatSync(path)
  if(!st.isSocket()||st.uid!==process.getuid()||(st.mode&0o077))throw Error('소켓 권한 확인 필요')
  const socket=connect(path)
  try{
    // A document view includes the editor and up to four marked captures.
    // Match the local panel transport without enlarging other RPCs.
    const view=payload.op==='assistant_tool'&&payload.args?.name==='documents__document_session_view'
    const reply=line(socket,(view?12:4)*1024*1024,timeout)
    socket.write(JSON.stringify(payload)+'\n')
    const result=await reply
    if(result.error)throw Error('허브 작업 실패')
    return result
  }finally{socket.destroy()}
}

export async function listen(handler,path=socketPath()){
  privateDir(dirname(path))
  const st=lstatSync(path,{throwIfNoEntry:false})
  if(st){
    if(!st.isSocket()||st.uid!==process.getuid())throw Error('소켓 경로 충돌')
    const probe=connect(path)
    try{
      await once(probe,'connect')
      throw Error('실행 중인 허브가 있습니다.')
    }catch(error){
      if(error.code!=='ECONNREFUSED')throw error
      unlinkSync(path)
    }finally{probe.destroy()}
  }
  const clients=new Set()
  const server=createServer(async socket=>{
    clients.add(socket)
    socket.once('close',()=>clients.delete(socket))
    try{
      // A compose request, vCard or migration page can exceed 64 KiB.
      const payload=await line(socket,4*1024*1024,35000)
      const result=await handler(payload)
      socket.end(JSON.stringify(result)+'\n',()=>socket.destroy())
    }catch{socket.end('{"error":true}\n',()=>socket.destroy())}
  })
  server.maxConnections=64
  server.listen(path)
  await once(server,'listening')
  chmodSync(path,0o600)
  return ()=>new Promise(resolve=>{
    server.close(resolve)
    for(const s of clients)s.destroy()
  })
}
