import type { Message, StreamEvent } from '../types/message.js'
import { mask } from './privacy.mjs'

export const sensitive = /-----BEGIN .*KEY|(?:Bearer\s+|sk-[a-z\d_-]{10}|AKIA[A-Z0-9]{16}|gh[pousr]_|github_pat_|xox[baprs]-)|(?:password|token|secret|api[_-]?key|비밀번호)\s*[:=]\s*\S|:\/\/[^\s/]+@|[?&](?:key|token|password)=/i

const limit = 16_000
// Preserve line breaks, but never interpret terminal commands from model/peer text.
export function visibleText(value: unknown, size = limit): string {
  if (typeof value !== 'string') return ''
  const text = value.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, '')
    .replace(/\r\n?/g, '\n').replace(/\t/g, '  ')
    .replace(/[\p{Cc}\p{Cf}]/gu, c => c === '\n' ? c : '')
  if (sensitive.test(text) || /(?:token|secret|password|api[_-]?key)["']?\s*[:=]|data:\S*;base64,|[A-Za-z0-9+/]{200}|<think(?:>|ing>)/i.test(text)) return '… 비공개 내용 생략'
  const redacted = mask(text)
  return redacted.length > size ? '…\n' + redacted.slice(2 - size) : redacted
}

// The running process keeps a bounded tail. The project-wide status contains
// only visible replies and action summaries, never tool arguments or raw results.
export class ThreadTranscript {
  private local = ''
  private shared = ''
  private draft = ''
  private tools = new Map<string, string>()

  add(line: string, detail = '') {
    const summary = visibleText(line).trim()
    if (!summary) return
    const suffix = detail ? '\n' + visibleText(detail, 1200).trim() : ''
    this.local = (this.local + '\n' + summary + suffix).slice(-limit)
    this.shared = (this.shared + '\n' + summary).slice(-limit)
  }

  observe(message: Message | StreamEvent) {
    if (message.type === 'stream_event') {
      const e = message.event
      if (e.type === 'message_start') this.draft = ''
      if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') {
        this.draft = (this.draft + e.delta.text).slice(-limit)
      }
    } else if (message.type === 'assistant') {
      for (const block of message.message.content) {
        if (block.type === 'text') {
          // A final block replaces its own live preview.
          this.draft = ''
          if (block.text.trim()) this.add('응답 · ' + block.text)
        } else if (block.type === 'tool_use') {
          const input = block.input as Record<string, unknown> | undefined
          const target = input?.description || input?.file_path || input?.command
          this.tools.set(block.id, block.name)
          if (this.tools.size > 128) this.tools.delete(this.tools.keys().next().value!)
          this.add('실행 · ' + block.name, typeof target === 'string' ? target : '')
        }
      }
    } else if (message.type === 'user' && Array.isArray(message.message.content)) {
      for (const block of message.message.content) {
        if (block.type !== 'tool_result') continue
        const name = this.tools.get(block.tool_use_id)
        this.tools.delete(block.tool_use_id)
        const output = (block.is_error || name === 'Bash') && typeof block.content === 'string'
          ? block.content.slice(-2400) : ''
        this.add((block.is_error ? '실패 · ' : '결과 · ') + (name || '도구'), output)
      }
    }
  }

  tail(shared = false) {
    const committed = shared ? this.shared : this.local
    return (committed + (this.draft ? '\n응답 · ' + visibleText(this.draft) : '')).trim().slice(-limit)
  }
}
