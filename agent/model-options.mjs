// Shared by the Node launcher, the slash command and the local HTTP adapter.
import {readFileSync, renameSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {AsyncLocalStorage} from 'node:async_hooks'

const summaryRequest = new AsyncLocalStorage()
export const withBackgroundSummary = fn => summaryRequest.run(true, fn)
export const summaryOutputLimit = context => Math.max(1, Math.floor(context / 10))

const efforts = ['low', 'high', 'xhigh', 'server']
const keys = ['thinking', 'budget', 'context', 'input', 'output']
const generic = env => env.QWEN4_ENGINE === 'openai-local'
const settingsPath = state => join(state, 'model-options.json')
const integer = value => Number.isSafeInteger(value) && value > 0
// Managed Qwen needs room for the full JSON arguments of a file write.
const outputShare = context => Math.max(1, Math.floor(context / 4))
function defaultOutput(context, input, env) {
  const previous = Math.min(8192, outputShare(context))
  if (generic(env)) return previous
  // Keep explicit input budgets that fit the former auto setting. Reject
  // combinations that would already have been invalid before the increase.
  const space = integer(input) ? context - input : context
  return Math.min(81920, outputShare(context), Math.max(previous, space))
}
function speeds(context) {
  const output = outputShare(context)
  return {
    fast: {thinking:'off', budget:'auto', output:Math.min(4096, output)},
    balanced: {thinking:'server', budget:'auto', output:'auto'},
    deep: {thinking:'high', budget:Math.min(2048, Math.floor(output / 2)), output:'auto'},
  }
}

function startupOptions(server) {
  return {context:'auto', input:'auto', ...speeds(server).deep, thinking:'xhigh'}
}

function resolveOptions(options, server, env) {
  if (!integer(server)) throw Error('서버 컨텍스트를 확인할 수 없습니다.')
  const context = options.context === 'auto' ? server : options.context
  if (!integer(context) || context > server)
    throw Error('세션 컨텍스트 범위는 1~' + server + '입니다. 더 큰 서버 용량은 작업 종료 후 Mac 터미널에서 ~/llm/qwen4/run.sh stop 후 ~/llm/qwen4/run.sh serve --ctx-size 원하는숫자 로 시작하고 qwen을 다시 여세요.')
  const output = options.output === 'auto' ? defaultOutput(context, options.input, env) : options.output
  if (!integer(output) || output >= context) throw Error('출력은 컨텍스트보다 작은 양의 정수여야 합니다.')
  const input = options.input === 'auto' ? context - output : options.input
  if (!integer(input) || input + output > context) throw Error('입력과 출력 상한의 합은 세션 컨텍스트 ' + context + ' 이하여야 합니다.')
  if (options.thinking !== 'off' && !efforts.includes(options.thinking)) throw Error('사고 모드 · ' + efforts.join(' / '))
  if (options.budget !== 'auto' && (!Number.isSafeInteger(options.budget) || options.budget < 0 || options.budget >= output))
    throw Error('사고 예산은 auto 또는 0 이상 출력 상한 미만의 정수여야 합니다.')
  return {context, input, output}
}

function apply(options, server, env) {
  const {context, output} = resolveOptions(options, server, env)
  env.QWEN4_SERVER_CONTEXT = String(server)
  env.QWEN4_AGENT_CONTEXT = String(context)
  env.CLAUDE_CODE_MAX_OUTPUT_TOKENS = String(output)
  if (options.input === 'auto') delete env.QWEN4_MODEL_INPUT_LIMIT
  else env.QWEN4_MODEL_INPUT_LIMIT = String(options.input)
  env.QWEN4_MODEL_OPTIONS = JSON.stringify(options)
}

export function initializeModelOptions(server, state, env) {
  let options = startupOptions(server)
  try {
    const saved = JSON.parse(readFileSync(settingsPath(state), 'utf8'))
    if (!saved || typeof saved !== 'object' || Array.isArray(saved) || Object.keys(saved).some(k => !keys.includes(k)))
      throw Error('알 수 없는 설정 형식')
    // Existing project profiles may omit fields that previously defaulted to auto.
    const merged = {context:'auto', input:'auto', ...speeds(server).balanced, ...saved}
    resolveOptions(merged, server, env)
    options = merged
  } catch (error) {
    if (error.code !== 'ENOENT') console.error('프로젝트 모델 설정을 적용할 수 없어 기본값을 사용합니다. ' + error.message)
  }
  apply(options, server, env)
}

const effortUsage = '/effort ' + efforts.join('|')
const help = [
  '/fast · /balanced · /deep',
  effortUsage,
  '/options budget auto|토큰수 · 사고 토큰은 출력에 포함',
  '/options input auto|토큰수 · /options output auto|토큰수',
  '/options context auto|토큰수 · 현재 서버 용량 안에서 조정',
  '/options save · 프로젝트 기본값 저장    /options reset · 이 세션 기본값 복원',
].join('\n')

export function modelSpeed(options, context) {
  return Object.entries(speeds(context)).find(([, preset]) =>
    options.budget === preset.budget && options.output === preset.output)?.[0] ?? 'custom'
}

function status(options, server, env) {
  const {context, input, output} = resolveOptions(options, server, env)
  return ['속도 ' + modelSpeed(options, context) + ' · 사고 ' + options.thinking + ' · 사고 예산 ' + options.budget,
    '입력 ' + input.toLocaleString('en-US') + (options.input === 'auto' ? ' (출력 예산 확보 시)' : ' (상한)') +
    ' · 출력 ' + output.toLocaleString('en-US') + ' · 세션 컨텍스트 ' + context + ' / 서버 ' + server,
    '요약 출력 상한 ' + summaryOutputLimit(context).toLocaleString('en-US') + '토큰 · 컨텍스트의 10%'].join('\n')
}

export function modelOptionsCommand(command, arg, env = process.env) {
  const server = Number(env.QWEN4_SERVER_CONTEXT)
  const options = JSON.parse(env.QWEN4_MODEL_OPTIONS || '{}')
  const args = arg.trim().toLowerCase()
  let next = {...options}
  try {
    if (command === 'effort') {
      if (!efforts.includes(args)) return '현재 사고 · ' + options.thinking + '\n사용법 · ' + effortUsage
      next.thinking = args
    } else if (command === 'options') {
      if (!args || args === 'help') return status(options, server, env) + (env.QWEN4_ENGINE ? '\n엔진 ' + env.QWEN4_ENGINE : '') + '\n' + help
      if (args === 'save') {
        const file = settingsPath(env.QWEN4_STATE_DIR)
        const temp = file + '.' + randomUUID()
        writeFileSync(temp, JSON.stringify(options, null, 2) + '\n', {mode:0o600, flag:'wx'})
        renameSync(temp, file)
        return '프로젝트 모델 기본값 저장 · ' + file
      }
      if (args === 'reset') next = startupOptions(server)
      else {
        const [key, value, ...extra] = args.split(/\s+/)
        if (!['budget','input','output','context'].includes(key) || !value || extra.length) return help
        next[key] = /^\d+$/.test(value) ? Number(value) : value
      }
    } else {
      const presets = speeds(resolveOptions(options, server, env).context)
      if (!Object.hasOwn(presets, command)) return help
      if (args) return '사용법 · /' + command
      Object.assign(next, presets[command])
    }
    apply(next, server, env)
    return '다음 모델 호출부터 적용 · ' + status(next, server, env)
  } catch (error) { return '모델 설정 · ' + error.message }
}

// The default window is enforced by the server. Only custom input/window
// ceilings need the extra exact tokenizer request (includes tools and media).
export async function localModelRequest(body, baseUrl, headers, signal, env = process.env, send = fetch) {
  if (!env.QWEN4_MODEL_OPTIONS) return
  const options = JSON.parse(env.QWEN4_MODEL_OPTIONS)
  const server = Number(env.QWEN4_SERVER_CONTEXT)
  const {context, input, output} = resolveOptions(options, server, env)
  const summarizing = summaryRequest.getStore() === true
  if (summarizing) {
    options.thinking = 'off'
    options.budget = 'auto'
  }
  const requested = Number(body.max_completion_tokens)
  const ceiling = summarizing ? summaryOutputLimit(context) : output
  body.max_completion_tokens = integer(requested) ? Math.min(ceiling, requested) : ceiling
  const splash = env.QWEN4_ENGINE === 'splash'
  if (splash) {
    if (options.thinking !== 'server') body.reasoning_effort = options.thinking === 'off' ? 'none' : options.thinking
  } else if (options.thinking !== 'server') {
    body.chat_template_kwargs = {enable_thinking:options.thinking !== 'off', reasoning_effort:options.thinking}
    body.reasoning_format = options.thinking === 'off' ? 'none' : 'deepseek'
  } else if (options.budget !== 'auto') body.reasoning_format = 'deepseek'
  if (options.budget !== 'auto') {
    const key = splash ? 'thinking_token_budget' : 'reasoning_budget_tokens'
    body[key] = Math.min(options.budget, body.max_completion_tokens - 1)
  }
  // Count large summaries before generation. Input and output share the window.
  if (options.input === 'auto' && context === server &&
      (!summarizing || JSON.stringify(body).length < (context - ceiling) / 4)) return
  const countPath = splash ? '/chat/completions/count_tokens' : '/chat/completions/input_tokens'
  const response = await send(baseUrl + countPath, {
    method:'POST', headers, signal, body:JSON.stringify(body),
  })
  if (!response.ok) throw Error('입력 토큰 계산 실패 · HTTP ' + response.status)
  const {input_tokens: used} = await response.json()
  if (!Number.isSafeInteger(used) || used < 0) throw Error('입력 토큰 계산 결과를 확인할 수 없습니다.')
  const maxInput = summarizing && options.input === 'auto' ? context - 1 : input
  if (used > maxInput) throw Error('prompt is too long: ' + used + ' tokens > ' + maxInput + ' · /options input 또는 /options context 설정을 확인하세요.')
  if (summarizing) body.max_completion_tokens = Math.min(body.max_completion_tokens, context - used)
}
