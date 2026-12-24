import {readFileSync} from 'node:fs'
import {extname,isAbsolute} from 'node:path'
import {extensions,enabled} from './workspace.mjs'
import {launchWindow} from './open.mjs'

// No host-side edit endpoint. Only the owner in the dedicated window can
// initiate a write here. CLI patch commands retain their caller's sandbox.
async function run(){
  const {file,editor,optional,render,version}=JSON.parse(readFileSync(0,'utf8'))
  const root=process.cwd()
  if(typeof file!=='string'||isAbsolute(file)||typeof editor!=='boolean')throw Error()
  if(render==='pdf'){
    if(!/\.hwpx?$/i.test(file))throw Error('HWP 또는 HWPX 문서를 선택하세요.')
    const {openDocument}=await import('./session.mjs')
    const doc=await openDocument(root,file)
    try{return {ok:true,bytes:(await doc.renderPDF(version)).toString('base64')}}
    finally{doc.close()}
  }
  if(optional&&(!enabled(root)||!extensions.includes(extname(file).slice(1).toLowerCase())))return null
  return launchWindow(root,file,editor)
}
try{console.log(JSON.stringify(await run()))}
catch(e){
  const message=/^[가-힣]/.test(e.message)?e.message:'작업 폴더 안의 문서 경로와 권한을 확인하세요.'
  console.log(JSON.stringify({ok:false,message}))
}
