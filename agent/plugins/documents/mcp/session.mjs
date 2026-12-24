// One operation per MCP call. The same dispatcher runs beside a live editor
// and beside a headless engine. Only the host owns the file and save callback.
import {createRequire} from 'node:module'
import {canRead,composeSkills,readOnlySkill,toolName} from '../gate/gate.mjs'
import {openSession} from '../gate/headless.mjs'
import {contentSkill} from '../gate/formats/content.mjs'
import {readsDocument} from '../gate/formats/live.mjs'
import {commonSkill} from '../gate/common-skill.mjs'
import {FORM_GUIDE} from '../gate/formats/hwp.mjs'
import {requireThat as check} from '../src/workspace.mjs'

const Ajv=createRequire(new URL('../../../hub/package.json',import.meta.url))('ajv')
const templates=new Set(['list_templates','read_template'])
const views=new Set(['view_scroll','view_find','view_zoom'])
const unavailable=new Set(['search_references','parse_reference_lines','read_url','web_search','generate_image'])
const chunk=5000

export async function workingSession({skill,kind=skill.id,view,screen,images=[],readOnly=false,save,
  close,verify,creating=false,signal,emit=()=>{},preview=false}){
  const reader=name=>skill.id==='live'?readsDocument(name,kind):canRead(kind,name)
  const combined=await composeSkills(readOnly?readOnlySkill(skill,reader):skill,view)
  const route=name=>templates.has(name)||reader(name)?'read':views.has(name)?'view':'apply'
  const tools=combined.tools.filter(t=>!unavailable.has(t.name)).map(t=>{
    const method=route(t.name)
    return {...t,method,approval:method==='apply'?'session':'none'}
  })
  const names=tools.map(t=>t.name)
  const ajv=new Ajv({strict:false,addUsedSchema:false,validateFormats:false})
  let revision=0,savedAt=creating?-1:0,busy=false,closed=false,saved
  const changes=[],tasks=[]
  const picture=async()=>screen?.(names)
  const first=await picture()
  const full=combined.systemPrompt
  const sections=[]
  if(full.length>8000)for(let i=0;i<full.length;i+=chunk)
    sections.push({section:sections.length+1,start:full.slice(i,i+90)})
  const guide=[full.length<=8000?full:[
    '도구 이름과 입력은 document_session_tools로 조회한다. 긴 지침은 section 번호로 나누어 읽는다.',
    kind==='hwp'?'read_document, list_tables, read_table로 문단과 표를 확인한다.'+FORM_GUIDE:skill.systemPrompt.slice(0,2000),
    view?.systemPrompt??'',commonSkill().systemPrompt
  ].join('\n'),readOnly?'질문만 모드다. 읽기와 보기만 허용된다.':
    preview?'미리보기다. apply로 제안만 만들고 저장은 오너가 화면에서 반영한다.':
    creating?'새 문서가 준비됐다. 내용을 확인한 뒤 변경이 없어도 save를 한 번 호출한다.':
    '변경 후 다시 읽어 확인하고 최신 revision으로 save를 호출한다. 저장 결과 없이 완료로 보고하지 않는다.',
    '오늘은 '+new Date().toLocaleDateString('ko-KR')+'이다.'].join('\n')
  const info=()=>({kind,revision,guide,sections,tools:names,preview,read_only:readOnly,
    context:[combined.buildContext?.(),skill.documentState?.(),first?.context].filter(Boolean).join('\n'),
    has_view:!!(screen||images.length)})
  function task(title,reason){
    tasks.push({title:String(title).slice(0,100),status:reason?'failed':'done',...(reason?{reason:String(reason).slice(0,160)}:{})})
    emit({type:'tasks',tasks:[...tasks]})
  }
  function end(){
    if(closed)return
    closed=true
    close?.()
  }
  async function call(method,args={}){
    check(!closed&&!busy,'진행 중인 작업 또는 종료된 세션입니다.')
    busy=true
    try{
      signal?.throwIfAborted()
      const {name,input={}}=args
      if(method==='open')return info()
      if(method==='close'){end();return {closed:true}}
      if(method==='tools'){
        if(args.section){
          check(sections[args.section-1],'지침 절 번호를 확인하세요.')
          return {revision,guide:full.slice((args.section-1)*chunk,args.section*chunk)}
        }
        const list=tools.filter(t=>!name||t.name===name)
        const offset=args.offset??0
        return {revision,tools:list.slice(offset,offset+12),total:list.length,next_offset:list.length>offset+12?offset+12:null}
      }
      if(method==='apply'||method==='save'){
        check(!readOnly,'질문만 모드입니다.')
        check(args.revision===revision,'리비전이 다릅니다. 현재 문서를 다시 읽으세요.')
        await verify?.()
        signal?.throwIfAborted()
      }
      if(method==='save'){
        check(!preview&&save&&savedAt!==revision,'저장할 새 변경이 없습니다.')
        saved=await save(tasks)
        savedAt=++revision
        return {revision,version:saved.version,name:saved.name,notes:saved.notes,lost:saved.lost,
          summary:saved.version?'v'+saved.version+' 저장':'새 문서 저장'}
      }
      let result
      if(method!=='view'||name){
        const spec=tools.find(t=>t.name===name&&t.method===method)
        // Say where the tool lives, so the model retries correctly instead
        // of working around a refusal.
        const other=spec?null:tools.find(t=>t.name===name)
        check(spec,other?name+'은 document_session_'+other.method+'로 호출하세요.':
          '이 형식과 모드에서 허용하지 않는 도구입니다. document_session_tools로 이름을 확인하세요.')
        const call={name,input}
        call.input=combined.prepareToolInput?.(call)??input
        check(ajv.validate(spec.inputSchema,call.input),'도구 입력 스키마를 확인하세요.')
        result=await combined.executeTool(call,signal)
        const summary=result.summary||toolName(name)
        if(method==='apply'){
          if(result.mutated){
            revision++
            changes.push({tool:name,summary})
          }
          task(summary,result.isError?result.output:!result.mutated?'바뀐 내용이 없습니다.':null)
        }
        emit({type:'tool-done',changed:!!result.mutated,error:!!result.isError,label:summary})
      }
      if(method==='view'){
        const current=await picture()
        const pictures=[current?.screenshot,...images].filter(Boolean)
        check(pictures.length,'이 세션에는 창 또는 첨부 이미지가 없습니다.')
        return {revision,...result,context:current?.context,images:pictures.map(i=>({type:'image',data:i.base64,mimeType:i.mime}))}
      }
      return {...result,revision,state:skill.documentState?.()}
    }catch(e){
      if(method==='apply'||method==='save')task(method==='save'?'저장':toolName(args.name),e.message)
      throw e
    }finally{busy=false}
  }
  return {call,close:end,first,changes,tasks,get saved(){return saved},
    get unsaved(){return !preview&&savedAt!==revision}}
}

export async function engineSession({bytes,ext,focus,...options}){
  if(focus){
    const {toMarkdown,applyMarkdown}=await import('../src/focus.mjs')
    const text={value:await toMarkdown(bytes,ext)}
    return workingSession({...options,skill:contentSkill(text),async save(tasks){
      const out=await applyMarkdown(bytes,ext,text.value)
      check(out.bytes&&!out.tasks.some(t=>t.status==='failed'),'반영할 내용과 블록 위치를 확인하세요.')
      return options.persist(out,tasks)
    }})
  }
  const session=await openSession(bytes,ext)
  try{
    return await workingSession({...options,skill:session.skill,close:()=>session.close(),
      save:async tasks=>options.persist(await session.save(),tasks)})
  }catch(e){session.close();throw e}
}

// File-backed sessions are shared by the owner's terminal and the registered
// workspace adapter. An open, including create, never writes a document.
export async function fileSession({root,path,bytes,ext,create,mode,signal,request,authorize}){
  const {enabled,read}=await import('../src/workspace.mjs')
  const {saveCopy,sourceRevision}=await import('../src/versions.mjs')
  const {prepareDocument,createFromBytes}=await import('../src/create.mjs')
  const prepared=create?await prepareDocument({...create,root}):null
  let expected=path&&sourceRevision(root,path)
  const verify=()=>{
    authorize?.()
    check(enabled(root),'이 프로젝트에서 문서 플러그인이 꺼져 있습니다.')
    if(path)check(expected===sourceRevision(root,path),'원본 또는 버전이 변경되었습니다.')
  }
  verify()
  return engineSession({ext:prepared?.ext??ext,bytes:prepared?.bytes??bytes??read(path),
    readOnly:mode==='read',focus:mode==='focus',creating:!!create,signal,verify,
    async persist(out,tasks){
      verify()
      signal?.throwIfAborted()
      const saved=path?await saveCopy(root,path,out.ext,out.bytes,{tasks,expected,request,signal,authorize}):
        await createFromBytes({root,dir:create.dir,name:prepared.stem,...out,request:request??'새 문서'})
      path??=saved.path
      expected=sourceRevision(root,path)
      return {...saved,version:saved.version??0,lost:out.lost}
    }})
}
