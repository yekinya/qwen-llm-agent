// The REPL side of work contexts. Each owner request goes to the context of its concern:
// the current conversation, another context's conversation (switched in when the screen is free),
// or a new one. While the screen is busy with one context, a request for another runs in the
// background as a separate run of that context's conversation, so the two never write one transcript.
import { spawn, type ChildProcess } from 'node:child_process'
import { getSessionId } from '../bootstrap/state.js'
import { latestOutcome } from './taskReview.ts'
import { sealFor } from './privacy.mjs'
import { desktopFor } from './desktop.mjs'
import { load, save, route, create, note, bySession, byId, describe, aboutWork, newSession } from './taskContext.mjs'

type Task = { id: string; title: string; session: string; state?: string; result?: string; requests?: string[]; count?: number; fresh?: boolean; updated?: number }
export type Decision =
  | { kind: 'stay'; task: Task; note?: string }
  | { kind: 'switch'; task: Task; note: string }
  | { kind: 'new'; title: string; note: string }
  | { kind: 'background'; task: Task; note: string }
  | { kind: 'queued'; task: Task; note: string }
  | { kind: 'off' }

export function contextsOn() {
  return Boolean(process.env.QWEN4_WORKSPACE) && process.env.QWEN4_CONTEXTS !== 'off' && !process.env.QWEN4_TREE && !process.env.QWEN4_SHARED_SESSION
}

const plain = (s: string) => s.replace(/\s+/g, ' ').trim()
function outcome(session: string) {
  const text = latestOutcome(session)
  return /기록된 작업 결과가 없습니다|이전 형식의 기록/.test(text) ? undefined : plain(text).slice(0, 400)
}
const label = (t: Task) => '#' + t.id + ' ' + t.title

// The context a request belongs to. `busy`: the screen is running a turn; `empty`: the conversation has no messages yet.
export async function decide(input: string, { busy, empty }: { busy: boolean; empty: boolean }): Promise<Decision> {
  if (!contextsOn()) return { kind: 'off' }
  const registry = load()
  const session = getSessionId()
  let current = bySession(registry, session) as Task | undefined
  registry.current = current?.id ?? null
  if (current && !busy) {
    // The screen is free: the turn of the current context has ended.
    const result = outcome(session)
    if (result) current.result = result
    if (current.state === 'running') current.state = result ? 'done' : 'idle'
  }
  // "작업하던게 뭐있지?" is about the contexts themselves: it stays here and is answered from the registry.
  if (current && aboutWork(input)) return { kind: 'stay', task: current }
  const pick = await route(input, registry)
  if (pick.task && pick.task === current) {
    note(current, input); current.state = 'running'; current.count = (current.count || 0) + 1
    save(registry)
    return { kind: 'stay', task: current }
  }
  if (pick.create) {
    // A conversation not yet in the registry (a fresh one, or one from before contexts) becomes this context.
    if (!current && (empty || !registry.tasks.length)) {
      const task = create(registry, { title: pick.create.title, session, request: input }) as Task
      task.state = 'running'; task.count = 1; registry.current = task.id
      save(registry)
      return { kind: 'stay', task, note: '작업 맥락 · ' + label(task) + ' (새 작업)' }
    }
    if (busy) {
      const task = create(registry, { title: pick.create.title, session: newSession(), request: input }) as Task
      task.fresh = true; task.state = 'queued'; task.count = 1
      save(registry)
      return { kind: 'background', task, note: '새 작업 ' + label(task) + ' · 지금 화면의 작업이 진행 중이라 백그라운드에서 시작합니다' }
    }
    save(registry)
    return { kind: 'new', title: pick.create.title, note: '새 작업 맥락으로 전환' + (current ? ' · ' + label(current) + ' 은(는) 그대로 남습니다' : '') }
  }
  const task = pick.task as Task
  note(task, input); task.count = (task.count || 0) + 1
  if (running.has(task.id)) {
    queue.push({ id: task.id, prompt: input })
    save(registry)
    return { kind: 'queued', task, note: label(task) + ' 은(는) 백그라운드에서 진행 중입니다 · 이 요청은 그 작업이 끝나면 이어서 처리합니다' }
  }
  if (busy) {
    task.state = 'queued'
    save(registry)
    return { kind: 'background', task, note: label(task) + ' 작업으로 이어서 처리합니다 · 지금 화면의 작업이 진행 중이라 백그라운드에서 실행합니다' }
  }
  task.state = 'running'
  save(registry)
  return { kind: 'switch', task, note: '작업 맥락 전환 → ' + label(task) + ' (이전 요청 ' + Math.max(0, (task.requests?.length || 1) - 1) + '건 이어서)' }
}

// After the screen switched to a new conversation: that conversation becomes the new context.
export function registerNew(title: string, input: string) {
  const registry = load()
  const task = create(registry, { title, session: getSessionId(), request: input }) as Task
  task.state = 'running'; task.count = 1; registry.current = task.id
  save(registry)
  return task
}

// ── Background runs ────────────────────────────────────────────────
const running = new Map<string, ChildProcess>()
const queue: { id: string; prompt: string }[] = []
const LANES = 1 // the model serves two requests at once: the screen and one background run
let notify: (text: string, level?: 'info' | 'warning') => void = () => {}
export function onBackgroundNotice(fn: typeof notify) { notify = fn }

function childArgs(session: string, fresh: boolean) {
  const args = process.argv.slice(2), out: string[] = []
  for (let i = 0; i < args.length; i++) {
    const a = args[i]!
    if (['-c', '--continue', '--fork-session', '-p', '--print'].includes(a)) continue
    if (['-r', '--resume', '--session-id', '--output-format', '--input-format'].includes(a)) { i++; continue }
    if (/^--(?:resume|session-id|output-format|input-format)=/.test(a)) continue
    out.push(a)
  }
  return [process.argv[1]!, ...out, ...(fresh ? ['--session-id', session] : ['--resume', session]), '-p', '--output-format', 'json']
}

export function runInBackground(task: Task, prompt: string) {
  if (running.size >= LANES) { queue.push({ id: task.id, prompt }); return false }
  const registry = load()
  const row = byId(registry, task.id) as Task | undefined
  if (!row) return false
  const fresh = Boolean(row.fresh)
  row.state = 'background'; delete row.fresh; row.updated = Date.now()
  save(registry)
  const env: NodeJS.ProcessEnv = { ...process.env, QWEN4_CONTEXT_RUN: row.id }
  const seal = sealFor(), desktop = desktopFor()
  if (seal) env.QWEN4_PRIVATE_ENDPOINT = seal
  if (desktop) env.QWEN4_LIFE_ENDPOINT = desktop
  const child = spawn(process.execPath, childArgs(row.session, fresh), { cwd: process.cwd(), env, stdio: ['pipe', 'pipe', 'ignore'] })
  running.set(row.id, child)
  let out = ''
  child.stdout!.on('data', d => { if (out.length < 2_000_000) out += d })
  child.stdin!.end(prompt)
  const finish = (code: number | null) => {
    if (!running.has(row.id)) return
    running.delete(row.id)
    let result = '', failed = code !== 0
    try { const data = JSON.parse(out.trim().split('\n').pop() || '{}'); result = String(data.result ?? ''); failed = failed || data.is_error === true } catch {}
    const latest = load()
    const done = byId(latest, row.id) as Task | undefined
    if (done) {
      done.state = failed ? 'failed' : 'done'
      done.result = plain(result).slice(0, 400) || (failed ? '실행이 끝났지만 결과를 받지 못했습니다' : '')
      done.updated = Date.now()
      save(latest)
    }
    notify((failed ? '백그라운드 작업 실패 · ' : '백그라운드 작업 완료 · ') + label(row) + (result ? '\n' + plain(result).slice(0, 300) : '') +
      '\n이 작업을 보거나 이어서 하려면 /task ' + row.id, failed ? 'warning' : 'info')
    const next = queue.findIndex(q => !running.has(q.id))
    if (next >= 0) {
      const [item] = queue.splice(next, 1)
      const target = byId(load(), item!.id) as Task | undefined
      if (target) runInBackground(target, item!.prompt)
    }
  }
  child.on('exit', finish)
  child.on('error', () => finish(1))
  return true
}
export const backgroundRunning = (id: string) => running.has(id)
process.on('exit', () => { for (const child of running.values()) child.kill() })

// ── /task ──────────────────────────────────────────────────────────
export function taskCommand(args: string, busy: boolean): { text: string; switchTo?: Task; fresh?: string } {
  const registry = load()
  const here = bySession(registry, getSessionId()) as Task | undefined
  registry.current = here?.id ?? null
  if (here && !busy && here.state === 'running') {
    const result = outcome(getSessionId())
    if (result) here.result = result
    here.state = result ? 'done' : 'idle'
    save(registry)
  }
  const words = args.trim()
  if (!words || words === 'list' || words === '목록')
    return { text: '작업 맥락 (최근 순)\n' + describe(registry) + '\n\n/task 번호 · 그 작업으로 전환   /task new 제목 · 새 작업 시작' }
  const fresh = /^(?:new|새)\s*(.*)$/i.exec(words)
  if (fresh) {
    if (busy) return { text: '지금 작업이 진행 중입니다 · 끝난 뒤 /task new 로 새 작업을 시작하세요 (그냥 새 요청을 보내면 백그라운드로 시작됩니다)' }
    return { text: '새 작업 맥락을 시작합니다', fresh: fresh[1] || '새 작업' }
  }
  const task = byId(registry, words.replace(/^#/, '')) as Task | undefined
  if (!task) return { text: '그런 번호의 작업이 없습니다 · /task 로 목록을 보세요' }
  if (task.id === registry.current) return { text: '이미 ' + label(task) + ' 작업입니다' }
  if (running.has(task.id)) return { text: label(task) + ' 은(는) 백그라운드에서 진행 중입니다 · 끝나면 알려 드립니다' }
  if (busy) return { text: '지금 작업이 진행 중입니다 · 끝난 뒤 /task ' + task.id + ' 로 전환하세요' }
  return { text: '작업 맥락 전환 → ' + label(task), switchTo: task }
}
