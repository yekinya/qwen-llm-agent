import {execFileSync} from 'node:child_process'
import {copyFileSync,existsSync,mkdirSync,mkdtempSync,readFileSync,renameSync,rmSync,writeFileSync} from 'node:fs'
import {join,relative,sep} from 'node:path'
import {fileURLToPath} from 'node:url'

const plugin=fileURLToPath(new URL('../',import.meta.url))
const repo=join(plugin,'.local','ieum-cli')
const office=join(plugin,'.local','office')

function checkCommit(){
  const {source}=JSON.parse(readFileSync(join(plugin,'vendor','ieumoffice','manifest.json'),'utf8'))
  let head
  try{head=execFileSync('git',['-C',repo,'rev-parse','HEAD'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim()}
  catch{throw Error('.local/ieum-cli의 이음오피스 커밋을 확인할 수 없습니다.')}
  if(head!==source.commit)throw Error(`이음오피스 커밋이 매니페스트와 다릅니다. 필요 ${source.commit}, 현재 ${head}`)
  return head
}

async function bundleSlidesMain(out,target){
  const {build}=await import('../.local/ieum-cli/node_modules/esbuild/lib/main.js')
  const shim=join(plugin,'office/shim/main.mjs')
  const main=join(repo,'apps/slides/src/main')
  // Resolve paths from the installed bundle, not the temporary build folder.
  const fromBundle=path=>relative(target,path).split(sep).join('/')
  await build({
    absWorkingDir:repo,platform:'node',format:'esm',target:'node22',bundle:true,
    outfile:join(out,'index.mjs'),loader:{'.md':'text'},
    banner:{js:`import {createRequire as nodeRequire} from 'node:module'
      const require=nodeRequire(import.meta.url), __dirname=import.meta.dirname`},
    stdin:{resolveDir:main,contents:`
      export {registerSlidesIpc,trackSlidesWebContents} from './slides-main'
      export {queueSlidesSeedFor} from './seed-queue'
      export {sessions,buildAllRenderSlides} from './session-state'
      export {savePptx,commitSaved} from '@genoffice/pptx-engine'
      export {setUiLang} from '@genoffice/i18n'
      export {defaultAiSettings} from '@genoffice/ai-provider'
      export {DEFAULT_AI_PANEL_PREFS} from '../../../../packages/ui/src/ai-panel-prefs'
    `},
    plugins:[{name:'office-slides-node',setup(builder){
      // External so attachIpc and the bundled code share a single IPC registry.
      builder.onResolve({filter:/^electron$/},()=>({path:fromBundle(shim),external:true,sideEffects:false}))
      builder.onLoad({filter:/\.(ttf|wasm)$/},({path,suffix})=>{
        if(suffix==='?asset')return {contents:`import {resolve} from 'node:path'
          export default resolve(import.meta.dirname,${JSON.stringify(fromBundle(path))})`}
      })
      // electron-vite's ?modulePath chunk is absent. Select the in-process fallback.
      builder.onLoad({filter:/print-layout-worker\.ts$/},({suffix})=>{
        if(suffix==='?modulePath')return {contents:'export default null'}
      })
      builder.onLoad({filter:/slides-main\.ts$/},({path})=>{
        const code=readFileSync(path,'utf8')
        // Only explicit saves may persist a deck. This module-level timer would
        // also keep the host process alive after the last page closed.
        const timer=`setInterval(() => {
  if (!recoveryPass) void runSlidesRecoveryPass()
}, 30_000)`
        if(!code.includes(timer))throw Error('슬라이드 자동 복구 타이머를 찾지 못했습니다.')
        return {loader:'ts',contents:code.replace(timer,'export {trackSlidesWebContents}')}
      })
    }}],
  })
}

async function buildApp(app,commit,output=office){
  const target=join(output,app)
  const temp=mkdtempSync(join(output,'.'+app+'-'))
  const out=join(temp,'out'),previous=join(temp,'previous')
  try{
    if(app==='slides-main')await bundleSlidesMain(out,target)
    else{
      const {buildRenderer}=await import('../office/vite.config.mjs')
      await buildRenderer(repo,app,out,join(temp,'cache'))
    }
    for(const file of ['LICENSE','NOTICE'])copyFileSync(join(repo,file),join(out,file))
    writeFileSync(join(out,'build.json'),JSON.stringify({commit,app,built:new Date().toISOString()},null,1)+'\n')
    if(existsSync(target))renameSync(target,previous)
    try{renameSync(out,target)}
    catch(e){if(existsSync(previous))renameSync(previous,target);throw e}
    console.log('빌드 완료 · '+relative(plugin,target))
  }finally{rmSync(temp,{recursive:true,force:true})}
}

export async function buildSlidesMain(output=office){
  const commit=checkCommit()
  mkdirSync(output,{recursive:true})
  await buildApp('slides-main',commit,output)
}

if(process.argv[1]===fileURLToPath(import.meta.url))try{
  const [only,...extra]=process.argv.slice(2)
  const apps=['docs','slides','slides-main']
  if(extra.length||only!==undefined&&!apps.includes(only))throw Error('사용법: node scripts/build-office.mjs [docs|slides|slides-main]')
  const commit=checkCommit()
  mkdirSync(office,{recursive:true})
  for(const app of only==='slides'?['slides','slides-main']:only?[only]:apps)await buildApp(app,commit)
}catch(e){
  console.error('오피스 편집기를 빌드하지 못했습니다. '+e.message)
  process.exitCode=1
}
