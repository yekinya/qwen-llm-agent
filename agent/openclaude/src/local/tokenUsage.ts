import { execFile } from 'node:child_process'
import { appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'

const run = promisify(execFile)
type Counts = {prompt_tokens?: number; completion_tokens?: number}

export function recordLocalUsage(id: string, counts?: Counts) {
  if (!process.env.QWEN4_AGENT_CONTEXT || !process.env.QWEN4_STATE_DIR) return
  const at = new Date()
  const dir = join(process.env.QWEN4_STATE_DIR, 'usage.noindex')
  const valid = (v?: number) => Number.isSafeInteger(v) && v! >= 0
  const measured = valid(counts?.prompt_tokens) && valid(counts?.completion_tokens)
  const receipt = {id, at: at.toISOString(), input: measured ? counts!.prompt_tokens : null,
    output: measured ? counts!.completion_tokens : null}
  try {
    mkdirSync(dir, {recursive: true, mode: 0o700})
    appendFileSync(join(dir, receipt.at.slice(0,7) + '.jsonl'), JSON.stringify(receipt) + '\n', {mode: 0o600})
  } catch (err) {
    process.emitWarning('로컬 토큰 사용량 기록 실패 · ' + (err as NodeJS.ErrnoException).code)
  }
}

export async function localUsageReport(args: string) {
  const modes: Record<string, string> = {hour:'hour', hourly:'hour', '시간':'hour', day:'day', daily:'day', '일':'day', week:'week', weekly:'week', '주':'week'}
  const input = args.trim().toLowerCase()
  const mode = input ? modes[input] : 'summary'
  if (!['hour','day','week','summary'].includes(mode)) return '사용법 · /usage [hour | day | week]'
  try {
    const {stdout} = await run('/usr/bin/python3', ['-IB', join(process.env.QWEN4_AGENT_DIR!, 'core/usage.py'),
      process.env.QWEN4_WORKSPACE!, mode])
    return stdout.trimEnd()
  } catch (err) { return '사용량 이력을 읽을 수 없습니다. ' + String((err as {stderr?:string}).stderr ?? '').trim().slice(-180) }
}
