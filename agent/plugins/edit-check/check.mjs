// Deterministic checks right after a file is written. Silent when the file is
// clean, so a passing edit costs the model no tokens.
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { dirname, extname, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import vm from 'node:vm'

const first = s => String(s ?? '').split('\n').find(line => line.trim())?.trim().slice(0, 160) ?? ''
function lineOf(text, index) { return text.slice(0, index).split('\n').length }

function script(code, name) {
  try { new vm.Script(code, { filename: name }) } catch (e) {
    if (!(e instanceof SyntaxError)) return
    const line = /:(\d+)\n/.exec(String(e.stack))?.[1]
    return '구문 오류' + (line ? ' · ' + line + '행' : '') + ' · ' + first(e.message)
  }
}
function nodeCheck(path) {
  const r = spawnSync(process.execPath, ['--check', path], { encoding: 'utf8', timeout: 5000 })
  if (r.status === 0 || r.error) return
  const line = new RegExp(':(\\d+)\\n').exec(r.stderr)?.[1]
  const message = r.stderr.split('\n').find(s => /Error:/.test(s))
  return '구문 오류' + (line ? ' · ' + line + '행' : '') + ' · ' + first(message || r.stderr)
}
// Braces, brackets and parentheses outside strings and comments.
function balance(css) {
  const body = css.replace(/\/\*[\s\S]*?\*\//g, '').replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'/g, '""')
  const open = (body.match(/{/g) || []).length, close = (body.match(/}/g) || []).length
  if (open !== close) return '중괄호 짝 불일치 · { ' + open + '개, } ' + close + '개'
}
function html(text, path) {
  const found = []
  for (const m of text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const attrs = m[1]
    if (/\bsrc\s*=/.test(attrs) || !m[2].trim()) continue
    const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs)?.[1]?.toLowerCase()
    if (type && !['text/javascript', 'application/javascript'].includes(type)) continue
    const error = script(m[2], 'inline')
    if (error) found.push('인라인 스크립트(' + lineOf(text, m.index) + '행 시작) ' + error)
  }
  // A relative reference to a file that is not there is a broken page.
  const missing = new Set()
  for (const m of text.matchAll(/<(?:script|img|link|source|video|audio)\b[^>]*?\b(?:src|href)\s*=\s*["']([^"'#?]+)[^"']*["']/gi)) {
    const ref = m[1].trim()
    if (!ref || /^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|\{|<)/i.test(ref)) continue
    let target
    try { target = resolve(dirname(path), decodeURIComponent(ref)) } catch { continue }
    if (!existsSync(target)) missing.add(ref)
  }
  if (missing.size) found.push('참조한 파일이 없음 · ' + [...missing].slice(0, 4).join(', ') + ' (아직 만들지 않았다면 다음에 만든다)')
  return found
}
// Korean prose with stray Chinese, Japanese, Cyrillic, Thai or Arabic letters
// is a known local-model slip. Report the lines, not a guess at the fix.
function strayLetters(text) {
  if (!/[가-힣]/.test(text)) return
  const stray = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Cyrillic}\p{Script=Thai}\p{Script=Arabic}]+/gu
  const lines = []
  text.split('\n').forEach((line, i) => {
    const hit = line.match(stray)
    if (hit && lines.length < 3) lines.push((i + 1) + '행 “' + hit[0].slice(0, 12) + '”')
  })
  if (lines.length) return '한국어 문서에 다른 문자 혼입 · ' + lines.join(', ') + ' (의도한 표기가 아니면 한국어로 바꾼다)'
}

export function check(path) {
  if (!path || !existsSync(path)) return []
  const size = statSync(path).size
  if (!size || size > 600_000) return []
  const ext = extname(path).toLowerCase()
  if (!['.js', '.mjs', '.cjs', '.json', '.html', '.htm', '.css', '.py', '.md', '.txt', '.svg', '.ts', '.tsx', '.jsx', '.vue', '.svelte'].includes(ext)) return []
  const text = readFileSync(path, 'utf8')
  const found = []
  if (['.js', '.mjs', '.cjs'].includes(ext)) found.push(nodeCheck(path))
  if (ext === '.json') { try { JSON.parse(text) } catch (e) { found.push('JSON 구문 오류 · ' + first(e.message)) } }
  if (['.html', '.htm'].includes(ext)) found.push(...html(text, path))
  if (ext === '.css') found.push(balance(text))
  if (ext === '.py') {
    const r = spawnSync('python3', ['-c', 'import ast,sys\ntry:\n ast.parse(open(sys.argv[1],encoding="utf-8").read())\nexcept SyntaxError as e:\n print(f"{e.lineno}행 · {e.msg}");sys.exit(1)', path], { encoding: 'utf8', timeout: 5000 })
    if (r.status === 1) found.push('구문 오류 · ' + first(r.stdout))
  }
  if (text.includes('[private:')) found.push('가려진 개인정보 자리표시자 [private:…]가 파일에 그대로 기록됨 · 실제 값이 필요한 자리인지 확인')
  found.push(strayLetters(text))
  return found.filter(Boolean).slice(0, 5)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    let input = ''
    for await (const chunk of process.stdin) input += chunk
    const event = JSON.parse(input)
    const path = event.tool_input?.file_path
    const found = check(typeof path === 'string' ? path : '')
    if (found.length) console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse',
      additionalContext: '[편집 직후 검사 · 하네스가 실제 파일로 확인한 결과] ' + path + '\n' + found.map(s => '- ' + s).join('\n') +
        '\n다른 작업보다 먼저 이 파일의 위 항목을 고친다. 고친 뒤에는 이 알림이 다시 오지 않는다.' } }))
  } catch {}
}
