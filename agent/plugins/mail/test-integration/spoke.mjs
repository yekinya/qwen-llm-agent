// Run only against the isolated test bundle and loopback GreenMail.
import assert from 'node:assert/strict'
import {execFileSync} from 'node:child_process'
import {withMail} from '../mcp/client.mjs'
import {sdk,uri} from '../mcp/server.mjs'
const {ResourceUpdatedNotificationSchema}=await sdk('types.js')
assert.equal(process.platform,'darwin')
assert.equal(process.env.MAIL_PROFILE,'test')
assert.equal(process.env.GREENMAIL,'1')
// account.py validates the bundle and test directory before the MCP proxy starts it.
execFileSync('python3',['-IB','test-integration/account.py'],{timeout:60000})
await withMail(async(call,client)=>{
  const {accounts}=await call('accounts_list')
  assert.equal(accounts.length,1)
  assert.equal(accounts[0].email,'owner@example.org')
  assert.equal(accounts[0].last_sync_at,null,'빈 테스트 프로필을 사용하세요.')
  await call('settings_set',{sync_period_days:0,sync_max_per_mailbox:0})
  let cursor=0, updates=0, wake
  const events=[]
  client.setNotificationHandler(ResourceUpdatedNotificationSchema,({params})=>{
    if(params.uri===uri){updates++;wake?.()}
  })
  await client.subscribeResource({uri})
  async function until(predicate,deadline){
    while(Date.now()<deadline){
      const before=updates
      do {
        const page=await call('changes_list',{cursor,limit:500})
        assert.equal(page.reset,false)
        cursor=page.next_cursor
        events.push(...page.changes)
        if(!page.has_more)break
      } while(Date.now()<deadline)
      if(predicate() && Date.now()<=deadline)return
      if(before===updates)await new Promise(resolve=>{
        const timer=setTimeout(resolve,Math.max(1,deadline-Date.now()))
        wake=()=>{clearTimeout(timer);resolve()}
      })
    }
    assert.fail('메일 변경 알림 시간 초과')
  }
  const {job_id}=await call('sync_run')
  await until(()=>events.some(e=>e.ref===job_id && ['sync.finished','sync.failed'].includes(e.kind)),Date.now()+120000)
  assert.ok(events.some(e=>e.ref===job_id && e.kind==='sync.finished'))
  const received=()=>events.filter(e=>e.kind==='mail.received')
  assert.equal(received().length,300)
  const {id}=await call('watch_start',{lease_seconds:60})
  try {
    const before=updates
    const deadline=Date.now()+10000
    execFileSync('python3',['-I','-c',`
import smtplib
from email.message import EmailMessage
from email.utils import make_msgid
m=EmailMessage()
m["From"]="colleague@example.org"
m["To"]="owner@example.org"
m["Message-ID"]=make_msgid(domain="example.org")
m["Subject"]="IDLE test"
m.set_content("Local test")
with smtplib.SMTP("127.0.0.1",3025,local_hostname="localhost",timeout=5) as smtp:
    smtp.login("colleague@example.org","test-pass")
    smtp.send_message(m)
`],{timeout:6000})
    await until(()=>updates>before && received().some(e=>e.fields.subject==='IDLE test'),deadline)
    assert.equal(received().length,301)
  } finally {
    await call('watch_stop',{id})
    await client.unsubscribeResource({uri})
  }
})
