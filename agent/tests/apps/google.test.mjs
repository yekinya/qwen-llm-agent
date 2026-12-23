import {test} from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {fileURLToPath} from 'node:url'
import {dirname,join} from 'node:path'
import {mkdtempSync,mkdirSync,writeFileSync,rmSync,realpathSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {fakeGoogle} from '../fixtures/google-fake.mjs'

const agent=join(dirname(fileURLToPath(import.meta.url)),'../..')
const client={client_id:'123-abc.apps.googleusercontent.com',client_secret:'GOCSPX-secret1'}

test('one consent connects Gmail, Drive, Calendar, Contacts and Tasks; the token never reaches the session',{timeout:60000},async t=>{
  const {server,state}=fakeGoogle()
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  t.after(()=>{server.close();server.closeAllConnections()})
  process.env.QWEN4_GOOGLE_FAKE='http://127.0.0.1:'+server.address().port
  const {handle}=await import('../../google/worker.mjs?'+Date.now())
  const linked=await handle({op:'connect',client,open:false})
  assert.equal(linked.ok,true,JSON.stringify(linked))
  assert.deepEqual(linked.services,['mail','drive','upload','calendar','contacts','tasks'])
  assert.equal(linked.email,'owner@example.com')
  assert.equal(state.consents,1)
  for(const s of ['gmail.readonly','drive.readonly','calendar.readonly','contacts.readonly','tasks.readonly'])assert.ok(state.asked.includes(s),s)
  const credentials=linked.credentials
  const status=await handle({op:'status',credentials})
  assert.deepEqual(status.checks,{mail:'ok',drive:'ok',calendar:'ok',contacts:'ok',tasks:'ok'})
  const mail=await handle({op:'mail',credentials,args:{query:'is:unread'}})
  assert.deepEqual([mail.rows[0].subject,mail.rows[0].unread],['회의 안내',true])
  assert.match((await handle({op:'mail-read',credentials,args:{id:'m100001'}})).text,/내일 3시 회의/)
  assert.equal((await handle({op:'drive',credentials,args:{}})).rows[0].type,'google-document')
  assert.equal((await handle({op:'drive-read',credentials,args:{id:'doc0000000001'}})).text,'기획서 본문')
  assert.equal((await handle({op:'calendar',credentials,args:{from:'2026-12-18',to:'2026-12-25'}})).rows[0].title,'치과')
  const people=await handle({op:'contacts',credentials,args:{query:'홍'}})
  assert.deepEqual([people.total,people.all,people.rows[0].email],[1,2,'hong@example.com'])
  assert.equal((await handle({op:'tasks',credentials,args:{}})).rows[0].title,'보고서 제출')
  // Only a connect returns the token, and only to the host. Reads return rows.
  for(const op of ['status','mail','drive','calendar','contacts','tasks'])
    assert.ok(!JSON.stringify(await handle({op,credentials,args:{}})).includes('R1'),op)
  // Revoked at Google: said plainly, so the host drops the token.
  state.revoked=true
  assert.equal((await handle({op:'mail',credentials,args:{}})).reason,'expired')
})

test('a service the owner unticked at consent is reported as not granted, the others still work',{timeout:30000},async t=>{
  const S='https://www.googleapis.com/auth/'
  const {server}=fakeGoogle({grant:['openid','email',S+'calendar.readonly']})
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  t.after(()=>{server.close();server.closeAllConnections()})
  process.env.QWEN4_GOOGLE_FAKE='http://127.0.0.1:'+server.address().port
  const {handle}=await import('../../google/worker.mjs?'+Date.now())
  const linked=await handle({op:'connect',client,open:false})
  assert.deepEqual(linked.services,['calendar'])
  assert.deepEqual(await handle({op:'mail',credentials:linked.credentials,args:{}}),{ok:false,reason:'scope',service:'mail'})
  assert.equal((await handle({op:'calendar',credentials:linked.credentials,args:{}})).ok,true)
})

test('the host finds a downloaded desktop client, connects once, keeps the token, and lends it to the life plugins',{timeout:60000},async t=>{
  const {server}=fakeGoogle()
  await new Promise(r=>server.listen(0,'127.0.0.1',r))
  t.after(()=>{server.close();server.closeAllConnections()})
  const home=realpathSync(mkdtempSync(join(tmpdir(),'qwen-google-')))
  t.after(()=>rmSync(home,{recursive:true,force:true}))
  mkdirSync(join(home,'Downloads'))
  writeFileSync(join(home,'Downloads','client_secret_123-abc.apps.googleusercontent.com.json'),JSON.stringify({installed:client}))
  writeFileSync(join(home,'Downloads','other.json'),'{}')
  // The vault is replaced by a dictionary here; the real one is in the owner's keychain.
  const script=`
import sys, json, os
sys.path.insert(0, ${JSON.stringify(join(agent,'google'))})
import account as g, vault
from pathlib import Path
vault.ROOT = Path(${JSON.stringify(home)}) / '.qwen4-private'
box = {}
g.account = lambda node: box.get('google')
def save(node, row):
    if row is None: box.pop('google', None)
    else: box['google'] = row
g.save = save
g.with_history = lambda *a, **k: None
class S: node = ${JSON.stringify(process.execPath)}
out = {}
out['before'] = g.google(S, {'op': 'status'})
out['connect'] = g.google(S, {'op': 'connect', '_test': True})
out['status'] = g.google(S, {'op': 'status'})
out['mail'] = g.google(S, {'op': 'mail', 'args': {'max': 5}})
out['shared'] = g.shared(S.node, 'https://www.googleapis.com/auth/calendar.readonly') is not None
out['notshared'] = g.shared(S.node, 'https://www.googleapis.com/auth/gmail.send') is None
out['stored'] = sorted(box['google'])
print(json.dumps(out, ensure_ascii=False))`
  const out=JSON.parse((await promisify(execFile)('/usr/bin/python3',['-I','-c',script],{env:{PATH:'/usr/bin:/bin',QWEN4_GOOGLE_FAKE_TEST:'1',QWEN4_GOOGLE_FAKE:'http://127.0.0.1:'+server.address().port}})).stdout)
  assert.equal(out.before.connected,false)
  assert.equal(out.before.clientFiles.length,1)
  assert.equal(out.connect.ok,true,JSON.stringify(out.connect))
  assert.match(out.connect.clientFile,/client_secret_123/)
  assert.ok(!JSON.stringify(out.connect).includes('R1')&&!JSON.stringify(out.connect).includes('GOCSPX'))
  assert.equal(out.status.connected,true)
  assert.equal(out.status.checks.contacts,'ok')
  assert.equal(out.mail.rows.length,1)
  assert.deepEqual([out.shared,out.notshared],[true,true])
  assert.deepEqual(out.stored,['client','credentials','email','services','verified'])
})
