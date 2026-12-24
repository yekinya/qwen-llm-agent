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
  // This request's own working folder, and where results for the owner go.
  try {
    const { begin } = await import('../tools/recall/request-folder.mjs')
    const { mask } = await import('../openclaude/src/local/privacy.mjs')
    const request = begin({ ws: workspace, state: root, session: id, prompt: event.prompt, mask })
    context.push('Request ID ' + request.id + '. Working files for this request (downloads, crawled images, drafts, previews, logs, scripts) go in ' + request.folder +
      ' (create it when needed), for example ' + request.folder + 'page.html or ' + request.folder + 'images/. Results the owner should see go in a task folder in the project root, such as <task-name>/. Never create files or folders directly in .agent-local/.' +
      (request.moved.length ? ' The previous request left ' + request.moved.join(', ') + ' at the top of .agent-local; they were moved into its request folder under .agent-local/tmp/.' : ''))
  } catch {}
  // "지금 작업 보여줘" / "다시 숨겨": the owner switches between watching the work browser and leaving the work to it.
  if (/(?:작업(?:하는\s*거|\s*과정|\s*중인\s*창)?|창|브라우저)\s*(?:을|를|좀|도)?\s*(?:다시\s*)?(?:보여|띄워|볼래|보자)|같이\s*(?:보면서|볼래|보자)/.test(event.prompt) && !/로그인/.test(event.prompt))
    context.push('The owner wants to watch the work in the browser: if a work browser is open, run qwen browser show (the work browser window comes to the front and stays shown while you go on). For a site not open yet, add --show to qwen browser open.')
  else if (/(?:창|브라우저)\s*(?:을|를|은|는|좀|다시)?\s*(?:다시\s*)?(?:숨겨|가려|치워|내려)/.test(event.prompt))
    context.push('The owner wants the browser window out of the way: run qwen browser hide (the work browser window is hidden and goes on in the background).')
  // A question about the owner's own work, the manuals or qwen itself is answered from the records, not from memory.
  try {
    const recall = await import('../tools/recall/recall.mjs')
    const kind = recall.recallIntent(event.prompt)
    if (kind) {
      const ws = process.env.QWEN4_PROJECT || workspace
      const parts = {
        requests: () => [recall.requests({ ws, max: 15 }), recall.last({ ws })],
        last: () => [recall.last({ ws }), recall.now({ ws })],
        now: () => [recall.now({ ws }), recall.last({ ws })],
        manuals: () => [recall.manualsReport({ ws })],
        documents: () => [recall.documentsReport({ ws })],
        features: () => [recall.features()],
      }[kind]()
      // The work contexts (one per concern), so "what was I working on" is answered per context.
      try {
        const contexts = await import('../openclaude/src/local/taskContext.mjs')
        const registry = contexts.load()
        if (registry.tasks.length && ['requests', 'last', 'now'].includes(kind))
          parts.unshift('## 작업 맥락 (관심사별 · ▶ 지금 화면) · /task 번호 로 전환\n' + contexts.describe(registry))
      } catch {}
      context.push('Owner work records from the harness (qwen recall ' + kind + '). The owner asked about their own work, the manuals or qwen itself. ' +
        'Answer from these records, not from memory, in Korean, under short headings in this order where they apply: 질문하신 내용, 방금 한 일, 지금 하는 일, 문서 기록, 매뉴얼에 저장된 내용, 핵심 기능. ' +
        'Give dates and the request as recorded, one line each, newest first, and the result in one or two lines. Say plainly when a record is missing. ' +
        'For more, run qwen recall requests 검색어, qwen recall manuals 검색어 or qwen recall features.\n' + parts.join('\n\n').slice(0, 7000))
    }
  } catch {}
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
if (name === 'SessionEnd') {
  // The last request of the session: file what it left loose at the top of .agent-local.
  try { (await import('../tools/recall/request-folder.mjs')).end({ ws: workspace, state: root, session: id }) } catch {}
}
