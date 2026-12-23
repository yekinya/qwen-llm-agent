import {loadEngine,engineEnv} from './gate.mjs'
import {hwpSkill,surfaceBridge} from './formats/hwp.mjs'
import {openWord,blankWord,saveWord,wordSkill} from './formats/docx.mjs'
import {openSlides,blankSlides,saveSlides,slidesSkill} from './formats/pptx.mjs'

export const AI_FORMATS={hwp:'hwp',hwpx:'hwp',docx:'word',odt:'word',doc:'word',pptx:'slides',ppt:'slides'}

/** An engine session with its skill: {skill, save()→{bytes,ext}, close()} */
export async function openSession(bytes,ext){
  const kind=AI_FORMATS[ext]
  if(!kind)throw Error(ext+' 문서는 아직 AI 편집을 지원하지 않습니다. 지원: '+Object.keys(AI_FORMATS).join(', '))
  const E=await loadEngine()
  if(kind==='hwp'){
    const s=bytes?await E.openHwpForEdit(bytes,engineEnv()):await E.blankHwpForEdit(engineEnv())
    // the window's skill (labels, form guide) over the session's own plugin surface
    return {kind,skill:await hwpSkill({bridge:surfaceBridge(s.surface)}),
      async save(){const out=await E.saveHwpSession(s,ext==='hwpx'?'hwpx':'hwp');return {bytes:Buffer.from(out.bytes),ext:ext==='hwpx'?'hwpx':'hwp',lost:[out.tailsLost&&'꼬리말',out.memosLost&&'메모'].filter(Boolean)}},
      close(){E.closeHwpSession(s)}}
  }
  if(kind==='word'){
    const s=bytes?await openWord(bytes,ext):await blankWord()
    return {kind,skill:await wordSkill(s),async save(){return {bytes:await saveWord(s),ext:s.saveAs,lost:[]}},close(){E.closeDocument(s.doc)}}
  }
  const s=bytes?await openSlides(bytes,ext):await blankSlides()
  return {kind,skill:await slidesSkill(s),async save(){return {bytes:await saveSlides(s),ext:s.saveAs,lost:[]}},close(){}}
}


// Only owner terminals arrive here. The session stays in this process and
// exposes the same per-request operations as an editor window.
export async function terminalRequest({root,source,create,instruction,readOnly,transport,signal}){
  const {fileSession}=await import('../mcp/session.mjs')
  const {panelClient}=await import('../mcp/panel.mjs')
  // Like opening a document by its ID: go on from the latest kept version,
  // so a second request does not silently drop the edits of the first.
  const base=source&&!create?await latestVersion(root,source.path):null
  const session=await fileSession({root,...source,...(base?{bytes:base.bytes,ext:base.ext}:{}),
    create,mode:readOnly?'read':'edit',signal,request:instruction})
  const request=panelClient({root,source:source??{path:root+'/new'},transport})
  const result=await request(session,instruction,signal)
  return {...result,saved:session.saved,base:base?.version??null}
}

export async function latestVersion(root,path){
  const {relative}=await import('node:path')
  const {findDocument,versionBytes}=await import('../src/library.mjs')
  const {digest,requireThat:check}=await import('../src/workspace.mjs')
  const doc=findDocument(root,relative(root,path))
  const latest=doc?.versions.at(-1)
  if(!latest?.file)return null
  const kept=versionBytes(root,doc,latest.n)
  check(kept&&latest.file==='files/'+digest(kept.bytes)+'.'+kept.ext,'보관된 문서가 달라졌습니다.')
  return {bytes:kept.bytes,ext:kept.ext,version:latest.n}
}
