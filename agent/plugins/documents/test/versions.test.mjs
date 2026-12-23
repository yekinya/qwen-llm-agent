// Versions in the document's folder, the owner's records, content-first (focused) editing
// and the AI's task list. Every format the AI edits goes through the same steps.
import test from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtempSync,mkdirSync,realpathSync,writeFileSync,readFileSync,readdirSync,rmSync,statSync} from 'node:fs'
import {documentOf,commitVersion,saveVersion,saveBeside,versions,originalOf} from '../src/versions.mjs'
import {documents,findDocument,versionBytes,versionContent,libraryOf} from '../src/library.mjs'
import {toMarkdown,applyMarkdown,fromMarkdown} from '../src/focus.mjs'
import {contentSkill} from '../gate/formats/content.mjs'
import {loadEngine,engineEnv} from '../gate/gate.mjs'
import {editorReady} from '../src/hangul-window.mjs'
import {HwpDocument} from '../formats/rhwp.mjs'
import {openSession} from '../gate/headless.mjs'

const skip=editorReady()?false:'문서 엔진 빌드가 필요합니다 (node scripts/build.mjs)'
function workspace(t){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'doc-versions-')))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  return root
}
const visible=dir=>readdirSync(dir).filter(n=>!n.startsWith('.')).sort()
function hwp(...lines){
  const d=HwpDocument.createEmpty()
  try{
    d.createBlankDocument()
    d.insertText(0,0,0,lines[0])
    for(let i=1;i<lines.length;i++){d.splitParagraph(0,i-1,d.getParagraphLength(0,i-1));d.insertText(0,i,0,lines[i])}
    const {paraIdx,controlIdx}=JSON.parse(d.createTable(0,lines.length-1,d.getParagraphLength(0,lines.length-1),2,2))
    d.insertTextInCell(0,paraIdx,controlIdx,0,0,0,'성명')
    d.insertTextInCell(0,paraIdx,controlIdx,2,0,0,'부서')
    return Buffer.from(d.exportHwp())
  }finally{d.free()}
}
async function hwpText(bytes){
  const E=await loadEngine()
  const s=await E.openHwpForEdit(bytes,engineEnv())
  try{return (await E.applyHwpOps(s,[{op:'read_document'}],'best_effort')).results[0].output}
  finally{E.closeHwpSession(s)}
}

test('버전 · 원본은 한 번만, 저장마다 vN, 최신본 교체, 밖에서 바뀐 최신본 보관, 같은 이름의 남의 폴더는 피함',t=>{
  const root=workspace(t)
  writeFileSync(join(root,'메모.txt'),'처음')
  const a=commitVersion(root,join(root,'메모.txt'),'txt',Buffer.from('둘째'))
  assert.equal(a.version,1)
  assert.deepEqual(visible(join(root,'메모')),['메모 v1.txt','메모(원본).txt'])
  assert.equal(readFileSync(join(root,'메모.txt'),'utf8'),'둘째')
  assert.equal(statSync(join(root,'메모','메모 v1.txt')).mode&0o777,0o600)
  // a version file names its document too
  assert.equal(documentOf(root,join(root,'메모','메모 v1.txt')).top,join(root,'메모.txt'))
  assert.equal(documentOf(root,join(root,'메모','메모(원본).txt')).top,join(root,'메모.txt'))
  writeFileSync(join(root,'메모.txt'),'다른 곳에서')
  const b=commitVersion(root,join(root,'메모.txt'),'txt',Buffer.from('셋째'))
  assert.equal(b.version,3)
  assert.deepEqual(b.notes,['v2: 다른 곳에서 바뀐 내용을 보관'])
  assert.equal(readFileSync(join(root,'메모','메모 v2.txt'),'utf8'),'다른 곳에서')
  assert.equal(readFileSync(join(root,'메모','메모(원본).txt'),'utf8'),'처음')
  assert.deepEqual(versions(documentOf(root,join(root,'메모.txt'))).map(v=>v.n),[1,2,3])
  // PDFs and pictures go in the folder and never overwrite
  assert.equal(saveBeside(root,join(root,'메모.txt'),'pdf',Buffer.from('%PDF')).name,'메모.pdf')
  assert.equal(saveBeside(root,join(root,'메모.txt'),'pdf',Buffer.from('%PDF')).name,'메모 (2).pdf')
  // someone's own folder of the same name is not used
  writeFileSync(join(root,'계획.txt'),'계획')
  mkdirSync(join(root,'계획'));writeFileSync(join(root,'계획','사진.jpg'),'x')
  const c=commitVersion(root,join(root,'계획.txt'),'txt',Buffer.from('새 계획'))
  assert.equal(c.folder,join(root,'계획 (문서 기록)'))
  assert.deepEqual(visible(join(root,'계획')),['사진.jpg'])
  // a format change keeps the old file as the original and makes the new one the latest
  writeFileSync(join(root,'보고.doc'),'doc')
  const d=commitVersion(root,join(root,'보고.doc'),'docx',Buffer.from('docx'))
  assert.equal(d.name,'보고.docx')
  assert.equal(originalOf(documentOf(root,d.path)),join(root,'보고','보고(원본).doc'))
})

test('개인 기록 · 버전마다 파일·내용·요청·완료 목록, 검색과 꺼내기, 폴더가 없어도 복원',{skip},async t=>{
  const root=workspace(t)
  writeFileSync(join(root,'안내문.hwp'),hwp('상반기 안내','본문입니다'))
  const tasks=[{title:'제목 바꾸기',status:'done'},{title:'표 채우기',status:'failed',reason:'칸이 없습니다'}]
  const s1=await saveVersion(root,join(root,'안내문.hwp'),'hwp',hwp('하반기 안내','본문입니다'),{action:'ai',request:'하반기로 바꿔 줘',tasks})
  assert.equal(s1.version,1)
  assert.match(readFileSync(join(root,'안내문','안내문.md'),'utf8'),/하반기 안내/)
  const list=documents(root,'하반기')
  assert.equal(list.length,1)
  const entry=findDocument(root,'안내문.hwp')
  assert.deepEqual(entry.versions.map(v=>[v.n,v.action,v.request]),[[1,'ai','하반기로 바꿔 줘']])
  assert.deepEqual(entry.versions[0].tasks,tasks)
  assert.match(versionContent(root,entry,1),/하반기 안내/)
  rmSync(join(root,'안내문'),{recursive:true})
  assert.match(await hwpText(versionBytes(root,entry,1).bytes),/하반기 안내/)
  // private: owner-only files under .agent-local
  assert.equal(statSync(libraryOf(root)).mode&0o777,0o700)
  assert.equal(statSync(join(libraryOf(root),'index.json')).mode&0o777,0o600)
  assert.deepEqual(documents(root,'없는 말'),[])
})

test('집중 편집 · HWP 내용 꺼내기와 반영: 문단·표 칸·추가·삭제, 모양 유지',{skip},async()=>{
  const bytes=hwp('상반기 안내','첫 문단','지울 문단')
  const md=await toMarkdown(bytes,'hwp',{name:'안내.hwp'})
  assert.match(md,/^<!-- 문서 내용 · 원본: 안내\.hwp/)
  assert.match(md,/<!-- @p0\.0 문단 [^>]*-->\n상반기 안내/)
  assert.match(md,/<!-- @t\d+ 표 · 2행 2열 -->\n- \[1,1\] 성명\n- \[1,2\] \n- \[2,1\] 부서/)
  const edited=md.replace('\n상반기 안내\n','\n하반기 안내\n')
    .replace('- [1,2] ','- [1,2] 홍길동')
    .replace('\n첫 문단\n','\n첫 문단\n\n새로 넣은 문단\n')
    .replace(/<!-- @p0\.2 [^\n]*\n지울 문단\n/,'')
  const result=await applyMarkdown(bytes,'hwp',edited)
  assert.ok(result.tasks.every(t=>t.status==='done'),JSON.stringify(result.tasks))
  assert.equal(result.tasks.length,4,JSON.stringify(result.tasks)) // a cell, a paragraph changed, one added, one deleted
  const text=await hwpText(result.bytes)
  assert.match(text,/하반기 안내/);assert.match(text,/새로 넣은 문단/);assert.match(text,/홍길동/)
  assert.doesNotMatch(text,/지울 문단/)
  // the title keeps its look; a new paragraph takes the look before it
  const back=await toMarkdown(result.bytes,'hwp')
  const look=id=>back.match(new RegExp('<!-- @'+id+' (.*?) -->'))?.[1]
  assert.equal(look('p0.0'),md.match(/<!-- @p0\.0 (.*?) -->/)[1])
  // nothing changed: nothing to save
  assert.equal((await applyMarkdown(bytes,'hwp',md)).bytes,null)
})

test('집중 편집 · Word 제목·목록은 모양 그대로, 새 제목과 목록 추가',{skip},async()=>{
  const docx=await fromMarkdown('# 운영 계획\n\n## 목적\n\n역량을 높인다.\n\n- 첫째 과정\n- 둘째 과정\n','docx')
  const md=await toMarkdown(docx,'docx')
  assert.match(md,/@b\d+ 제목[^>]*-->\n# 운영 계획/)
  assert.match(md,/글머리표 목록[^>]*-->\n- 첫째 과정/)
  const edited=md.replace('- 둘째 과정','- 둘째 과정\n\n- 셋째 과정').replace('역량을 높인다.','역량을 높이고 성과를 나눈다.\n\n## 일정')
  const result=await applyMarkdown(docx,'docx',edited)
  assert.ok(result.tasks.every(t=>t.status==='done'),JSON.stringify(result.tasks))
  const back=await toMarkdown(result.bytes,'docx')
  assert.match(back,/글머리표 목록[^>]*-->\n- 셋째 과정/)
  assert.match(back,/제목[^>]*-->\n## 일정/)
  assert.match(back,/성과를 나눈다/)
})

test('집중 편집 · 슬라이드 글상자 내용, 새 문서는 내용(md)부터 hwp·hwpx·docx·pptx',{skip},async()=>{
  const md='# 교육 계획\n\n## 과정\n\n- 신입 과정\n- 리더십 과정\n\n| 과정 | 인원 |\n|---|---|\n| 신입 | 20명 |\n'
  for(const ext of ['hwp','hwpx','docx','pptx']){
    const bytes=await fromMarkdown(md,ext)
    const back=await toMarkdown(bytes,ext)
    assert.match(back,/교육 계획/,ext);assert.match(back,/리더십 과정/,ext)
  }
  const pptx=await fromMarkdown(md,'pptx')
  const slides=await toMarkdown(pptx,'pptx')
  assert.match(slides,/## 슬라이드 2/)
  const edited=slides.replace('교육 계획','2027 교육 계획')
  const result=await applyMarkdown(pptx,'pptx',edited)
  assert.deepEqual(result.tasks.map(t=>t.status),['done'])
  assert.match(await toMarkdown(result.bytes,'pptx'),/2027 교육 계획/)
})

test('내용 도구 · 표시는 지키고 블록 단위로 고친다',()=>{
  const text={value:'<!-- 문서 내용 · 원본: a.hwp -->\n\n<!-- @p0.0 문단 · 가운데 -->\n제목\n\n<!-- @t1 표 · 1행 2열 -->\n- [0,0] 성명\n- [0,1] \n'}
  const skill=contentSkill(text)
  const run=(name,input)=>skill.executeTool({name,input})
  assert.match(run('read_content',{}).output,/\[p0\.0\][^\n]*\n제목/)
  assert.equal(run('set_block',{id:'p0.0',text:'새 제목'}).summary,'고침 · 새 제목')
  assert.equal(run('set_cell',{id:'t1',row:0,col:1,text:'홍길동'}).mutated,true)
  assert.equal(run('insert_after',{id:'p0.0',text:'부제'}).summary,'추가 · 부제')
  assert.equal(run('set_block',{id:'p0.0',text:'<!-- @p9.9 x -->'}).isError,true)
  assert.equal(run('replace_in_content',{find:'@p0.0',replace:'@p1.1'}).isError,true)
  assert.match(text.value,/<!-- @p0\.0 문단 · 가운데 -->\n새 제목\n\n부제/)
  assert.match(text.value,/- \[0,1\] 홍길동/)
  assert.equal(run('delete_block',{id:'t1'}).summary,'삭제 · 성명 홍길동')
  assert.doesNotMatch(text.value,/@t1/)
})

test('빈 문서 세션 · 새 슬라이드 덱 열기',{skip},async()=>{
  const s=await openSession(null,'pptx')
  try{assert.ok((await s.save()).bytes.length>1000)}finally{s.close()}
})
