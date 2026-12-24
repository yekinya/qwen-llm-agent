import type { Message, AssistantMessage } from '../types/message.js'
import { useEffect, useMemo, useReducer, useState } from 'react'
import { stringWidth } from '../ink/stringWidth.js'
import { invalidReceipt, ownerReport } from './ownerReport.mjs'
import { displayAnswer, needsReveal } from './ownerDisplay.mjs'

// Only completed answers in the terminal projection need a lookup. Hold
// those rows until the reply or timeout so the alias never flashes first.
export function useOwnerView(messages: Message[], columns: number, rows: number, running: boolean) {
  const [answers] = useState(() => new WeakMap<Message, Message>())
  const [revision, refresh] = useReducer(n => n + 1, 0)
  const view = useMemo(() => process.env.QWEN4_AGENT_CONTEXT
    ? ownerView(messages, columns, rows, running) : messages, [messages, columns, rows, running])
  const {ready, pending} = useMemo(() => {
    const pending: Message[] = []
    const ready = view.flatMap(m => {
      const answer = answers.get(m)
      if (answer) return [answer]
      if (!process.env.QWEN4_AGENT_CONTEXT || !needsReveal(m)) return [m]
      pending.push(m)
      return []
    })
    return {ready, pending}
  }, [view, answers, revision])
  useEffect(() => {
    if (!pending.length) return
    let active = true
    void Promise.all(pending.map(async m => answers.set(m, await displayAnswer(m))))
      .then(() => { if (active) refresh() })
    return () => { active = false }
  }, [answers, pending])
  return ready
}

// Cache immutable completed response blocks across status ticks and later turns.
const reports = new WeakMap<AssistantMessage, {first: AssistantMessage; blocks: number; request: string; columns: number; rows: number; value: AssistantMessage}>()

export function ownerView(messages: Message[], columns: number, rows: number, running = false): Message[] {
  const output: Message[] = []
  let draft: AssistantMessage[] = [], request = '', planId = '', handoff = ''
  function flush() {
    if (!draft.length) return
    const first = draft[0]!
    const last = draft[draft.length - 1]!
    const cached = reports.get(last)
    if (cached && cached.first === first && cached.blocks === draft.length && cached.request === request &&
        cached.columns === columns && cached.rows === rows) {
      output.push(cached.value)
      draft = []
      return
    }
    const plain = draft.flatMap(m => m.message.content.flatMap(b => b.type === 'text' ? [b.text] : [])).join('\n')
    const report = ownerReport(plain, request, {columns, rows, width: stringWidth})
    const summary = report === invalidReceipt && handoff ? report + '\n' + handoff : report
    const value: AssistantMessage = draft.length === 1 && summary === plain && first.message.content.every(b => b.type === 'text') ? first :
      {...first, message: {...first.message, content: [{type: 'text', text: summary}]}}
    reports.set(last, {first, blocks: draft.length, request, columns, rows, value})
    output.push(value)
    draft = []
  }
  const hidden = new Set<string>()
  // Only the presentation changes. Keep every call/result pair in the real
  // transcript for recovery and explicit inspection. Never hide user decisions.
  for (const m of messages) {
    if (m.type !== 'user' || !Array.isArray(m.message.content)) continue
    for (const b of m.message.content)
      if (b.type === 'tool_result' && b.is_error) hidden.add(b.tool_use_id)
  }
  for (let m of messages) {
    if (m.type === 'assistant') {
      const content = m.message.content.filter(block => {
        if (block.type !== 'tool_use') return true
        draft = []
        if (block.name === 'PlanWork') planId = block.id
        if (block.name === 'AskUserQuestion') { hidden.delete(block.id); return true }
        const cmd = (block.input as {command?: string} | undefined)?.command
        const lookup = ['WebSearch','WebFetch'].includes(block.name) ||
          (block.name === 'Bash' && typeof cmd === 'string' && /\bqwen\s+browser\s+(?:search|read)\b/.test(cmd))
        if (block.name !== 'Agent' && !lookup && !hidden.has(block.id)) return true
        hidden.add(block.id)
        return false
      })
      if (!content.length) continue
      if (content.length !== m.message.content.length) m = {...m, message:{...m.message, content}}
    } else if (m.type === 'progress' && (hidden.has(m.parentToolUseID) || hidden.has(m.toolUseID) || m.data.type === 'agent_progress')) continue
    else if (m.type === 'user' && Array.isArray(m.message.content)) {
      // Old transcripts can end in unrenderable XML. Preserve the last
      // scheduler states without replaying tool payloads or model claims.
      for (const b of m.message.content) {
        if (!planId || b.type !== 'tool_result' || b.tool_use_id !== planId || typeof b.content !== 'string') continue
        const jobs = [...b.content.matchAll(/^(main\/[\w./-]+) \[(완료|실패|차단|취소)\]/gm)]
        handoff = jobs.length ? '하위 작업 보고 · ' + jobs.slice(0,8).map(j=>j[1] + ' ' + j[2]).join(', ') : ''
      }
      const content = m.message.content.filter(b => b.type !== 'tool_result' || !hidden.has(b.tool_use_id))
      if (!content.length) continue
      if (content.length !== m.message.content.length) m = {...m, message:{...m.message, content}}
    }
    if (m.type === 'user' && !m.isMeta) {
      const content = m.message.content
      if (typeof content === 'string' || !content.some(b => b.type === 'tool_result')) {
        flush()
        planId = handoff = ''
        request = typeof content === 'string' ? content : content.flatMap(b => b.type === 'text' ? [b.text] : []).join('\n')
      }
    }
    if (m.type === 'assistant' && !m.isApiErrorMessage) {
      const blocks = m.message.content
      if (blocks.some(b => b.type === 'tool_use')) draft = []
      const other = blocks.filter(b => b.type !== 'text')
      if (other.length && (other.length === blocks.length || other.some(b => b.type === 'tool_use'))) output.push(other.length === blocks.length ? m : {...m, message: {...m.message, content: other}})
      if (blocks.some(b => b.type === 'text') && !blocks.some(b => b.type === 'tool_use')) draft.push(m)
    } else { if (m.type === 'assistant') flush(); output.push(m) }
  }
  // The next block may still be a tool call. Do not flash a narration of a
  // recoverable failure before we know whether this is the final answer.
  if (!running) flush()
  return output
}
