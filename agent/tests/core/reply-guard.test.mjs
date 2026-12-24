import {spawnSync} from 'node:child_process'
import assert from 'node:assert/strict'
import test from 'node:test'
import {fileURLToPath} from 'node:url'

test('the local reply guard closes repetitive prose and leaves code and tools intact', () => {
  const result = spawnSync(fileURLToPath(new URL('../../bin/bun',import.meta.url)),['-e',`
    import assert from 'node:assert/strict'
    import {guardLocalReply,requestedReceipt} from './src/local/replyGuard.ts'
    const repeated = (' (or Korean) What else can I do for you? (or in English: Please let me know.)').repeat(16)
    async function run(text, tool=false) {
      let closed=false, consumed=0, output='',ended=false
      async function* events() {
        try {
          yield {type:'content_block_start',index:0,content_block:{type:tool?'tool_use':'text'}}
          for (const chunk of text) {
            consumed++
            yield {type:'content_block_delta',index:0,delta:{type:tool?'input_json_delta':'text_delta',text:chunk}}
          }
        } finally {closed=true}
      }
      for await (const e of guardLocalReply(events())) {
        if (e.delta?.text) output+=e.delta.text
        if (e.type==='message_stop') ended=true
      }
      assert.ok(closed)
      return {consumed,output,ended}
    }
    const chunks=[...'잘 들립니다.'+repeated]
    const answer=await run(chunks)
    assert.ok(answer.ended && answer.consumed < chunks.length/2 && answer.output.startsWith('잘 들립니다.'))
    assert.ok((await run(['잘 들립니다.'+repeated])).output.startsWith('잘 들립니다.'))
    const fence = String.fromCharCode(96).repeat(3), nl = String.fromCharCode(10)
    assert.equal((await run([...(fence+'js'+nl+repeated+nl+fence)])).ended,false)
    assert.equal((await run([...repeated],true)).ended,false)
    assert.equal(requestedReceipt('메시지가 잘 전달 되었으면 "잘 들립니다" 라고 답하세요'),'잘 들립니다')
    assert.equal(requestedReceipt('파일을 지웠으면 "완료"라고 답하세요'),undefined)
  `],{cwd:fileURLToPath(new URL('../../openclaude/',import.meta.url)),encoding:'utf8'})
  assert.equal(result.status,0,result.stderr)
})
