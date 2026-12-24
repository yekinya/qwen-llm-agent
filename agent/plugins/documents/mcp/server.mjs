// Reuse the hub SDK, stdio lifecycle and schemas. spoke() itself resolves a
// native application bundle (even on Linux) and documents has no such bundle.
import {createRequire} from 'node:module'
import {common,cursor,date,davSettings,id,integer,limit,obj,sdk,serve,str,bool,text} from '../../../hub/spoke-server.mjs'
import {Engine} from './engine.mjs'

export {Engine}
const {Server}=await sdk('server/index.js')
const types=await sdk('types.js')
const Ajv=createRequire(new URL('../../../hub/package.json',import.meta.url))('ajv')
const ajv=new Ajv()
const settings=davSettings(5)
const workspace=str(4096),position=integer(1,Number.MAX_SAFE_INTEGER)
const filters={workspace,since:date,until:date,format:str(16),cursor,limit,query:str(512)}
const registration=obj({workspace,channel:{type:'string',pattern:'^[a-f0-9]{32}$'}},['workspace','channel'])
const session_id=str(64),revision=integer(0,Number.MAX_SAFE_INTEGER),operation={session_id,
  name:{...str(128),description:'document_session_tools가 돌려준 도구 이름(예: read_document, findReplace). 문서 이름이 아니다.'},
  input:{type:'object',description:'그 도구의 입력. document_session_tools의 inputSchema를 따른다.'}}
const create=obj({template:str(128),blank:{enum:['hwp','hwpx','docx','pptx']},format:{enum:['hwp','hwpx']},
  dir:workspace,name:str(128),values:{type:'object'}})
const specs=[
  ...common(settings,['documents','document']).map(spec=>spec[0]==='sync_run'
    ? ['sync_run','문서 기록 동기화. scope는 등록된 작업 폴더 또는 하네스의 세션 등록 정보',
      obj({scope:{anyOf:[workspace,registration]}}),'none']:spec),
  ['documents_list','최근 수정 순 문서 목록. workspace는 폴더 이름 또는 절대 경로, since와 until은 수정 시각, format은 확장자',
    obj({...filters,include_history:bool})],
  ['documents_search','제목과 최신 버전의 추출 본문에서 검색',obj(filters,['query'])],
  ['document_read','저장된 본문 읽기. 쪽과 문단 범위는 1부터 양 끝 포함. 문단은 추출 순서',
    obj({id,version:integer(0,Number.MAX_SAFE_INTEGER),page_from:position,page_to:position,
      paragraph_from:position,paragraph_to:position,max_chars:integer(1,100000)},['id'])],
  ['document_versions','문서의 저장 버전과 시각, 작업 종류',obj({id},['id'])],
  ['document_open','문서 ID 또는 작업 폴더·메일 미리보기의 절대 경로로 보기 창만 열기',
    {...obj({id,path:str(4096)}),minProperties:1,maxProperties:1},'none'],
  ['document_session_open','등록 문서 id, 절대 path 또는 workspace와 create로 작업 사본 열기. 패널은 현재 id만 지정. guide와 revision 확인',
    obj({id,path:workspace,workspace,create,version:revision,mode:{enum:['read','edit','focus']},session_hint:id}),'none'],
  ['document_session_tools','형식별 도구와 스키마 조회. name 또는 offset(12개씩), 긴 지침은 section 지정',
    obj({session_id,name:str(128),offset:revision,section:position},['session_id'])],
  ['document_session_read','허용된 읽기 도구 실행',obj(operation,['session_id','name','input'])],
  ['document_session_view','창 화면과 표시 이미지 확인. 이동·찾기·배율은 name과 input으로 지정',
    obj(operation,['session_id']),'none'],
  ['document_session_apply','작업 사본에 편집 적용. 반환된 revision으로 다시 확인',
    obj({...operation,revision},['session_id','revision','name','input']),'session'],
  ['document_session_save','작업 사본을 새 버전으로 저장. 원본은 그대로 유지',
    obj({session_id,revision},['session_id','revision']),'session'],
  ['document_session_close','자동 저장 없이 작업 사본 닫기',obj({session_id},['session_id']),'none'],
  ['assistant_reply','문서 패널에 답변 전달',obj({request_id:id,delta:text(),status:text(256),done:bool,
    error:text(),actions:{type:'array'}},['request_id']),'none']
]
export const uri='spoke://documents/changes'
const sensitive={'qwen/sensitive':true}
export const tools=specs.map(([name,description,inputSchema=obj(),approval])=>({
  name,description,inputSchema,
  annotations:{readOnlyHint:!approval,destructiveHint:false,idempotentHint:!approval||name==='settings_set',
    openWorldHint:!!approval},
  _meta:{'qwen/approval':approval??'none',...sensitive}
}))
const validators=new Map(tools.map(t=>[t.name,ajv.compile(t.inputSchema)]))

export function createServer(engine=new Engine()){
  const server=new Server({name:'documents',version:'1.0.0'},{capabilities:{tools:{},resources:{subscribe:true}}})
  server.setRequestHandler(types.ListToolsRequestSchema,()=>({tools}))
  server.setRequestHandler(types.CallToolRequestSchema,async({params:{name,arguments:args={}}})=>{
    try{
      if(!validators.get(name)?.(args))throw Error('도구 이름과 입력값을 확인하세요.')
      const result=await engine.call(name,args)
      if(result.isError)return {isError:true,content:[{type:'text',text:JSON.stringify(result)}],_meta:sensitive}
      if(name==='document_session_view'){
        const {images,...detail}=result
        return {content:[{type:'text',text:JSON.stringify(detail)},...images],_meta:sensitive}
      }
      if(name==='spoke_info')result.settings_schema=settings
      return {structuredContent:result,content:[{type:'text',text:JSON.stringify(result)}],_meta:sensitive}
    }catch(e){
      const text=/^[가-힣]/.test(e.message)?e.message.slice(0,160):'문서 형식과 작업 폴더 권한을 확인하세요.'
      return {isError:true,content:[{type:'text',text}],_meta:sensitive}
    }
  })
  const resource={uri,mimeType:'application/json',_meta:sensitive}
  server.setRequestHandler(types.ListResourcesRequestSchema,()=>({resources:[{...resource,name:'문서 변경'}]}))
  function handle(schema,run){
    server.setRequestHandler(schema,({params})=>{
      if(params.uri!==uri)throw Error('알 수 없는 리소스입니다.')
      return run()
    })
  }
  handle(types.ReadResourceRequestSchema,()=>({_meta:sensitive,
    contents:[{...resource,text:JSON.stringify(engine.changes({}))}]}))
  handle(types.SubscribeRequestSchema,async()=>{
    await engine.connect().catch(()=>{engine.errors.add('panel')})
    engine.updated=()=>void server.sendResourceUpdated({uri}).catch(()=>{})
    return {}
  })
  handle(types.UnsubscribeRequestSchema,()=>{engine.updated=null;return {}})
  server.onclose=()=>engine.close()
  return server
}
await serve(import.meta.url,createServer)
