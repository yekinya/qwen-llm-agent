// A tree lives for one owner turn. Messages on this bus contain coordination
// metadata only. File contents and model transcripts belong to individual jobs.
import { testStage, type TestEvidence } from './workerProtocol.ts'
import { AsyncLocalStorage } from 'node:async_hooks'

export type JobSpec = {
  id: string
  title: string
  brief: string
  lane?: string
  step?: string
  writes?: string[]
  after?: string[]
  topics?: string[]
  tools?: string[]
  childCount?: number
  childIds?: string[]
  plannedChildren?: JobSpec[]
  delegate?: boolean
  priority?: number
}
type Phase = '대기' | '진행' | '완료' | '실패' | '차단' | '취소'
export type Job = {
  key: string; parent: string; title: string; topics: string[]; after: string[]
  depth: number; phase: Phase; detail: string; reported: boolean; thread?: string
  projectChecks?: boolean; testCount?: number; buildPassed?: boolean; runChecks?: boolean
  testStage?: 'red' | 'green'; testEvidence?: TestEvidence; protocolRetries?: number
  testsObserved?: boolean
  handoffLine?: string; spec: JobSpec; attempt: number; release?: () => void; childrenActive?: boolean; interrupted?: string; handoffOnly?: boolean
}
export type ThreadEvent = {
  seq: number; key: string; parent: string; title: string; phase: Phase
  detail: string; reported: boolean; thread?: string
}
type Scope = {tree: ThreadPlan; job: Job; call: string}
const scope = new AsyncLocalStorage<Scope>()
export const workerScope = () => scope.getStore()
export const compactLine = (value: string, limit: number) =>
  value.replace(/[\p{Cc}\p{Cf}\s]+/gu, ' ').trim().slice(0, limit)

// Reserve the final inference for a receipt without increasing the turn limit.
export function workerBudget(job: Job, turn: number, limit?: number) {
  if (!limit || limit < 2) return ''
  if (turn >= limit) {
    job.handoffOnly = true
    return 'Final turn. No tools. Reply only DONE: verified outcome, or BLOCKED: last progress, concrete blocker and remaining work. Never mark unfinished work DONE.'
  }
  return limit - turn <= 5 ? 'Only ' + (limit - turn) + ' tool turns remain. Finish the essential work and report. Do not repeat checks.' : ''
}

export function interruptWorker(job: Job, reason: string) {
  job.interrupted ??= reason + ' · 마지막 진행 ' + compactLine(job.detail, 100)
}

export function jobAllowsTool(job: Job, name: string) {
  if (job.handoffOnly) return false
  if (name === 'PlanWork' && (job.depth >= 3 || job.spec.delegate === false)) return false
  if (name === 'PlanWork' && job.spec.delegate) return true
  return job.spec.tools === undefined || job.spec.tools.includes(name)
}

class Slots {
  private active = 0
  private waiting: {priority: number; start: () => void}[] = []
  private readonly limit: number
  constructor(limit: number) { this.limit = limit }
  take(priority: number, signal: AbortSignal): Promise<() => void> {
    signal.throwIfAborted()
    return new Promise((resolve, reject) => {
      const entry = {priority, start: () => {
        signal.removeEventListener('abort', cancel)
        this.active++
        let held = true
        resolve(() => {
          if (!held) return
          held = false
          this.active--
          setImmediate(() => this.drain())
        })
      }}
      const cancel = () => {
        this.waiting = this.waiting.filter(item => item !== entry)
        reject(signal.reason)
      }
      signal.addEventListener('abort', cancel, {once:true})
      this.waiting.push(entry)
      this.waiting.sort((a,b) => b.priority - a.priority)
      queueMicrotask(() => this.drain())
    })
  }
  private drain() {
    while (this.active < this.limit && this.waiting.length) this.waiting.shift()!.start()
  }
}

export function validatePlan(specs: JobSpec[], available = new Set<string>()) {
  const jobs = new Map(specs.map(spec => [spec.id, spec]))
  if (!specs.length || specs.length > 12 || jobs.size !== specs.length) throw Error('계획은 서로 다른 작업 ID 1~12개가 필요합니다.')
  const done = new Set<string>(), visiting = new Set<string>()
  function visit(id: string) {
    if (done.has(id) || (available.has(id) && !jobs.has(id))) return
    if (visiting.has(id)) throw Error('작업 의존성 순환 · ' + id)
    const job = jobs.get(id)
    if (!job) throw Error('알 수 없는 선행 작업 · ' + id)
    visiting.add(id)
    for (const dep of job.after ?? []) visit(dep)
    visiting.delete(id)
    done.add(id)
  }
  for (const id of jobs.keys()) visit(id)
}

// Planners may describe a whole tree in one call. Move explicitly owned
// definitions under their coordinator before any worker or model is started.
export function nestOwnedJobs(specs: JobSpec[], atRoot = false): JobSpec[] {
  const jobs = specs.map(s => ({...s}))
  const byId = new Map(jobs.map(job => [job.id,job]))
  if (byId.size !== jobs.length) throw Error('계획 안의 작업 ID는 고유해야 합니다.')
  const owners = new Map<string,string>()
  for (const parent of jobs) {
    const declared = parent.childIds ?? (parent.delegate ?
      /(?:자식|하위 작업|children|subworkers)\s*[(（]([\w, -]+)[)）]/i.exec(parent.brief)?.[1]?.split(/[, ]+/).filter(Boolean) : undefined)
    if (!declared?.length) continue
    const ids = new Set(declared)
    if (!parent.childIds && declared.some(id => !byId.has(id))) continue
    if (ids.size !== declared.length || ids.has(parent.id) || declared.some(id => !byId.has(id) || owners.has(id))) {
      throw Error('하위 작업 ID와 소유 관계를 확인하세요 · ' + parent.id)
    }
    if (parent.childCount && parent.childCount !== ids.size) throw Error('하위 작업 수 불일치 · ' + parent.id)
    parent.delegate = true
    parent.childCount = ids.size
    parent.after = parent.after?.filter(id => !ids.has(id))
    parent.plannedChildren = declared.map(id => byId.get(id)!)
    for (const id of ids) owners.set(id,parent.id)
  }
  // Resolve ownership first so validation is independent of declaration order.
  for (const job of jobs) {
    if (job.after?.some(dep => byId.has(dep) && owners.get(job.id) !== owners.get(dep))) {
      throw Error('계층 간 선행 의존성은 부모 작업을 통해 연결하세요 · ' + job.id)
    }
    const path = new Set<string>()
    let id: string | undefined = job.id
    while (id !== undefined) {
      if (path.has(id)) throw Error('하위 작업 소유 관계가 순환합니다.')
      path.add(id)
      id = owners.get(id)
    }
    if (job.plannedChildren) validatePlan(job.plannedChildren)
  }
  const roots = jobs.filter(s => !owners.has(s.id))
  if (atRoot && roots.some(s => s.id === 'main')) {
    const root = roots[0]!
    if (roots.length === 1 && root.plannedChildren?.length) return root.plannedChildren
    throw Error('main은 현재 오케스트레이터입니다. 직속 작업과 선행 관계를 직접 제출하세요.')
  }
  return roots
}

// If the model lists the parent's own join as an extra job, return that
// assignment to the parent. The original join brief is delivered after the
// actual children finish, including any requested verification.
export function separateParentJoin(specs: JobSpec[], expected?: number) {
  if (!expected || specs.length !== expected + 1) return {jobs:specs}
  const joins = specs.filter(s => s.after?.length === expected &&
    specs.every(other => other === s || (s.after!.includes(other.id) && !other.after?.includes(s.id))))
  if (joins.length !== 1) return {jobs:specs}
  validatePlan(specs)
  const join = joins[0]!
  return {jobs:specs.filter(s => s !== join), join:join.brief}
}

export class ThreadPlan {
  readonly jobs = new Map<string, Job>()
  private readonly slots: Slots
  private readonly inbox = new Map<string, Map<string, ThreadEvent>>()
  private readonly receipts = new Map<string, Map<string, Job>>()
  private seq = 0
  private rootActive = false
  private readonly publicDetail: (value: string) => string
  private readonly notify: (event: ThreadEvent) => void
  constructor(limit: number, notify: (event: ThreadEvent) => void = () => {}, publicDetail = (value: string) => value) {
    this.publicDetail = publicDetail
    this.notify = notify
    this.slots = new Slots(Math.max(1, Math.min(4, limit || 1)))
  }
  children(parent: string) {
    return [...(this.receipts.get(parent)?.values() ?? [])]
  }
  combinedHandoff() {
    const roots = this.children('main').filter(job => !job.key.startsWith('main/install-'))
    if (!roots.length || roots.some(job => job.phase !== '완료')) return
    const dependencies = new Set(roots.flatMap(job => job.after))
    const terminals = roots.filter(job => !dependencies.has(job.key))
    if (terminals.length !== 1 || !terminals[0]!.after.length) return
    const line = terminals[0]!.handoffLine
    if (line && !/^[-*#|]/.test(line) && !/[:：]$/.test(line)) return line
  }
  private relevant(worker: Job, job: Job) {
    return worker.key !== job.key && (worker.key === job.parent || worker.parent === job.key ||
      worker.after.includes(job.key) || job.after.includes(worker.key) ||
      worker.topics.some(topic => job.topics.includes(topic)))
  }
  update(job: Job, detail: string) {
    job.detail = compactLine(detail, 320)
    const event = {seq:++this.seq, key:job.key, parent:job.parent, title:job.title,
      phase:job.phase, detail:this.publicDetail(job.detail), reported:job.reported, thread:job.thread}
    this.notify(event)
    // Root fans out each change. Every active worker's subscription is
    // evaluated centrally; a slow reader keeps only the newest state per peer.
    for (const [key, box] of this.inbox) {
      const worker = this.jobs.get(key)!
      if (!this.relevant(worker, job)) continue
      box.delete(job.key)
      box.set(job.key, event)
      if (box.size > 8) box.delete(box.keys().next().value!)
    }
  }
  messages(job: Job) {
    const box = this.inbox.get(job.key)
    if (!box) return ''
    const all = [...this.jobs.values()]
    const counts = '전체 ' + all.length + ' · 진행 ' + all.filter(j => j.phase === '진행').length + ' · 부모 인계 ' + all.filter(j => j.reported).length
    // A bounded current snapshot survives more than one query iteration.
    return counts + '\n' + [...box.values()].map(e => e.key + ' ' + e.phase + ' · ' + compactLine(e.detail, 85)).join('\n')
  }
  async run(parent: Job | undefined, specs: JobSpec[], signal: AbortSignal,
    execute: (spec: JobSpec, job: Job, inputs: string) => Promise<string>) {
    signal.throwIfAborted()
    const depth = (parent?.depth ?? 0) + 1
    if (parent ? parent.childrenActive : this.rootActive) throw Error('이 스레드에서 하위 계획이 이미 진행 중입니다.')
    if (parent?.spec.delegate === false) throw Error('직접 수행하도록 지정된 작업입니다.')
    if (parent?.spec.childCount && !this.children(parent.key).length && specs.length !== parent.spec.childCount) {
      throw Error('이 작업은 정확히 ' + parent.spec.childCount + '개 독립 하위 작업을 한 번에 배정해야 합니다.')
    }
    const owner = parent?.key ?? 'main'
    const path = (id: string) => owner + '/' + id
    const existing = [...this.jobs.values()].filter(j => j.parent === owner)
    const retrying = new Set(specs.map(s => path(s.id)))
    // A corrected job unlocks only descendants blocked by that failure.
    for (let count = -1; count !== retrying.size;) {
      count = retrying.size
      for (const job of existing) if (job.phase === '차단' && !retrying.has(job.key) && job.after.some(k => retrying.has(k))) {
        specs = [...specs, job.spec]
        retrying.add(job.key)
      }
    }
    validatePlan(specs, new Set(existing.map(j => j.spec.id)))
    const added = specs.filter(s => !this.jobs.has(path(s.id))).length
    if (depth > 3 || this.jobs.size + added > 32) throw Error('작업 트리 한도 · 최대 3단계, 전체 32개입니다.')
    for (const spec of specs) {
      const prev = this.jobs.get(path(spec.id))
      if (prev && (!['실패','차단'].includes(prev.phase) || prev.attempt >= 2)) {
        throw Error('이미 처리한 작업 · ' + prev.key + ' · ' + prev.phase)
      }
    }
    let receipts = this.receipts.get(owner)
    if (!receipts) this.receipts.set(owner, receipts = new Map())
    const nodes = specs.map(spec => {
      const key = path(spec.id)
      const prev = this.jobs.get(key)
      const job: Job = {key, spec, testStage:prev?.testStage ?? testStage(spec),
        attempt:prev?.phase === '차단' ? prev.attempt : (prev?.attempt ?? 0) + 1, parent:owner, title:spec.title, depth, reported:false,
        topics:spec.topics ?? [], after:(spec.after ?? []).map(path), phase:'대기', detail:''}
      this.jobs.set(job.key, job)
      receipts.delete(key)
      this.update(job, '작업 등록')
      return job
    })
    if (parent) {
      parent.childrenActive = true
      parent.release?.()
      parent.release = undefined
      this.update(parent, '하위 작업 ' + nodes.length + '개 대기')
    }
    if (!parent) this.rootActive = true
    const pending = new Set(nodes)
    const running = new Map<Job, Promise<void>>()
    const finish = (job: Job, phase: Phase, detail: string) => {
      job.phase = phase
      this.update(job, detail)
      // Delivery to the immediate parent's join table is distinct from
      // execution completion. Both transitions are observable at the root.
      receipts.set(job.key, job)
      job.reported = true
      this.update(job, detail)
    }
    const work = async (job: Job) => {
      const spec = job.spec
      try {
        job.release = await this.slots.take(spec.priority ?? 0, signal)
        signal.throwIfAborted()
        job.phase = '진행'
        const box = new Map<string, ThreadEvent>()
        for (const peer of [...this.jobs.values()].filter(p => this.relevant(job, p)).slice(-8)) {
          box.set(peer.key, {seq:this.seq,key:peer.key,parent:peer.parent,title:peer.title,phase:peer.phase,detail:this.publicDetail(peer.detail),reported:peer.reported,thread:peer.thread})
        }
        this.inbox.set(job.key, box)
        this.update(job, spec.title)
        const inputs = job.after.map(key => key + ' · ' + this.jobs.get(key)!.detail).join('\n')
        const detail = await scope.run({tree:this, job, call:'plan_' + crypto.randomUUID()}, () => execute(spec, job, inputs))
        signal.throwIfAborted()
        if (job.interrupted) throw Error(job.interrupted)
        const incomplete = this.children(job.key).find(child => child.phase !== '완료')
        if (incomplete) throw Error('하위 작업 미완료')
        finish(job, '완료', detail)
      } catch (error) {
        const child = this.children(job.key).find(j => j.phase === '실패')
          ?? this.children(job.key).find(j => j.phase !== '완료')
        const reason = job.interrupted || (error instanceof Error ? error.message : String(error))
        const cause = child && child.key + ' · ' + child.phase + ' · ' + child.detail
        finish(job, signal.aborted ? '취소' : '실패', signal.aborted ? '사용자 중단' :
          cause ? compactLine(reason, 125) + ' / ' + cause : reason)
      } finally {
        this.inbox.delete(job.key)
        job.release?.()
        job.release = undefined
      }
    }
    try {
      while (pending.size || running.size) {
        let terminalChange = false
        for (const job of [...pending]) {
          const deps = job.after.map(key => this.jobs.get(key)!)
          if (!signal.aborted && deps.some(dep => !dep.reported)) continue
          pending.delete(job)
          const failed = deps.find(dep => dep.phase !== '완료')
          if (signal.aborted || failed) {
            terminalChange = true
            finish(job, signal.aborted ? '취소' : '차단', failed ? '선행 작업 ' + failed.key + ' · ' + failed.phase : '사용자 중단')
          } else running.set(job, work(job).finally(() => running.delete(job)))
        }
        if (!terminalChange && running.size) await Promise.race(running.values())
      }
    } finally {
      if (!parent) this.rootActive = false
      if (parent) {
        parent.childrenActive = false
        if (!signal.aborted) parent.release = await this.slots.take(0, signal)
      }
    }
    signal.throwIfAborted()
    return nodes
  }
}
