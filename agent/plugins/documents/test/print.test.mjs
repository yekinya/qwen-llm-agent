import test from 'node:test'
import assert from 'node:assert/strict'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {mkdtempSync,realpathSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {HwpDocument} from '../formats/rhwp.mjs'
import {openDocument} from '../src/session.mjs'
import {show} from '../src/window.mjs'
import {launch} from '../../../visual/runtime.mjs'
import {workflows} from '../../../defaults/manuals/workflow.mjs'

function mixed(t,ext){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'print-doc-')))
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  const file='문서 양식.'+ext
  const d=HwpDocument.createEmpty()
  try{
    d.createBlankDocument()
    d.insertText(0,0,0,'세로')
    d.splitSection(0,0,2)
    d.insertText(1,0,0,'가로')
    d.setPageDef(1,JSON.stringify({...JSON.parse(d.getPageDef(1)),landscape:true}))
    writeFileSync(join(root,file),ext==='hwp'?d.exportHwp():d.exportHwpx())
  }finally{d.free()}
  return {root,file}
}

for(const ext of ['hwp','hwpx'])test(ext+' → PDF · 한글 검색, 세로·가로 혼합, 기존 파일 보존',async t=>{
  const {root,file}=mixed(t,ext),existing=join(root,'문서 양식.pdf')
  writeFileSync(existing,'기존 파일')
  const original=readFileSync(join(root,file))
  const doc=await openDocument(root,file)
  t.after(()=>doc.close())
  const {version}=doc.status()
  await assert.rejects(doc.exportPDF('old'),/문서가 변경/)
  const out=await doc.exportPDF(version)
  // PDFs go into the document's folder; a PDF already beside it is left alone
  assert.equal(out.path,join(root,'문서 양식','문서 양식.pdf'))
  assert.equal((await doc.exportPDF(version)).name,'문서 양식 (2).pdf')
  assert.deepEqual(original,readFileSync(join(root,file)))
  assert.equal(readFileSync(existing,'utf8'),'기존 파일')
  assert.equal(doc.status().version,version)
  const result=await openDocument(root,out.path)
  t.after(()=>result.close())
  assert.equal(result.status().count,2)
  assert.equal(result.status().canExportPDF,false)
  const text=page=>result.blocks.filter(b=>b.page===page).map(b=>b.text).join('').replace(/\s/g,'')
  assert.match(text(0),/세로/)
  assert.match(text(1),/가로/)
  await assert.rejects(result.exportPDF(result.status().version),/HWP/)
})

test('한컴 파일 변환은 로컬 문서 작업으로 분류한다',()=>{
  for(const text of ['한컴파일 > pdf','양식.hwp를 PDF로 내보내줘','안내.hwpx PDF로 변환해줘'])
    assert.deepEqual(workflows(text),['documents'])
  assert.ok(workflows('파일을 메일로 보내줘').includes('send'))
})
