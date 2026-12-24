import {newQuestion, receiveChoice, showQuestion} from './question.mjs'
// Each grant belongs to one visible REPL session, even in the shared Telegram core.
import { ownerReport } from '../openclaude/src/local/ownerReport.mjs'
import { randomBytes, randomUUID } from 'node:crypto'

const ttl = 5 * 60_000
const usage = '/subscribe telegram|slack 코드 · /subscribe status · /unsubscribe 플랫폼'
export const keyOf = m => JSON.stringify([m.platform, m.team, m.room, m.sender])

export class MessengerSession {
  constructor(platforms, clock = Date.now) {
    this.platforms = platforms
    this.clock = clock
    this.pending = new Map()
    this.grants = new Map()
    this.seen = new Map()
    this.jobs = new Map()
  }

  select(id) {
    if (id === this.id) return
    this.reset()
    this.id = id
  }

  revoke(platform) {
    this.grants.delete(platform)
    for (const [key, pair] of this.pending) if (pair.platform === platform) this.pending.delete(key)
    for (const [id, job] of this.jobs) if (job.platform === platform) {
      this.jobs.delete(id)
    }
  }

  reset() {
    for (const platform of this.platforms) this.revoke(platform)
    this.id = undefined
  }

  control(action, args) {
    if (action === 'approve-code') {
      const pair = this.pending.get(args.toUpperCase())
      return pair ? this.control('subscribe', pair.platform + ' ' + args) : null
    }
    const [platform, code, extra] = args.trim().split(/\s+/)
    if (action === 'subscribe' && (!platform || platform === 'status')) {
      return this.platforms.map(p => p + ' · ' + (this.grants.has(p) ? '구독 중' : '미구독 · 연결 안내는 /messenger ' + p)).join('\n')
    }
    if (extra || !this.platforms.includes(platform)) return usage
    if (action === 'unsubscribe' && !code) { this.revoke(platform); return platform + ' 구독을 해제했습니다.' }
    const pair = this.pending.get(code?.toUpperCase())
    if (action !== 'subscribe' || !pair || pair.platform !== platform || pair.expires <= this.clock()) return '인증 코드를 확인하세요. 봇 DM에서 subscribe를 보내 새 코드를 받을 수 있습니다.'
    this.revoke(platform)
    this.grants.set(platform, {key: pair.key, result: '', reply: pair.reply, since: this.clock()})
    return platform + ' 구독 완료 · 이제 같은 봇 DM에 작업을 입력하세요.'
  }

  async receive(m) {
    if (!this.id || !m || !this.platforms.includes(m.platform) || !m.sender || !m.room || !m.id || typeof m.text !== 'string') return
    const now = this.clock()
    for (const [id, expires] of this.seen) {
      if (expires > now) break
      this.seen.delete(id)
    }
    const eventKey = JSON.stringify([m.platform, m.team, m.room, m.id])
    if (this.seen.has(eventKey)) return
    if (this.seen.size >= 8192) this.seen.delete(this.seen.keys().next().value)
    this.seen.set(eventKey, now + 15 * 60_000)
    const key = keyOf(m)
    const input = m.text.trim()
    const grant = this.grants.get(m.platform)
    if (m.platform === 'telegram' && input === '/start') return m.reply('Qwen 세션을 연결하려면 subscribe를 보내세요.')
    if (/^\/?subscribe$/i.test(input)) {
      if (grant?.key === key) return m.reply('이 세션을 구독 중입니다.')
      for (const [code, p] of this.pending) {
        if (p.expires <= now) this.pending.delete(code)
        else if (p.key === key) return m.reply('Qwen 터미널에 입력하세요 · /subscribe ' + m.platform + ' ' + code)
      }
      if (this.pending.size >= 128) return
      const code = randomBytes(6).toString('hex').toUpperCase()
      this.pending.set(code, {platform: m.platform, key, reply: m.reply, expires: now + ttl})
      return m.reply('5분 안에 Qwen 터미널에 입력하세요 · /subscribe ' + m.platform + ' ' + code)
    }
    if (grant?.key !== key || !input) return
    if (/^\/?unsubscribe$/i.test(input)) { this.revoke(m.platform); return m.reply('구독을 해제했습니다.') }
    const page = /^\/?result(?:\s+(\d{1,3}))?$/i.exec(input)
    if (page) return m.reply(this.page(grant, Number(page[1] || 1)))
    const choice = /^\/(선택|입력)\s+([a-f0-9]{8})(?:\s+([\s\S]+))?$/.exec(input)
    if (choice) {
      const job = [...this.jobs.values()].find(j => j.key === key && j.state === 'running' && j.question?.code === choice[2])
      return receiveChoice(m, job, choice)
    }
    if (input.startsWith('/') || input.length > 8000) return m.reply('작업은 일반 텍스트로 8,000자 이내에서 입력하세요.')
    if (this.jobs.size >= 8) return m.reply('대기 중인 작업이 많습니다. 잠시 뒤 다시 보내세요.')
    const id = randomUUID()
    const job = {id, platform: m.platform, key, input, reply: m.reply, state: 'queued'}
    this.jobs.set(id, job)
  }

  async hubNotice(platform, at) {
    const grant = this.grants.get(platform)
    if (!grant?.reply || !Number.isSafeInteger(at) || at <= grant.since || at > this.clock()) return
    grant.since = at
    await grant.reply('새 업무 알림이 있습니다. 소유자 터미널에서 qwen life inbox로 확인하세요.')
  }

  next() {
    for (const job of this.jobs.values()) {
      job.state = 'running'
      return {id: job.id, text: job.input, platform: job.platform}
    }
    return null
  }

  async question(id, questionId, input) {
    const job = this.jobs.get(id)
    if (!job || job.state !== 'running' || this.grants.get(job.platform)?.key !== job.key) throw Error('inactive')
    let q = job.question
    if (q?.id !== questionId) {
      if (!input || (q && q.answer === null)) throw Error('no such question')
      q = newQuestion(input, questionId)
      job.question = q
      try { await showQuestion(job, q) }
      catch (err) { if (job.question === q) delete job.question; throw err }
    }
    return {answer: q.answer}
  }

  page(grant, page) {
    if (!grant.result) return '아직 완료된 답변이 없습니다.'
    // 1,950 Unicode scalars fit both platforms even when every character uses a surrogate pair.
    const chars = Array.from(grant.result)
    const length = 1950
    const count = Math.ceil(chars.length / length)
    if (page < 1 || page > count) return '답변 범위 · 1–' + count
    return chars.slice((page - 1) * length, page * length).join('') +
      (page < count ? '\n[' + page + '/' + count + '] 다음 · result ' + (page + 1) : '')
  }

  async finish(id, text) {
    const job = this.jobs.get(id)
    if (!job || job.state !== 'running') return
    this.jobs.delete(id)
    const grant = this.grants.get(job.platform)
    if (!grant || grant.key !== job.key) return
    const content = String(text || '텍스트 응답 없이 작업이 끝났습니다.')
    grant.result = ownerReport(content, job.input).trim()
    if (job.reply) await job.reply(this.page(grant, 1))
  }
}
