// Run with Node from the deployed CLI. An optional HTML path adds a real-file case.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { patchHunks } from '../openclaude/src/local/nativeDiff.ts'

const agent = fileURLToPath(new URL('..', import.meta.url))
const require = createRequire(join(agent, 'openclaude/package.json'))
const { structuredPatch } = require('diff')
process.env.QWEN4_AGENT_DIR = agent
assert.equal(typeof require(join(agent, 'bin/agent-native.node')).replacementHunks, 'function')

function compare(baseline, current, repeats = 1) {
  const times = [[], []]
  const operations = [baseline, current]
  for (let i = 0; i < 18; i++) {
    for (const key of [i % 2, 1 - i % 2]) {
      const start = performance.now()
      for (let j = 0; j < repeats; j++) operations[key]()
      if (i >= 3) times[key].push((performance.now() - start) / repeats)
    }
  }
  const [before, after] = times.map(group => group.sort((a,b) => a - b)[7].toFixed(3))
  return { '기존 ms': before, '적용 후 ms': after }
}

const results = {}
function diff(name, before, after, repeats) {
  const baseline = () => structuredPatch('file', 'file', before, after, undefined, undefined,
    { context: 3, ignoreWhitespace: false, timeout: 5000 }).hunks
  const current = () => patchHunks('file', before, after, false, 3)
  assert.deepEqual(current(), baseline())
  results[name] = compare(baseline, current, repeats)
}

if (process.argv[2]) {
  const html = readFileSync(process.argv[2], 'utf8')
  const after = html.includes('<head>') ? html.replace('<head>', '<head>\n<!-- measured -->') : '<!-- measured -->\n' + html
  diff('HTML 한 줄', html, after, 50)
}
const lines = Array.from({length: 10000}, (_, i) => 'const item' + i + ' = ' + i + ';\n')
const before = lines.join('')
diff('100줄 분산 교체', before, lines.map((line, i) => i % 100 === 0 ? '// ' + i + '\n' : line).join(''), 5)
diff('연속 1000줄 교체', before, lines.map((line, i) => i >= 1000 && i < 2000 ? '// ' + i + '\n' : line).join(''), 1)

const root = mkdtempSync(join(tmpdir(), 'agent-hook-bench-'))
try {
  const script = join(agent, 'core/events.mjs')
  const options = {encoding: 'utf8', env: {...process.env, QWEN4_STATE_DIR:root, QWEN4_WORKSPACE:root},
    input: JSON.stringify({session_id:'bench', hook_event_name:'UserPromptSubmit'})}
  function run(executable, args) {
    const result = spawnSync(executable, args, options)
    assert.equal(result.status, 0, result.stderr)
  }
  results['기본 훅'] = compare(() => run(process.execPath, [script]),
    () => run(join(agent, 'bin/agent-hook'), [process.execPath, script]))
} finally { rmSync(root, {recursive:true, force:true}) }
console.table(results)
