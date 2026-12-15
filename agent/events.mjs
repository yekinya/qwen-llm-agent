// OpenClaude invokes this program through its native lifecycle hooks.
import { appendFileSync, closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
let input = ''
for await (const chunk of process.stdin) input += chunk
const event = JSON.parse(input)
const id = event.session_id
if (!/^[\w-]+$/.test(id)) throw Error('Invalid session id')
// A terminal opened before the layout upgrade can still invoke this script.
const workspace = process.env.QWEN4_WORKSPACE
const root = process.env.QWEN4_STATE_DIR || (existsSync(join(workspace, '.agent/cli'))
  ? join(workspace, '.agent/cli') : join(workspace, '.qwen-local'))
const name = event.hook_event_name
const goalPath = join(root, 'goal-' + id + '.json')
const goal = existsSync(goalPath) ? JSON.parse(readFileSync(goalPath, 'utf8')) : null
function saveGoal() {
  const tmp = goalPath + '.' + randomUUID()
  writeFileSync(tmp, JSON.stringify(goal), { mode: 0o600 })
  renameSync(tmp, goalPath)
}
appendFileSync(join(root, 'events.jsonl'), JSON.stringify({ at: new Date().toISOString(), session: id, event: name, tool: event.tool_name }) + '\n', { mode: 0o600 })
if (name === 'UserPromptSubmit') {
  const context = []
  const shared = join(root, 'shared.jsonl')
  if (existsSync(shared)) {
    const fd = openSync(shared, 'r')
    try {
      const size = fstatSync(fd).size
      const offset = Math.max(0, size - 65536)
      const buffer = Buffer.alloc(size - offset)
      const count = readSync(fd, buffer, 0, buffer.length, offset)
      const lines = buffer.toString('utf8', 0, count).trimEnd().split('\n')
      if (offset) {
        // JSON.stringify puts the handoff text last. A large older entry may
        // straddle the byte window. Recover its tail past any partial escape.
        const tail = lines.shift()
        if (tail?.endsWith('"}')) {
          for (let i = 0; i < 7; i++) {
            try {
              const partial = JSON.parse('{"text":"' + tail.slice(i))
              lines.unshift(JSON.stringify({ text: partial.text.slice(-2400) }))
              break
            } catch {}
          }
        }
      }
      const entries = lines.filter(Boolean).slice(-8).flatMap(line => {
        try { return [JSON.parse(line).text] } catch { return [] }
      })
      if (entries.length) context.push('Workspace handoff notes:\n' + entries.join('\n').slice(-2400))
    } finally { closeSync(fd) }
  }
  if (goal?.status === 'active') context.push('Active session goal: ' + goal.text)
  if (context.length) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: name, additionalContext: context.join('\n') } }))
} else if (name === 'Stop' && !event.stop_hook_active &&
    /^<␊[A-Za-z]+>\s*\n\s*\{"/mu.test(event.last_assistant_message ?? '')) {
  console.log(JSON.stringify({ decision: 'block', reason: 'The printed tool markers did not execute. Use the native function calling interface to call one registered tool now. Wait for its tool result and continue the original task.' }))
} else if (name === 'Stop' && goal?.status === 'active') {
  const completion = /^GOAL_COMPLETE:\s*(\S.+)$/m.exec(event.last_assistant_message ?? '')
  if (completion) {
    goal.status = 'reported-complete'
    goal.evidence = completion[1]
  } else if (goal.retries >= 3 || /^GOAL_BLOCKED:/m.test(event.last_assistant_message ?? '')) {
    goal.status = 'paused'
  } else {
    goal.retries++
    console.log(JSON.stringify({ decision: 'block', reason: 'Continue the active goal: ' + goal.text + '. Verify the result. End with GOAL_COMPLETE: followed by evidence, or GOAL_BLOCKED: followed by the blocker.' }))
  }
  saveGoal()
}
