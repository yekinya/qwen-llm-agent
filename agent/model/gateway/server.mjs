import {createServer} from 'node:net'
import {randomBytes,randomUUID} from 'node:crypto'
import {createRequire} from 'node:module'
import {chmodSync,lstatSync,readFileSync,renameSync,writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {privateDir} from '../../hub/paths.mjs'
import {loadConfig} from '../model-config.mjs'
import {C,codes,Wire,proof,authProof,keys,equal,randomHex,RESPONSE,PUSH,ERROR} from './protocol.mjs'
import {paths} from './paths.mjs'
import {personaRequest} from '../../openclaude/src/local/persona/store.mjs'
import {Scheduler} from './scheduler.mjs'
import {startEngine,removeStaleSocket} from './engines.mjs'

const native=createRequire(import.meta.url)('../../bin/agent-native.node')
function secret(path,rotate=false){
  if(!rotate&&!lstatSync(path,{throwIfNoEntry:false}))
    writeFileSync(path,randomBytes(32),{flag:'wx',mode:0o600})
  if(rotate){
    const tmp=path+'.'+randomUUID()
    writeFileSync(tmp,randomBytes(32),{flag:'wx',mode:0o600})
    renameSync(tmp,path)
  }
  const st=lstatSync(path)
  if(!st.isFile()||st.uid!==process.getuid()||st.mode&0o077||st.size!==32)throw Error('key permissions')
  return readFileSync(path)
}
export class Gateway{
  constructor({dir,read=loadConfig,start,log=()=>{},shutdown}={}){
    this.paths=paths(dir)
    privateDir(this.paths.keyDir)
    privateDir(this.paths.dir)
    privateDir(this.paths.protected)
    this.token=secret(this.paths.token)
    this.admin=secret(this.paths.admin)
    if(!native.peerPid||!native.peerUid||!native.processBirth)throw Error('agent/native/build.sh 필요')
    // Registered sessions survive a gateway restart. The list lives in the
    // gateway-only folder, which the session sandbox can neither read nor
    // write, and an entry is honoured only while that same process is alive.
    this.registry=join(this.paths.protected,'sessions.json')
    this.sessions=new Map()
    try{
      const st=lstatSync(this.registry)
      if(st.isFile()&&st.uid===process.getuid()&&!(st.mode&0o077)&&st.size<=65536)
        for(const [pid,birth] of JSON.parse(readFileSync(this.registry,'utf8')))
          if(Number.isSafeInteger(pid)&&pid>1&&typeof birth==='string'&&native.processBirth(pid)===birth)this.sessions.set(pid,birth)
    }catch{}
    this.connections=new Set()
    this.history=new Map()
    this.log=log
    this.shutdown=shutdown
    this.scheduler=new Scheduler(read,start??((...args)=>startEngine(this.paths.protected,...args)),status=>{
      if(status.status==='error')this.log(status)
      for(const c of this.connections)if(c.subscribed)c.send(C['model.status'],0,status,PUSH)
    })
    this.options=this.scheduler.config.gateway
    this.lastSweep=0
    this.timer=setInterval(()=>{
      const now=Date.now()
      for(const c of this.connections)if(now-c.seen>this.options.timeoutMs)c.socket.destroy()
      if(now-this.lastSweep<1000)return
      this.lastSweep=now
      for(const [id,h] of this.history)if(now>h.until)this.history.delete(id)
      let gone=false
      for(const [pid,birth] of this.sessions)if(native.processBirth(pid)!==birth)gone=this.sessions.delete(pid)
      if(gone)this.remember()
      this.scheduler.kick()
    },Math.min(1000,this.options.heartbeatMs)).unref()
  }
  status(){
    const clients=[...this.connections].filter(c=>c.kind).map(c=>c.kind)
    return {default:this.scheduler.main.id,connections:clients.length,clients,models:this.scheduler.list()}
  }
  async listen(){
    const path=this.paths.socket
    await removeStaleSocket(path)
    this.server=createServer(s=>this.accept(s))
    this.server.maxConnections=128
    return new Promise((resolve,reject)=>{
      this.server.once('error',reject)
      this.server.listen(path,()=>{chmodSync(path,0o600);resolve()})
    })
  }
  remember(){
    const tmp=this.registry+'.'+randomUUID()+'.tmp'
    try{
      writeFileSync(tmp,JSON.stringify([...this.sessions].slice(-512)),{flag:'wx',mode:0o600})
      renameSync(tmp,this.registry)
    }catch(e){this.log({event:'registry',reason:String(e.code??'write').slice(0,40)})}
  }
  accept(socket){
    socket.on('error',()=>socket.destroy())
    const fd=socket._handle.fd
    const pid=native.peerPid(fd)
    if(!pid||native.peerUid(fd)!==process.getuid()){
      this.log({event:'denied',pid:pid||null,reason:'peer'})
      return socket.destroy()
    }
    const wire=new Wire(true),jobs=new Map(),frames=[]
    let intro,sn,buffered=0,ended=false
    const conn=randomUUID(),resumeKey=randomHex()
    const send=(op,rid,body,kind=RESPONSE)=>{
      if(socket.destroyed||ended)return
      if(socket.writableLength>8*1024*1024)return socket.destroy()
      try{socket.write(wire.encode(op,rid,body,kind))}
      catch{socket.destroy()}
    }
    const c={pid,socket,send,seen:Date.now()}
    this.connections.add(c)
    const stream=(op,rid,body,kind=RESPONSE)=>{
      const size=Buffer.byteLength(JSON.stringify(body))
      frames.push({op,rid,body,kind,size})
      buffered+=size
      while(frames.length>this.options.maxBufferedDeltas||buffered>4*1024*1024)buffered-=frames.shift().size
      send(op,rid,body,kind)
    }
    socket.once('close',()=>{
      ended=true
      this.connections.delete(c)
      for(const job of jobs.values())job.cancel()
      if(!c.revoked&&frames.length&&this.options.resumeSec){
        this.history.set(conn,{pid,birth:c.birth,resumeKey,frames,until:Date.now()+this.options.resumeSec*1000})
        if(this.history.size>32)this.history.delete(this.history.keys().next().value)
      }
    })
    const scheduler=this.scheduler
    const receive=({op,rid,body})=>{
      if(ended||c.revoked||socket.destroyed)return
      c.seen=Date.now()
      const fail=(code,message=code)=>send(op,rid,{code,message},ERROR)
      const reply=data=>send(op,rid,data)
      if(!intro){
        if(op!==C.hello||body.client?.pid!==pid)throw Error('hello')
        if(body.proto!==1){fail('version');ended=true;return socket.end()}
        intro=body
        sn=randomHex()
        reply({conn,server:'qwen',resumeKey,sn,proof:proof(this.token,body.cn,sn),
          heartbeatMs:this.options.heartbeatMs,models:scheduler.list()})
        wire.secure(keys(this.token,body.cn,sn))
        return
      }
      if(!c.kind){
        if(op!==C.auth)throw Error('auth')
        const {kind}=intro.client
        c.birth=native.processBirth(pid)
        if(!c.birth)throw Error('identity')
        if(kind==='session'){
          if(this.sessions.get(pid)!==c.birth)throw Error('unregistered')
        }else if(!['admin','hub','status'].includes(kind)||!equal(body.proof,authProof(this.admin,intro,sn)))throw Error('privilege')
        c.kind=kind
        return reply({ok:true})
      }
      if(!codes.has(op))return fail('unsupported')
      if(codes.get(op).retired)return fail('retired')
      if(jobs.has(rid))return fail('duplicate')
      switch(op){
        case C['persona.state']:
          if(c.kind!=='session')return fail('forbidden')
          try{return reply(personaRequest(c.kind,body,this.paths.keyDir))}
          catch{return fail('persona')}
        case C.ping:return reply({pong:true})
        case C.bye:reply({ok:true});ended=true;return socket.end()
        case C.sub:c.subscribed=body.subscribe!==false;return reply({subscribed:c.subscribed})
        case C['model.status']:return reply(this.status())
        case C['model.props']:return reply(scheduler.props(scheduler.resolve(body.model).state))
        case C['model.control']:{
          if(c.kind!=='admin')return fail('forbidden')
          if(body.action==='register'){
            if(c.registered)return fail('duplicate')
            if(body.pid!==pid)return fail('identity')
            c.registered=true
            this.sessions.set(pid,c.birth)
            this.remember()
            return reply({pid})
          }
          if(body.action==='rotate-key'){
            this.token=secret(this.paths.token,true)
            this.history.clear()
            reply({ok:true})
            for(const client of this.connections){
              client.revoked=true
              if(client===c){ended=true;socket.end()}else client.socket.destroy()
            }
            return
          }
          if(body.action==='shutdown'){
            if(scheduler.busy||scheduler.list().some(s=>s.active||s.queue))return fail('busy')
            reply({ok:true})
            ended=true
            return socket.end(()=>this.shutdown?.())
          }
          scheduler.control(body).then(reply,e=>fail(e.message==='busy'?'busy':'control'))
          return
        }
        case C.resume:{
          const h=this.history.get(body.conn)
          if(!h||h.pid!==pid||h.birth!==c.birth||Date.now()>h.until||!equal(h.resumeKey,body.resumeKey))return fail('expired')
          this.history.delete(body.conn)
          reply({ok:true})
          for(const f of h.frames){
            const seq=body.last?.[f.rid]
            if(Number.isInteger(seq)&&(f.op!==C['gen.delta']||f.body.seq>seq))send(f.op,f.rid,f.body,f.kind)
          }
          return
        }
        case C['gen.cancel']:{
          const job=jobs.get(body.rid)
          job?.cancel()
          return reply({cancelled:!!job})
        }
        case C['gen.start']:{
          if(!['hub','session'].includes(c.kind))return fail('forbidden')
          if(jobs.size>=128)return fail('busy')
          let seq=0
          const job=scheduler.enqueue(body,reply,
            part=>stream(C['gen.delta'],rid,{...part,seq:++seq}),
            (result,error)=>{
              jobs.delete(rid)
              if(error)return stream(op,rid,error,ERROR)
              this.log(result.usage)
              stream(C['gen.end'],rid,{...result,seq})
            })
          jobs.set(rid,job)
          return
        }
        default:return fail('sequence')
      }
    }
    socket.on('data',buf=>{
      if(ended)return
      try{wire.feed(buf,receive)}catch(e){
        // Record who was turned away and why, never frame contents.
        this.log({event:'denied',pid,kind:intro?.client?.kind??null,
          reason:String(e.code??e.message??'frame').slice(0,40)})
        if(e.reply){send(e.op,e.rid,{code:e.code,message:e.code},ERROR);ended=true;socket.end()}
        else socket.destroy()
      }
    })
  }
  async close(){
    clearInterval(this.timer)
    for(const c of this.connections){c.revoked=true;c.socket.destroy()}
    this.server?.close()
    await this.scheduler.close()
  }
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  process.umask(0o077)
  const shutdown=async()=>{await gateway.close();process.exit(0)}
  const gateway=new Gateway({shutdown,log:row=>console.log(JSON.stringify({at:Date.now(),...row}))})
  process.on('SIGTERM',shutdown)
  process.on('SIGINT',shutdown)
  await gateway.listen()
}
