import test from 'node:test'
import assert from 'node:assert/strict'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtempSync,realpathSync,writeFileSync,readFileSync,rmSync,readdirSync,existsSync} from 'node:fs'
import {show} from '../src/window.mjs'
import {launch} from '../../../visual/runtime.mjs'
import {HwpDocument} from '../formats/rhwp.mjs'
import {openDocument} from '../src/session.mjs'
import {assistant} from '../src/assistant.mjs'
import {printPDF} from '../formats/print.mjs'
import {image} from '../formats/common.mjs'

async function open(t,file,data){
  const root=realpathSync(mkdtempSync(join(tmpdir(),'edit-window-')))
  writeFileSync(join(root,file),data)
  const {browser}=await launch()
  t.after(async()=>{
    await browser.close()
    // after a save the original is kept once in the document's folder; without one the file is untouched
    const stem=file.replace(/\.[^.]+$/,''),kept=join(root,stem,stem+'(원본)'+file.slice(stem.length))
    assert.deepEqual(readFileSync(existsSync(kept)?kept:join(root,file)),Buffer.from(data))
    rmSync(root,{recursive:true,force:true})
  })
  // The page viewer is the fallback when the office editors are not built.
  const view=await show({root,file,browser,viewport:{width:1260,height:830},legacy:true})
  view.page.setDefaultTimeout(6000)
  return {...view,root}
}

test('연속 보기 · 스크롤, 쪽 바로가기, 여러 쪽의 직접 수정 유지',async t=>{
  const data=Buffer.from(Array.from({length:132},(_,i)=>'단락 '+(i+1)).join('\n'))
  const {page,doc}=await open(t,'기록.txt',data)
  assert.equal(await page.locator('.paper').count(),3)
  await page.click('#edit')
  await page.locator('[data-block="L1"]').fill('첫째')
  await page.evaluate(()=>document.querySelector('#stage').scrollTo(0,document.querySelector('#stage').scrollHeight))
  await page.waitForFunction(()=>document.getElementById('page').value==='3')
  await page.locator('[data-block="L89"]').fill('셋째')
  await page.click('#prev')
  await page.waitForFunction(()=>document.getElementById('page').value==='2')
  await page.click('#commit')
  await page.getByText('v1 저장 · 기록.txt',{exact:true}).waitFor()
  assert.equal(doc.blocks[0].text,'첫째')
  assert.equal(doc.blocks[88].text,'셋째')
})

async function form(){
  const words=[['접수일',42,70],['년',230,70],['월',300,70],['일',360,70],
    ['년',230,300],['월',300,300],['일',360,300],['신청인',110,340],['(서명)',340,340]]
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="610" height="820">'+words.map(([s,x,y])=>
    '<text x="'+x+'" y="'+y+'" font-size="16">'+s+'</text>').join('')+'</svg>'
  return printPDF({count:2,printPage:()=>({width:610,height:820,src:image('svg+xml',svg)})})
}
test('PDF 빈칸 · 질문 모드, 연월과 이름, 제안 위치, 적용 및 원본 유지',async t=>{
  const {doc,page,root}=await open(t,'신청서.pdf',await form())
  const question='오늘자 년월, 김가람 을 채워줘'
  const options={doc,question,page:0,request:()=>assert.fail('날짜와 이름은 외부 요청 없이 처리'),now:new Date(2030,4,9)}
  assert.deepEqual((await assistant(options)).edits,[])
  const {edits}=await assistant({...options,edit:true})
  assert.deepEqual(edits.map(e=>e.after),['2030','5','김가람'])
  assert.ok(edits.every(e=>!e.label.includes('접수')&&e.page===0))
  const full=await assistant({...options,edit:true,question:'오늘 날짜로 기입해줘'})
  assert.deepEqual(full.edits.map(e=>e.after),['2030','5','9'])
  assert.ok(await page.isHidden('aside'))
  await page.click('#chat')
  await page.fill('#question',question)
  await page.click('#send')
  await page.waitForSelector('.suggestion')
  assert.equal(await page.locator('.suggestion').count(),3)
  assert.equal(readdirSync(root).length,1)
  await page.click('.change .primary')
  await page.getByText('v1 저장 · 신청서.pdf',{exact:true}).waitFor()
  assert.equal(doc.status().count,2)
  assert.ok(doc.blocks.some(b=>b.text.includes('김가람')&&b.page===0))
  assert.equal(doc.fields.filter(f=>f.page===0&&f.staff).length,3)
  assert.equal(doc.fields.filter(f=>f.page===0&&f.kind==='name').length,0)
  assert.equal(doc.fields.filter(f=>f.page===1&&f.kind==='name').length,1)
  await page.click('#edit')
  const label=page.locator('#paper .line').filter({hasText:'신청인'}).first()
  await label.fill('수신인')
  await page.click('#commit')
  await page.getByText('v2 저장 · 신청서.pdf',{exact:true}).waitFor()
  assert.ok(doc.blocks.some(b=>b.text.includes('수신인')&&b.page===0))
  await page.click('#place')
  await page.locator('#paper').click({position:{x:85,y:215}})
  const added=page.locator('[data-block^="A"]')
  await added.fill('추가 메모')
  await page.click('#commit')
  await page.getByText('v3 저장 · 신청서.pdf',{exact:true}).waitFor()
  assert.ok(doc.blocks.some(b=>b.text.includes('추가 메모')))
})

test('문서 대화 · 허브에 한 번 요청하고 검증된 발췌만 교정 제안에 쓴다',async t=>{
  const root=realpathSync(mkdtempSync(join(tmpdir(),'doc-viewer-')))
  writeFileSync(join(root,'초안.txt'),'첫 문단')
  const doc=await openDocument(root,'초안.txt')
  t.after(()=>{doc.close();rmSync(root,{recursive:true,force:true})})
  let calls=0
  const request=async session=>{
    calls++
    assert.match((await session.call('open')).guide,/2030년 5월 9일/)
    const {output}=await session.call('read',{name:'read_excerpts'})
    const [block]=JSON.parse(output).blocks
    await session.call('apply',{revision:0,name:'propose_edits',input:{edits:[{id:block.id,before:block.text,after:'새 문단'}]}})
    return {text:'확인해 주세요.'}
  }
  const result=await assistant({doc,edit:true,page:0,question:'첫 문단을 수정해줘',request,now:new Date(2030,4,9)})
  assert.equal(calls,1)
  assert.equal(result.edits[0].after,'새 문단')
  assert.equal(doc.blocks[0].text,'첫 문단')
})

test('Word · 본문 표에서 직사각형 병합 후 텍스트와 형태 확인',async t=>{
  const {convert}=await import('../formats/convert.mjs')
  const {zipSync,unzipSync}=await import('fflate')
  const data=await convert(Buffer.from('제목'),'txt',['docx'])
  const files=unzipSync(data.docx),key='word/document.xml'
  const row=a=>'<w:tr>'+a.map(s=>'<w:tc><w:p><w:r><w:t>'+s+'</w:t></w:r></w:p></w:tc>').join('')+'</w:tr>'
  const table='<w:tbl><w:tblPr/><w:tblGrid>'+'<w:gridCol w:w="1500"/>'.repeat(3)+'</w:tblGrid>'+row(['서울','경기','인천'])+row(['부산','울산','대구'])+'</w:tbl>'
  files[key]=Buffer.from(Buffer.from(files[key]).toString().replace('<w:body>','<w:body>'+table))
  const {page,doc}=await open(t,'업무.docx',zipSync(files))
  await page.click('#edit')
  await page.click('#select-cells')
  const first=page.locator('.flow td').first(),last=page.locator('.flow td').nth(4)
  await first.hover()
  await page.mouse.down()
  await last.hover()
  await page.mouse.up()
  await page.click('#merge')
  await page.getByText('v1 저장 · 업무.docx',{exact:true}).waitFor({timeout:13000})
  assert.equal(await first.getAttribute('colspan'),'2')
  assert.equal(await first.getAttribute('rowspan'),'2')
  assert.match(await first.textContent(),/서울경기부산울산/)
  assert.ok(doc.blocks.some(b=>b.text==='대구'))
})

test('PDF · 여러 날짜가 있는 쪽에서 일부만 저장하지 않고 빈칸 선택 대기',async()=>{
  const fields=['서명일','작성일'].flatMap((label,group)=>['year','month','day'].map(kind=>({
    label,group,kind,page:0,id:group+kind,staff:false
  })))
  const doc={status:()=>({editable:true,ext:'pdf'}),fields,changes:edits=>edits}
  const options={doc,edit:true,page:0,question:'오늘 날짜를 입력해줘',request:()=>assert.fail('모델 호출 금지')}
  assert.deepEqual((await assistant(options)).edits,[])
  const result=await assistant({...options,selected:'1year'})
  assert.deepEqual(result.edits.map(e=>e.id),['1year','1month','1day'])
})

test('PDF 제안을 직접 편집으로 인계하고 취소해도 원본 보존',async t=>{
  const {page,root}=await open(t,'정보.pdf',await form())
  await page.click('#chat')
  await page.fill('#question','오늘 연월, 정은수 넣어줘')
  await page.click('#send')
  await page.waitForSelector('.suggestion')
  await page.click('#edit')
  await page.waitForSelector('.line.dirty')
  assert.equal(await page.locator('.dirty').count(),3)
  assert.ok(await page.isHidden('#toolbar'))
  await page.click('#discard')
  assert.equal(await page.locator('.dirty').count(),0)
  assert.equal(readdirSync(root).length,1)
})
