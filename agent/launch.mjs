import { readFileSync, existsSync, closeSync, openSync, readSync, mkdirSync, lstatSync, realpathSync, readdirSync } from 'node:fs'
import { initialize } from './initialize.mjs'
import { initializeModelOptions } from './model-options.mjs'
import { execFileSync } from 'node:child_process'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const endpoint = 'http://127.0.0.1:40401'
const model = 'qwen4'
const entry = fileURLToPath(new URL('./openclaude/dist/cli.mjs', import.meta.url))
const workspace = process.env.QWEN4_WORKSPACE
if (workspace !== process.cwd()) {
  console.error('agent/bin/qwen-local-cli.sh 로 작업 폴더를 선택하세요.')
  process.exit(2)
}
const projectState = process.env.QWEN4_STATE_DIR || join(workspace, '.agent/cli')
const state = join(projectState, 'config')
const args = process.argv.slice(2)
const infoOnly = args.some(arg => ['-h', '--help', '-v', '-V', '--version'].includes(arg))
if (infoOnly) {
  const target = ['mcp', 'plugin', 'agents'].includes(args[0]) ? args : [
    args.includes('-h') || args.includes('--help') ? '--help' : '--version',
  ]
  process.execve(process.execPath, [process.execPath, entry, ...target], process.env)
}
const serviceCommand = ['mcp', 'plugin', 'agents'].includes(args[0])
async function getModelInfo() {
  try {
    const listing = await fetch(endpoint + '/v1/models', { signal: AbortSignal.timeout(10000) })
    if (!listing.ok) throw new Error('HTTP ' + listing.status)
    const rows = (await listing.json()).data
    const splash = rows.find(row => row.id === model && row.owned_by === 'splash')
    if (splash) {
      const context = splash.max_model_len
      if (!Number.isSafeInteger(context) || context <= 0) throw Error('Splash 컨텍스트 설정을 확인하세요.')
      const status = await fetch(endpoint + '/status', { signal: AbortSignal.timeout(3000) })
        .then(r => r.ok ? r.json() : null).catch(() => null)
      const concurrency = status?.memory_plan?.budget?.concurrent_requests ?? 1
      return { engine: 'splash', concurrency, context, name: basename(splash.root || model) }
    }
    const response = await fetch(endpoint + '/props', { signal: AbortSignal.timeout(10000) })
    if (!response.ok) throw new Error('HTTP ' + response.status)
    const props = await response.json()
    const window = props.default_generation_settings?.n_ctx
    if (props.model_alias !== model || !Number.isInteger(window) || window <= 0) throw Error('Qwen4 모델 설정을 확인하세요.')
    return { engine: 'llama', context: window, name: basename(props.model_path || model).replace(/(?:-\d{5}-of-\d{5})?\.gguf$/i, '') }
  } catch (error) {
    console.error('Qwen4 서버 연결 실패 (' + error.message + ').')
    process.exit(1)
  }
}
const modelInfo = serviceCommand ? {} : await getModelInfo()
const contextWindow = modelInfo.context

// Paths with multiple names share their contents even across a Seatbelt boundary.
// Compare inode link counts to the number of names physically present in this tree.
function checkSharedFiles(root) {
  const directories = [root]
  const shared = new Map()
  while (directories.length) {
    const dir = directories.pop()
    let entries
    try { entries = readdirSync(dir, { withFileTypes: true }) }
    catch (error) {
      if (error.code === 'ENOENT' && dir !== root) continue
      throw error
    }
    for (const entry of entries) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        directories.push(path)
      } else if (entry.isFile()) {
        const st = lstatSync(path, { bigint: true, throwIfNoEntry: false })
        if (!st || st.nlink <= 1n) continue
        const key = st.dev + '/' + st.ino
        const file = shared.get(key) ?? { path, count: 0n, links: st.nlink }
        file.count++
        shared.set(key, file)
      }
    }
  }
  for (const file of shared.values()) {
    // Temporary locks may be unlinked by another active terminal during the scan.
    if (file.count < file.links && lstatSync(file.path, { bigint: true, throwIfNoEntry: false })?.nlink > file.count) {
      throw new Error('작업 폴더 밖 파일과 하드 링크를 공유합니다. 독립된 복사본을 선택하세요: ' + file.path)
    }
  }
}
try {
  checkSharedFiles(process.env.QWEN4_SANDBOX_ROOT ?? workspace)
} catch (error) {
  console.error('작업 폴더를 확인할 수 없습니다. ' + error.message)
  process.exit(1)
}

for (const dir of [state, process.env.TMPDIR, process.env.AGENT_BUILD_DIR]) {
  try {
    mkdirSync(dir, { mode: 0o700 })
  } catch (error) {
    if (error.code !== 'EEXIST' || !lstatSync(dir).isDirectory()) throw error
  }
}
execFileSync('/Library/Developer/CommandLineTools/usr/bin/python3', [
  '-IB', fileURLToPath(new URL('./project-settings.py', import.meta.url)), state,
], { stdio: 'inherit' })
const profile = initialize(workspace, state)
const shellQuote = s => "'" + s.replaceAll("'", "'\\''") + "'"
const eventScript = fileURLToPath(new URL('./events.mjs', import.meta.url))
const hookBin = fileURLToPath(new URL('./bin/agent-hook', import.meta.url))
const hookArgs = [process.execPath, eventScript]
const hookStat = lstatSync(hookBin, {throwIfNoEntry: false})
if (hookStat?.isFile() && (hookStat.mode & 0o111)) hookArgs.unshift(hookBin)
const eventCommand = hookArgs.map(shellQuote).join(' ')
const lifecycle = Object.fromEntries(['SessionStart', 'SessionEnd', 'PermissionRequest', 'UserPromptSubmit', 'Stop'].map(
  event => [event, [{ hooks: [{ type: 'command', command: eventCommand, timeout: 5 }] }]],
))
const env = {
  ...process.env,
  PATH: [process.env.PATH, ...profile.catalogBinDirs].filter(Boolean).join(':'),
  QWEN4_STATE_DIR: projectState,
  QWEN4_PROGRESS_STDERR: args.some(a=>a==='-p'||a==='--print')?'1':'0',
  CLAUDE_CONFIG_DIR: state,
  CLAUDE_CODE_USE_OPENAI: '1',
  CLAUDE_CODE_USE_GEMINI: '0',
  CLAUDE_CODE_USE_BEDROCK: '0',
  CLAUDE_CODE_USE_VERTEX: '0',
  CLAUDE_CODE_USE_FOUNDRY: '0',
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  CLAUDE_CODE_DISABLE_OFFICIAL_MARKETPLACE_AUTOINSTALL: '1',
  DISABLE_AUTOUPDATER: '1',
  OPENAI_BASE_URL: endpoint + '/v1',
  OPENAI_MODEL: model,
  OPENAI_API_KEY: 'local',
  ENABLE_TOOL_SEARCH: 'false',
  CLAUDE_CODE_ENABLE_TASKS: '1',
  ENABLE_LSP_TOOL: '1',
  CLAUDE_CODE_ENABLE_SDK_FILE_CHECKPOINTING: '1',
  CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION: '0',
  ...(profile.skillInstallerTool ? {QWEN4_SKILL_INSTALLER: profile.skillInstallerTool} : {}),
  ...(profile.programInstallerTool ? {QWEN4_PROGRAM_INSTALLER: profile.programInstallerTool} : {}),
  QWEN4_LANGUAGE: profile.language,
  QWEN4_ROUTES: JSON.stringify(profile.routes),
  QWEN4_AGENT_DIR: fileURLToPath(new URL('.', import.meta.url)),
  USE_BUILTIN_RIPGREP: '0',
}
if (serviceCommand) {
  process.execve(process.execPath, [process.execPath, entry, '--setting-sources', 'user,project,local', ...args], env)
}
Object.assign(env, {
  QWEN4_ENGINE: modelInfo.engine,
  QWEN4_SPLASH_CONCURRENCY: String(modelInfo.concurrency ?? 1),
  QWEN4_DISPLAY_MODEL: modelInfo.name,
  CLAUDE_CODE_FILE_READ_MAX_OUTPUT_TOKENS: String(Math.min(4096, Math.floor(contextWindow / 6))),
  BASH_MAX_OUTPUT_LENGTH: String(Math.min(12000, Math.floor(contextWindow / 2))),
})
initializeModelOptions(contextWindow, projectState, env)
const rulesFile = join(workspace, 'AGENTS.md')
let projectRules = ''
if (existsSync(rulesFile) && realpathSync(rulesFile).startsWith(workspace + '/') && lstatSync(realpathSync(rulesFile)).isFile()) {
  const fd = openSync(rulesFile, 'r')
  try {
    const buffer = Buffer.alloc(24000)
    const count = readSync(fd, buffer)
    projectRules = buffer.toString('utf8', 0, count).slice(0, 6000)
  } finally {
    closeSync(fd)
  }
}
const instructions = [
  'You are Qwen4, a local coding agent. Host OS: ' + process.platform + ', CPU: ' + process.arch + '. Use the configured response language unless the user requests another.',
  'Working directory (literal path): ' + JSON.stringify(workspace) + '. Use relative paths for workspace files, preserving spaces. Project agent state is in .agent/. Use .agent-local/ for build scratch, caches and temporary files. For build commands with a configurable output directory, use AGENT_BUILD_DIR for disposable outputs and respect project-defined artifact paths. Check relevant AGENTS.md instructions and inspect files before editing.',
  'Preserve user edits. Perform routine work directly. Delegate only when requested or when the coordinator schedules separate deliverables. For material architecture, schema or ambiguous requirements present contextual options with AskUserQuestion. Run only relevant checks. Report verified results and remaining uncertainties.',
  projectRules && 'Project instructions from AGENTS.md:\n' + projectRules,
  !existsSync(rulesFile) && 'Root AGENTS.md does not exist. Do not probe for it.',
  !existsSync(join(workspace,'.agent','preview.json')) && 'Preview uses automatic discovery. Do not read a missing .agent/preview.json. Use Glob for directories.',
  process.env.QWEN4_MAIN_READ_ROOT && 'Main project (read-only reference): ' + JSON.stringify(process.env.QWEN4_MAIN_READ_ROOT) + '. Apply changes in your working directory.',
  'Default language: ' + profile.language + '. ' + profile.systemPrompt,
  'For actions, send a structured tool call and wait for the tool result before choosing the next action. Text that resembles a tool call does not execute.',
  'Use PATH for installed commands. Check exit status. Sandbox '+env.QWEN4_SANDBOX_MODE+' / approvals '+env.QWEN4_APPROVAL+'. Never remove anything outside the workspace. ' +
    ({'read-only':'Inspect only. Project edits and server listeners are blocked.',
      'workspace-write':'Write only in this workspace. Use existing authorized endpoints. Local listeners are disabled.',
      developer:'Write only in this workspace. Bind preview servers to 127.0.0.1 on a free port. Do not bind wildcard interfaces.',
      'danger-full-access':'External writes require a task that authorizes them. Keep caches here. Prefer loopback servers.'}[env.QWEN4_SANDBOX_MODE] || ''),
  'Use Skill for applicable installed skills and connected MCP tools for matching requests.',
  'Keep file reads and command output focused so the conversation fits the local context window.',
].join(' ')
// The native CLI accepts one explicit settings object. Merge its hooks with the
// local lifecycle so adding a settings file does not disconnect routing/auditing.
let flagSettings = {}
for (let i = 0; i < args.length && args[i] !== '--'; i++) {
  if (args[i] !== '--settings' && !args[i].startsWith('--settings=')) continue
  const inline = args[i].startsWith('--settings=')
  const value = inline ? args[i].slice('--settings='.length) : args[i + 1]
  if (!value) throw Error('--settings 파일 또는 JSON을 지정하세요.')
  flagSettings = JSON.parse(value.trimStart().startsWith('{') ? value : readFileSync(value, 'utf8'))
  args.splice(i, inline ? 1 : 2)
  i--
}
const hooks = { ...flagSettings.hooks }
for (const [event, handlers] of Object.entries(lifecycle)) {
  hooks[event] = [...(hooks[event] ?? []), ...handlers]
}
const approval = env.QWEN4_APPROVAL
const cliArgs = [
  ...(approval === 'never' ? ['--permission-mode','dontAsk'] : []),
  '--model', model, '--setting-sources', 'user,project,local',
  '--settings', JSON.stringify({ ...flagSettings, hooks }),
  ...(existsSync(join(projectState, 'mcp.json')) ? ['--mcp-config', join(projectState, 'mcp.json')] : []),
  ...profile.plugins.flatMap(path => ['--plugin-dir', path]),
  '--system-prompt', instructions,
  ...args,
]
if (env.QWEN4_SHARED_SESSION) {
  if (args.some(arg => ['--session-id', '-c', '--continue', '-r', '--resume', '--fork-session', '--no-session-persistence'].includes(arg.split('=')[0]))) {
    throw Error('--shared-session과 다른 세션 선택 옵션은 함께 사용할 수 없습니다.')
  }
  const python = '/Library/Developer/CommandLineTools/usr/bin/python3'
  const helper = fileURLToPath(new URL('./shared-session.py', import.meta.url))
  process.execve(python, [python, '-IB', helper, env.QWEN4_SHARED_SESSION, process.execPath, entry, ...cliArgs], env)
}
process.execve(process.execPath, [process.execPath, entry, ...cliArgs], env)
