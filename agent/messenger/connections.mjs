import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { runPlatform } from './platforms.mjs'

const script = fileURLToPath(new URL('./cli.py', import.meta.url))
function helper(args) {
  return spawn('/usr/bin/python3', ['-IB', script, ...args], {stdio: ['pipe', 'pipe', 'ignore']})
}

export async function acquire(platform, bot) {
  const child = helper(['_lease', platform, ...(bot ? [bot] : [])])
  const exited = once(child, 'close')
  const lines = createInterface({input: child.stdout})
  try {
    const first = await Promise.race([once(lines, 'line').then(([line]) => JSON.parse(line)),
      exited.then(() => ({error: 'keychain'}))])
    if (!first.keys) { child.stdin.end(); return first }
    return {...first, exited, release: () => child.stdin.end()}
  } catch {
    child.kill()
    return {error: 'keychain'}
  } finally { lines.close() }
}

export async function legacyToken() {
  const child = helper(['_legacy'])
  const exit = once(child, 'close')
  let raw = ''
  for await (const chunk of child.stdout) raw += chunk
  if ((await exit)[0] !== 0) throw Error('keychain')
  return JSON.parse(raw)
}

export async function save(token) {
  const child = helper(['_save-telegram'])
  const exit = once(child, 'close')
  child.stdin.on('error', () => {})
  child.stdin.end(token)
  if ((await exit)[0] !== 0) throw Error('키체인 저장 실패')
}

export function startReceiver(platform, lease, session, status, run = runPlatform) {
  const abort = new AbortController()
  status('연결 중')
  const entry = {lease, ended:false, async stop() {
    abort.abort()
    lease.release()
    await Promise.allSettled([running,lease.exited])
  }}
  const running = run(platform,lease.keys,session,status,abort.signal)
    .catch(()=>status('연결 실패')).finally(()=>{entry.ended=true})
  void lease.exited.then(()=>{
    if (!abort.signal.aborted) {
      abort.abort()
      status('연결 해제 · /messenger reload '+platform)
    }
  })
  return entry
}

export class Connections {
  constructor(session, status, deps = {}) {
    this.session = session
    this.status = status
    this.acquire = deps.acquire ?? (platform => platform==='slack' ? acquire(platform) : {error:'missing'})
    this.run = deps.run ?? runPlatform
    this.live = new Map()
    this.pending = new Map()
  }

  manage(platform, action, token) {
    if (!this.session.platforms.includes(platform)) return Promise.resolve('지원하는 플랫폼을 선택하세요.')
    // Serialize reload, pairing and token rotation for the same connector.
    const previous = this.pending.get(platform) ?? Promise.resolve()
    const current = previous.catch(() => {}).then(() => this.update(platform, action, token))
    this.pending.set(platform, current)
    return current.finally(() => { if (this.pending.get(platform) === current) this.pending.delete(platform) })
  }

  async stop(platform) {
    const entry = this.live.get(platform)
    if (!entry) return
    this.live.delete(platform)
    await entry.stop()
    return entry
  }

  async update(platform, action, token) {
    if (this.closed) return '세션 종료 중'
    if (action === 'disconnect') {
      this.session.revoke(platform)
      await this.stop(platform)
      this.status.set(platform, '연결 해제')
      return platform + ' 연결과 구독을 해제했습니다.'
    }
    // Registration and Telegram polling belong to the shared core. This
    // connector handles Slack and can also be given an isolated test lease.
    if (action === 'token') return '토큰 형식 확인과 공용 등록은 /messenger telegram 에서 진행하세요.'
    const current = this.live.get(platform)
    if (action === 'connect' && current && !current.ended) return this.guide(platform)
    const old = await this.stop(platform)
    const lease = await this.acquire(platform)
    if (this.closed) { lease.release?.(); return '세션 종료 중' }
    if (!lease.keys) {
      this.session.revoke(platform)
      const reason = {missing: '토큰 미등록', busy: 'Slack 봇이 다른 창에서 사용 중입니다.', keychain: '키체인 접근 실패'}[lease.error]
      this.status.set(platform, reason)
      if (lease.error === 'missing' && platform === 'telegram') return '1. 휴대폰 Telegram에서 @BotFather를 열고 /mybots로 기존 봇을 선택하거나 /newbot으로 만드세요.\n2. BotFather에서 봇 토큰을 복사하세요.\n3. 이 Qwen 창에 /messenger token telegram 을 입력한 뒤 전용 입력칸에 붙여넣으세요.'
      return platform + ' · ' + reason + (lease.error === 'missing' ? ' · Mac 셸에서 qwen messenger setup ' + platform + ' 후 이 창에서 /messenger reload ' + platform : '')
    }
    const sameBot = old && Object.keys(lease.keys).every(k => lease.keys[k] === old.lease.keys[k])
    if (old && !sameBot) this.session.revoke(platform)
    this.live.set(platform,startReceiver(platform,lease,this.session,s=>this.status.set(platform,s),this.run))
    return this.guide(platform)
  }

  guide(platform) {
    if (this.session.grants.has(platform)) return platform + ' · 현재 세션 구독 중. 같은 봇 DM에서 바로 작업을 보내세요.'
    const chat = '본인이 만든 봇의 개인 채팅방'
    return platform + ' · ' + this.status.get(platform) + '\n1. 휴대폰에서 ' + chat + '을 열고 subscribe 를 보내세요.\n2. 봇이 준 /subscribe ' + platform + ' 코드 명령 전체를 이 Qwen 창에 붙여넣으세요.\n3. 구독 완료 후 같은 봇 DM에서 작업을 보내세요. 연결 확인은 /subscribe status 입니다.'
  }

  async close() {
    this.closed = true
    await Promise.allSettled(this.pending.values())
    await Promise.allSettled([...this.live.keys()].map(p => this.stop(p)))
  }
}
