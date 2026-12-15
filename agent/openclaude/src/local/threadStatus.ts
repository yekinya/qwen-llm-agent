import { checkBottlenecks, currentTask, setTaskWaiting } from './taskReview.js'
import { ownerProgress } from './ownerProgress.ts'
import { closeSync, constants, fstatSync, openSync, readFileSync, readdirSync, realpathSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { randomUUID } from 'node:crypto'

const channel = process.env.QWEN4_THREAD_DIR
const tree = process.env.QWEN4_TREE || ''
export const sessionStart = Date.now()
const lease = 30_000
const recent = 60_000
type Phase = '대기' | '승인 대기' | '진행' | '완료' | '중단' | '오류'
type Activity = { parent?: string; depth?: number; id: string; title: string; phase: Phase; tool: string; start: number; end: number; slow?: boolean; progress?:string; stalled?:boolean; quietSince?:number; diagnostics?:boolean; incident?:string }
export type Thread = Activity & { channel: string; tree: string }
const jobs = new Map<string, Activity>()
let timer: ReturnType<typeof setInterval> | undefined
const clean = (s: unknown, limit: number) => typeof s === 'string'
  ? s.replace(/[\p{Cc}\p{Cf}]+/gu, ' ').replace(/\s+/gu, ' ').trim().slice(0, limit) : ''

function publish() {
  if (!channel) return
  const now = Date.now()
  for (const [id, job] of jobs) {
    if (id !== 'main' && job.end && now - job.end > recent) jobs.delete(id)
  }
  const main = jobs.get('main')
  const task = currentTask()
  const graph = task?.workTree
  if (main?.phase === '진행' && graph?.jobs.size) {
    const all = [...graph.jobs.values()]
    for (const node of all) {
      const row = node.thread && jobs.get(node.thread)
      if (row && node.phase === '진행') row.tool = node.childrenActive ? '하위 작업 인계 대기' : clean(node.detail, 50)
    }
    main.tool = '계획 ' + all.filter(j => j.reported).length + '/' + all.length + ' · 진행 ' + all.filter(j => j.phase === '진행').length
  }
  const outbox = process.env.QWEN4_OUTBOX!
  if(main && !main.end && main.start){
    const snapshot=(select?:(key:string,changed:number)=>boolean)=>ownerProgress.snapshot([...jobs.values()].some(j=>!j.end&&
      (j.phase==='승인 대기'||currentTask(j.id)?.waiting)),Date.now(),select)
    const activity=snapshot()
    main.quietSince=activity.changed
    main.diagnostics=Boolean(task?.recovery)
    main.incident=task?.recovery.latest
    // Separate from the progress cadence. A five-minute gap might start
    // at any point in the turn, even while another worker is producing output.
    if(task)void task.recovery.poll(snapshot,main.start,now).catch(()=>task.recovery.reportPollError())
    const active=[...jobs.values()].filter(job=>job.start && !job.end)
    const update=ownerProgress.tick({
      waiting:active.some(j=>j.phase==='승인 대기'||currentTask(j.id)?.waiting),
      workers:active.length-1, total:graph?.jobs.size,
      done:graph && [...graph.jobs.values()].filter(j=>j.reported).length,
      issues:task?.unresolved.size, files:task?.written.size,
    },now)
    if(update){
      main.progress=update.text
      main.stalled=update.stalled
      if(process.env.QWEN4_PROGRESS_STDERR==='1')process.stderr.write(update.text+'\n')
    }
  }
  checkBottlenecks(now)
  for (const job of jobs.values()) if (currentTask(job.id)?.slow) job.slow = true
  const temp = join(outbox, randomUUID())
  try {
    writeFileSync(temp, JSON.stringify({ at: now, tree, jobs: [...jobs.values()] }), { mode: 0o600, flag: 'wx' })
    renameSync(temp, join(outbox, basename(channel) + '.status'))
  } catch {
    try { unlinkSync(temp) } catch {}
  }
}

export function openThreadStatus() {
  if (!channel || timer) return
  jobs.set('main', { id: 'main', title: '입력 대기', phase: '대기', tool: '', start: 0, end: 0 })
  publish()
  timer = setInterval(publish, 4000)
  timer.unref()

}

export function startJob(id: string, title: string, parent?: string) {
  if (!channel) return
  openThreadStatus()
  if(id==='main')ownerProgress.begin()
  jobs.set(id, { id, parent, depth:parent ? Math.min(4, (jobs.get(parent)?.depth ?? 0) + 1) : 0, title: clean(title, 100) || '요청 처리', phase: '진행', tool: '', start: Date.now(), end: 0 })
  publish()
}

export function toolActivity(id: string, tool: string) {
  const job = jobs.get(id)
  if (!job || job.phase !== '진행' || job.tool === tool) return
  job.tool = clean(tool, 50)
  publish()
}

export function waitForApproval(id: string, waiting: boolean) {
  setTaskWaiting(id, waiting)
  const job = jobs.get(id)
  if (!job || job.phase !== (waiting ? '진행' : '승인 대기')) return
  job.phase = waiting ? '승인 대기' : '진행'
  if(!waiting)ownerProgress.phase(id,'승인 처리 후 재개')
  publish()
}

export function finishJob(id: string, phase: Phase) {
  const job = jobs.get(id)
  if (!job || (job.phase !== '진행' && job.phase !== '승인 대기')) return
  job.phase = phase
  job.end = Date.now()
  ownerProgress.stop(id)
  delete job.progress
  delete job.stalled
  delete job.quietSince
  delete job.incident
  if (id !== 'main' && phase === '완료') jobs.delete(id)
  publish()
}

function readChannel(dir: string, now: number): Thread[] {
  let fd: number | undefined
  try {
    if (realpathSync(dir) !== dir) return []
    fd = openSync(join(dir, 'status.json'), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    const stat = fstatSync(fd)
    if (!stat.isFile() || stat.nlink !== 1 || stat.size > 128 * 1024) return []
    const data = JSON.parse(readFileSync(fd, 'utf8'))
    if (!Number.isFinite(data.at) || Math.abs(now - data.at) > lease || !Array.isArray(data.jobs)) return []
    return data.jobs.filter((j: Activity) => j && /^[\w-]{1,80}$/.test(j.id) &&
      ['대기', '진행', '승인 대기', '완료', '오류', '중단'].includes(j.phase) && Number.isFinite(j.start) && Number.isFinite(j.end) &&
      (!j.end || j.id === 'main' || now - j.end < recent)).map((j: Activity) => ({
      parent: clean(j.parent,80), depth:Math.max(0,Math.min(4,Number(j.depth) || 0)), id: j.id, title: clean(j.title, 100), phase: j.phase, tool: clean(j.tool, 50),
      start: j.start, end: j.end, slow: j.slow === true, tree: clean(data.tree, 80), channel: basename(dir),
      progress:clean(j.progress,300),stalled:j.stalled===true,
      incident:clean(j.incident,380),
    }))
  } catch { return [] } finally { if (fd !== undefined) closeSync(fd) }
}

export function listThreads(now = Date.now()): Thread[] {
  if (!channel) return []
  const root = dirname(channel)
  let rows: Thread[] = []
  try {
    rows = readdirSync(root, { withFileTypes: true }).filter(e => e.isDirectory() && /^[0-9a-f]{32}$/.test(e.name))
      .flatMap(e => readChannel(join(root, e.name), now))
  } catch {}
  const localChannel = basename(channel)
  rows = rows.filter(r => r.channel !== localChannel)
  rows.push(...[...jobs.values()].map(job => ({ ...job, channel: localChannel, tree })))
  return groupSessionThreads(rows, localChannel)
}

export function groupSessionThreads(rows: Thread[], currentChannel: string): Thread[] {
  const groups = new Map<string, Thread[]>()
  for (const row of rows) {
    const group = groups.get(row.channel)
    if (group) group.push(row)
    else groups.set(row.channel, [row])
  }
  const activity = (row: Thread) => row.phase === '진행' || row.phase === '승인 대기' ? 0 : row.phase === '대기' ? 1 : 2
  const sessions = [...groups.values()].map(threads => ({
    threads, channel: threads[0]!.channel, priority: Math.min(...threads.map(activity)),
    lastStart: Math.max(...threads.map(t => t.start)),
  }))
  sessions.sort((a, b) => Number(b.channel === currentChannel) - Number(a.channel === currentChannel) ||
    a.priority - b.priority || b.lastStart - a.lastStart || a.channel.localeCompare(b.channel))
  return sessions.flatMap(({threads}) => {
    const sorted = threads.sort((a,b) => Number(b.id === 'main') - Number(a.id === 'main') ||
      activity(a) - activity(b) || b.start - a.start || a.id.localeCompare(b.id))
    const seen = new Set<string>(), ordered: Thread[] = []
    function append(row: Thread) {
      if (seen.has(row.id)) return
      seen.add(row.id)
      ordered.push(row)
      for (const child of sorted) if (child.parent === row.id) append(child)
    }
    for (const row of sorted) append(row)
    return ordered
  })
}

export function elapsed(ms: number) {
  const secs = Math.max(0, Math.floor(ms / 1000))
  return [Math.floor(secs / 3600), Math.floor(secs / 60) % 60, secs % 60].map(n => String(n).padStart(2, '0')).join(':')
}

export function threadLabels(r: Thread, now: number) {
  return {
    location: r.tree ? 'worktree ' + r.tree + ' / ' : '',
    kind: r.id === 'main' ? 'main' : 'agent ' + r.id.slice(-8),
    id: '#' + r.channel.slice(0, 6),
    phase: r.phase + (r.slow ? ' (병목 점검)' : ''),
    duration: r.start ? ' ' + elapsed((r.end || now) - r.start) : '',
  }
}

export function describeThread(r: Thread, now: number) {
  const { location, kind, id, phase, duration } = threadLabels(r, now)
  return location + kind + ' ' + id + ' · ' + phase + duration + ' · ' + r.title + (r.tool ? ' · ' + r.tool : '') + (r.progress?'\n  '+r.progress:'') + (r.incident?'\n  '+r.incident:'')
}
