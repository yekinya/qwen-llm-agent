// The owner view is a projection. Keep tool payloads, session history and model inputs intact.
const numbered = /^\s*(?:\*\*)?(\d{1,3})[.)]\s+/
// Removing a bold item number leaves its closing marker; drop an unpaired one.
const unbold = s => (s.match(/\*\*/g)?.length ?? 0) % 2 ? s.replace(/\*\*(?!.*\*\*)/, '').trim() : s
const operation = /^\s*(?:[-*]\s+)?(?:Read|Write|Edit|Update|Glob|Grep|Bash|NotebookEdit|TaskUpdate)(?:\(|:\s|\s+\S+\/)|^\s*[+\-]{3} [ab]\//
const problem = /실패|미완료|미검증|미확인|품질 미달|보류|중단|불가|거절|못했|필요합니다|확인하지 못|차단|못\s*(?:돌|했|실행|열)|EPERM|EACCES|blocked|failed|untested|unverified|pending/i
const outcome = /완료|확인|생성|변경|저장|수정|통과|passed|created|verified|implemented/i

export function requestedItems(request) {
  const lines = request.split(/\r?\n/).map(s => s.trim())
  const numberedItems = lines.filter(s => numbered.test(s))
  const items = numberedItems.length ? numberedItems : lines.filter(s => /^[-*]\s+/.test(s))
  return (items.length ? items : [request]).filter(Boolean).map(s => unbold(s.replace(numbered, '').replace(/^[-*]\s+/, '').trim()).slice(0, 180))
}

// A textual invocation is never executable. Exclude fenced documentation.
export function textToolCall(value) {
  return /<tool_call(?:\s[^>]*)?>|(?:^|\n)\s*<(?:function|parameter)=[\w.-]+>/i.test(value.replace(/`{3}[\s\S]*?(?:`{3}|$)/g, ''))
}
export const invalidReceipt = '작업 결과 미확인 · 도구 호출 형식 오류로 텍스트 명령은 실행되지 않았습니다.'

// Passing terminal geometry also bounds wrapped display rows. The messenger uses Unicode scalars.
export function ownerReport(input, request = '', layout) {
  const source = input.trim()
  if (textToolCall(source)) return invalidReceipt
  if (!source) return ''
  const columns = Math.max(1, (layout?.columns ?? 80) - 6)
  const rows = layout ? Math.max(2, 2 * Math.max(1, layout.rows - 6)) : Infinity
  const budget = 3900
  const linesUsed = s => Number.isFinite(rows) ? s.split('\n').reduce((n, line) =>
    n + Math.max(1, Math.ceil(layout.width(line.replace(/\t/g, '        ')) / columns)), 0) : 0
  const fits = s => [...s].length <= budget && linesUsed(s) <= rows
  const lines = source.split('\n')
  // Keep the scheduler's handoff visible even after a long model answer or a one-line request.
  const actionLines=lines.filter(line=>line.startsWith('오너 조치 · '))
  // A single result displayed as a code block is often the entire requested answer.
  if (!actionLines.length&&/(?:한\s*줄|one line|single line)/i.test(request)) {
    const answer = /(?:최종|결과|final|result)[^\n]{0,100}\n\s*`{3}(?:text|plaintext)?\n([^\n`]{1,260})\n`{3}/i.exec(source)
    if (answer && fits(answer[1].trim())) return answer[1].trim()
  }
  const dump = lines.filter(line => operation.test(line)).length >= 3
  const requirements = requestedItems(request)
  const actionRequest = /수정|생성|설치(?!\s*(?:목록|리스트|내역|현황|상태|된|한|되어))|구현|변경|만들|고쳐|고치|검증|fix|implement|create|\binstall(?!ed\b)|update/i.test(request)
  const materialLines = lines.filter(l => l.trim()).length
  const verboseWork = actionRequest && materialLines > Math.max(6, requirements.length * 3 + 2)
  if (!dump && !verboseWork && source.length <= budget * 2 && fits(source)) return source
  let section = 0, inFence = false
  const facts = []
  const seen = new Set()
  for (const [index, line] of lines.entries()) {
    if (/^\s*```/.test(line)) { inFence = !inFence; continue }
    if (inFence || operation.test(line) || /^\s*#{1,6}\s/.test(line)) continue
    if (/^\s*\|/.test(line) && /^\s*\|[\s|:-]+$/.test(lines[index + 1] || '')) continue
    const match = numbered.exec(line)
    if (match) section = Number(match[1])
    const value = unbold(line.trim().replace(/^[-*]\s+/, '').replace(numbered, '').trim())
    for (const sentence of (value.length > 300 ? value.split(/(?<=[.!?。！？])\s+/u) : [value])) {
      if (!sentence || seen.has(sentence) || /^[|+:=-]+$/.test(sentence)) continue
      seen.add(sentence)
      facts.push({value: sentence, section})
    }
  }
  const count = Math.max(1, requirements.length)
  const chosen = new Set()
  const report = []
  const clip = (s, max) => {
    const chars = [...s]
    return chars.length <= max ? s : chars.slice(0, Math.max(0, max - 1)).join('').trimEnd() + '…'
  }
  const append = (s, max) => {
    let line = clip(s, max)
    while (line && !fits([...report, line].join('\n'))) {
      if (line.length <= 6) return
      line = clip(line, Math.floor([...line].length * 0.75))
    }
    if (line) report.push(line)
  }
  const perItem = Math.max(12, Math.min(270, Math.floor(Math.min(budget, rows * columns / 2) / count) - 2))
  for(const action of actionLines.slice(0,4)){
    append(action,220)
    for(const fact of facts)if(fact.value===action)chosen.add(fact)
  }
  for (const [index, item] of requirements.entries()) {
    if (index >= Math.min(rows, 100)) break
    const words = item.toLowerCase().match(/[\p{L}\d_.-]{2,}/gu) || []
    let best, score = 0
    for (const fact of facts) {
      if (chosen.has(fact)) continue
      const v = fact.value.toLowerCase()
      const relevance = words.reduce((n, w) => n + Number(v.includes(w)), 0)
      const related = count === 1 || relevance > 0 || fact.section === index + 1
      if (!related) continue
      const concrete = /[\w/-]+\.[a-z]{1,6}\b|\d+\s*(?:건|개|tests?|passed)|[·—]/i.test(v)
      const points = 1 + Number(concrete) * 2 + relevance * 4 + (fact.section === index + 1 ? 8 : 0) + (problem.test(v) ? 5 : outcome.test(v) ? 3 : 0)
      if (points > score) { best = fact; score = points }
    }
    if (best) chosen.add(best)
    append((count > 1 ? (index + 1) + '. ' : '') + (best?.value || clip(item, 32) + ' · 결과 미확인'), perItem)
  }
  if (count === 1 && !problem.test(report[0] || '')) {
    const evidence = facts.find(f => !chosen.has(f) && /테스트|검증|통과|테스트 성공|tests? passed|verified|\bPASS\b/i.test(f.value))
    if (evidence) { chosen.add(evidence); append(evidence.value, 160) }
  }
  const problems=facts.filter(f=>!chosen.has(f)&&(problem.test(f.value)||/품질\s*점수/.test(f.value)))
  const priority=f=>Number(/EPERM|EACCES|차단|못\s*돌|브라우저 검|검증 미완료|품질 미달|실행 확인 ·/i.test(f.value))
  for (const fact of problems.sort((a,b)=>priority(b)-priority(a)).slice(0, 4)) append(fact.value, 290)
  if (!report.length) append(facts[0]?.value || (dump ? '작업 기록은 상세 보기에 있습니다.' : source), 350)
  return report.join('\n')
}
