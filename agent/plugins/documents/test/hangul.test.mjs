import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtempSync,realpathSync,readFileSync,writeFileSync,rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join,extname} from 'node:path'
import CFB from 'cfb'
import {unzipSync,zipSync} from 'fflate'
import {HwpDocument} from '../formats/rhwp.mjs'
import {hangul} from '../formats/hangul.mjs'
import {xml,utf8} from '../formats/common.mjs'
import {openDocument} from '../src/session.mjs'
import {show} from '../src/window.mjs'
import {launch} from '../../../visual/runtime.mjs'

for(const ext of ['hwp','hwpx'])test(ext+' · 떨어진 여러 위치를 바꿔도 굵은 글자와 주변 서식 유지',async()=>{
  const source=HwpDocument.createEmpty()
  source.createBlankDocument()
  const before='회사명  담당자  담당부서'
  source.insertText(0,0,0,before)
  source.applyCharFormat(0,0,5,8,'{"bold":true}')
  const data=Buffer.from(ext==='hwp'?source.exportHwp():source.exportHwpx())
  source.free()
  const doc=hangul(data,ext)
  try{
    for(const [after,bold] of [['회사명 가나다 담당자 홍길동 담당부서 인사팀','담당자'],['회사명  업무책임  담당부서','업무책임']]){
      const edits=[{id:'H0.0',before,after}]
      const saved=new HwpDocument(await doc.write(edits))
      try{
        const {runs}=JSON.parse(saved.getPageTextLayout(0))
        assert.equal(runs.map(r=>r.text).join(''),after)
        assert.equal(runs.filter(r=>r.bold).map(r=>r.text).join(''),bold)
        assert.ok(doc.compose(edits,[0]).frames[0].src.endsWith(Buffer.from(saved.renderPageSvg(0)).toString('base64')))
      }finally{saved.free()}
    }
  }finally{doc.close()}
})

function fixture(ext){
  const d=HwpDocument.createEmpty()
  try{
    d.createBlankDocument()
    d.insertText(0,0,0,'본문')
    d.splitSection(0,0,2)
    for(let s=0;s<2;s++){
      const {paraIdx,controlIdx}=JSON.parse(d.createTable(s,0,s?0:2,2,3))
      d.mergeTableCells(s,paraIdx,controlIdx,0,0,0,1)
      d.insertTextInCell(s,paraIdx,controlIdx,0,0,0,'반복')
      const parent=JSON.stringify([{controlIndex:controlIdx,cellIndex:1,cellParaIndex:0}])
      const {cellPath}=JSON.parse(d.createTableInCellByPath(s,paraIdx,parent,0,'{"rows":1,"cols":2}'))
      d.insertTextInCellByPath(s,paraIdx,JSON.stringify(cellPath),0,'중첩')
    }
    if(ext==='hwp')return Buffer.from(d.exportHwp())
    const parts=unzipSync(d.exportHwpx())
    // The blank engine template omits the optional nested cell baseline.
    const key='Contents/section1.xml'
    const baseline='<hp:linesegarray><hp:lineseg textpos="0" vertpos="0" vertsize="1000" textheight="1000" baseline="850" spacing="600" horzpos="0" horzsize="7800" flags="393216"/></hp:linesegarray>'
    parts[key]=Buffer.from(utf8(parts[key]).replace('중첩</hp:t></hp:run></hp:p>','중첩</hp:t></hp:run>'+baseline+'</hp:p>'))
    parts['BinData/keep.bin']=Buffer.from([0,1,2,255])
    parts['META-INF/other.xml']=Buffer.from('<keep/>')
    return Buffer.from(zipSync(parts))
  }finally{d.free()}
}
function temp(t,ext,bytes){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'hangul-test-'))),file='양식.'+ext
  t.after(()=>rmSync(root,{recursive:true,force:true}))
  writeFileSync(join(root,file),bytes)
  return {root,file}
}
const entry=(data,path)=>CFB.find(CFB.read(data,{type:'buffer'}),'/'+path).content
for(const ext of ['hwp','hwpx'])test(ext+' · 두 구역의 병합 셀, 중첩 표, 빈칸 연속 편집과 원본 보존',async t=>{
  const data=fixture(ext),{root,file}=temp(t,ext,data)
  const doc=await openDocument(root,file)
  t.after(()=>doc.close())
  assert.equal(doc.status().count,2)
  assert.equal(doc.blocks.filter(b=>b.text==='반복').length,2)
  assert.throws(()=>doc.replacement('반복','교정'),/여러 곳/)
  const edits=doc.blocks.filter(b=>b.id.startsWith('H1.')&&b.text).map(b=>{
    assert.equal(b.page,1)
    return {id:b.id,before:b.text,after:b.text+' 수정'}
  })
  assert.equal(edits.length,2)
  const saved=await doc.save(edits,doc.status().version)
  assert.equal(saved.count,2)
  assert.equal(saved.page,1)
  for(const text of ['반복','중첩']){
    assert.ok(doc.blocks.some(b=>b.id.startsWith('H0.')&&b.text===text))
    assert.ok(doc.blocks.some(b=>b.id.startsWith('H1.')&&b.text===text+' 수정'))
  }
  const empty=doc.blocks.filter(b=>b.id.startsWith('H1.')&&b.id.split('.').length===5&&!b.text).at(-1)
  const again=await doc.save([{id:empty.id,before:'',after:'기입'}],saved.version)
  assert.ok(doc.blocks.some(b=>b.id===empty.id&&b.text==='기입'))
  // the original is kept once in the document's folder; the latest file is the second version
  assert.deepEqual(readFileSync(join(root,'양식','양식(원본).'+ext)),data)
  assert.equal(again.revision,2)
  const result=readFileSync(again.path)
  if(ext==='hwpx'){
    const before=unzipSync(data),after=unzipSync(result)
    for(const name of Object.keys(before))if(!name.startsWith('Preview/')&&name!=='Contents/section1.xml')
      assert.deepEqual(after[name],before[name],name)
    const lines=parts=>Array.from(xml(utf8(parts['Contents/section1.xml'])).getElementsByTagName('hp:lineseg'),
      e=>[e.getAttribute('textpos'),e.getAttribute('vertpos'),e.getAttribute('baseline')])
    assert.ok(lines(before).length>0)
    assert.deepEqual(lines(after),lines(before))
    assert.equal(result.readUInt16LE(8),0)
    assert.equal(result.toString('ascii',30,38),'mimetype')
  }else{
    for(const name of ['FileHeader','DocInfo','BodyText/Section0','Scripts/DefaultJScript','DocOptions/_LinkDoc'])
      assert.ok(entry(data,name).equals(entry(result,name)),name)
  }
})

test('편집 좌표 조회의 문자열 예외는 페이지를 닫지 않고 읽기 전용으로 알린다',t=>{
  const data=fixture('hwp')
  t.mock.method(HwpDocument.prototype,'getTableDimensionsByPath',()=>{throw '문단 인덱스 범위 초과'})
  const doc=hangul(data,'hwp')
  try{
    assert.match(doc.note,/보기 전용.*구역.*문단 인덱스/)
    assert.equal(doc.write,null)
    assert.ok(doc.render(1).src.startsWith('data:image/svg+xml'))
  }finally{doc.close()}
})

test('HWPX 기본 스크립트 부품은 열고 사용자 스크립트는 실행·편집하지 않는다',()=>{
  const parts=unzipSync(fixture('hwpx'))
  parts['Scripts/headerScripts']=Buffer.from('var Documents = XHwpDocuments;\r\nvar Document = Documents.Active_XHwpDocument;\r\n','utf16le')
  parts['Scripts/sourceScripts']=Buffer.alloc(0)
  const blank=hangul(Buffer.from(zipSync(parts)),'hwpx')
  try{assert.ok(blank.write)}finally{blank.close()}
  parts['Scripts/sourceScripts']=Buffer.from('custom')
  const custom=hangul(Buffer.from(zipSync(parts)),'hwpx')
  try{assert.equal(custom.write,null);assert.match(custom.note,/스크립트/)}finally{custom.close()}
})

// Opt-in only. Never submit a real document to a model or log its contents.
const userFile=process.env.DOC_HANGUL_FIXTURE
test('외부 양식의 모든 쪽 표시와 사본 교정',{skip:!userFile},async t=>{
  const data=readFileSync(userFile),ext=extname(userFile).slice(1).toLowerCase()
  const {root,file}=temp(t,ext,data)
  const {browser}=await launch()
  t.after(()=>browser.close())
  const {page,doc}=await show({root,file,browser,viewport:{width:1220,height:850}})
  const count=doc.status().count
  assert.ok(doc.status().editable)
  for(let n=1;n<=count;n++){
    if(n>1)await page.click('#next')
    await page.waitForFunction(n=>Number(document.querySelector('#page').value)===n,n,{timeout:5000})
    assert.ok(await page.locator('#content img').evaluate(el=>el.naturalWidth>0&&el.naturalHeight>0))
    const stage=page.locator('#stage')
    const before=await stage.screenshot({animations:'disabled'})
    await page.click('#edit')
    await page.waitForSelector('#paper .native')
    await page.mouse.move(460,390)
    assert.ok(before.equals(await stage.screenshot({animations:'disabled'})),n+'쪽 편집 화면이 원본과 다름')
    await page.click('#edit')
    await page.waitForSelector('#paper .native',{state:'detached'})
  }
  const cell=doc.blocks.filter(b=>b.id.split('.').length>=5&&b.text.length>1).at(-1)
  const snapshot=Array.from({length:count},(_,p)=>doc.render(p).src)
  const changes=[{id:cell.id,before:cell.text,after:cell.text+'가'}]
  const preview=doc.compose(changes,[cell.page]).frames[0]
  const result=await doc.save(changes,doc.status().version)
  const reopened=await openDocument(root,result.path)
  try{
    assert.ok(reopened.blocks.some(b=>b.id===cell.id&&b.text===cell.text+'가'))
    assert.ok(preview.src===reopened.render(cell.page).src,'편집 중과 저장 후의 페이지 배치가 다름')
    // Compare actual decoded pixels. Do not persist screenshots or document text.
    for(const [p,src] of snapshot.entries()){
      if(p>cell.page)break
      const difference=await page.evaluate(async images=>{
        const [a,b]=await Promise.all(images.map(async src=>{
          const img=new Image()
          img.src=src
          await img.decode()
          const canvas=document.createElement('canvas')
          canvas.width=img.naturalWidth
          canvas.height=img.naturalHeight
          const ctx=canvas.getContext('2d')
          ctx.drawImage(img,0,0)
          return ctx.getImageData(0,0,canvas.width,canvas.height).data
        }))
        let pixels=0
        for(let i=0;i<a.length;i+=4)if(a[i]!==b[i]||a[i+1]!==b[i+1]||a[i+2]!==b[i+2]||a[i+3]!==b[i+3])pixels++
        return pixels
      },[src,reopened.render(p).src])
      if(p<cell.page)assert.equal(difference,0,'앞쪽 화면 변경')
      else assert.ok(difference>0,'교정한 글자가 화면에 미반영')
    }
    assert.ok(data.equals(readFileSync(userFile)))
  }finally{reopened.close()}
})

for(const ext of ['hwp','hwpx'])test(ext+' · 교정한 첫 쪽의 미리보기 문구와 그림 갱신',async t=>{
  const bytes=fixture(ext),{root,file}=temp(t,ext,bytes)
  const doc=await openDocument(root,file)
  t.after(()=>doc.close())
  const saved=await doc.save(doc.replacement('본문','개정'),doc.status().version)
  const result=readFileSync(saved.path)
  const preview=b=>ext==='hwp'?
    [entry(b,'PrvText').toString('utf16le'),entry(b,'PrvImage')]:
    [Buffer.from(unzipSync(b)['Preview/PrvText.txt']).toString(),Buffer.from(unzipSync(b)['Preview/PrvImage.png'])]
  const [text,png]=preview(result)
  assert.match(text,/개정/)
  assert.doesNotMatch(text,/본문/)
  assert.equal(png.toString('ascii',1,4),'PNG')
  assert.equal(Math.max(png.readUInt32BE(16),png.readUInt32BE(20)),1024)
  assert.ok(!png.equals(preview(bytes)[1]))
})

test('새로 발생한 표 넘침과 누락을 구별하고 표 이동은 쪽 번호로 보고한다',async()=>{
  const {verifyLayout}=await import('../formats/hangul-layout.mjs')
  const id='H0.0.2.0.0'
  const make=(word,right,overflow=0)=>({count:1,blocks:[{id,page:0}],render(){},
    measure:()=>({tables:new Map([['0/0/0/2',[0,0,right,10]]]),text:new Map([[id,word]]),excess:new Map([[id,overflow]])})})
  const original=make('이전',50,3),edits=[{id,before:'이전',after:'갱신',page:0}]
  assert.throws(()=>verifyLayout(original,make('갱',50),edits),/온전히/)
  assert.throws(()=>verifyLayout(original,make('갱신',50,20),edits),/경계/)
  assert.equal(verifyLayout(original,make('갱신',50,3),edits),'')
  assert.match(verifyLayout(original,make('갱신',70),edits),/1쪽 표/)
})
