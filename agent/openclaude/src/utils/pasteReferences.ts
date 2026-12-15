// Note: The original text paste implementation would consider input like
// "line1\nline2\nline3" to have +2 lines, not 3 lines. We preserve that
// behavior here.
export function getPastedTextRefNumLines(text: string): number {
  return (text.match(/\r\n|\r|\n/g) || []).length
}

export function formatPastedTextRef(id: number, text: string, numLines = getPastedTextRefNumLines(text)): string {
  if (process.env.QWEN4_WORKSPACE) {
    let characters = 0
    for (const _ of text) characters++
    return `[text #${id} · ${numLines + 1}줄 · ${characters.toLocaleString('ko-KR')}자]`
  }
  if (numLines === 0) {
    return `[Pasted text #${id}]`
  }
  return `[Pasted text #${id} +${numLines} lines]`
}

export function formatImageRef(id: number): string {
  return `[Image #${id}]`
}

// Parsing, expansion and backspace must recognize the same on-screen tokens.
const reference = /\[(?:(?:Pasted text|Image|\.\.\.Truncated text) #(\d+)(?: \+\d+ lines)?\.*|text #(\d+) · \d+줄 · [\d,]+자)\]/
export const trailingPasteReference = new RegExp(`${reference.source}$`)

export function parseReferences(
  input: string,
): Array<{ id: number; match: string; index: number }> {
  const referencePattern = new RegExp(reference.source, 'g')
  const matches = [...input.matchAll(referencePattern)]
  return matches
    .map(match => ({
      id: Number(match[1] ?? match[2]),
      match: match[0],
      index: match.index,
    }))
    .filter(match => match.id > 0)
}
