import test,{after} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,rmSync,realpathSync} from 'node:fs'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {selectManuals,readManuals,manualCommand} from '../../defaults/manuals/index.mjs'
const root=realpathSync(mkdtempSync(join(tmpdir(),'qwen-cave-')))
after(()=>rmSync(root,{recursive:true,force:true}))
process.env.QWEN4_WORKSPACE=root
process.env.QWEN4_OUTBOX=root
process.env.QWEN4_LEARNING=root
const task=await import('../../openclaude/src/local/taskReview.ts')
const prompt='three js 를 이용해서 동굴을 표현해봐. 빛과 질감은 c++ 쉐이딩 도구를 만들어서 처리하고'
const ref='quality/references/detail.md'
test('3D projects share a detailed visual review across subjects and operating systems',()=>{
  for(const host of ['linux','darwin'])for(const brief of [prompt,'동굴 디테일 개선','3D 동굴 게임','3D 도시 게임','비 오는 온실 만들어줘','초원 풍경을 표현해줘','3D 우주선','detail','cave scene']){
    for(const failed of [false,true]){
      const docs=readManuals(selectManuals(brief,{host,failed}))
      assert.ok(docs.loaded.includes(ref))
      assert.ok(docs.loaded.includes('quality/references/'+(brief.includes('게임')?'game':'landscape')+'.md'))
      if(failed)assert.equal(docs.loaded[0],'diagnostics/SKILL.md')
      else assert.ok(docs.loaded.includes('quality/references/rendering.md'))
      assert.ok(!docs.loaded.includes('quality/references/cave.md'))
      for(const detail of ['윤곽과 구조','표면','투명·반사','근접 ·','변화 ·','재베이크'])assert.ok(docs.text.includes(detail))
    }
  }
  assert.equal(manualCommand('cave'),manualCommand('detail'))
  for(const brief of ['웹사이트','동굴 소개 홈페이지 만들어줘','2D 동굴 게임 만들어줘','git 상태','cave.js 파일 경로 확인','문장 다듬어줘']){
    assert.equal(selectManuals(brief).files.includes(ref),false,brief)
  }
})
test('short worker assignments inherit the scene and a refinement uses file type and intent regardless of project name',()=>{
  const main=task.startTask('main',prompt,'main')
  const worker=task.startTask('w','목재의 나뭇결을 개선','w',false,main)
  assert.match(task.taskManual(worker),/3D 근접·동작 검수/)
  task.endTask('w','완료')
  task.endTask('main','완료')
  const next=task.startTask('main','디테일과 물결을 개선해줘','next')
  assert.doesNotMatch(task.taskManual(next),/3D 근접·동작 검수/)
  task.toolResult('main','Read',{file_path:'arbitrary-name/js/app.js'},true,1,'ok')
  assert.match(task.taskManual(next),/3D 근접·동작 검수/)
  assert.equal(next.visual,'landscape')
  task.toolResult('main','Edit',{file_path:'generate/src/surface.h'},true,20,'ok')
  assert.equal(next.visualDirty,true)
  task.endTask('main','완료')
})
const evidence=[
  '품질 점수 3/2/2/3',
  '근접 · 오른쪽 난간의 이음매와 나뭇결이 구분된다.',
  '변화 · 정면과 옆에서 난간의 기둥이 바닥에 닿아 있고 시점에 따라 반사가 변한다.',
].join('\n')
function checked(){
  const main=task.startTask('main',prompt,'qa')
  main.visualReview=true
  main.visualReceipt='브라우저 검사 통과'
  return main
}
test('overall scores alone do not pass, proximity and change both require evidence',()=>{
  const job=checked()
  task.recordVisualReview(job,evidence.replace(/^변화 ·.*$/m,''))
  assert.equal(job.visualReview,true)
  assert.match(task.visualFollowUp(job),/근접.*변화/)
  assert.equal(task.visualFollowUp(job),undefined)
  assert.notEqual(task.endTask('main','완료'),'완료')
})
test('unverified or deficient surfaces outweigh high scores, complete evidence can pass',()=>{
  for(const defect of ['미검증','미달']){
    const job=checked()
    task.recordVisualReview(job,evidence.replace(/^변화 ·.*$/m,'변화 · 각도별 변화 '+defect))
    assert.ok(job.unresolved.has('visual'))
    assert.notEqual(task.endTask('main','완료'),'완료')
  }
  const job=checked()
  task.recordVisualReview(job,evidence)
  assert.equal(task.visualFollowUp(job),undefined)
  assert.equal(task.endTask('main','완료'),'완료')
})
