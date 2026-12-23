import {test} from 'node:test'
import assert from 'node:assert/strict'
import {localizeDates,localIso} from '../../hub/dates.mjs'

test('모델에 가는 날짜는 시간대가 붙은 현지 ISO로 바꾸고 다른 숫자는 두지 않는다',()=>{
  const ms=Date.UTC(2026,11,12,0,0,0)
  const out=localizeDates({messages:[{date:ms,last_sync_at:Math.floor(ms/1000),uid:1797047366000,size:1797047366,
    at:'2026-12-12T00:00:00.000Z',subject:'2026-12-12T00:00:00Z'}]})
  const m=out.messages[0]
  assert.equal(m.date,localIso(ms))
  assert.equal(m.last_sync_at,localIso(ms))
  assert.equal(m.at,localIso(ms))
  assert.equal(m.uid,1797047366000,'날짜 키가 아니면 그대로')
  assert.equal(m.size,1797047366)
  assert.equal(m.subject,'2026-12-12T00:00:00Z','본문 문자열은 그대로')
  assert.match(m.date,/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/)
  // Valid as since/until input on the way back (mail schema pattern).
  assert.match(m.date,/^\d{4}-\d{2}-\d{2}(T[0-9:.+-]+Z?)?$/)
  assert.equal(Date.parse(m.date),ms)
})

test('MCP content 텍스트 안의 JSON도 같은 규칙으로 바꾼다',()=>{
  const ms=Date.UTC(2026,11,12,3,4,5)
  const out=localizeDates({content:[{type:'text',text:JSON.stringify({date:ms})}],structuredContent:{date:ms}})
  assert.equal(JSON.parse(out.content[0].text).date,localIso(ms))
  assert.equal(out.structuredContent.date,localIso(ms))
})
