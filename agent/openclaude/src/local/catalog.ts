import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { LocalJSXCommandContext } from '../types/command.js'
import { createAssistantMessage } from '../utils/messages.js'

const exec = promisify(execFile)
const python = '/Library/Developer/CommandLineTools/usr/bin/python3'
const script = () => join(process.env.QWEN4_AGENT_DIR!, 'catalog/cli.py')
const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'"
export const installCommand = (id: string, saveDev = false) =>
  [python, '-IB', script(), 'install', id, ...(saveDev ? ['--save-dev'] : [])].map(quote).join(' ')
export type Candidate = {id: string; kind: string; label: string; display:string; name: string; origin: string; ref: string; local?:boolean; catalog?: string; publisher?: string; upstream?: string}
export async function catalog(args: string[], signal?: AbortSignal) {
  const {stdout} = await exec(python, ['-IB', script(), ...args], {cwd:process.env.QWEN4_WORKSPACE, timeout:240_000, signal})
  return stdout.trimEnd()
}
type Discovery = {rows: Candidate[]; selected: string | null; warnings: string[]}
export async function candidates(name: string, filters: string[], signal?: AbortSignal): Promise<Discovery> {
  return JSON.parse(await catalog(['search-json', name, ...filters], signal))
}
export function catalogError(err: unknown) {
  const e = err as {stderr?: string; message?: string}
  return (e.stderr?.trim() || e.message || '카탈로그 명령 실패').slice(0, 800)
}
// Accept detached Korean particles in chat without joining separate lines or clauses.
export function normalizeInstallText(input: string) {
  return input.replace(/(\S)[ \t]+(을|를|은|는|으로|로)(?=\s|$)/g, '$1$2')
}
export function catalogRoute(raw: string) {
  if(/(?:git|깃)\s*(?:체크\s*아웃|checkout|clone)/i.test(raw))return
  const manager = /^(npm|git|brew|npx|codex|claude)(?:으로|로)?$/i
  const nouns: Record<string,string> = {플러그인:'plugin', plugin:'plugin', 패키지:'npm', 도구:'cli', cli:'cli',
    저장소:'repo', 스킬:'skill', skill:'skill'}
  const name = /^(?:https:\/\/github\.com\/)?[@a-z0-9][\w@./+-]*$/i
  const text = normalizeInstallText(raw).trim().replace(/[.!]$/, '').replace(
    /\s+(설치해\s*(?:줘|주세요))[.,]?\s+(npm|git|brew|npx)(?:으로|로)$/i, ' $2로 $1')
  const searchOnly = /^(\S+)\s+설치\s*(?:방식|방법|후보)(?:만|를|을)?\s*(?:보여\s*줘|알려\s*줘)$/i.exec(text)
  if (searchOnly && name.test(searchOnly[1]!)) return '/catalog search ' + searchOnly[1]
  const direct = /^(npm|brew) install (\S+)$/i.exec(text)
  if (direct && name.test(direct[2]!)) return '/catalog install ' + direct[2] + ' ' + direct[1]!.toLowerCase()
  const english = /^install\s+(\S+)(?:\s+(?:using|via|with)\s+(npm|git|brew|npx))?$/i.exec(text)
  if (english && name.test(english[1]!)) return ['/catalog install', english[1], english[2]?.toLowerCase()].filter(Boolean).join(' ')
  const instruction = /^(.+?)\s+설치(?:해\s*(?:줘|주세요|봐|보세요)|하세요)?$/.exec(text)
  if (!instruction) return
  const words = instruction[1]!
    .replace(/^(?:(?:클로드|코덱스|claude(?: code)?|codex)(?:에(?:서)?(?:\s*쓰는|\s*있는)?|의)?\s+)?(스킬|플러그인)(?:\s*중(?:에서|에)?)?\s+/i, '$1 ')
    .replace(/\s+(?:(?:이거|이것)(?:도|를|을)?\s+)?(?:찾아서|검색해서)$/, '')
    .replace(/\b(?:npm|git|brew|npx)\s+(?:대신|말고)\s+(?=(?:npm|git|brew|npx)(?:으로|로)?(?:\s|$))/gi, '')
  const parts: string[] = []
  let method: string | undefined
  let scope: string | undefined
  for (const word of words.split(/\s+/)) {
    const token = word.replace(/(?:을|를|은|는)$/, '')
    const m = manager.exec(token)
    if (m && !method) method = m[1]!.toLowerCase()
    else if (nouns[token.toLowerCase()] && !scope) scope = nouns[token.toLowerCase()]
    else if (name.test(token) && !/^(?:and|or|then|without|except)$/i.test(token)) parts.push(token)
    else return // Leave other user instructions intact for the normal intake.
  }
  if (!parts.length && words === method) return '/catalog install ' + method
  if (!parts.length || parts.length > 8) return
  const query = parts.length === 1 ? parts[0]! : parts.join('-').replaceAll('/', '-').toLowerCase()
  const filters = [...new Set([scope, method].filter(Boolean))]
  return ['/catalog install', query, ...filters].join(' ')
}
// Use owner rules for the delegated package manager as well as the helper.
export function catalogOperations(row: Candidate, saveDev = false): string[] {
  if(row.kind==='skill'&&row.local)return [] // Local registration only runs the checked catalog helper.
  if (row.kind === 'brew') return [] // Returns an owner-terminal command.
  if (row.kind === 'npm' || row.kind === 'npx') return ['npm install --ignore-scripts --save-exact ' + (saveDev ? '--save-dev ' : '') + '-- ' + quote(row.name + '@' + row.ref)]
  return ['git init', 'git fetch --depth=1 ' + quote('https://github.com/' + row.origin + '.git') + ' ' + quote(row.ref),
    'git checkout --detach FETCH_HEAD']
}
export async function catalogControl(input: string, ctx: LocalJSXCommandContext) {
  let args = input.trim().split(/\s+/).filter(Boolean)
  let display = ''
  let registeringSkill = false
  try {
    if (args[0] === 'install') {
      const saveDev = args.at(-1) === '--save-dev'
      if (saveDev) args.pop()
      if (args.length < 2 || args.length > 4) return '사용법 · /catalog install 이름 [종류] [방식]'
      if (ctx.getAppState().toolPermissionContext.mode === 'plan') return '계획 모드에서는 검색만 가능합니다.'
      if (args.length !== 2 || !/^[a-f0-9]{16}$/.test(args[1]!)) {
        const found = await candidates(args[1]!, args.slice(2), ctx.abortController.signal)
        const row = found.rows.find(r => r.id === found.selected)
        if (!row) return found.rows.length ? found.rows.map(r => r.display + ' · /catalog install ' + r.id + (saveDev ? ' --save-dev' : '')).join('\n') :
          ['설치 후보 없음', ...found.warnings.slice(0,3)].join('\n')
        display = row.display + '\n'
        args = ['install', row.id]
      }
      const tool = ctx.options.tools.find(t => t.name === 'Bash')
      if (!tool) return 'Bash 권한이 필요합니다.'
      const command = installCommand(args[1]!, saveDev)
      const {checkRuleBasedPermissions, hasPermissionsToUseTool} = await import('../utils/permissions/permissions.js')
      const row: Candidate = JSON.parse(await catalog(['info-json',args[1]!], ctx.abortController.signal))
      registeringSkill = row.kind === 'skill'
      if (saveDev && row.kind !== 'npm') return '--save-dev는 프로젝트 npm 패키지에만 사용할 수 있습니다.'
      const check = ctx.canUseTool ?? hasPermissionsToUseTool
      for (const operation of [...catalogOperations(row, saveDev), command]) {
        const input = {command:operation}
        const rule = await checkRuleBasedPermissions(tool, input, ctx)
        if (rule?.behavior === 'deny') return '설치 명령이 권한 규칙에서 거절되었습니다 · ' + operation
        if (!rule && operation !== command) continue
        const result = await check(tool, input, ctx, createAssistantMessage({content:operation, isVirtual:true}), randomUUID(), rule ?? undefined)
        if (result.behavior !== 'allow' || (result.updatedInput && result.updatedInput.command !== operation))
          return '설치 명령의 실행 권한을 확인하세요 · ' + operation
      }
      if (saveDev) args.push('--save-dev')
    }
    if (!['install','search','list','sources','help','--help','-h'].includes(args[0] ?? 'help'))
      return '사용법 · /catalog help'
    const message = await catalog(args, ctx.abortController.signal)
    if (registeringSkill) (await import('../commands.js')).clearCommandsCache()
    return display + message
  } catch (err) { return catalogError(err) }
}
