import {randomUUID} from 'node:crypto'
import {locate,requireThat as check,digest} from '../src/workspace.mjs'
import {fileSession} from './session.mjs'
import {libraryFile,openTarget} from './files.mjs'

const missing='문서 세션이 없거나 만료되었습니다.'
export class Sessions {
  active=new Map()
  constructor(engine){this.engine=engine}
  discard(id){
    const session=this.active.get(id)
    this.active.delete(id)
    session?.work.close?.()
  }
  close(){for(const id of this.active.keys())this.discard(id)}
  async open({id,path,version,mode,session_hint,create,workspace}){
    const session_id=randomUUID()
    for(const [key,entry] of this.active)if(!entry.busy&&Date.now()-entry.used>1800000)this.discard(key)
    check(this.active.size<64,'열린 세션을 먼저 닫아 주세요.')
    let session
    if(session_hint){
      const route=this.engine.panels?.find(session_hint)
      check(route&&!route.dispose&&route.context.document_id===id&&!path&&!create&&version==null,missing)
      route.dispose=()=>this.discard(session_id)
      session=route
    }else{
      const roots=this.engine.roots()
      let root,bytes,ext
      if(create){
        check(roots.includes(workspace)&&!id&&!path&&version==null&&mode!=='read','등록된 작업 폴더를 지정하세요.')
        root=workspace
      }else{
        check(!!id!==!!path,'문서 ID 또는 파일 경로 하나를 지정하세요.')
        if(id){
          const entry=this.engine.entries().find(e=>e.fields.id===id)
          check(entry,'등록 문서를 찾지 못했습니다.')
          root=entry.root
          path=locate(root,entry.doc.path).path
          const v=version==null?entry.doc.versions.at(-1):entry.doc.versions.find(x=>x.n===version)
          check(v&&/^files\/[a-f0-9]{64}\.[a-z0-9]+$/.test(v.file),'저장 버전을 확인하세요.')
          bytes=libraryFile(root,v.file)
          ext=v.ext
          check(v.file==='files/'+digest(bytes)+'.'+ext,'보관된 문서가 달라졌습니다.')
        }else{
          const target=openTarget(roots,this.engine.preview,path)
          root=target.root
          check(roots.includes(root)&&version==null,'등록된 프로젝트 파일을 지정하세요.')
          ext=target.fields.format
        }
      }
      session=await fileSession({root,path,bytes,ext,create,mode,
        authorize:()=>check(this.engine.roots().includes(root),'작업 폴더 권한을 확인하세요.')})
    }
    this.active.set(session_id,{work:session,used:Date.now()})
    try{return {...await session.call('open'),session_id}}
    catch(e){this.discard(session_id);throw e}
  }
  async call(method,args){
    if(method==='open')return this.open(args)
    const session=this.active.get(args.session_id)
    check(session&&!session.busy,missing)
    session.busy=true
    try{
      const result=await session.work.call(method,args)
      if(method==='close')this.discard(args.session_id)
      return result
    }finally{
      session.busy=false
      session.used=Date.now()
    }
  }
}
