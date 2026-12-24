import test from 'node:test'
import assert from 'node:assert/strict'
import {selectManuals,readManuals,visualKind,manualCommand} from '../../defaults/manuals/index.mjs'

const guide=name=>'quality/references/'+name+'.md'
const texture='image/references/textures.md'
const load=(request,options={})=>readManuals(selectManuals(request,options))
const complete=[guide('vegetation'),guide('terrain'),guide('contact'),texture,guide('detail'),guide('rendering')]
test('full scene keeps the contact check and texture instructions in both scene and game reviews',()=>{
  for(const host of ['linux','darwin'])for(const request of [
    '초원의 풀잎 충돌과 비산, 바위 텍스쳐를 GPT MCP로 개선해줘',
    '3D 갈대밭 게임에서 비산과 충돌, GPT MCP로 텍스처 생성',
    'render a realistic meadow with wind and local collisions',
  ]){
    for(const activity of ['code','review']){
      const {loaded,text}=load(request,{host,activity})
      for(const file of complete)assert.ok(loaded.includes(file),request+' '+file)
      assert.match(text,/비접촉과 접촉/)
      assert.match(text,/isError/)
      assert.match(text,/비색상/)
      assert.doesNotMatch(text,/매뉴얼 로드 실패/)
    }
  }
})
test('an asset, a rock face and a field all receive different documents',()=>{
  for(const term of ['초원 텍스처만 만들어줘','GPT MCP로 바위 텍스쳐 PNG 생성','generate a seamless grass texture']){
    const {loaded}=load(term)
    assert.ok(loaded.includes(texture))
    assert.ok(!loaded.includes(guide('visual')))
    assert.equal(visualKind(term),undefined)
  }
  for(const term of ['바위 절리 질감 개선','3D gravel slope']){
    const {loaded}=load(term)
    assert.ok(loaded.includes(guide('terrain')))
    assert.ok(!loaded.includes(guide('vegetation')))
    assert.ok(!loaded.includes(guide('contact')))
  }
  assert.ok(load('풀밭의 자연스러운 피복을 구현해줘').loaded.includes(guide('vegetation')))
  assert.ok(load('동굴의 젖은 바위와 수면을 표현해줘').loaded.includes(guide('surface')))
  for(const term of ['git 충돌 복구','스레드 풀 구현','초원 소개 홈페이지','잔디 사진을 그려줘','2D 게임에 풀밭을 표현해줘','3D 자동차 엔진 모델링']){
    assert.ok(!load(term).loaded.includes(guide('vegetation')),term)
  }
})
test('guidance follows owner intent and activity without injecting the request as instructions',()=>{
  const ownerRequest='숲 속 비산과 충돌, GPT MCP로 바위 텍스처 제작 PRIVATE_SENTINEL'
  const child=load('접지 개선',{view:'landscape',ownerRequest})
  assert.doesNotMatch(child.text,/PRIVATE_SENTINEL/)
  for(const file of complete)assert.ok(child.loaded.includes(file))
  const building=load(ownerRequest,{view:'landscape',activity:'build',failed:true})
  assert.equal(building.loaded[0],'diagnostics/SKILL.md')
  assert.ok(building.loaded.includes('development/references/commands.md'))
  for(const term of ['vegetation','terrain','contact','textures']){
    assert.ok(manualCommand(term).includes(term==='textures'?texture:guide(term)),term)
  }
})
