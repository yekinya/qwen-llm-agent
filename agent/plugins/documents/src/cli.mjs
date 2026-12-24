import {execFileSync} from 'node:child_process'
import {existsSync,readFileSync} from 'node:fs'
import {fileURLToPath} from 'node:url'
import {extensions,enabled,requireThat as check} from './workspace.mjs'
import {openWindow} from './open.mjs'
import {openDocument} from './session.mjs'
import {locate,read} from './workspace.mjs'

const help=`qwen doc open 파일                   별도 창에서 보기, 표시·캡처, AI 대화 (HWP·HWPX는 편집기)
qwen doc ai 파일 [--read] [--no-open]  표준 입력의 요청을 AI가 문서에 직접 적용해 새 버전 저장 (HWP·HWPX·DOCX·ODT·DOC·PPTX·PPT)
qwen doc new 서식 [--hwpx] [--name 이름] [--dir 폴더] [--no-open]  표준 입력의 {"항목":"값"}으로 서식 문서 만들기
qwen doc new --blank hwp|hwpx|docx|pptx [--name 이름]  빈 문서 만들기
qwen doc templates                  서식 위키 목록과 항목
qwen doc focus 파일                  집중 편집 1단계: 내용을 문서 폴더의 파일명.md로 꺼냄 (표시 @… 는 원본 자리·모양)
qwen doc apply 파일 [내용.md] [--no-open]  집중 편집 2단계: 고친 내용을 원본 모양 그대로 반영해 새 버전 저장
qwen doc build 내용.md --to hwp|hwpx|docx|odt|pptx [--name 이름] [--dir 폴더] [--no-open]  내용을 먼저 쓴 새 문서 만들기
qwen doc history [검색어 | 파일]      만든·고친 문서 기록 (내용과 요청, 완료 목록)
qwen doc restore 파일 v번호|원본 [--no-open]  이전 버전을 새 버전으로 되살리기 (폴더가 지워졌어도 기록에서 복원)
qwen doc pdf 파일 [--no-open]      HWP·HWPX를 PDF로 저장하고 열기
qwen doc edit 파일                   문단·셀 편집기로 열기
qwen doc read 파일 [검색어] [시작번호]  항목 ID와 내용 조회
qwen doc replace 파일 원문 바꿀글 [ID]  유일한 문구를 바꿔 새 버전 저장 후 열기
qwen doc patch 파일                  표준 입력으로 JSON 배열 [{id,before,after}] 받아 새 버전 열기
저장 방식 · ai는 입력 파일을 보존하고 새 버전만 저장합니다. 직접 저장은 최신본을 갱신합니다. 파일명/ 폴더에 (원본)·v1·v2…와 내용 파일명.md를 보관
qwen doc status | setup             공용 환경 확인 또는 호스트 설치 (편집기·문서 엔진 빌드 포함)
지원 형식 · ${extensions.join(' ')}
본 제품은 한컴의 HWP 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다.`
const root=process.env.QWEN4_WORKSPACE||process.cwd()
const local=fileURLToPath(new URL('../',import.meta.url))
function ready(){
  const {dependencies}=JSON.parse(readFileSync(new URL('../package.json',import.meta.url)))
  return Object.entries(dependencies).every(([name,version])=>{
    try{return JSON.parse(readFileSync(local+'node_modules/'+name+'/package.json')).version===version}
    catch{return false}
  })
}
async function terminal(options){
  const {terminalRequest}=await import('../gate/headless.mjs')
  const controller=new AbortController()
  const stop=()=>controller.abort()
  process.once('SIGINT',stop)
  try{
    const {text,tasks,saved,stopped,base}=await terminalRequest({...options,signal:controller.signal})
    if(base)console.log('기준 · v'+base+'에서 이어서 편집했습니다.')
    console.log(text)
    for(const t of tasks)console.log('('+(t.status==='done'?'완료':'실패')+') '+t.title+(t.reason?' · '+t.reason:''))
    if(stopped)throw Error('문서 변경을 저장하지 못했습니다.')
    if(!saved)return
    if(saved.lost?.length)console.log('주의 · 저장 형식에서 빠진 요소: '+saved.lost.join(', '))
    console.log((saved.version?'v'+saved.version:'새 문서')+' 저장 · '+saved.name)
  }finally{process.off('SIGINT',stop)}
}
async function main([action,file,...args]){
  if(!action||['-h','--help','help'].includes(action))return console.log(help)
  if(action==='status'||action==='setup'){
    if(action==='setup'){
      check(!process.env.QWEN4_SANDBOX_MODE&&!process.env.QWEN4_INSPECT_ENDPOINT,'세션 밖에서 qwen doc setup을 실행하세요.')
      console.log('문서 라이브러리를 확인합니다.')
      if(!ready())execFileSync('npm',['ci','--ignore-scripts','--no-audit','--no-fund'],{cwd:local,stdio:'inherit'})
      console.log('문서 엔진과 한글 편집기를 준비합니다.')
      if(!existsSync(local+'.local/engine/cli/engine.mjs')||!existsSync(local+'.local/editor/studio/index.html'))
        execFileSync(process.execPath,[local+'scripts/build.mjs'],{cwd:local,stdio:'inherit'})
      console.log('브라우저를 준비합니다.')
      const {setup}=await import('../../../visual/runtime.mjs')
      setup()
      if(existsSync(local+'.local/ieum-cli')){
        for(const [app,label] of [['docs','워드'],['slides','슬라이드']]){
          console.log(label+' 편집기를 빌드합니다.')
          execFileSync(process.execPath,[local+'scripts/build-office.mjs',app],{cwd:local,stdio:'inherit'})
        }
      }
    }
    console.log('문서 플러그인 · '+(enabled(root)?'활성':'비활성')+' · 라이브러리 '+(ready()?'준비됨':'설치 필요'))
    const engine=process.env.QWEN_DOCUMENTS_RHWP==='local'?'.local/rhwp/qwen-pkg':'node_modules/@rhwp/core'
    console.log('한글 엔진 · '+engine+' · '+(['rhwp.js','rhwp_bg.wasm'].every(name=>existsSync(local+engine+'/'+name))?'준비됨':'준비 필요'))
    const built=name=>{try{return JSON.parse(readFileSync(local+'.local/'+name+'/build.json')).source?.commit?.slice(0,7)}catch{return null}}
    console.log('문서 엔진(IeumOffice 내재화) · '+(existsSync(local+'.local/engine/cli/engine.mjs')?'준비됨 · '+(built('engine')??'?'):'빌드 필요'))
    console.log('한글 편집기 · '+(existsSync(local+'.local/editor/studio/index.html')?'준비됨 · '+(built('editor')??'?'):'빌드 필요'))
    console.log('브라우저 모듈 · '+(existsSync(new URL('../../../visual/node_modules/playwright-core/package.json',import.meta.url))?'설치됨':'설치 필요')+' · 실행 점검은 qwen browser status')
    return
  }
  if(action==='templates'){
    const {templates}=await import('./create.mjs')
    for(const t of templates())console.log(`${t.name} (${t.format})${t.aliases.length?' · 별칭 '+t.aliases.join(', '):''}\n  ${t.summary}\n  항목: ${t.fields.join(', ')}`)
    return
  }
  if(action==='ai'||action==='new'){
    if('QWEN4_CHANNEL' in process.env){
      console.log('문서 세션 도구를 직접 쓰세요. '+['open','tools','read','view','apply','save','close'].map(s=>'document_session_'+s).join(', '))
      return
    }
    check(enabled(root),'이 프로젝트에서 문서 플러그인이 꺼져 있습니다.')
  }
  if(action==='new'){
    const argv=[file,...args].filter(v=>v!==undefined)
    const flag=(name,value=false)=>{const i=argv.indexOf(name);if(i<0)return undefined;const v=value?argv[i+1]:true;argv.splice(i,value?2:1);check(!value||(v&&!v.startsWith('--')),name+' 값을 확인하세요.');return v}
    const blank=flag('--blank',true),name=flag('--name',true),dir=flag('--dir',true),hwpx=flag('--hwpx')
    flag('--no-open') // accepted for compatibility
    check(argv.length<=1&&!argv.some(a=>a.startsWith('--')),help)
    const template=argv[0]
    let values={}
    if(template&&!process.stdin.isTTY){
      const input=readFileSync(0,'utf8').trim()
      if(input)try{values=JSON.parse(input)}catch{throw Error('표준 입력은 {"항목":"값"} 형식의 JSON이어야 합니다.')}
    }
    return terminal({root,create:{template,blank,values,format:hwpx?'hwpx':'hwp',name,dir},
      instruction:(template?template+' 서식':'빈 '+blank)+'으로 준비된 새 문서를 확인하고 추가 수정 없이 저장해 주세요.'})
  }
  if(action==='focus'){
    check(file&&!args.length,help)
    const source=locate(root,file)
    const {toMarkdown,FOCUS_FORMATS}=await import('./focus.mjs')
    check(FOCUS_FORMATS[source.ext],source.ext+' 문서는 집중 편집을 지원하지 않습니다.')
    const {documentOf,versions,makeFolder}=await import('./versions.mjs')
    const doc=documentOf(root,source.path)
    const n=versions(doc).at(-1)?.n
    const md=await toMarkdown(read(source.path),source.ext,{name:source.name,version:n?'v'+n:'원본'})
    const {writeFileSync}=await import('node:fs')
    makeFolder(doc.folder)
    const target=doc.folder+'/'+doc.stem+'.md'
    writeFileSync(target,md)
    console.log('내용 파일 · '+target.slice(root.length+1))
    console.log('이 파일의 내용만 고친 뒤 qwen doc apply "'+file+'" 를 실행하세요. <!-- @… --> 표시는 지우거나 바꾸지 않습니다(블록을 지울 때만 함께 지움).')
    return
  }
  if(action==='apply'){
    const noOpen=args.includes('--no-open')
    const rest=args.filter(a=>a!=='--no-open')
    check(file&&rest.length<=1,help)
    const source=locate(root,file)
    const {applyMarkdown}=await import('./focus.mjs')
    const {documentOf,saveVersion}=await import('./versions.mjs')
    const doc=documentOf(root,source.path)
    const mdPath=rest[0]?locate.call(null,root,rest[0]===undefined?'':rest[0]).path:doc.folder+'/'+doc.stem+'.md'
    check(existsSync(mdPath),'내용 파일이 없습니다. 먼저 qwen doc focus "'+file+'"를 실행하세요.')
    const result=await applyMarkdown(read(source.path),source.ext,readFileSync(mdPath,'utf8'))
    for(const t of result.tasks)console.log(`(${t.status==='done'?'완료':'실패'}) ${t.title}${t.reason&&t.status!=='done'?' · '+t.reason:''}`)
    if(!result.bytes){console.log('바뀐 내용이 없습니다 · 원본 그대로');return}
    const saved=await saveVersion(root,source.path,result.ext,result.bytes,{action:'focus',request:'집중 편집 반영',tasks:result.tasks})
    console.log(`v${saved.version} 저장 · ${saved.name} (이전 버전과 원본: ${saved.folder.slice(root.length+1)}/)`)
    if(!noOpen)console.log((await openWindow(root,saved.path)).message)
    return
  }
  if(action==='build'){
    const argv=[file,...args]
    const flag=(name,value)=>{const i=argv.indexOf(name);if(i<0)return value?undefined:false;const v=value?argv[i+1]:true;argv.splice(i,value?2:1);return v}
    const to=flag('--to',true),name=flag('--name',true),dir=flag('--dir',true),noOpen=flag('--no-open')
    check(argv.length===1&&to,help)
    const mdFile=locate.call(null,root,argv[0])
    const {fromMarkdown}=await import('./focus.mjs')
    const bytes=await fromMarkdown(readFileSync(mdFile.path,'utf8'),to.toLowerCase())
    const {createFromBytes}=await import('./create.mjs')
    const made=await createFromBytes({root,dir,ext:to.toLowerCase(),bytes,name:name??mdFile.name.replace(/\.md$/i,''),request:'내용 파일로 새 문서: '+mdFile.name})
    console.log('새 문서 저장 · '+made.name)
    if(!noOpen)console.log((await openWindow(root,made.path)).message)
    return
  }
  if(action==='history'){
    const {documents,findDocument,libraryOf}=await import('./library.mjs')
    const key=[file,...args].filter(Boolean).join(' ')
    const at=iso=>{const d=new Date(iso);const p=n=>String(n).padStart(2,'0');return isNaN(d)?'':`${d.getFullYear()}-${p(d.getMonth()+1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`}
    const one=key&&findDocument(root,key)
    if(one){
      console.log(`${one.path} · 처음 ${at(one.created)} · 최근 ${at(one.updated)}`)
      for(const v of one.versions){
        console.log(`  ${v.n?'v'+v.n:'만듦'} · ${at(v.at)} · ${({create:'만듦',ai:'AI 편집',edit:'직접 편집',focus:'집중 편집',restore:'되돌리기',external:'다른 곳에서 바뀜',patch:'교정'})[v.action]??v.action}${v.request?' · '+v.request.replace(/\s+/g,' ').slice(0,120):''}`)
        for(const t of v.tasks??[])console.log(`      (${t.status==='done'?'완료':'실패'}) ${t.title}`)
      }
      console.log('기록 위치 · '+libraryOf(root).slice(root.length+1))
      return
    }
    const list=documents(root,key)
    if(!list.length)return console.log(key?'찾는 문서 기록이 없습니다.':'아직 기록된 문서가 없습니다.')
    for(const d of list.slice(0,40))console.log(`${d.path} · ${d.versions.length}개 기록 · 최근 ${at(d.updated)}`)
    return
  }
  if(action==='restore'){
    const noOpen=args.includes('--no-open')
    const which=args.find(a=>a!=='--no-open')
    check(file&&which,help)
    const {documentOf,versions,originalOf,saveVersion}=await import('./versions.mjs')
    const {findDocument,versionBytes}=await import('./library.mjs')
    const {resolve,extname,relative}=await import('node:path')
    const top=resolve(root,file)
    const doc=documentOf(root,top)
    const n=/^(원본|original)$/.test(which)?'original':Number(String(which).replace(/^v/i,''))
    check(n==='original'||Number.isInteger(n),'v번호 또는 원본을 지정하세요.')
    let bytes=null,ext=doc.ext
    const onDisk=n==='original'?originalOf(doc):versions(doc).find(v=>v.n===n)?.path
    if(onDisk){bytes=read(onDisk);ext=extname(onDisk).slice(1).toLowerCase()}
    else{
      // the folder is gone: the owner's records still hold the bytes
      const entry=findDocument(root,relative(root,doc.top))
      check(entry,'이 문서의 기록이 없습니다.')
      const got=n==='original'?{bytes:null}:versionBytes(root,entry,n)
      check(got?.bytes,'그 버전을 찾지 못했습니다.')
      bytes=got.bytes;ext=got.ext
    }
    const saved=await saveVersion(root,doc.top,ext,bytes,{action:'restore',request:n==='original'?'원본으로 되돌리기':`v${n}으로 되돌리기`})
    console.log(`v${saved.version} 저장 · ${saved.name} (${n==='original'?'원본':'v'+n} 내용)`)
    if(!noOpen)console.log((await openWindow(root,saved.path)).message)
    return
  }
  if(action==='ai'){
    check(file,help)
    const readOnly=args.includes('--read')
    const words=args.filter(a=>!['--read','--no-open'].includes(a))
    const instruction=(words.length?words.join(' '):process.stdin.isTTY?'':readFileSync(0,'utf8')).trim()
    check(instruction&&instruction.length<=4000,'요청은 표준 입력으로 1~4,000자를 전달하세요.')
    const source=locate(root,file)
    return terminal({root,source,instruction,readOnly})
  }
  check(file&&['open','edit','read','replace','patch','pdf'].includes(action),help)
  if(['open','edit'].includes(action))return console.log((await openWindow(root,file,action==='edit')).message)
  const doc=await openDocument(root,file)
  try{
    if(action==='pdf'){
      check(!args.length||(args.length===1&&args[0]==='--no-open'),help)
      const result=await doc.exportPDF(doc.status().version)
      console.log('PDF 저장 및 재검증 완료 · '+result.count+'쪽 · '+result.path)
      if(!args.length)console.log((await openWindow(root,result.path)).message)
      return
    }
    if(action==='read'){
      const query=(args[0]||'').toLowerCase(),start=Number(args[1]||1)
      check(Number.isInteger(start)&&start>0,'시작 번호는 1 이상입니다.')
      const rows=doc.blocks.filter(b=>b.text.toLowerCase().includes(query)||b.id.toLowerCase()===query)
      const items=[]
      let remaining=16000
      for(const b of rows.slice(start-1,start+99)){
        if(remaining<b.text.length&&items.length)break
        items.push({...b,text:b.text.slice(0,remaining),truncated:b.text.length>remaining})
        remaining-=b.text.length
        if(remaining<=0)break
      }
      console.log(JSON.stringify({...doc.status(),total:rows.length,start,items}))
      return
    }
    const edits=action==='patch'?JSON.parse(readFileSync(0,'utf8')):doc.replacement(...args)
    const result=await doc.save(edits,doc.status().version)
    if(result.review)console.log('배치 확인 · '+result.review)
    console.log('새 버전 저장 및 재검증 완료 · '+result.path)
    console.log((await openWindow(root,result.path)).message)
  }finally{doc.close()}
}
main(process.argv.slice(2)).catch(e=>{
  console.error(e.code==='ERR_MODULE_NOT_FOUND'?'공용 라이브러리가 필요합니다. 세션 밖에서 qwen doc setup을 사용하세요.':
    e.message||'문서 처리 실패 · 파일 형식을 확인하세요.')
  process.exitCode=1
})
