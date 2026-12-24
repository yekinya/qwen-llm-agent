import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { selectManuals, readManuals, manualCommand, visualKind } from '../../defaults/manuals/index.mjs'

const reference = name => 'quality/references/web-' + name + '.md'
const styles = ['business','consumer','editorial','store','poster','story','playful','immersive']
function selected(brief,options){
  const docs=readManuals(selectManuals(brief,options))
  assert.doesNotMatch(docs.text,/매뉴얼 로드 실패/)
  return docs.loaded
}
function checkStyle(brief,expected,options){
  const loaded=selected(brief,options)
  assert.deepEqual(styles.filter(s=>loaded.includes(reference(s))),[expected],brief)
  assert.ok(loaded.includes(reference('palette')),brief)
  assert.ok(loaded.includes('quality/references/website.md'),brief)
  return loaded
}
test('professional screens keep their functional hierarchy regardless of industry or platform',()=>{
  for(const host of ['linux','darwin']) for(const prompt of [
    '금융사 로그인 화면 리디자인','공공기관 민원 포털 디자인','사내 정산 관리 화면','관리자 대시보드','영문 B2B web app','warehouse admin panel','b2b']){
    const files=checkStyle(prompt,'business',{host})
    assert.ok(files.includes(reference('code')))
    assert.ok(!files.includes(reference('media')))
  }
  assert.ok(selected('업무용 조회 화면').includes(reference('form')))
  assert.ok(!selected('공공기관 로그인 화면').includes(reference('form')))
  assert.match(manualCommand('b2b'),/선택행/)
})
test('a consumer site loads the selected art direction and a small example rather than a bundle of styles',()=>{
  for(const [prompt,kind] of [
    ['B2C 아트스타일 웹사이트','consumer'],['B2C 금융 서비스 랜딩 페이지','consumer'],
    ['여행 매거진 웹사이트','editorial'],['프리미엄 커머스 사이트','store'],
    ['제품 소개 페이지에 스크롤 애니메이션','story'],['제품 스토리 방식의 B2C 웹사이트','story'],['페스티벌 이벤트 페이지','poster'],
    ['일러스트 기반 어린이 교육 웹사이트','playful'],['3D 브랜드 웹사이트','immersive']
  ]){
    assert.equal(visualKind(prompt),'website')
    const files=checkStyle(prompt,kind)
    assert.ok(files.includes(reference('code')))
    assert.ok(files.includes(reference('media')))
    assert.ok(!files.includes(reference('form')))
    assert.ok(manualCommand(kind==='consumer'?'b2c':'b2c '+kind).includes(reference(kind)))
  }
  assert.ok(selected('3D 브랜드 웹사이트').includes('quality/references/rendering.md'))
  for(const [label,style] of Object.entries({'에디토리얼':'editorial','프리미엄 커머스':'store','제품 스토리':'story','포스터':'poster','일러스트':'playful','공간 체험':'immersive'})){
    assert.ok(manualCommand('b2c '+label).includes(reference(style)),label)
  }
})
test('style guides stay out of non-web work and preserve the whole-document budget during diagnosis',()=>{
  for(const prompt of ['공공 데이터 API 개선','쇼핑몰 주문 API 수정','B2B 웹훅 디버깅','매거진 기사 초안','포스터 문구 작성','3D 레이싱 게임','Git 브랜치 확인']){
    assert.notEqual(visualKind(prompt),'website',prompt)
    assert.ok(!selected(prompt).some(name=>name.includes('/web-')),prompt)
  }
  const neutral=selected('홈페이지 만들어줘')
  assert.ok(!styles.some(s=>neutral.includes(reference(s))))
  const brief='공공 대시보드 npm 빌드 오류 수정'
  const failed=selected(brief,{activity:'build',failed:true})
  assert.equal(failed[0],'diagnostics/SKILL.md')
  assert.ok(failed.includes('diagnostics/references/triage.md'))
  assert.ok(failed.includes('development/references/commands.md'))
  assert.ok(!failed.includes(reference('code')))
  const review=checkStyle(brief,'business',{activity:'review'})
  assert.ok(!review.includes(reference('form')))
  const reading=readManuals(selectManuals('b2b'),file=>file.endsWith('web-code.md')?'x'.repeat(4101):file)
  assert.ok(!reading.loaded.includes(reference('code')))
  assert.ok(reading.loaded.includes(reference('business')))
})
test('a short UI assignment inherits the owner style without passing owner text into instructions',async t=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'qwen-web-guide-')))
  t.after(()=>rmSync(root,{force:true,recursive:true}))
  process.env.QWEN4_OUTBOX=root
  process.env.QWEN4_WORKSPACE=root
  process.env.QWEN4_LEARNING=root
  const task=await import('../../openclaude/src/local/taskReview.ts')
  const main=task.startTask('main','에디토리얼 여행 웹사이트 구현. PRIVATE_SENTINEL','test')
  const worker=task.startTask('head','제목 줄바꿈 수정','test',false,main)
  const manual=task.taskManual(worker)
  assert.match(manual,/B2C 에디토리얼/)
  assert.doesNotMatch(manual,/PRIVATE_SENTINEL/)
  task.endTask('head','완료')
  task.endTask('main','완료')
})
