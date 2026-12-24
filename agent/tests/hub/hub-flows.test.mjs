import test from 'node:test'
import assert from 'node:assert/strict'
import {Flows,migrate} from '../../hub/flows.mjs'
import {cli} from '../../hub/cli.mjs'
import * as mail from '../../plugins/mail/mcp/server.mjs'
import * as contacts from '../../plugins/contacts/mcp/server.mjs'
import * as calendar from '../../plugins/calendar/mcp/server.mjs'

function setup(){
  const now=Date.parse('2026-12-11T00:00:00Z')
  const ctx={now,rows:{mail:[],contacts:[],calendar:[]},calls:[],notifications:[],scheduled:new Map(),results:{},spokes:new Map()}
  const state=new Map()
  ctx.clock=()=>ctx.now
  ctx.index={position:app=>({seq:ctx.rows[app].at(-1)?.seq??0}),get:k=>state.get(k),set:(k,v)=>state.set(k,v)}
  ctx.reports={life:async request=>ctx.notifications.push(request)}
  ctx.timers={setTimeout(task,ms){ctx.scheduled.set(task,ms);return task},clearTimeout(task){ctx.scheduled.delete(task)}}
  ctx.add=(app,kind,fields,ref=kind)=>ctx.rows[app].push({seq:ctx.rows[app].length+1,kind,fields,ref,at:new Date(ctx.now).toISOString()})
  ctx.named=name=>ctx.calls.filter(c=>c.name===name)
  ctx.results.directory_export=()=>({entries:[],removed:[]})
  ctx.results.alarms_list=()=>({alarms:[]})
  for(const [id,server] of Object.entries({mail,contacts,calendar})){
    const tools=new Map(server.tools.map(tool=>[tool.name,tool]))
    ctx.spokes.set(id,{id,options:{enabled:true},ready:true,tools,issues:new Map(),
      async call(name,args){
        ctx.calls.push({id,name,args})
        if(name==='changes_list'){
          const changes=ctx.rows[id].filter(row=>row.seq>(args.cursor??0)).slice(0,args.limit)
          return {changes,next_cursor:changes.at(-1)?.seq??args.cursor??0}
        }
        return ctx.results[name]?.(args)??{}
      }})
  }
  ctx.flows=new Flows(ctx,ctx.timers)
  return ctx
}

test('메일 수집은 묶음 내 주소를 합치고 실패한 목적지만 커서에서 다시 시작한다',async()=>{
  const h=setup()
  h.add('mail','mail.received',{from:'Kim@example.org',from_name:'김민지',cc:'kim@example.org',
    to:'["home@example.org"]',reply_to:'invalid'},'mail:a:1')
  h.add('mail','mail.sent',{to:'"Lee, Sun" <lee@example.org>'},'mail:a:2')
  h.add('mail','intent.request',{target:'calendar',action:'window_show',args:{view:'calendar'}})
  h.spokes.get('contacts').ready=false
  await h.flows.tick()
  assert.equal(h.named('window_show').length,1)
  assert.equal(h.named('harvest_addresses').length,0)
  h.spokes.get('contacts').ready=true
  await h.flows.tick()
  await new Flows(h,h.timers).tick()
  assert.equal(h.named('harvest_addresses').length,1)
  assert.equal(h.named('window_show').length,1)
  assert.deepEqual(h.named('harvest_addresses')[0].args.entries.map(e=>[e.email,e.name,e.direction]),[
    ['kim@example.org','김민지','received'],['home@example.org',undefined,'received'],['lee@example.org','Lee, Sun','sent']])
})

test('사본 전체와 증분, 생일 최소 정보와 삭제를 독립 전달한다',async()=>{
  const h=setup()
  const entry={id:'p',name:'민지',birthday:'1990-02-03',emails:['kim@example.org'],photo_hash:null,vip:true}
  h.results.directory_export=({since_seq})=>since_seq?{entries:[],removed:['p']}:{entries:[entry]}
  h.add('contacts','contact.created',{},'contact:p')
  await h.flows.tick()
  assert.deepEqual(h.named('directory_sync')[0].args,{entries:[entry],removed:[],reset:true})
  assert.deepEqual(h.named('birthdays_sync')[0].args.entries,[{id:'p',name:entry.name,birthday:entry.birthday,emails:entry.emails}])
  h.add('contacts','contact.deleted',{},'contact:p')
  await h.flows.tick()
  assert.equal(h.named('directory_export').at(-1).args.since_seq,1)
  for(const tool of ['directory_sync','birthdays_sync'])assert.deepEqual(h.named(tool)[1].args,{entries:[],removed:['p'],reset:false})
})

test('초대는 캘린더로 전달하고 회신 후 작성 창만 연다',async()=>{
  const h=setup()
  h.results.events_import_ics=()=>({event_ref:'event:3',status:'invited'})
  h.add('mail','mail.invite',{ics:'BEGIN:VCALENDAR',method:'REQUEST'},'mail:a:1')
  await h.flows.tick()
  assert.equal(h.named('events_import_ics')[0].args.source_ref,'mail:a:1')
  assert.deepEqual(h.named('invite_status_set')[0].args,{message_id:'mail:a:1',event_ref:'event:3',status:'invited'})
  const draft={to:['kim@example.org'],ics:'METHOD:REPLY'}
  h.add('calendar','invite.responded',{source_ref:'mail:a:1',status:'ACCEPTED',mail_draft:draft},'event:3')
  await h.flows.tick()
  assert.equal(h.named('invite_status_set').at(-1).args.status,'ACCEPTED')
  assert.deepEqual(h.named('compose_open')[0].args,draft)
  assert.equal(h.named('compose_send').length,0)
})
test('intent는 공개 창 도구만 사용하고 승인·허브 전용 도구를 호출하지 않는다',async()=>{
  const h=setup()
  for(const [target,action] of [['mail','compose_send'],['mail','legacy_export'],['mail','compose_open'],
    ['calendar','events_create'],['contacts','vip_set'],['contacts','harvest_addresses'],['calendar','window_show']])
    h.add('contacts','intent.request',{target,action,args:{}})
  await h.flows.tick()
  assert.equal(h.named('compose_open').length,1)
  assert.equal(h.named('window_show').length,1)
  assert.equal(h.named('harvest_addresses').length,0)
  for(const {id,name} of h.calls)assert.equal(h.spokes.get(id).tools.get(name)._meta['qwen/approval'],'none')
})
test('48시간 알림은 5분과 일정 변경 시 갱신하고 life 경로로 한 번만 보고한다',async()=>{
  const h=setup()
  const at=h.now+3600000
  const one={at,target:'1',title:'회의'}
  h.results.alarms_list=()=>({alarms:[one,one,{...one,at:at+48*3600000}]})
  await h.flows.tick()
  const {from,to}=h.named('alarms_list')[0].args
  assert.equal(Date.parse(to)-Date.parse(from),48*3600000)
  assert.deepEqual([...h.scheduled.values()],[3600000])
  h.now+=299999
  await h.flows.tick()
  assert.equal(h.named('alarms_list').length,1)
  h.now++
  await h.flows.tick()
  assert.equal(h.named('alarms_list').length,2)
  h.add('calendar','event.updated',{})
  await h.flows.tick()
  assert.equal(h.named('alarms_list').length,3)
  assert.deepEqual([...h.scheduled.values()],[3300000])
  h.now=at
  const fire=[...h.scheduled.keys()][0]
  await fire()
  await fire()
  assert.equal(h.notifications.length,1)
  assert.equal(h.notifications[0].action,'notify')
  h.flows.close()
})
test('터미널이 없으면 이전을 거부하고 명시적으로 시작한 이전만 페이지를 복사한다',async()=>{
  if(!process.stdin.isTTY)assert.equal(await cli(['migrate','contacts'],assert.fail,()=>{}),2)
  for(const kind of ['contacts','calendar']){
    const calls=[]
    const result=await migrate(kind,async(app,tool,args)=>{
      calls.push([app,tool])
      if(app==='mail')return {legacy:{rows:[{}],done:!!args.cursor},next_cursor:args.cursor?null:1,reconnect:3}
      return {imported:args.legacy.rows.length}
    })
    const pair=[['mail','legacy_export'],[kind,kind==='contacts'?'contacts_import':'events_import']]
    assert.deepEqual(calls,[...pair,...pair])
    assert.deepEqual(result,{imported:2,reconnect:3})
  }
})

test('삭제된 일정의 예약을 취소하고 life 오류로 보류된 알림은 새 조회 후에도 재시도한다',async()=>{
  const h=setup()
  let alarms=[{target:'a',title:'아침',at:h.now+5000},{target:'b',title:'저녁',at:h.now+60000}]
  h.results.alarms_list=()=>({alarms})
  await h.flows.tick()
  const [first,later]=[...h.scheduled.keys()]
  h.now+=5000
  h.reports.life=async()=>{throw Error('offline')}
  await first()
  alarms=[]
  h.add('calendar','event.deleted',{})
  await h.flows.tick()
  assert.equal(h.scheduled.has(later),false)
  h.reports.life=async request=>h.notifications.push(request)
  await later()
  await first()
  assert.equal(h.notifications.length,1)
  assert.match(h.notifications[0].title,/아침/)
  await h.flows.close()
})
