import type { Message, AssistantMessage } from '../types/message.js'
import { stringWidth } from '../ink/stringWidth.js'
import { invalidReceipt, ownerReport } from './ownerReport.mjs'

// Cache immutable completed response blocks across status ticks and later turns.
const reports = new WeakMap<AssistantMessage, {first: AssistantMessage; blocks: number; request: string; columns: number; rows: number; value: AssistantMessage}>()

export function ownerView(messages: Message[], columns: number, rows: number): Message[] {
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
  for (let m of messages) {
    if (m.type === 'assistant') {
      const content = m.message.content.filter(block => {
        if (block.type === 'tool_use' && block.name === 'PlanWork') planId = block.id
        if (block.type !== 'tool_use' || block.name !== 'Agent') return true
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
  flush()
  return output
}
