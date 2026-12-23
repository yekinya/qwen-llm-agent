import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import test from 'node:test'
import {ownerReport,requestedItems} from '../../openclaude/src/local/ownerReport.mjs'

test('an installed inventory retains the table requested by the user', () => {
  const table = ['현재 사용 가능한 스킬은 **5개**입니다:', '', '| 스킬 | 출처 |', '|---|---|',
    '| simplify | 내장 |', '| loop | 내장 |', '| awesome-design-md | 프로젝트 |',
    '| ui-ux-pro-max | 프로젝트 |', '| unslop | 프로젝트 |'].join('\n')
  const screen = {columns: 112, rows: 24, width: s => [...s].length * 2}
  for (const request of ['현재 스킬 설치목록 보여줘', '설치된 스킬 목록을 알려줘', 'list installed skills']) {
    assert.equal(ownerReport(table, request, screen), table)
  }
})

test('owner summary covers each numbered requirement and retains a late blocker after bulk I/O', () => {
  const req = '1. 로고 수정\n2. 배포 확인'
  const body = ['1. 로고 수정 완료 · fox.svg', ...Array.from({length: 900}, (_,i) => 'Read(src/' + i + '.ts)'),
    '2. 배포 보류 · 서명 키가 필요합니다.'].join('\n')
  for (const layout of [undefined, {columns: 32, rows: 12, width: s => [...s].length * 2}]) {
    const out = ownerReport(body, req, layout)
    assert.match(out, /^1\. .*fox.svg\n2\. .*서명 키/m)
    assert.doesNotMatch(out, /Read\(/)
  }
  assert.equal(ownerReport('잘 들립니다', '수신 확인'), '잘 들립니다')
  const install = ['## 완료 결과','요청하신 의존성 3개 설치 완료','### 설치된 패키지','| 패키지 | 버전 |',
    '|-----|-----|','| vite | 8.4.2 |','### npm ls --depth=0 출력','```','vite@8.4.2','```'].join('\n')
  assert.match(ownerReport(install,'프로젝트 의존성 설치 후 npm ls --depth=0 출력 확인'), /3개 설치 완료/)
  const tiny = {columns: 18, rows: 8, width: s => [...s].length * 2}
  const small = ownerReport('긴문장'.repeat(8000), req, tiny)
  assert.ok(small.split('\n').reduce((n,l) => n + Math.max(1,Math.ceil(tiny.width(l)/12)), 0) <= 4)
  const foxes = '🦊'.repeat(6000)
  assert.ok([...ownerReport(foxes)].length <= 3900)
})

test('terminal projection keeps tool evidence, user turns and original transcripts independent', () => {
  const result = spawnSync(fileURLToPath(new URL('../../bin/bun',import.meta.url)), ['-e', `
    import assert from 'node:assert/strict'
    import {ownerView} from './src/local/ownerView'
    const user=s=>({type:'user',message:{content:s}})
    const assistant=(...content)=>({type:'assistant',message:{content}})
    const text=text=>({type:'text',text})
    const tool=assistant({type:'tool_use',id:'id',name:'Write',input:{content:'x'.repeat(12000)}})
    const request=user('로고 수정'); const result=user([{type:'tool_result',tool_use_id:'id',content:'raw tool result'}])
    const last=assistant(text('로고 수정 완료.'))
    const original=[request,assistant(text('탐색 중')),tool,result,last,user('다른 질문'),assistant(text('답변'))]
    const view=ownerView(original,40,20)
    assert.equal(view.includes(tool),true); assert.equal(view.includes(result),true)
    assert.equal(view.includes(last),true); assert.equal(view.includes(original[1]),false)
    assert.equal(original[1].message.content[0].text,'탐색 중')
    const many=[request,...Array.from({length:100},(_,i)=>assistant(text('작업 ' + i)))]
    const short=ownerView(many,32,12)
    assert.equal(short.length,2)
    assert.ok(short[1].message.content[0].text.length<250)
    assert.equal(ownerView(many,32,12)[1],short[1])
  `], {encoding:'utf8',cwd:fileURLToPath(new URL('../../openclaude/',import.meta.url))})
  assert.equal(result.status,0,result.stderr)
})

test('a bold numbered heading keeps no stray closing marker after its number is removed',()=>{
  const items=requestedItems('**1. 폴더 생성 — 완료**\n**2. 출력 검증 — 미검증**')
  assert.deepEqual(items,['폴더 생성 — 완료','출력 검증 — 미검증'])
  const screen={columns:80,rows:12,width:s=>[...s].length}
  const source=Array.from({length:7},(_,i)=>'**'+(i+1)+'. 항목 '+i+' — 완료**\n- 세부 '+i+' 확인 '+'근거 '.repeat(20)).join('\n')
  const report=ownerReport(source,'1. 하나\n2. 둘',screen)
  assert.notEqual(report,source)
  assert.match(report,/항목 0 — 완료/)
  assert.doesNotMatch(report,/완료\*\*/)
})
