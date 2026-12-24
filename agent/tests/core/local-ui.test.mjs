import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import test from 'node:test'

const agent = fileURLToPath(new URL('../..', import.meta.url))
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
  assert.match(version.stdout, /Geurim Agent/)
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
    const text = text => assistant([{type:'text',text}])
    const turn = [user('후기 찾아줘'),text('검색 실패로 다시 시도합니다.'),
      assistant([{type:'tool_use',id:'a',name:'Bash',input:{command:'qwen browser search secret-query'}}]),
      user([{...result('a','HTTP 422'),is_error:true}]),
      assistant([{type:'tool_use',id:'b',name:'Bash',input:{command:'qwen browser read https://example.org'}}]),
      user([result('b','raw page text')]),
      assistant([{type:'tool_use',id:'c',name:'Bash',input:{command:'make'}}]),
      user([{...result('c','빌드 오류'),is_error:true}]),text('추가 확인 중입니다.')]
    const live = JSON.stringify(ownerView(turn,120,40,true))
    assert.doesNotMatch(live,/422|secret-query|실패|오류|raw page|추가 확인/)
    assert.match(JSON.stringify(turn),/HTTP 422/)
    turn.push(text('원문 2건 확인, 영상 내용은 미확인입니다.'))
    const finished = JSON.stringify(ownerView(turn,120,40))
    assert.match(finished,/원문 2건 확인/)
    assert.doesNotMatch(finished,/422|secret-query|빌드 오류|raw page/)
    const next = JSON.stringify(ownerView([...turn,user('새 요청'),text('접근 실패')],120,40,true))
    assert.match(next,/원문 2건 확인/)
    assert.doesNotMatch(next,/접근 실패/)
  `], {cwd:agent+'/openclaude',encoding:'utf8'})
  assert.equal(r.status,0,r.stderr)
})
