import {createHash} from 'node:crypto'
import {connect} from 'node:net'
import {spawn} from 'node:child_process'
import {basename,join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {lstatSync,mkdirSync,readFileSync,realpathSync} from 'node:fs'
import {setTimeout as delay} from 'node:timers/promises'
import {coreDir,socketPath,frames} from './telegram-ipc.mjs'

export function projectInfo(path) {
  const real=realpathSync(path)
  const name=basename(real).normalize('NFC').replace(/[\p{C}[\]]/gu,'_').slice(0,72) || 'project'
  return {name,key:createHash('sha256').update(real).digest('hex')}
}

function launch() {
  const script=fileURLToPath(new URL('./cli.py',import.meta.url))
  const child=spawn('/usr/bin/python3',['-IB',script,'_core'],{
    cwd:coreDir,stdio:'ignore',detached:true,
    env:{HOME:process.env.HOME,PATH:process.env.PATH,LANG:process.env.LANG}
  })
  child.unref()
}

export class TelegramClient {
  constructor(project,path=socketPath,start=launch) {
    this.project=project
    this.path=path
    this.start=start
    this.seq=0
    this.pending=new Map()
  }

  bound() {
    try { return !!JSON.parse(readFileSync(join(coreDir,'catalog.json'),'utf8')).bindings[this.project.key] }
    catch {return false}
  }

  async open() {
    if (this.path===socketPath) {
      mkdirSync(coreDir,{recursive:true,mode:0o700})
      const stat=lstatSync(coreDir)
      if (!stat.isDirectory() || stat.uid!==process.getuid() || (stat.mode & 0o077)) throw Error('private core directory required')
    }
    for (let n=0;n<60;n++) {
      if (this.closed) throw Error('closed')
      const socket=await new Promise(resolve=>{
        const s=connect(this.path,()=>resolve(s))
        s.on('error',()=>{s.destroy();resolve(null)})
      })
      if (!socket) {
        if (n===0 || n===30) this.start()
        await delay(70)
        continue
      }
      if (this.closed) {socket.destroy();throw Error('closed')}
      this.socket=socket
      frames(socket,({seq,result,error})=>{
        const task=this.pending.get(seq)
        if (!task) return
        clearTimeout(task.timer)
        this.pending.delete(seq)
        if (error) task.reject(Error('telegram'))
        else task.resolve(result ?? null)
      })
      socket.once('close',()=>{
        this.socket=undefined
        for (const task of this.pending.values()) { clearTimeout(task.timer); task.reject(Error('disconnected')) }
        this.pending.clear()
      })
      return socket
    }
    throw Error('telegram core unavailable')
  }

  async request(op,data={}) {
    if (!this.socket && op!=='manage') return null
    const socket=this.socket || await (this.connecting ??= this.open().finally(()=>{this.connecting=null}))
    const seq=++this.seq
    return new Promise((resolve,reject)=>{
      const timer=setTimeout(()=>{this.pending.delete(seq);reject(Error('timeout'))},85000)
      this.pending.set(seq,{resolve,reject,timer})
      socket.write(JSON.stringify({seq,data:{...data,op,project:this.project}})+'\n')
    })
  }

  close() {
    this.closed=true
    this.socket?.destroy()
  }
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const client=new TelegramClient(projectInfo(process.cwd()))
  try {
    const action=process.argv[2]
    const value=action==='setup'?readFileSync(0,'utf8').trim():undefined
    const output=await client.request('manage',{action,value})
    if (action==='list') console.log([output.warning,...output.bots.map(b=>'@'+b.username)].filter(Boolean).join('\n') || '등록된 봇이 없습니다.')
    else {
      console.log(output)
      if (!output.includes('공용 등록 완료')) process.exitCode=1
    }
  } catch { console.error('Telegram 코어 연결을 확인하세요.'); process.exitCode=1 }
  finally { client.close() }
}
