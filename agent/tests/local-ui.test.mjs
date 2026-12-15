import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const agent = fileURLToPath(new URL('..', import.meta.url))
test('local terminal copy preserves dynamic messages, paths, internal keys and comparisons', () => {
  const script = [
    "import assert from 'node:assert/strict'",
    "import {localizeUiSource} from './scripts/local-ui-copy.ts'",
    "const original = \"export const show = (user, key) => ({label: `Tell Claude: \\${user}`, title: 'Open Claude', key: 'claude', visible: key === 'Claude Code', cmd: 'claude --version', path: '.claude/config', file: 'CLAUDE.md'});\"",
    "const transformed = localizeUiSource('fixture.tsx', original)",
    "const show = Function(transformed.replace('export const show =', 'return'))()",
    "delete process.env.QWEN4_WORKSPACE",
    "assert.equal(show('x','').label,'Tell Claude: x')",
    "process.env.QWEN4_WORKSPACE='/fixture'",
    "assert.deepEqual(show('Claude sample','Claude Code'), {label:'Tell Qwen: Claude sample',title:'Qwen',key:'claude',visible:true,cmd:'claude --version',path:'.claude/config',file:'CLAUDE.md'})",
    "const jsx = localizeUiSource('demo.tsx','<Text color=\"claude\">Ask Claude Code to continue</Text>')",
    "assert.ok(jsx.includes('Qwen') && jsx.includes('color=\"claude\"'))",
  ].join('\n')
  const result = spawnSync(agent + '/bin/bun', ['-e', script], {cwd: agent+'/openclaude', encoding:'utf8'})
  assert.equal(result.status, 0, result.stderr)
})

test('installed qwen version and help use local product and model names', () => {
  const run = flag => spawnSync(agent + '/bin/qwen', [flag], {cwd:agent, encoding:'utf8'})
  const version = run('--version')
  assert.equal(version.status, 0, version.stderr)
  assert.match(version.stdout, /Qwen4 Local CLI/)
  const help = run('--help')
  assert.equal(help.status, 0, help.stderr)
  assert.doesNotMatch(help.stdout, /claude/i)
})

test('main conversation hides worker calls, progress and handoffs while retaining owner decisions', () => {
  const r = spawnSync(agent + '/bin/bun', ['-e', `
    import assert from 'node:assert/strict'
    import { ownerView } from './src/local/ownerView.ts'
    const assistant = content => ({type:'assistant',message:{content}})
    const user = content => ({type:'user',message:{content}})
    const result = (id, content) => ({type:'tool_result',tool_use_id:id,content})
    const entries = [user('work'),assistant([{type:'tool_use',id:'w',name:'Agent'},{type:'tool_use',id:'ask',name:'AskUserQuestion'}]),
      {type:'progress',parentToolUseID:'w',toolUseID:'r',data:{type:'agent_progress'}},
      user([result('w','private worker data'),result('ask','owner choice')]),
      assistant([{type:'text',text:'final deliverable'}])]
    const output = JSON.stringify(ownerView(entries,120,40))
    assert.doesNotMatch(output,/private worker data|agent_progress|"Agent"/)
    assert.match(output,/owner choice/)
    assert.match(output,/final deliverable/)
  `], {cwd:agent+'/openclaude',encoding:'utf8'})
  assert.equal(r.status,0,r.stderr)
})
