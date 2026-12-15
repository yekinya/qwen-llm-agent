import type { Message, UserMessage } from '../types/message.js'
import { textToolCall } from './ownerReport.mjs'

// This projection is used for the root inference request only. Persisted turns,
// resumes, per-worker conversations and the compactor retain their own history.
export function coordinatorContext(messages: Message[], request: string, ledger: string,
  makeUser: (text: string) => UserMessage): Message[] {
  const users = messages.filter((m): m is UserMessage => m.type === 'user' && !m.isMeta && !m.isCompactSummary &&
    (typeof m.message.content === 'string' || !m.message.content.some(b => b.type === 'tool_result')))
  const userText = (m: UserMessage) => typeof m.message.content === 'string' ? m.message.content :
    m.message.content.flatMap(b => b.type === 'text' ? [b.text] : []).join('\n')
  const human = new Set(users)
  const start = users.findLastIndex(m => userText(m).trim() === request.trim())
  const current = start >= 0 ? users.slice(start) : users.slice(-1)
  const prior = current.length ? messages.slice(0, messages.indexOf(current[0]!)) : messages
  const earlier = prior.filter(m => m.type === 'user' && !m.isMeta && !m.isCompactSummary && human.has(m)).slice(-2)
    .map(m => userText(m as UserMessage).slice(0, 400))
  const lastAnswer = prior.findLast(m => m.type === 'assistant' && m.message.content.every(b => b.type === 'text'))
  if (lastAnswer?.type === 'assistant') {
    const answer = lastAnswer.message.content.flatMap(b => b.type === 'text' ? [b.text] : []).join('\n')
    if (!textToolCall(answer)) earlier.push(answer.slice(0,700))
  }
  const summary = messages.findLast(m => m.type === 'user' && m.isCompactSummary)
  if (summary?.type === 'user') earlier.unshift(userText(summary).slice(-900))
  const last = messages.at(-1)
  const errors = last?.type === 'user' && Array.isArray(last.message.content) ? last.message.content.flatMap(b =>
    b.type === 'tool_result' && b.is_error ? [typeof b.content === 'string' ? b.content : (b.content ?? []).flatMap(c => c.type === 'text' ? [c.text] : []).join(' ')] : []) : []
  const context = earlier.length ? [makeUser('Previous conversation (brief):\n' + earlier.join('\n'))] : []
  const state = [ledger, ...errors.map(e => 'Last tool error: ' + e.slice(0, 420))].filter(Boolean).join('\n')
  const owner = start < 0 && request && !current.some(m => userText(m).includes(request)) ? [makeUser(request), ...current] : current
  return [...context, ...owner, ...(state ? [makeUser('Current coordinator record after receiving the request:\n' + state)] : [])]
}
