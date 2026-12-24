import { execFile } from 'node:child_process'
import { randomUUID, type UUID } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import type { Message } from '../types/message.js'
import { enqueue } from '../utils/messageQueueManager.js'
import { listThreads } from './threadStatus.js'
import { getContentText } from '../utils/messages.js'

const run = promisify(execFile)
const idPattern = '[A-Za-z0-9][A-Za-z0-9._-]{0,79}'
const usage = '/worktree new [local|git] [--id 이름] 작업 · /worktree add ID 작업 · /worktree merge ID · /worktree list'

export function worktreeRoute(raw: string): string | undefined {
  const merge = raw.match(new RegExp('^#?(' + idPattern + ')\\s*워크트리(?:를|의|에)?\\s*(?:메인(?:에|으로)?\\s*)?(?:머지|병합)(?:해\\s*줘|해|하기)?[.!]?$', 'i'))
  if (merge) return '/worktree merge ' + merge[1]
  const named = raw.match(new RegExp('^워크트리\\s+#?(' + idPattern + ')(?:에|에게)\\s+([\\s\\S]+)$', 'i'))
  if (named) return worktreeRoute(named[1] + ' 워크트리에 ' + named[2])
  const add = raw.match(new RegExp('^#?(' + idPattern + ')\\s*워크트리에\\s+([\\s\\S]+)$', 'i'))
  if (add) return '/worktree add ' + add[1] + ' ' + add[2]!.replace(/(?:을|를)?\s*추가해\s*줘[.!]?$/, '').trim()
  const create = raw.match(/^(.*?)(?:(로컬|깃|git|local)\s+)?워크트리로\s*(?:작업|진행)(?:해\s*줘|해|하기)(?:[.!]?\s*[:：]?\s*)([\s\S]*)$/is)
  if (!create) return
  const scope = [create[1]!.trim().replace(/^(?:이건|이거|이 작업(?:은|을)?|현재 작업(?:은|을)?)$/, ''), create[3]!.trim()].filter(Boolean).join('\n')
  return '/worktree new ' + (/^(git|깃)$/i.test(create[2] ?? '') ? 'git' : 'local') + ' ' + scope
}

function publish(path: string, value: object) {
  const tmp = path + '.' + randomUUID()
  writeFileSync(tmp, JSON.stringify(value), { flag: 'wx', mode: 0o600 })
  renameSync(tmp, path)
}

async function startTerminal(tree: string) {
  const prefix = join(process.env.QWEN4_OUTBOX!, process.env.QWEN4_CHANNEL + '-' + randomUUID() + '.start')
  publish(prefix, { tree })
  const reply = prefix + '.reply'
  for (let i = 0; i < 200; i++) {
    if (existsSync(reply)) {
      const result = JSON.parse(readFileSync(reply, 'utf8'))
      unlinkSync(reply)
      if (!result.ok) throw Error(result.error)
      return
    }
    await delay(100)
  }
  throw Error('터미널 기동 응답 대기 시간이 초과됐습니다. 해당 폴더에서 qwen을 열면 대기 작업을 이어갑니다.')
}

export async function manageWorktree(args: string, messages: Message[]): Promise<string> {
  if (process.env.QWEN4_TREE) return '워크트리 생성·작업 추가·병합은 메인 세션에서 실행하세요.'
  const root = process.env.QWEN4_WORKSPACE!
  const stores = [join(root, '.agent/worktree'), join(root, '.qwen-worktrees')]
  const locate = (name: string) => stores.map(store => join(store, name)).find(path => existsSync(join(path, '.ready')))
  const python = '/Library/Developer/CommandLineTools/usr/bin/python3'
  const helper = (name: string, ...argv: string[]) => run(python, ['-IB', join(process.env.QWEN4_AGENT_DIR!, name), ...argv], { cwd: root })
  const [action, ...argsv] = args.trim().split(/\s+/)
  try {
    if (action === 'list' || !action) {
      const names = new Set(stores.flatMap(store => existsSync(store) ? readdirSync(store).filter(s => locate(s)) : []))
      return [[...names].sort().join(' · ') || '등록된 워크트리 없음', usage].join('\n')
    }
    if (!['new','add','merge'].includes(action)) return usage
    const mode = action === 'new' && ['local','git'].includes(argsv[0]!) ? argsv.shift()! : 'local'
    let id: string | undefined
    if (action === 'new' && argsv[0] !== '--id') id = 'wt-' + randomUUID().slice(0, 8)
    else {
      if (action === 'new') argsv.shift()
      id = argsv.shift()
    }
    if (action !== 'new') id = id?.replace(/^#/, '')
    if (!id || !new RegExp('^' + idPattern + '$').test(id)) return usage
    if (action !== 'new' && !locate(id) && /^[0-9a-f]{6,32}$/i.test(id)) {
      const prefix = id.toLowerCase()
      const matches = new Set(listThreads().filter(t => t.tree && t.channel.startsWith(prefix)).map(t => t.tree))
      if (matches.size !== 1) return '스레드 ID에 해당하는 워크트리를 하나로 정할 수 없습니다. /worktree list에서 작업 ID를 확인하세요.'
      id = [...matches][0]!
    }
    if (action === 'merge') return argsv.length ? usage : (await helper('worktree/merge-tree.py', id)).stdout.trim()
    if (action === 'new') await helper('worktree/prepare-tree.py', id, mode)
    const version = locate(id)
    if (!version || realpathSync(version) !== version) return '워크트리를 찾을 수 없습니다 · ' + id
    const inbox = join(version, 'tasks')
    mkdirSync(inbox, { recursive: true, mode: 0o700 })
    if (realpathSync(inbox) !== inbox) throw Error('작업 대기열 경로를 확인하세요.')
    // Preserve pasted multiline instructions after parsing the management prefix.
    let task = ''
    if (argsv.length) {
      const consumed = args.trim().split(/\s+/).length - argsv.length
      task = args.trim().replace(new RegExp('^(?:\\S+\\s+){' + consumed + '}'), '')
    }
    if (!task && action === 'new') {
      const previous = messages.findLast(m => m.type === 'user' && !m.isMeta && getContentText(m.message.content).trim() && !/^\s*[</]/.test(getContentText(m.message.content)))
      if (previous?.type === 'user') {
        task = getContentText(previous.message.content)
        const reply = messages.slice(messages.indexOf(previous) + 1).findLast(m => m.type === 'assistant'
          && m.message.content.some(block => block.type === 'text'))
        if (reply?.type === 'assistant') {
          const context = reply.message.content.flatMap(b => b.type === 'text' ? [b.text] : []).join('\n')
          task += '\n\n메인 세션의 최근 답변\n' + context.slice(-6000)
        }
      }
    }
    if (!task && action === 'add') return usage
    if (task) {
      const uuid = randomUUID()
      publish(join(inbox, Date.now() + '-' + uuid + '.json'), { uuid, task })
    }
    await startTerminal(id)
    return [id + (task ? ' · 작업 대기열에 등록' : ' · 입력 대기'), join(version, 'work')].join('\n')
  } catch (error) {
    return '워크트리 오류 · ' + (error instanceof Error ? error.message : String(error))
  }
}

// Deliver one task at a time. Mark it received only after the conversation
// contains its user message, so a restart can replay an unconsumed request.
export function watchWorktreeTasks(getMessages: () => Message[], busy: () => boolean) {
  const inbox = process.env.QWEN4_TASK_INBOX
  if (!inbox) return
  const ledger = join(process.env.QWEN4_WORKSPACE!, '.agent/cli/worktree-receipts')
  const seen = new Set(existsSync(ledger) ? readFileSync(ledger, 'utf8').split('\n') : [])
  let pending: UUID | undefined
  let processedDirectoryTime: bigint | undefined
  const received = (id: UUID) => getMessages().some(m => (m.type === 'user' && m.uuid === id)
    || (m.type === 'attachment' && m.attachment.type === 'queued_command' && m.attachment.source_uuid === id))
  function acknowledge(id: UUID) {
    if (!seen.has(id)) appendFileSync(ledger, id + '\n', { mode: 0o600 })
    seen.add(id)
    if (pending === id) pending = undefined
  }
  function tick() {
    if (!existsSync(inbox!)) return
    if (pending) {
      if (!received(pending)) return
      acknowledge(pending)
    }
    if (busy()) return
    const directoryTime = statSync(inbox!, { bigint: true }).mtimeNs
    if (directoryTime === processedDirectoryTime) return
    for (const file of readdirSync(inbox!).sort()) {
      const match = /^\d{13}-([0-9a-f-]{36})\.json$/.exec(file)
      if (!match || seen.has(match[1]!)) continue
      const { uuid, task } = JSON.parse(readFileSync(join(inbox!, file), 'utf8'))
      if (uuid !== match[1] || typeof task !== 'string' || !task.trim()) continue
      pending = uuid
      if (!received(uuid)) {
        enqueue({ mode: 'prompt', value: task, uuid, skipSlashCommands: true, onLocalResult: () => acknowledge(uuid) })
      }
      return
    }
    processedDirectoryTime = directoryTime
  }
  const timer = setInterval(tick, 750)
  return () => clearInterval(timer)
}
