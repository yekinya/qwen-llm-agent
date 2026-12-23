import {createServer} from 'node:net'
import {chmodSync, existsSync, fstatSync, readFileSync, renameSync, unlinkSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {pathToFileURL} from 'node:url'
import {randomUUID} from 'node:crypto'
import {acquire, legacyToken, save, startReceiver} from './connections.mjs'
import {runPlatform} from './platforms.mjs'
import {TelegramProject, TelegramRoom, parseKeywords} from './telegram-room.mjs'
import {coreDir, socketPath, frames} from './telegram-ipc.mjs'

const setup = '새 봇 · 휴대폰 @BotFather에서 /mybots 또는 /newbot → 토큰 복사 → 이 Qwen 창에 /messenger token telegram 입력 후 전용 칸에 붙여넣기'
const validToken = /^(\d{1,20}):[A-Za-z0-9_-]{20,200}$/
async function identify(token) {
  const response = await fetch('https://api.telegram.org/bot'+token+'/getMe',
    {method:'POST',redirect:'error',signal:AbortSignal.timeout(8000)})
  const data = await response.json()
  if (response.ok && data.ok && data.result?.is_bot) return data.result
}

export class TelegramCore {
  constructor(directory, deps={}) {
    this.file = join(directory,'catalog.json')
    this.db = existsSync(this.file) ? JSON.parse(readFileSync(this.file,'utf8')) : {bots:[],bindings:{}}
    this.rooms = new Map()
    this.deps = {identify,save,acquire,legacyToken,run:runPlatform,...deps}
    this.serial = Promise.resolve()
  }

  persist() {
    const tmp = this.file+'.'+randomUUID()
    writeFileSync(tmp, JSON.stringify(this.db)+'\n', {mode:0o600,flag:'wx'})
    renameSync(tmp,this.file)
  }

  async register(token) {
    const id = validToken.exec(token)?.[1]
    if (!id) return {error:'토큰 형식을 확인하세요.'}
    const me = await this.deps.identify(token).catch(()=>null)
    if (!me || String(me.id)!==id || !/^[a-zA-Z0-9_]{5,32}$/.test(me.username))
      return {error:'봇 확인 실패 · BotFather 토큰과 네트워크를 확인하세요.'}
    try { await this.deps.save(token) }
    catch { return {error:'Mac 키체인에 저장하지 못했습니다. 접근 권한을 확인하세요.'} }
    const bot = this.db.bots.find(b=>b.id===id) || {id}
    if (!bot.username) this.db.bots.push(bot)
    bot.username = me.username
    this.persist()
    const room = this.rooms.get(id)
    if (room && room.receiver?.lease.keys.TELEGRAM_BOT_TOKEN !== token) {
      room.revoke()
      await this.start(room)
    }
    return {bot}
  }

  async migrate() {
    if (this.db.migrated) return
    const old = await this.deps.legacyToken()
    if (old && !this.db.bots.some(b=>b.id===old.split(':')[0])) {
      if (!(await this.register(old)).bot) return '이전 토큰을 확인하지 못했습니다. BotFather에서 다시 등록하세요.'
    }
    this.db.migrated = true
    this.persist()
  }

  async stop(room) {
    const receiver=room.receiver
    room.receiver=undefined
    await receiver?.stop()
  }

  async start(room) {
    const old = room.receiver?.lease.keys.TELEGRAM_BOT_TOKEN
    await this.stop(room)
    const lease = await this.deps.acquire('telegram',room.bot.id)
    if (!lease.keys) {
      room.revoke()
      room.status = lease.error==='busy' ? '다른 수신기가 사용 중 · 이전 버전의 창이나 외부 수신기를 확인하세요.' : '키체인에서 봇 토큰을 읽지 못했습니다.'
      return
    }
    if (old && old !== lease.keys.TELEGRAM_BOT_TOKEN) room.revoke()
    room.receiver=startReceiver('telegram',lease,room,s=>{room.status=s},this.deps.run)
  }

  async detach(peer) {
    const room = peer.room
    if (!room) return
    peer.project.reset()
    room.projects.delete(peer.project)
    peer.room = undefined
    for (const [user,pending] of room.pending)
      if (pending.targets.some(t=>t.p===peer.project)) room.pending.delete(user)
    if (!room.projects.size) {
      this.rooms.delete(room.bot.id)
      await this.stop(room)
    }
  }

  // Serialize mutations only. A slow Keychain operation must not stall active chats.
  change(fn) {
    const job = this.serial.then(fn)
    this.serial = job.catch(()=>{})
    return job
  }

  async manage(peer, data) {
    const {action,value,project,session} = data
    if (!/^[a-f0-9]{64}$/.test(project.key) || !project.name || project.name.length>90) throw Error('project')
    const binding = this.db.bindings[project.key]
    if (action==='disconnect') {
      await this.detach(peer)
      delete this.db.bindings[project.key]
      this.persist()
      return '현재 프로젝트의 Telegram 연결과 구독을 해제했습니다. 공용 봇은 유지됩니다.'
    }
    if (action==='keywords') {
      if (!binding) return '먼저 /messenger telegram 에서 봇을 선택하세요.'
      if (value) {
        try { binding.keywords = value==='-' ? [] : parseKeywords(value) }
        catch { return '키워드는 48자 이내로 최대 12개를 입력하세요.' }
        if (peer.project) peer.project.keywords = binding.keywords
        this.persist()
      }
      return 'Telegram · '+project.name+' · 키워드 '+(binding.keywords?.join(', ') || '없음')
    }
    let bot, warning
    if (action==='token' || action==='setup') {
      const result = await this.register(value)
      if (!result.bot) return result.error
      bot = result.bot
      if (action==='setup') return '@'+bot.username+' 공용 등록 완료 · Qwen 창에서 /messenger telegram 으로 선택하세요.'
    } else {
      if (action==='list' || action==='connect' && !binding) {
        try { warning = await this.migrate() }
        catch { warning = '기존 키체인 접근 실패 · Mac의 권한을 확인하세요.' }
      }
      const bots = this.db.bots
      if (action==='list') return {bots,selected:peer.room?.bot.id || binding?.id,warning}
      if (action==='select') bot = bots.find(b=>b.id===value || '@'+b.username.toLowerCase()===value.toLowerCase())
      else bot = bots.find(b=>b.id===binding?.id) || (action==='connect' && bots.length===1 ? bots[0] : undefined)
      if (!bot) return [warning, ...bots.map(b=>'/messenger telegram @'+b.username), setup].filter(Boolean).join('\n')
    }
    let room = this.rooms.get(bot.id)
    if (!room) {
      room = new TelegramRoom(bot)
      this.rooms.set(bot.id,room)
    }
    if (!room.receiver || room.receiver.ended || action==='reload') await this.start(room)
    if (!room.receiver) {
      if (!room.projects.size) this.rooms.delete(bot.id)
      return room.status
    }
    if (peer.room!==room) {
      await this.detach(peer)
      peer.room = room
      peer.project = new TelegramProject(project,binding?.keywords)
      room.projects.add(peer.project)
    }
    peer.project.select(session)
    if (binding?.id!==bot.id) {
      this.db.bindings[project.key] = {id:bot.id,keywords:binding?.keywords || []}
      this.persist()
    }
    return this.status(peer)+'\n'+(peer.project.grants.has('telegram') ?
      '휴대폰에서 ['+project.name+'] 작업 내용 을 보내세요.' :
      '1. 휴대폰에서 https://t.me/'+bot.username+' 을 열고 subscribe 를 보내세요.\n2. 봇이 준 /subscribe telegram 코드 를 이 Qwen 창에 붙여넣으세요.')
  }

  status(peer) {
    return peer.room ? '@'+peer.room.bot.username+' · '+peer.project.name+' · '+peer.room.status+
      (peer.project.grants.has('telegram')?' · 구독 중':' · 미구독') : '연결 전 · /messenger telegram'
  }

  async request(peer,data) {
    if (data.op==='manage') return this.change(()=>this.manage(peer,data))
    const p=peer.project, room=peer.room
    if (!room) return null
    if (data.op==='poll') {
      p.select(data.session)
      return data.idle ? p.next() : null
    }
    if (data.session!==p.id) return null
    if (data.op==='status') return this.status(peer)
    if (data.op==='hub-notice') return p.hubNotice('telegram',data.at)
    if (data.op==='control') return room.control(p,data.action,data.args)
    const job = p.jobs.get(data.id)
    if (job?.state!=='running' || job.key!==p.grants.get('telegram')?.key) return null
    if (data.op==='finish') {
      void p.finish(data.id,data.text).catch(()=>{room.status='답장 전송 실패 · DM에서 result 입력'})
      return true
    }
    if (data.op==='question') return p.question(data.id,data.questionId,data.question)
    if (data.op==='permission-window') {
      void job.reply(data.tool+' 실행 권한을 기다립니다. Mac의 해당 Qwen 창에서 확인하세요.').catch(()=>{})
      return true
    }
    return null
  }
}

export function serveCore(core, path, idleMs=5000) {
  let timer, clients=0
  const retire = () => {
    if (!clients && server.listening) timer=setTimeout(()=>server.close(),idleMs).unref()
  }
  const server=createServer(socket=>{
    clients++
    clearTimeout(timer)
    const peer={}
    socket.on('error',()=>socket.destroy())
    frames(socket,async ({seq,data})=>{
      try {
        const result = await core.request(peer,data)
        if (!socket.destroyed) socket.write(JSON.stringify({seq,result})+'\n')
      } catch {
        if (!socket.destroyed) socket.write(JSON.stringify({seq,error:true})+'\n')
      }
    })
    socket.once('close',()=>{
      void core.change(()=>core.detach(peer)).finally(()=>{clients--; retire()})
    })
  })
  server.once('close',()=>clearTimeout(timer))
  server.listen(path,()=>{chmodSync(path,0o600); retire()})
  return server
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const lock = fstatSync(Number(process.argv[2]))
  if (!lock.isFile() || lock.uid!==process.getuid()) throw Error('lock')
  if (existsSync(socketPath)) unlinkSync(socketPath)
  serveCore(new TelegramCore(coreDir),socketPath)
}
