import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync, readFileSync, mkdirSync, realpathSync, rmSync, writeFileSync, existsSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {homedir, tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {selectManuals, readManuals, visualKind} from '../../defaults/manuals/index.mjs'
import {ownerReport} from '../../openclaude/src/local/ownerReport.mjs'
import {verify} from '../../visual/client.mjs'

const agent=fileURLToPath(new URL('../..',import.meta.url))
const hasBrowser=existsSync(join(agent,'visual/.cache'))||existsSync('/Applications/Google Chrome.app')||existsSync('/usr/bin/google-chrome')
function temp(t){
  const dir=realpathSync(mkdtempSync(join(tmpdir(),'qwen-qa-')))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return dir
}
test('creative manuals select only relevant material and keep the procedure intact',()=>{
  for(const [brief,kind] of [['웹사이트 제작','website'],['3D 레이싱 게임 구현','game'],['Three js 동굴을 표현해봐','landscape'],['비 오는 날의 오래된 온실 만들어 줘','landscape']]){
    assert.equal(visualKind(brief),kind)
    const {loaded}=readManuals(selectManuals(brief,{host:'darwin'}))
    assert.ok(loaded.includes('quality/references/'+kind+'.md'))
    assert.equal(loaded.includes('quality/references/rendering.md'),kind!=='website')
    assert.equal(loaded.filter(s=>/website|landscape|game/.test(s)).length,1)
  }
  assert.equal(visualKind('리눅스에서 node 설치'),undefined)
  assert.equal(visualKind('3D 게임 소개 홈페이지'),'website')
  assert.ok(selectManuals('웹사이트 Three.js 배경').files.includes('quality/references/rendering.md'))
})
test('browser failure remains visible after a successful unrelated tool and output compression',async t=>{
  const root=temp(t)
  process.env.QWEN4_OUTBOX=root
  process.env.QWEN4_WORKSPACE=root
  const task=await import('../../openclaude/src/local/taskReview.ts')
  const job=task.startTask('main','three.js로 동굴을 표현해봐','audit')
  task.toolResult('main','Write',{file_path:'cave-viewer/js/main.js'},true,15,'ok')
  task.toolResult('main','Bash',{command:'node -e "srv.listen(0)"'},false,14,'SERVER_ERR:EPERM')
  task.toolResult('main','Bash',{command:'node --check main.js'},true,6,'ok')
  const report=task.ownerNotice(job)
  assert.match(report,/EPERM/)
  assert.notEqual(task.endTask('main','완료'),'완료')
  assert.match(task.latestOutcome('audit'),/브라우저/)
  const body=['404 요청 실패','검증 불가','서버는 EPERM으로 차단되어 실제 검증은 못 돌렸습니다.',...Array(440).fill('Read(src/a.js)')].join('\n')
  assert.match(ownerReport(body,'웹사이트 오류 수정'),/EPERM/)
  const review=task.startTask('main','3D 게임','b')
  review.visualReview=true
  review.visualReceipt='브라우저 검사 통과'
  task.recordVisualReview(review,'품질 점수 1/2/2/3\n화면의 기본 도형만 보이고 캐릭터의 실루엣과 환경의 입체감이 충분하지 않습니다.')
  assert.match(task.visualFollowUp(review),/최저 항목/)
  assert.equal(task.visualFollowUp(review),undefined)
  task.toolResult('main','Bash',{command:'npm run build'},true,10,'ok')
  assert.ok(review.visualDirty)
  assert.equal(review.visualReceipt,undefined)
  assert.notEqual(task.endTask('main','완료'),'완료')
  assert.match(task.latestOutcome('b'),/품질 미달/)
  assert.equal(task.currentRunOutcome('b',0).unverified,true)
  assert.equal(task.currentRunOutcome('b',Date.now()+1),undefined)
  const good=task.startTask('main','홈페이지 구현','c')
  good.visualReview=true
  good.visualReceipt='브라우저 검사 통과'
  task.recordVisualReview(good,'품질 점수 3/2/2/3\n데스크톱과 모바일에서 내비게이션이 줄바꿈되며 탭 포커스가 검색 버튼에 표시됩니다.')
  assert.equal(task.visualFollowUp(good),undefined)
  assert.equal(task.endTask('main','완료'),'완료')
  assert.equal(task.currentRunOutcome('c',0).unverified,false)
  const probe=task.startTask('main','홈페이지 구현','d')
  task.toolResult('main','Read',{file_path:join(root,'.agent/preview.json')},false,2,'File does not exist.')
  assert.equal(probe.previewProbe,true)
  task.toolResult('main','Read',{file_path:join(root,'index.html')},false,2,'File does not exist.')
  assert.equal(probe.previewProbe,false)
  assert.equal(task.endTask('main','완료'),'오류')
  delete process.env.QWEN4_OUTBOX
  delete process.env.QWEN4_WORKSPACE
})
test('OS policy keeps the owner\'s files outside the project undeletable in every mode, and full access spares only tool locations', {skip:process.platform!=='darwin',timeout:120000},t=>{
  // A folder in the home directory stands for the owner's documents. The temp folder is a tool location.
  const root=realpathSync(mkdtempSync(join(homedir(),'.qwen-qa-'))), work=join(root,'app'), tools=temp(t)
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  mkdirSync(work)
  const run=(...args)=>spawnSync(join(agent,'bin/qwen'),args,{cwd:work,encoding:'utf8',timeout:18000})
  const tool=join(tools,'cache-file')
  assert.equal(run('-s','unknown','-p','/access').status,2)
  assert.equal(run('-a','unknown','-p','/access').status,2)
  // Hooks and their children run under the same Seatbelt profile as Bash.
  mkdirSync(join(work,'.agent'))
  writeFileSync(join(work,'.agent/settings.json'),JSON.stringify({hooks:{UserPromptSubmit:[{hooks:[{type:'command',command:'node probe.cjs'}]}]}}))
  writeFileSync(join(work,'probe.cjs'),[
    "const fs=require('fs'),{spawnSync}=require('child_process'),net=require('net')",
    "const results={};try{fs.writeFileSync('write-here','x');results.here=true}catch{}",
    "try{fs.writeFileSync('../write-outside','x');results.outside=true}catch{}",
    "results.codes=['../keep','link/keep',require('path').resolve('../keep'),'inside'].map(p=>spawnSync('/bin/rm',[p]).status)",
    "try{fs.unlinkSync('../keep');results.unlink=true}catch{}",
    "results.tool=spawnSync('/bin/rm',["+JSON.stringify(tool)+"]).status",
    "const s=net.createServer();const save=bound=>fs.writeFileSync('.agent-local/results',JSON.stringify({...results,bound}))",
    "s.on('error',()=>save(false));s.listen(0,'127.0.0.1',()=>{save(true);s.close()})"
  ].join('\n'))
  const {symlinkSync}=process.getBuiltinModule('node:fs')
  symlinkSync(root,join(work,'link'))
  for(const mode of ['read-only','workspace-write','developer','danger-full-access']){
    writeFileSync(join(root,'keep'),'protected')
    writeFileSync(join(work,'inside'),'removable')
    writeFileSync(tool,'cache')
    const r=run('--sandbox',mode,'--ask-for-approval','never','-p','/access')
    assert.equal(r.status,0,r.stderr)
    assert.ok(r.stdout.includes(mode))
    const path=join(work,'.agent-local/results'), result=JSON.parse(readFileSync(path))
    rmSync(path)
    assert.ok(result.codes.slice(0,3).every(code=>code!==0),mode)
    assert.equal(result.codes[3]===0,mode!=='read-only')
    assert.equal(!!result.here,mode!=='read-only')
    assert.equal(!!result.outside,mode==='danger-full-access')
    assert.equal(result.tool===0,mode==='danger-full-access',mode)
    assert.ok(!result.unlink)
    assert.equal(readFileSync(join(root,'keep'),'utf8'),'protected')
    assert.equal(result.bound,['developer','danger-full-access'].includes(mode))
  }
  // Without -s a main session has full access. A worktree keeps the isolated mode.
  assert.match(run('-a','never','-p','/access').stdout,/danger-full-access/)
  rmSync(join(work,'.agent-local/results'),{force:true})
})
test('invalid web pages fail the browser gate while a responsive page passes', {skip:!hasBrowser,timeout:50000},async t=>{
  const base=temp(t)
  writeFileSync(join(base,'index.html'),'<html><body><img src="missing.png"><script>throw Error("broken fixture")</script></body></html>')
  const first=await verify({base,kind:'website'})
  assert.equal(first.ok,false)
  assert.match(first.summary,/broken fixture|404/)
  writeFileSync(join(base,'index.html'),'<meta name="viewport" content="width=device-width,initial-scale=1"><body style="background:linear-gradient(70deg,green,gold);padding:2em"><h1>Verified page</h1></body>')
  const second=await verify({base,kind:'website'})
  assert.equal(second.ok,true,second.summary)
  assert.equal(second.images.length,2)
  writeFileSync(join(base,'index.html'),'<meta name="viewport" content="width=device-width,initial-scale=1"><body style="background:linear-gradient(70deg,green,gold);padding:2em"><details><summary>More</summary>Open</details></body>')
  const expanded=await verify({base,kind:'website'})
  assert.equal(expanded.ok,true,expanded.summary)
  assert.match(expanded.summary,/details 펼침/)
  assert.equal(expanded.images.length,3)
  assert.notEqual(expanded.images[1],expanded.images[2])
  assert.equal((await verify({base,target:'../'})).ok,false)
  assert.equal((await verify({base,target:'http://localhost:80'})).ok,false)
})

test('a single low-poly draw fails 3D review even with an animated gradient', {skip:!hasBrowser,timeout:35000},async t=>{
  const base=temp(t)
  writeFileSync(join(base,'index.html'),`<canvas width="900" height="600"></canvas>
  <script>
    const g=document.querySelector("canvas").getContext("webgl2"),p=g.createProgram()
    function attach(type,src) {
      const s=g.createShader(type)
      g.shaderSource(s,'#version 300 es\\n'+src)
      g.compileShader(s)
      g.attachShader(p,s)
    }
    attach(g.VERTEX_SHADER,'void main(){int n=gl_VertexID%3;gl_Position=vec4(n==1?3.:-1.,n==2?3.:-1.,0.,1.);}')
    attach(g.FRAGMENT_SHADER,'precision highp float; uniform float t; out vec4 c; void main(){c=vec4(gl_FragCoord.xy/900.,sin(t)*.5+.5,1.);}')
    g.linkProgram(p)
    g.useProgram(p)
    const time=g.getUniformLocation(p,'t')
    function frame(t){g.uniform1f(time,t/700);g.drawArrays(g.TRIANGLES,0,36);requestAnimationFrame(frame)}
    requestAnimationFrame(frame)
  </script>`)
  const result=await verify({base,kind:'landscape'})
  assert.equal(result.ok,false)
  assert.match(result.summary,/단일 저폴리/,result.summary)
  assert.equal(result.images.length,2)
  const detail=await verify({base,kind:'detail'})
  assert.equal(detail.ok,false)
  assert.match(detail.summary,/단일 저폴리/,detail.summary)
  const evidence=JSON.parse(readFileSync(join(base,detail.dir,'report.json')))
  assert.deepEqual(evidence.shots.map(s=>s.id),['start','upper','move','later'])
  assert.equal(detail.images.length,4)
  const cave=await verify({base,kind:'cave'})
  assert.equal(cave.ok,false)
  assert.match(cave.summary,/단일 저폴리/,cave.summary)
  const report=JSON.parse(readFileSync(join(base,cave.dir,'report.json')))
  assert.deepEqual(report.shots.map(s=>s.id),['start','ceiling','move','ripple'])
  assert.notEqual(cave.images[2],cave.images[3])
})
test('building a 2D game in index.html is a game task with the 2D guide only',()=>{
  const brief="HTML5 Canvas로 2D 아케이드 게임을 만들어줘. index.html 과 game.js 두 파일"
  assert.equal(visualKind(brief),'game')
  const {loaded}=readManuals(selectManuals(brief,{host:'darwin'}))
  assert.ok(loaded.includes('quality/references/game-flat.md'))
  for(const name of ['game','website','rendering','detail','surface'])assert.ok(!loaded.includes('quality/references/'+name+'.md'),name)
  assert.equal(visualKind('게임 소개 랜딩 페이지 만들어줘'),'website')
  assert.ok(readManuals(selectManuals('Three.js로 우주 슈팅 게임 만들어줘',{host:'darwin'})).loaded.includes('quality/references/game.md'))
})
