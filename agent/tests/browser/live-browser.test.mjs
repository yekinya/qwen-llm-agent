import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawn} from 'node:child_process'
import {existsSync,mkdtempSync,realpathSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {shop,seen} from '../fixtures/shop-app.mjs'
import {found,live} from '../../visual/live.mjs'

const agent=fileURLToPath(new URL('../..',import.meta.url))
const installed=existsSync(join(agent,'visual/.cache'))

test('find names the target of each line that mentions the words',()=>{
  const tree=['- banner:','  - link "장바구니" → /cart','- main:','  - heading "생수" [level=1]','  - button "장바구니"','  - paragraph: 장바구니 안내'].join('\n')
  assert.deepEqual(found(tree,'장바구니'),{count:3,hits:[
    {line:'- link "장바구니" → /cart',target:'role=link 장바구니',in:'- banner:'},
    {line:'- button "장바구니"',target:'role=button 장바구니',in:'- main:'},
    {line:'- paragraph: 장바구니 안내',in:'- main:'}]})
})

// The work browser through the host, as a session uses it: one browser for the site, each command going on
// from the page the last one reached, the state kept in the vault after each command.
test('a shopping task goes on from page to page in one hidden work browser, and adds to the cart once',{skip:!installed||process.platform!=='darwin',timeout:180000},async t=>{
  await new Promise(r=>shop.listen(0,'127.0.0.1',r))
  t.after(()=>{shop.close();shop.closeAllConnections()})
  const base='http://127.0.0.1:'+shop.address().port
  const root=realpathSync(mkdtempSync(join(tmpdir(),'qwen-live-')))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const script=`
import sys, json, types
sys.path[:0] = [${JSON.stringify(join(agent,'private'))}, ${JSON.stringify(join(agent,'catalog'))}]
import vault, bridge, live_host
from pathlib import Path
vault.ROOT = Path(${JSON.stringify(join(root,'vault'))})
vault.keychain = lambda create, service=None: bytes(range(32))
node = ${JSON.stringify(process.execPath)}
server = types.SimpleNamespace(node=node, inspector=node, home=${JSON.stringify(root)})
base = ${JSON.stringify(base)}
out = []
def run(**data):
    r = live_host.live_request(server, data, bridge.site_of)
    out.append({k: r.get(k) for k in ('ok', 'url', 'title', 'shown', 'dialogs', 'error', 'site', 'closed', 'login')} | {'steps': [s['step'] for s in r.get('steps', [])],
               'find': [h.get('target') for h in r.get('find', {}).get('hits', [])], 'state': 'state' in r, 'has': '맑은샘' in (r.get('snapshot') or '')})
run(op='open', url=base + '/')
run(op='do', steps=[{'fill': '검색어', 'value': '생수'}, {'press': 'Enter'}])
run(op='do', steps=[{'click': '맑은샘 생수 2L 12병'}])
run(op='find', text='장바구니')
run(op='do', steps=[{'click': 'role=button 장바구니'}])
run(op='show')
run(op='hide')
run(op='do', steps=[{'click': 'role=link 장바구니'}])
run(op='do', steps=[{'fill': '검색어', 'value': 'secret:shop.password'}])
saved = vault.read_state(node, vault.site_state(bridge.site_of(base + '/', True)))
run(op='close')
run(op='look')
run(op='open', url=base + '/cart')
run(op='close')
print(json.dumps({'out': out, 'saved': len(saved['cookies'])}, ensure_ascii=False))
`
  const text=await new Promise((resolve,reject)=>{
    const child=spawn('/usr/bin/python3',['-c',script],{stdio:['ignore','pipe','pipe']})
    let o='',e=''
    child.stdout.on('data',d=>o+=d);child.stderr.on('data',d=>e+=d)
    child.on('close',code=>code?reject(Error(e.slice(-1200))):resolve(o))
  })
  const {out,saved}=JSON.parse(text.trim().split('\n').pop())
  const [open,search,product,find,add,show,hide,cart,secret,close,after,again]=out
  assert.equal(open.ok,true,JSON.stringify(open))
  assert.equal(open.shown,false)
  assert.equal(open.state,false)
  assert.deepEqual(open.login,{saved:false})
  assert.deepEqual(search.steps,['fill textbox "검색어"','press Enter'])
  assert.match(search.url,/\/search\?q=/)
  assert.deepEqual(product.steps,['click link "맑은샘 생수 2L 12병"'])
  assert.match(product.url,/\/products\/1000$/)
  // The button far down a long page is found with the target to use, next to the header link of the same name.
  assert.deepEqual(find.find,['role=link 장바구니','role=button 장바구니'])
  assert.deepEqual(add.dialogs,[{kind:'confirm',message:'장바구니에 담았습니다. 장바구니로 이동할까요?'}])
  assert.match(add.url,/\/products\/1000$/)
  assert.deepEqual([show.shown,hide.shown],[true,false])
  assert.match(cart.url,/\/cart$/)
  assert.match(secret.error,/보관 값을 입력하지 않습니다/)
  assert.equal(seen.adds,1)
  assert.ok(saved>=1)
  assert.equal(close.closed,true)
  assert.match(after.error,/열린 작업 브라우저가 없습니다/)
  // Opened again later, it starts from the kept state: the same cart, no new login.
  assert.deepEqual(again.login,{saved:true})
  assert.equal(again.ok,true)
  assert.equal(again.has,true)
})

// While the owner is away the open work browser visits the site now and then, so the server keeps the login,
// and it closes by itself after the idle time, keeping the state it ended with.
test('an idle work browser keeps the site visited and closes after the idle time',{skip:!installed||process.platform!=='darwin',timeout:60000},async t=>{
  const server=shop.listening?shop:await new Promise(r=>shop.listen(0,'127.0.0.1',()=>r(shop)))
  t.after(()=>{shop.close();shop.closeAllConnections()})
  const base='http://127.0.0.1:'+server.address().port
  const sent=[], queue=[], waiters=[]
  let closed=false
  const input={close(){closed=true;waiters.splice(0).forEach(w=>w({done:true}))},
    [Symbol.asyncIterator]:()=>({next:()=>queue.length?Promise.resolve({value:queue.shift(),done:false}):closed?Promise.resolve({done:true}):new Promise(r=>waiters.push(r))})}
  const push=line=>{const w=waiters.shift();w?w({value:line,done:false}):queue.push(line)}
  const running=live({url:base+'/'},{send:m=>sent.push(m),input,seams:{life:{keepAliveMs:500,idleMs:3000}}})
  push(JSON.stringify({id:1,op:'open',url:base+'/',look:false}))
  const before=seen.home
  const at=Date.now()
  await running
  const visits=seen.home-before
  assert.ok(Date.now()-at>=3000&&Date.now()-at<9000,'closed after '+(Date.now()-at)+'ms')
  // Every half second while idle, not every interval tick once idle: between 3 and 7 visits in three seconds.
  assert.ok(visits>=3&&visits<=7,'visits '+visits)
  assert.equal(sent.find(m=>m.id===1).ok,true)
  assert.ok(sent.filter(m=>m.event==='state').length>=visits)
})
