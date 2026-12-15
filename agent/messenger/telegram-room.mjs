import {randomUUID} from 'node:crypto'
import {MessengerSession, keyOf} from './session.mjs'

const normalize = text => text.normalize('NFC').toLowerCase()

// Every approved project evaluates the same event. Rejected prompts never
// enter a model context, tool queue or transcript.
export class TelegramProject extends MessengerSession {
  constructor({name, key}, keywords = []) {
    super(['telegram'])
    this.name = name
    this.key = key
    this.label = name + '#' + key.slice(0, 6)
    this.keywords = keywords
  }

  evaluate(input, target) {
    if (target) {
      if (normalize(this.label) === target) return 4
      return normalize(this.name) === target ? 3 : 0
    }
    const text = normalize(input)
    const mentions = term => {
      const safe = normalize(term).replace(/[.*+?^$(){}|[\]\\]/g, '\\$&')
      return new RegExp('(?:^|[^\\p{L}\\p{N}_.-])' + safe +
        '(?:에서|으로|을|를|의|에|은|는|이|가|와|과|로|도)?(?=$|[^\\p{L}\\p{N}_-])','u').test(text)
    }
    if (mentions(this.name)) return 2
    return this.keywords.some(mentions) ? 1 : 0
  }
}

export class TelegramRoom {
  constructor(bot) {
    this.bot = bot
    this.projects = new Set()
    this.pairing = new MessengerSession(['telegram'])
    this.pairing.select(randomUUID())
    this.seen = new Set()
    this.pending = new Map()
  }

  revoke() {
    this.pairing.revoke('telegram')
    this.pending.clear()
    for (const p of this.projects) p.revoke('telegram')
  }

  control(p, action, args) {
    if (action === 'unsubscribe') return p.control(action,args)
    const code = (action === 'approve-code' ? args : args.trim().split(/\s+/)[1] || '').toUpperCase()
    const pair = this.pairing.pending.get(code)
    if (pair && (action === 'approve-code' || /^telegram\s+[\da-f]{12}$/i.test(args.trim()))) {
      this.pairing.pending.delete(code)
      p.pending.set(code, pair)
    }
    const result = p.control(action,args)
    if (!pair || !p.grants.has('telegram') || !result?.includes('구독 완료')) return result
    for (const other of this.projects) if (other !== p && other.key === p.key) other.revoke('telegram')
    return result + '\n프로젝트 · [' + p.label + '] · 휴대폰에서 /projects 로 연결 목록 확인'
  }

  async receive(dm) {
    if (this.seen.has(dm.id)) return
    if (this.seen.size >= 8192) this.seen.delete(this.seen.values().next().value)
    this.seen.add(dm.id)
    const input = dm.text.trim()
    if (!input) return
    if (/^\/?subscribe$/i.test(input) || input === '/start') return this.pairing.receive(dm)
    const live = [...this.projects].filter(p => p.id && p.grants.get('telegram')?.key === keyOf(dm))
    if (!live.length) return
    const labels = live.map(p => '[' + p.label + ']')
    const menu = '연결된 프로젝트\n' + labels.join('\n') + '\n예시 · ' + labels[0] + ' 테스트해줘'
    if (/^\/projects$/i.test(input)) return dm.reply(menu)
    const choice = /^\/(?:선택|입력)\s+([a-f0-9]{8})(?:\s|$)/.exec(input)
    if (choice) {
      const owners = live.filter(p => [...p.jobs.values()].some(j=>j.question?.code === choice[1]))
      if (owners.length !== 1) return dm.reply('유효한 선택 요청을 확인하세요.')
      return this.deliver(owners[0], dm, input)
    }
    const user = keyOf(dm)
    if (/^\/?unsubscribe$/i.test(input)) {
      for (const p of live) p.revoke('telegram')
      this.pending.delete(user)
      return dm.reply('이 DM의 프로젝트 구독을 모두 해제했습니다.')
    }
    const pick = /^\/project\s+(\w{8})\s+(\d+)$/.exec(input)
    if (pick) {
      const request = this.pending.get(user)
      const selected = request?.targets[Number(pick[2])-1]
      if (request?.code !== pick[1] || request.until <= Date.now() || !selected ||
          !live.includes(selected.p) || selected.grant !== selected.p.grants.get('telegram'))
        return dm.reply('선택이 만료되었습니다. 작업을 다시 보내세요.')
      this.pending.delete(user)
      return this.deliver(selected.p, dm, request.text)
    }
    const addressed = /^(?:\[([^\]\n]+)\]|@([^\s:：]+))\s*(?:[:：]\s*)?([\s\S]*)$/.exec(input)
    const target = addressed && normalize(addressed[1] || addressed[2])
    const task = addressed ? addressed[3].trim() : input
    if (!task) return dm.reply(menu)
    const scores = live.map(p => p.evaluate(task,target))
    const best = Math.max(...scores)
    if (target && !best) return dm.reply('해당 프로젝트가 연결되어 있지 않습니다.\n' + menu)
    const candidates = live.filter((_,i) => scores[i] === best)
    if (candidates.length === 1) return this.deliver(candidates[0], dm, task)
    if (task.length > 8000 || /^\/(?!result\b|unsubscribe$)/i.test(task)) return dm.reply(menu)
    for (const [key,value] of this.pending) if (value.until <= Date.now()) this.pending.delete(key)
    const code = randomUUID().slice(0,8)
    const targets = candidates.map(p => ({p,grant:p.grants.get('telegram')}))
    this.pending.set(user,{code, targets, text:task, until:Date.now()+300000})
    setTimeout(()=>{
      if (this.pending.get(user)?.code === code) this.pending.delete(user)
    },300000).unref()
    const commands = candidates.map((_,i)=>'/project ' + code + ' ' + (i+1))
    return dm.reply('어느 프로젝트에서 실행할까요? 5분 내에 번호를 선택하세요.\n' +
      candidates.map((p,i)=>(i+1)+'. '+p.label).join('\n'),
      {keyboard:commands.map(text=>[{text}]),resize_keyboard:true,one_time_keyboard:true})
  }

  deliver(project,dm,text) {
    return project.receive({...dm,text,reply:(answer,keyboard)=>
      dm.reply('[' + project.label + '] ' + answer,keyboard)})
  }
}

export function parseKeywords(input) {
  const list = [...new Set(normalize(input).match(/[\p{L}\p{N}_.-]+/gu) || [])]
  if (list.length > 12 || list.some(s => s.length > 48)) throw Error('keywords')
  return list
}
