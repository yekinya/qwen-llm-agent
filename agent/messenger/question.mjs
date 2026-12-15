import {randomBytes} from 'node:crypto'

export function newQuestion(input, id) {
  if (!input || typeof input.question !== 'string' || !input.question.trim() || input.question.length > 1800 ||
      !Array.isArray(input.options) || input.options.length < 2 || input.options.length > 4 ||
      !input.options.every(o => typeof o?.label === 'string' && o.label.trim() && o.label.length < 200)) throw Error('invalid question')
  return {id, code: randomBytes(4).toString('hex'), title: input.question, multiple: input.multiSelect === true,
    labels: input.options.map(o => o.label), descriptions: input.options.map(o => String(o.description ?? '').slice(0, 120)),
    checked: new Set(), answer: null}
}

export async function showQuestion(job, q) {
  const prefix = '/선택 ' + q.code + ' '
  const labels = q.labels.map((l,i) => (q.multiple ? (q.checked.has(i) ? '☑ ' : '☐ ') : '○ ') + (i+1) + '. ' + l +
    (q.descriptions[i] ? ' — ' + q.descriptions[i] : ''))
  const command = prefix + (q.multiple ? '1,2' : '1')
  const rows = q.labels.map((_,i) => [{text: prefix + (q.multiple ? '+' : '') + (i+1)}])
  if (q.multiple) rows.push([{text: prefix + '확인'}])
  await job.reply([q.title, ...labels, '번호 선택 · ' + command, '직접 입력 · /입력 ' + q.code + ' 내용'].join('\n'),
    {keyboard: rows, resize_keyboard: true, one_time_keyboard: !q.multiple})
}

export async function receiveChoice(m, job, match) {
  const q = job?.question
  if (!q || q.code !== match[2] || q.answer !== null) return m.reply('유효한 선택 요청을 확인하세요.')
  const text = (match[3] || '').trim()
  if (match[1] === '입력' && text && text.length <= 1024) q.answer = text
  else if (match[1] === '선택') {
    if (q.multiple && /^\+[1-4]$/.test(text)) {
      const i = Number(text.slice(1)) - 1
      if (i < q.labels.length) {
        if (q.checked.has(i)) q.checked.delete(i)
        else q.checked.add(i)
        return showQuestion(job, q)
      }
    }
    const ids = q.multiple && text === '확인' ? [...q.checked].sort((a,b) => a-b) :
      /^[1-4](?:\s*,\s*[1-4])*$/.test(text) ? [...new Set(text.split(',').map(n => Number(n)-1))] : []
    if (ids.length && (q.multiple || ids.length === 1) && ids.every(i => i < q.labels.length)) {
      q.answer = ids.map(i => q.labels[i]).join(', ')
    }
  }
  if (q.answer === null) return m.reply('선택할 번호를 확인하세요. ' + (q.multiple ? '여러 번호를 쉼표로 구분할 수 있습니다.' : '한 개만 선택하세요.'))
  return m.reply('선택을 반영했습니다.', {remove_keyboard: true})
}
