import { AsyncLocalStorage } from 'node:async_hooks'
import { ownerInput } from './privacy.mjs'
import { setTimeout as delay } from 'node:timers/promises'
import type { InstallQuestion } from './installChoice.js'
import { randomUUID, type UUID } from 'node:crypto'
import { getSessionId } from '../bootstrap/state.js'
import type { Message } from '../types/message.js'
import { enqueue, getCommandQueue, removeByFilter } from '../utils/messageQueueManager.js'

const port = process.env.QWEN4_MESSENGER_PORT
const key = process.env.QWEN4_MESSENGER_KEY
// Shell tools and plugins launched as subprocesses do not inherit the control credential.
delete process.env.QWEN4_MESSENGER_KEY
delete process.env.QWEN4_MESSENGER_PORT
/** True when the gateway started this CLI and can start it again (/reload). */
export const underGateway = () => !!(port && key)
type Job = {id: UUID; session: string; enqueuedAt: number; answer?: string}
let pending: Job | undefined
let pollDM = process.env.QWEN4_MESSENGER_DORMANT !== '1'

async function rpc(path: string, session: string, data: Record<string, unknown>) {
  const response = await fetch('http://127.0.0.1:' + port + '/' + path, {
    method: 'POST', headers: {authorization: 'Bearer ' + key, 'content-type': 'application/json'},
    body: JSON.stringify({...data, session}), signal: AbortSignal.timeout(path === 'manage' || (path === 'question' && data.question) ? 90000 : 2500),
  })
  if (!response.ok) throw new Error('gateway ' + response.status)
  return response.json()
}

async function manage(action: string, platform: string, token?: string): Promise<unknown> {
  if (!key) return '이 실행 방식에는 메신저 호스트가 없습니다. 작업 폴더의 Mac 셸에서 qwen --resume ' + getSessionId() + ' 로 이 대화를 여세요.'
  try {
    const session = getSessionId()
    await rpc('poll', session, {idle:false})
    const result = await rpc('manage', session, {action, platform, token})
    if (action !== 'disconnect') pollDM = true
    return result
  }
  catch { return '메신저 설정을 완료하지 못했습니다. 이 창에서 /subscribe status 로 확인하세요.' }
}

export type BotList = {bots:{id:string,username:string}[],selected?:string,warning?:string,environment?:boolean}

export async function telegramBots(): Promise<BotList | string> {
  return await manage('list','telegram') as BotList | string
}

export async function manageMessenger(action: string, platform: string, value?: string): Promise<string> {
  return await manage(action,platform,value) as string
}

export async function approveMessengerCode(input: string): Promise<string | null> {
  if (!key || !/^[a-f0-9]{12}$/i.test(input.trim())) return null
  try { return await rpc('control', getSessionId(), {action:'approve-code', args:input.trim()}) }
  catch { return '인증 코드를 확인할 수 없습니다. /subscribe status 로 연결을 점검하세요.' }
}

export async function messengerControl(action: string, args: string): Promise<string> {
  if (!key) return '같은 폴더에서 qwen messenger --resume ' + getSessionId() + ' 로 이 대화를 여세요.'
  try { return await rpc('control', getSessionId(), {action, args}) }
  catch { return '메신저 게이트웨이 연결을 확인한 후 다시 시도하세요.' }
}

export const isMessengerInput = (id?: string) => Boolean(id && pending?.session === getSessionId() && pending.id === id)

export function finishMessengerLocal(id: string, answer: string) {
  if (pending?.id === id && pending.session === getSessionId()) pending.answer = answer
}

const dmScope = new AsyncLocalStorage<() => Job | undefined>()

export function notifyPermissionDialog(tool: string) {
  const job = dmScope.getStore()?.()
  if (job) void rpc('permission-window', job.session, {id: job.id, tool}).catch(() => {})
}

export async function messengerAnswers(questions: InstallQuestion[], signal: AbortSignal) {
  const owner = dmScope.getStore()
  const job = owner?.()
  if (!job || !owner) return
  const answers: Record<string, string> = {}
  for (const question of questions) {
    const questionId = randomUUID()
    let send = true
    const until = Date.now() + 10 * 60_000
    while (true) {
      signal.throwIfAborted()
      if (owner() !== job || Date.now() > until) throw Error('메신저 선택 시간이 만료되었습니다.')
      const state = await rpc('question', job.session, {id: job.id, questionId, ...(send && {question})})
      if (owner() !== job || signal.aborted) throw Error('메신저 작업이 종료되었습니다.')
      if (typeof state.answer === 'string') { answers[question.question] = state.answer; break }
      send = false
      await delay(800, undefined, {signal})
    }
  }
  return answers
}

export function messengerTurn(messages: Message[]) {
  const job = pending
  if (!job || !isMessengerInput(job.id) || !messages.some(m => m.type === 'user' && m.uuid === job.id)) return
  let mixed = messages.some(m => m.type === 'user' && !m.isMeta && m.uuid !== job.id)
  let answer = ''
  return {
    run<T>(fn: () => Promise<T>) {
      return dmScope.run(() => !mixed && pending === job && job.answer === undefined && isMessengerInput(job.id) ? job : undefined, fn)
    },
    observe(event: Message) {
      if (event.type === 'attachment' && event.attachment.type === 'queued_command' && event.attachment.commandMode !== 'task-notification') mixed = true
      if (event.type !== 'assistant') return
      if (event.isApiErrorMessage) { if (!answer) answer = '모델 요청이 중단되었습니다. Qwen 터미널에서 확인하세요.'; return }
      if (event.message.content.some(b => b.type === 'tool_use')) { answer = ''; return }
      const text = event.message.content.filter(b => b.type === 'text').map(b => b.text).join('\n')
      if (text) {
        answer += (answer ? '\n' : '') + text
        if (answer.length > 128000) answer = answer.slice(0, 64000) + '\n' + answer.slice(-64000)
      }
    },
    finish(success: boolean) {
      if (pending !== job || job.answer !== undefined) return
      job.answer = !success ? '작업이 중단되었습니다. Qwen 터미널에서 확인하세요.' :
        mixed ? '다른 입력과 함께 처리되었습니다. 답변은 Qwen 터미널에서 확인하세요.' :
        answer || '텍스트 답변 없이 종료되었습니다. Qwen 터미널에서 확인하세요.'
    },
  }
}

export function watchMessenger(busy: () => boolean) {
  if (!key || !port) return
  let polling = false, disposed = false, selected = ''
  async function tick() {
    if (polling || disposed) return
    polling = true
    try {
      const session = getSessionId()
      if (pending && pending.session !== session) {
        removeByFilter(cmd => cmd.messenger === true)
        pending = undefined
      }
      if (pending && pending.answer === undefined && !busy() && Date.now() - pending.enqueuedAt > 2500 &&
          !getCommandQueue().some(cmd => cmd.uuid === pending?.id)) {
        pending.answer = '작업이 대기열에서 종료되었습니다. Qwen 터미널에서 확인하세요.'
      }
      if (pending?.answer !== undefined) {
        const done = pending
        await rpc('finish', session, {id: done.id, text: done.answer})
        if (pending === done) pending = undefined
      }
      if (disposed || session !== getSessionId()) return
      if (selected === session && (!pollDM || pending || busy())) return
      const job = await rpc('poll', session, {idle: !pending && !busy()})
      if (disposed || session !== getSessionId()) return
      selected = session
      if (job && !pending) {
        const local = {id: job.id as UUID, session, enqueuedAt: Date.now()}
        pending = local
        enqueue({mode: 'prompt', priority: 'later', messenger: true, uuid: local.id, value: await ownerInput(job.text),
          skipSlashCommands: true, onLocalResult: () => {
            if (pending === local && pending.answer === undefined) pending.answer = '로컬 설정 또는 훅에서 작업을 종료했습니다.'
          }})
      }
    } catch { /* A lost poll or completion is retried with the same job ID. */ }
    finally { polling = false }
  }
  void tick()
  const timer = setInterval(() => void tick(), 900)
  return () => { disposed = true; clearInterval(timer) }
}
