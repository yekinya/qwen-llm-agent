import {test} from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtempSync,realpathSync,readFileSync,writeFileSync,rmSync,symlinkSync,linkSync} from 'node:fs'
import {parse} from '../src/workspace.mjs'
import {openDocument} from '../src/session.mjs'
import {convert} from '../formats/convert.mjs'
import {packageText} from '../formats/office.mjs'
import {zipSync,unzipSync,strToU8} from 'fflate'
import {HwpDocument} from '../formats/rhwp.mjs'
import '../formats/hangul.mjs'

function folder(t){
  const dir=realpathSync(mkdtempSync(join(tmpdir(),'local-doc-')))
  t.after(()=>rmSync(dir,{recursive:true,force:true}))
  return dir
}
async function roundtrip(t,ext,bytes,from,to){
  const dir=folder(t),file='파일.'+ext
  writeFileSync(join(dir,file),bytes)
  const doc=await openDocument(dir,file)
  t.after(()=>doc.close())
  assert.ok(doc.render(0).src.startsWith('data:image'))
  assert.ok(doc.status().editable)
  const result=await doc.save(doc.replacement(from,to),doc.status().version)
  // the latest file carries the change; the original is kept once in the document's folder, and v1 beside it
  const stem=file.replace(/\.[^.]+$/,'')
  assert.equal(result.revision,1)
  assert.ok(Buffer.from(bytes).equals(readFileSync(join(dir,stem,stem+'(원본).'+ext))))
  assert.ok(readFileSync(join(dir,stem,stem+' v1.'+result.ext)).equals(readFileSync(result.path)))
  const copy=await openDocument(dir,result.name)
  try{assert.ok(copy.blocks.some(b=>b.text.includes(to)))}finally{copy.close()}
  return result
}
for(const ext of ['hwp','hwpx'])test(ext+' · 문단과 표 셀',async t=>{
  const d=HwpDocument.createEmpty()
  d.createBlankDocument()
  d.insertText(0,0,0,'원래 제목')
  const {paraIdx,controlIdx}=JSON.parse(d.createTable(0,0,5,1,2))
  d.insertTextInCell(0,paraIdx,controlIdx,0,0,0,'첫번째')
  const bytes=ext==='hwpx'?d.exportHwpx():d.exportHwp()
  d.free()
  await roundtrip(t,ext,bytes,'원래','고친')
  await roundtrip(t,ext,bytes,'첫번째','새로운 값')
})
test('Office WASM · DOC, DOCX, PDF 한글 렌더링과 원본 보존',async t=>{
  const data=await convert(Buffer.from('abc ABC 가나다'),'txt',['docx','doc','pdf'])
  for(const ext of ['docx','doc','pdf'])await t.test(ext,async t=>{
    const result=await roundtrip(t,ext,data[ext],'abc','ABC')
    assert.equal(result.ext,ext==='doc'?'docx':ext)
  })
  const p=await parse(data.pdf,'pdf')
  assert.ok(p.blocks.some(b=>b.text.includes('가나다')))
  p.close()
})
test('XLSX 공유 문자열 변경은 해당 셀에만 반영, 수식 보존',()=>{
  const key='xl/worksheets/sheet1.xml'
  const data=zipSync({'xl/sharedStrings.xml':strToU8('<sst><si><t>같은 값</t></si></sst>'),
    [key]:strToU8('<sheet><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>0</v></c><c r="C1"><f>1+1</f><v>2</v></c></sheet>')})
  const x=packageText(data,'xlsx')
  assert.ok(x.blocks.at(-1).locked)
  const updated=x.write([{id:x.blocks[0].id,after:'다른 값'}])
  assert.deepEqual(packageText(updated,'xlsx').blocks.map(b=>b.text),['다른 값','같은 값','=1+1  2'])
})
test('PPTX 여러 서식에 걸친 치환과 미수정 자원 보존',()=>{
  const key='ppt/slides/slide1.xml'
  const media=strToU8('untouched')
  const x=packageText(zipSync({[key]:strToU8('<s><p><r><t>1. old</t></r><r><t> word!</t></r></p></s>'),media}),'pptx')
  const updated=x.write([{id:x.blocks[0].id,after:'1. 새 문구!'}])
  assert.equal(packageText(updated,'pptx').blocks[0].text,'1. 새 문구!')
  assert.deepEqual(unzipSync(updated).media,media)
})
test('JSON 큰 정수와 XML 보존, 보기 전용',async()=>{
  for(const [ext,source] of [['json','{"n":9007199254740993}'],['xml','<r><n>9007199254740993</n></r>']]){
    const d=await parse(Buffer.from(source),ext)
    assert.match(d.render(0).text,/\n.*9007199254740993/)
    assert.ok(!d.write)
  }
  await assert.rejects(()=>parse(Buffer.from('<!DOCTYPE x><x/>'),'xml'))
})
test('작업 폴더 이탈, 링크, 충돌, 모호한 치환 차단',async t=>{
  const dir=folder(t),f=join(dir,'test.txt')
  writeFileSync(f,'원본\r\n중복\r\n중복')
  await assert.rejects(()=>openDocument(folder(t),f))
  symlinkSync(f,f+'.txt')
  await assert.rejects(()=>openDocument(dir,f+'.txt'))
  const d=await openDocument(dir,f)
  assert.throws(()=>d.replacement('중복','수정'))
  const changes=d.replacement('원본','교정')
  writeFileSync(f,'다른 작업')
  await assert.rejects(()=>d.save(changes,d.status().version),/다른 작업/)
  linkSync(f,f+'2.txt')
  await assert.rejects(()=>openDocument(dir,f))
})

test('실제 Excel과 PowerPoint 파일을 렌더링하고 저장 후 다시 읽기',async t=>{
  const {render}=await import('../../../visual/documents.mjs')
  const {default:Presentation}=await import('pptxgenjs')
  const slides=new Presentation()
  slides.addSlide().addText('운영 보고서',{x:1,y:1,w:6,h:1,fontSize:28})
  const pptx=await slides.write({outputType:'nodebuffer'})
  const xlsx=await render('xlsx',[{title:'운영 보고서',value:'20'}])
  for(const [ext,bytes] of Object.entries({xlsx,pptx})){
    await t.test(ext,()=>roundtrip(t,ext,bytes,'운영 보고서','운영 결과'))
    const old=ext.slice(0,-1)
    await t.test(old,async()=>{
      const source=await convert(bytes,ext,[old])
      const result=await roundtrip(t,old,source[old],'운영 보고서','운영 결과')
      assert.equal(result.ext,ext)
    })
  }
})

test('ODF와 RTF에서 수정 시 대응하는 OOXML 사본으로 변환',async t=>{
  const {render}=await import('../../../visual/documents.mjs')
  const {default:Presentation}=await import('pptxgenjs')
  const deck=new Presentation()
  deck.addSlide().addText('Example',{x:1,y:1,w:5,h:1})
  const inputs={
    ...await convert(Buffer.from('Example'),'txt',['odt','rtf']),
    ...await convert(await render('xlsx',[{title:'Example'}]),'xlsx',['ods']),
    ...await convert(await deck.write({outputType:'nodebuffer'}),'pptx',['odp'])
  }
  for(const [ext,bytes] of Object.entries(inputs))await t.test(ext,async()=>{
    const result=await roundtrip(t,ext,bytes,'Example','Changed')
    assert.equal(result.ext,({odt:'docx',rtf:'docx',ods:'xlsx',odp:'pptx'})[ext])
  })
})
