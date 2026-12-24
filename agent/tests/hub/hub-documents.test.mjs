import test from 'node:test'
import assert from 'node:assert/strict'
import {execFile} from 'node:child_process'
import {mkdirSync,mkdtempSync,readFileSync,realpathSync,rmSync,writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setTimeout as delay} from 'node:timers/promises'
import {promisify} from 'node:util'
import {Hub} from '../../hub/hub.mjs'
import {Flows} from '../../hub/flows.mjs'
import {listen} from '../../hub/ipc.mjs'
import {agent,socketPath} from '../../hub/paths.mjs'
import {hubDocuments} from '../../tools/recall/recall.mjs'
import {register} from '../../plugins/documents/mcp/register.mjs'
import {record} from '../../plugins/documents/src/library.mjs'

const exec=promisify(execFile)
const app=join(agent,'plugins/documents')
const json=path=>JSON.parse(readFileSync(path,'utf8'))
function fixture(t){
  const home=realpathSync(mkdtempSync(join(tmpdir(),'hub-documents-')))
  const plugins=join(home,'plugins'),dir=join(home,'hub'),root=join(home,'project')
  const channel='c'.repeat(32),thread=join(root,'.agent/threads',channel)
  mkdirSync(thread,{recursive:true,mode:0o700})
  mkdirSync(join(root,'.agent/cli'),{recursive:true,mode:0o700})
  mkdirSync(join(root,'.agent-local'))
  writeFileSync(join(root,'.agent/cli/profile.json'),'{}')
  const folder=join(plugins,'documents')
  mkdirSync(join(folder,'.claude-plugin'),{recursive:true})
  const plugin='.claude-plugin/plugin.json'
  writeFileSync(join(folder,plugin),JSON.stringify(json(join(app,plugin))))
  const manifest=json(join(app,'hub.json'))
  manifest.server.args=manifest.server.args.map(arg=>arg.replace('${CLAUDE_PLUGIN_ROOT}',app))
  manifest.server.env={HOME:home,QWEN_SPOKE_PROFILE:'test'}
  writeFileSync(join(folder,'hub.json'),JSON.stringify(manifest))
  const hub=new Hub({dir,plugins,life:null,jobs:{idle:async()=>false,free:async()=>false}})
  const env={PATH:process.env.PATH,HOME:home,QWEN_HUB_HOME:dir,QWEN4_PROJECT:root,QWEN4_WORKSPACE:root,
    QWEN4_THREAD_DIR:thread,QWEN4_CHANNEL:channel}
  const save=version=>{
    const bytes=Buffer.from('secretwords '+version),path=join(root,'운영계획.txt')
    writeFileSync(path,bytes)
    assert.ok(record(root,{path,bytes,version,ext:'txt',action:version?'edit':'create',request:'기한 확인'}).id)
  }
  t.after(async()=>{await hub.close();rmSync(home,{recursive:true,force:true})})
  return {hub,env,dir,root,save}
}

async function until(fn){
  for(let i=0;i<100;i++){if(fn())return;await delay(40)}
  assert.fail('문서 변경 알림 대기 시간 초과')
}
test('실제 문서 stdio 바퀴살의 생성·저장 알림을 허브가 본문 없이 색인하고 재연결한다',async t=>{
  const {hub,env,root,save}=fixture(t)
  await hub.tick()
  const spoke=hub.spokes.get('documents')
  assert.ok(spoke.ready,JSON.stringify(spoke.status()))
  assert.ok(spoke.lease)
  const call=(tool,input)=>hub.handle({op:'spoke_call',args:{app:'documents',tool,input}})
  await assert.rejects(call('settings_set',{sync_interval_minutes:15}),/approval/)
  await register(env,p=>hub.handle(p))
  const events=kind=>hub.index.query({apps:['documents'],kinds:[kind]})
  save(0)
  await until(()=>events('document.created').length===1)
  const [row]=events('document.created')
  assert.equal(row.fields.title,'운영계획.txt')
  const result=await call('document_read',{id:row.ref})
  assert.equal(result._meta['qwen/sensitive'],true)
  assert.equal(result.structuredContent.text,'secretwords 0')
  assert.equal(hub.index.query({query:'운영계획'}).length,1)
  assert.equal(hub.index.query({query:'secretwords'}).length,0)
  assert.ok(!JSON.stringify(row).includes(root))
  assert.doesNotMatch(JSON.stringify(row),/secretwords|기한 확인/)
  const lease=spoke.lease.id
  await spoke.disconnect()
  await hub.tick()
  assert.notEqual(spoke.lease.id,lease)
  save(1)
  await until(()=>events('document.version').length===1)
  assert.equal(events('document.created').length,1)
  assert.equal(events('document.version')[0].ref,row.ref)
})

test('recall documents는 허브가 없으면 파일이 있어도 0건을 보고한다',async t=>{
  const {env,save}=fixture(t)
  save(0)
  const {stdout}=await exec(join(agent,'bin/qwen'),['recall','documents'],{env})
  assert.match(stdout,/0건[\s\S]*허브가 실행 중이 아닙니다/)
  assert.doesNotMatch(stdout,/운영계획|기한 확인/)
})

test('소켓 없이 회상 검색을 허브의 문서 목록 도구로 전달하고 메타데이터만 출력한다',async t=>{
  const {env,save,hub,root}=fixture(t)
  await hub.tick()
  await register(env,p=>hub.handle(p))
  save(0)
  const calls=[]
  const result=await hubDocuments({ws:root,query:'secretwords',max:3},p=>{
    calls.push(p)
    return hub.handle(p)
  })
  assert.deepEqual(calls,[{op:'spoke_call',args:{app:'documents',tool:'documents_list',
    input:{workspace:root,include_history:true,query:'secretwords',limit:3}}}])
  assert.match(result,/1건[\s\S]*운영계획.txt.*기한 확인/)
  assert.doesNotMatch(result,/secretwords 0/)
})

test('recall documents와 동기 회상 훅이 허브 소켓의 documents_list를 호출한다',async t=>{
  const {env,save,hub,dir,root}=fixture(t)
  const packets=[]
  try{
    hub.stopListening=await listen(packet=>{packets.push(packet);return hub.handle(packet)},socketPath(dir))
  }catch(e){
    if(['EPERM','EACCES'].includes(e.code))return t.skip('샌드박스에서 Unix 소켓 바인드 불가')
    throw e
  }
  await hub.tick()
  await exec(process.execPath,[join(app,'mcp/register.mjs')],{env})
  save(0)
  const {stdout}=await exec(join(agent,'bin/qwen'),['recall','documents','secretwords','--max','3'],{env})
  assert.match(stdout,/운영계획.txt.*기한 확인/)
  assert.doesNotMatch(stdout,/secretwords 0/)
  assert.deepEqual(packets.at(-1),{op:'spoke_call',args:{app:'documents',tool:'documents_list',
    input:{workspace:root,include_history:true,query:'secretwords',limit:3}}})
  const script="import {documentsReport} from './tools/recall/recall.mjs';console.log(documentsReport())"
  const hook=await exec(process.execPath,['--input-type=module','-e',script],{cwd:agent,env})
  assert.match(hook.stdout,/운영계획.txt/)
  assert.equal(packets.filter(p=>p.args.tool==='documents_list').length,2)
})

test('메일의 문서 열기만 전달하며 비활성·미설치 시 메일에 요청 ID로 대체 표시를 맡긴다',async()=>{
  const spokes=new Map(),calls=[]
  function connect(id,name){
    const tool={_meta:{'qwen/approval':'none'}}
    const spoke={options:{enabled:true},ready:true,tools:new Map([[name,tool]]),
      call:async(action,args)=>calls.push({id,action,args})}
    spokes.set(id,spoke)
    return spoke
  }
  const flows=new Flows({spokes})
  connect('mail','window_show')
  const path='/app/preview/abcdefghijklmnopqrstuvwx/안내문.hwp'
  const fields={target:'documents',action:'document_open',args:{path}}
  const row={kind:'intent.request',fields,at:new Date().toISOString(),ref:'fixture'}
  const deliver=(source='mail')=>flows.deliver(source,'ui',[row],0)
  const fallback={id:'mail',action:'window_show',args:{view:'attachments',id:'preview:fixture'}}
  await deliver()
  const doc=connect('documents','document_open')
  doc.options.enabled=false
  await deliver()
  doc.options.enabled=true
  await deliver('contacts')
  await deliver()
  doc.ready=false
  await deliver()
  doc.ready=true
  doc.tools.get('document_open')._meta['qwen/approval']='owner'
  await deliver()
  row.at='2000-01-01'
  await deliver()
  assert.deepEqual(calls,[fallback,fallback,{id:'documents',action:'document_open',args:{path}},fallback])
})
