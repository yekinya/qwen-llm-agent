import type { BetaRawMessageStreamEvent as Event } from '@anthropic-ai/sdk/resources/beta/messages/messages.mjs'

// A receipt only acknowledges the arrival of this message. Never synthesize the result of an action.
export function requestedReceipt(text: string): string | undefined {
  return /^(?:(?:이\s*)?(?:메시지|메세지)(?:가|를)?\s*(?:잘\s*)?(?:전달\s*(?:되었|됐)|수신\s*(?:되었|됐)|도착했)으면\s*[,，]?\s*)["“']([^"”'\n]{1,100})["”']\s*(?:이?라고(?:만)?|만)\s*(?:답(?:장|변)?(?:해\s*(?:줘|주세요)|하세요)|말해\s*(?:줘|주세요))[.!]?$/u.exec(text.trim())?.[1]
}

function repetitionStart(tail: string): number | undefined {
  const translations = tail.match(/\(or(?: in)? (?:english|korean)\b[^)]{0,180}\)/gi)
  if (translations && translations.length >= 6) return tail.indexOf(translations[0]!)
  const phrases = tail.split(/(?<=[.!?。！？])\s+|\n+/u).map(s => s.trim()).filter(s => s.length >= 12)
  for (let period = 1; period <= 4; period++) {
    const end = phrases.length - 1 // the last span may be incomplete
    if (end < period * 4) continue
    const sequence = phrases.slice(end - period, end).join('\n')
    if ([2, 3, 4].every(i => phrases.slice(end - i * period, end - (i - 1) * period).join('\n') === sequence)) {
      const first = phrases[end - 4 * period]!
      return tail.indexOf(first) + first.length
    }
  }
  return undefined
}

// Close the SDK iterator normally so its finally cancels the HTTP body, while the CLI receives a complete text block.
export async function* guardLocalReply(source: AsyncIterable<Event>): AsyncGenerator<Event> {
  let tail = '', nextScan = 96, chars = 0, fences = '', inCode = false, prose = true
  for await (const part of source) {
    if (part.type === 'content_block_start') {
      tail = ''; chars = 0; nextScan = 96; fences = ''; inCode = false
      if (part.content_block.type === 'tool_use') prose = false
    }
    if (prose && part.type === 'content_block_delta' && part.delta.type === 'text_delta') {
      const chunk = part.delta.text
      // Carry incomplete backtick delimiters across streamed token boundaries.
      const joined = fences + chunk
      fences = '`'.repeat((joined.match(/`+$/)?.[0].length ?? 0) % 3)
      const body = joined.slice(0, joined.length - fences.length)
      const sections = body.split('```')
      for (let i = 0; i < sections.length; i++) {
        if (i) { inCode = !inCode; tail = '' }
        if (!inCode) tail = (tail + sections[i]).slice(-4096)
      }
      chars += chunk.length
      if (!inCode && chars >= nextScan) {
        nextScan = chars + 96
        const repeat = repetitionStart(tail)
        if (repeat !== undefined) {
          const prefix = chunk.slice(0, Math.max(0, chunk.length - (tail.length - repeat))).trimEnd()
          if (prefix) yield {...part, delta: {...part.delta, text: prefix}}
          yield {type: 'content_block_stop', index: part.index}
          yield {type: 'message_delta', delta: {stop_reason: 'end_turn', stop_sequence: null},
            usage: {output_tokens: Math.ceil(chars / 4)}} as Event
          yield {type: 'message_stop'}
          return
        }
      }
    }
    yield part
  }
}
