import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { chmod,mkdtemp,rm,writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { once } from 'node:events'
import { Duplex } from 'node:stream'
import { createServer } from 'node:net'
import { createInterface } from 'node:readline'
import { sdk } from '../../hub/spoke-server.mjs'
import * as contacts from '../../plugins/contacts/mcp/server.mjs'
import * as calendar from '../../plugins/calendar/mcp/server.mjs'
import { bundleConfig } from '../../plugins/mail/launchers.mjs'
import { workbenchIntent } from '../../plugins/workbench-intent.mjs'
import { selectManuals, readManuals } from '../../defaults/manuals/index.mjs'
import { sources } from '../../knowledge/source.mjs'

test('창 요청은 개인정보나 수정 권한을 전달하지 않는다', () => {
  for (const phrase of ['주소록 열어줘','연락처 열어줘'])
    assert.deepEqual(workbenchIntent(phrase),{op:'workbench',tool:'mail',action:'contacts'})
  for (const phrase of ['김지윤 연락처 찾아줘','연락처에 추가해줘','주소록에 등록해 주세요.','구글 연락처 찾아줘','연락처에 추가하지 마','연락처에 추가해줘 그리고 보내줘','김지윤 연락처 찾아줘\n삭제해줘'])
    assert.equal(workbenchIntent(phrase),undefined)
})

test('로컬 연락처 매뉴얼은 데스크탑 도구로 분류되며 설치본이 일치한다', () => {
  for (const phrase of ['김지윤 연락처 찾아줘','연락처에 추가해줘','주소록 내보내기','contacts']) {
    const docs = readManuals(selectManuals(phrase))
    assert.ok(docs.loaded.includes('contacts/SKILL.md'))
    assert.ok(!docs.loaded.includes('quality/references/google.md'))
    assert.match(docs.text,/contacts_search/)
    assert.match(docs.text,/소유자 확인/)
  }
  const cards = [...sources(null).docs.values()].filter(doc=>doc.path==='contacts/SKILL.md')
  assert.ok(cards.length)
  assert.ok(cards.every(doc=>doc.category==='tools.desktop'))
  const read = path => readFileSync(new URL('../../'+path+'/contacts/SKILL.md', import.meta.url),'utf8')
  assert.equal(read('plugins/contacts/skills'),read('defaults/manuals'))
})

const {Client}=await sdk('client/index.js')
const {InMemoryTransport}=await sdk('inMemory.js')
const {ResourceUpdatedNotificationSchema}=await sdk('types.js')
const base={spoke_info:{},spoke_health:{},settings_get:{},settings_set:{sync_interval_minutes:5},
  sync_run:{scope:'all'},watch_start:{lease_seconds:30},watch_renew:{id:'a'},watch_stop:{id:'a'},
  changes_list:{cursor:1,limit:25},window_show:{}}
const contact={display_name:'민지',fields:[{kind:'email',value:'kim@example.org'}]}
const range={from:'2026-12-01',to:'2027-01-01'}
const samples={
  contacts:{...base,contacts_search:{query:'민',fields:['name','email'],limit:1,cursor:0},contacts_get:{ids:['p']},
    contacts_create:{contact},contacts_update:{id:'p',contact},contacts_delete:{id:'p'},groups_list:{},
    groups_create:{name:'팀'},groups_update:{name:'부서',id:'g'},groups_delete:{id:'g'},
    groups_member_set:{id:'g',contact_id:'p',member:true},vip_set:{id:'p',vip:true},
    harvest_addresses:{entries:[{email:'kim@example.org',source_ref:'mail:a:m',direction:'received',at:123}]},
    directory_export:{since_seq:0},contacts_import:{vcard:'BEGIN:VCARD\nEND:VCARD'}},
  calendar:{...base,calendars_list:{},events_search:{...range,query:'설계',limit:2,cursor:4},events_get:{ids:['event:e']},
    events_create:{event:{title:'설계',start:range.from,end:range.to}},events_update:{id:'e',event:{title:'검토'},scope:'all'},
    events_delete:{id:'e',scope:'this',occurrence:range.from},events_import:{legacy:{table:'calendar_events',rows:[],done:true}},
    events_import_ics:{ics:'BEGIN:VCALENDAR',source_ref:'mail:a:1',method:'REQUEST'},
    invite_respond:{event_id:'e',response:'ACCEPTED'},birthdays_sync:{entries:[]},alarms_list:range}
}
const readonly=new Set(['spoke_info','spoke_health','settings_get','changes_list','contacts_search','contacts_get',
  'groups_list','directory_export','calendars_list','events_search','events_get','alarms_list'])
const workflow=new Set(['harvest_addresses','birthdays_sync','events_import_ics'])
const owner=new Set(['settings_set','contacts_create','contacts_update','contacts_delete','groups_create','groups_update',
  'groups_delete','groups_member_set','vip_set','contacts_import','events_create','events_update','events_delete',
  'events_import','invite_respond'])
async function client(t,app,engine,name='qwen-hub'){
  const server=app.createServer(engine)
  const c=new Client({name,version:'1'})
  const [a,b]=InMemoryTransport.createLinkedPair()
  await server.connect(a)
  await c.connect(b)
  t.after(async()=>{await c.close();await server.close()})
  return c
}
async function contract(id,c){
  const {tools}=await c.listTools()
  assert.deepEqual(tools.map(t=>t.name).sort(),Object.keys(samples[id]).sort())
  for(const {name,annotations,_meta,inputSchema} of tools){
    assert.equal(_meta['qwen/approval'],owner.has(name)?'owner':'none',name)
    assert.equal(Boolean(_meta['qwen/workflow']),workflow.has(name),name)
    assert.equal(annotations.readOnlyHint,readonly.has(name),name)
    assert.equal(annotations.destructiveHint,name.endsWith('_delete'))
    assert.equal(typeof annotations.idempotentHint,'boolean')
    assert.equal(inputSchema.additionalProperties,false)
    const args=samples[id][name]
    const result=await c.callTool({name,arguments:args})
    assert.equal(result.isError,undefined,name)
    assert.deepEqual(result.structuredContent.args,args)
    assert.equal(result._meta['qwen/sensitive'],true)
    if(name==='spoke_info')assert.equal(result.structuredContent.settings_schema.properties.sync_interval_minutes.default,id==='contacts'?15:5)
    assert.equal((await c.callTool({name,arguments:{...args,extra:1}})).isError,true)
  }
  assert.equal((await c.listResources()).resources[0].uri,'spoke://'+id+'/changes')
}
for(const [id,app] of Object.entries({contacts,calendar})){
  test(id+' 계약과 승인, 워크플로 제한, 중첩 입력 검사',async t=>{
    const engine={close(){},call(name,args){return {result:{name,args}}}}
    const c=await client(t,app,engine)
    await contract(id,c)
    const other=await client(t,app,engine,'external')
    for(const name of Object.keys(samples[id]).filter(n=>workflow.has(n)))
      assert.equal((await other.callTool({name,arguments:samples[id][name]})).isError,true)
    const invalid=id==='contacts'?[['contacts_create',{contact:{password:'x'}}],['contacts_import',{vcard:'x',legacy:{}}],
      ['harvest_addresses',{entries:[{...samples.contacts.harvest_addresses.entries[0],direction:'other'}]}]]:
      [['events_delete',{id:'e',scope:'future'}],['invite_respond',{event_id:'e',response:'yes'}]]
    for(const [name,args] of invalid)assert.equal((await c.callTool({name,arguments:args})).isError,true)
  })
  test(id+' 가짜 소켓 스트림에서 인증 프레임과 요청 ID, 응답, 구독을 확인한다',async t=>{
    let peer,ready=false
    const secret='f'.repeat(64)
    const ids=new Set()
    const dial=(path,connected)=>{
      assert.equal(path,'engine.sock')
      peer=new Duplex({read(){},write(bytes,_,done){
        const line=bytes.toString()
        if(!ready){
          assert.equal(line,secret+'\n')
          ready=true
          this.push('{"ready":true}\n')
        }else{
          const {id,name,args}=JSON.parse(line)
          assert.ok(id&&!ids.has(id))
          ids.add(id)
          this.push(JSON.stringify({id,result:{name,args}})+'\n')
        }
        done()
      }})
      queueMicrotask(connected)
      return peer
    }
    const engine=new app.Engine({dial,launch:assert.fail})
    engine.start=()=>engine.open('engine.sock',secret,1000)
    const c=await client(t,app,engine)
    await contract(id,c)
    const notified=new Promise(resolve=>c.setNotificationHandler(ResourceUpdatedNotificationSchema,resolve))
    await c.subscribeResource({uri:app.uri})
    peer.push('{"changed":true}\n')
    assert.equal((await notified).params.uri,app.uri)
    await c.unsubscribeResource({uri:app.uri})
  })
  test(id+' 임시 엔진 소켓 인증과 변경 알림',{timeout:8000},async t=>{
    const dir=await mkdtemp(join(process.platform==='darwin'?'/private/tmp':tmpdir(),id+'-'))
    const path=join(dir,'engine.sock')
    const token='a'.repeat(64)
    await writeFile(join(dir,'engine.token'),token,{mode:0o600})
    let peer
    const listener=createServer(socket=>{
      peer=socket
      let ready=false
      createInterface({input:socket}).on('line',line=>{
        if(!ready){assert.equal(line,token);ready=true;socket.write('{"ready":true}\n');return}
        const {id,name,args}=JSON.parse(line)
        socket.write(JSON.stringify({id,result:{name,args}})+'\n')
      })
    })
    t.after(async()=>{peer?.destroy();listener.close();await rm(dir,{recursive:true,force:true})})
    try{listener.listen(path);await once(listener,'listening')}
    catch(e){if(['EPERM','EACCES'].includes(e.code))return t.skip(e.code);throw e}
    const engine=new app.Engine({dir,launch(){assert.fail('실제 앱 실행 금지')}})
    await chmod(path,0o666)
    await assert.rejects(engine.connect(),/권한/)
    await chmod(path,0o600)
    const c=await client(t,app,engine)
    await contract(id,c)
    const notified=new Promise(resolve=>c.setNotificationHandler(ResourceUpdatedNotificationSchema,resolve))
    await c.subscribeResource({uri:app.uri})
    peer.write('{"changed":true}\n')
    assert.equal((await notified).params.uri,app.uri)
    await c.unsubscribeResource({uri:app.uri})
  })
}
const velo=new URL('../../plugins/mail/.local/velo/',import.meta.url)
const source=path=>readFileSync(new URL(path,velo),'utf8')
test('프로필마다 식별자와 번들을 분리하고 두 진입점에서 빌드 설정을 확인한다',()=>{
  for(const [kind,app] of Object.entries({mail:'Mailbox',contacts:'Contacts',calendar:'Calendar'})){
    for(const test of [false,true]){
      const {config,output}=bundleConfig(kind,test?'test':'default')
      assert.equal(config.identifier,'com.qwen.local'+kind+(test?'.test':''))
      assert.equal(output,app+(test?'Test':'')+'.app')
    }
  }
  assert.match(source('src/main.tsx'),/VITE_SUITE_APP/)
  assert.match(source('src-tauri/src/windows.rs'),/option_env!\("SUITE_APP"\)/)
  assert.match(source('src-tauri/src/lib.rs'),/if mail \{/)
  assert.doesNotMatch(source('src-tauri/src/lib.rs'),/contacts_cli|calendar::start/)
})
function violations(check){
  const result=[]
  for(const app of ['mail','calendar','contacts']){
    const dir='src/suite/'+app+'/'
    for(const file of readdirSync(new URL(dir,velo),{recursive:true})){
      if(!/\.(?:tsx?|jsx?|sql)$/.test(file))continue
      const code=source(dir+file)
      if(check(app,code))result.push(app+'/'+file)
    }
  }
  return result.sort()
}
test('메일과 캘린더에서 주소록 원본 테이블을 열지 않는다',()=>{
  const foreign={mail:'ab_\\w+|calendar_events|calendars',calendar:'ab_\\w+|messages|threads|attachments|directory',
    contacts:'messages|threads|attachments|directory|calendar_events|calendars'}
  assert.deepEqual(violations((app,text)=>new RegExp('\\b(?:from|join|into|update|create table)\\s+(?:'+foreign[app]+')\\b','i').test(text)),[])
  assert.match(source('src/suite/mail/compose/AddressInput.tsx'),/FROM directory/)
})
test('테스트를 포함한 메일 트리에서 주소록 테이블명과 앱 간 모듈 import 금지',()=>{
  assert.deepEqual(violations((app,text)=>(app==='mail'&&/\bab_\w+/.test(text))||['mail','contacts','calendar'].some(other=>other!==app&&
    new RegExp('(?:from\\s*|import\\s*\\(?\\s*)["\'][^"\']*(?:suite/|\\.\\./)'+other+'/').test(text))),[])
})

test('일정·연락처·메일은 로컬 앱 지침이 먼저이고, 구글 지침은 오너가 구글을 지정할 때만 붙는다', () => {
  const local = {
    '내일 일정 알려줘':'calendar/SKILL.md', '캘린더 확인해줘':'calendar/SKILL.md', '다음 주 회의 일정 잡아줘':'calendar/SKILL.md',
    '김지윤 연락처 찾아줘':'contacts/SKILL.md', '받은 메일 요약해줘':'mail/SKILL.md',
  }
  for (const [phrase,file] of Object.entries(local)) {
    const docs = readManuals(selectManuals(phrase))
    assert.ok(docs.loaded.includes(file), phrase)
    assert.ok(!docs.loaded.includes('quality/references/google.md'), phrase)
    assert.match(docs.text,/로컬 앱이 먼저다/, phrase)
  }
  // Gmail web requests carry the long mail manual; the system prompt covers them.
  for (const phrase of ['구글 캘린더 일정 보여줘','구글 연락처 찾아줘']) {
    const docs = readManuals(selectManuals(phrase))
    assert.ok(docs.loaded.includes('quality/references/google.md'), phrase)
    assert.match(docs.text,/오너가 구글 웹·Drive·구글 캘린더·구글 연락처를 지정한 경우에만/, phrase)
  }
  const prompt = readFileSync(new URL('../../core/launch.mjs', import.meta.url),'utf8')
  assert.match(prompt,/Schedules, contacts and mail are local first/)
  assert.match(prompt,/For explicitly requested Gmail web access/)
})
