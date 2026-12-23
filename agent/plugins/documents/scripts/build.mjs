// Builds what the plugin runs from vendor/ieumoffice, offline after the first run:
//   .local/engine  the document engines and the AI gate parts (engine/entry.ts) with their wasm
//   .local/editor  the Hangul editor (rhwp-studio with IeumOffice's patches and studio plugins)
// Network use: the wasm blobs of the pinned IeumOffice commit (hash-checked), and
// the studio build's own pinned rhwp source and Hanja data (hash-checked there).
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {cpSync,existsSync,lstatSync,mkdirSync,readFileSync,readdirSync,renameSync,rmSync,symlinkSync,writeFileSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'esbuild'
import {bundleOptions,workspaces} from './engine-config.mjs'

const plugin=dirname(dirname(fileURLToPath(import.meta.url)))
const local=join(plugin,'.local')
const vendor=join(plugin,'vendor','ieumoffice')
const manifest=JSON.parse(readFileSync(join(vendor,'manifest.json'),'utf8'))
const modules=join(plugin,'node_modules')
const git=(args,cwd)=>execFileSync('git',args,{cwd,stdio:['ignore','pipe','inherit'],maxBuffer:1<<28})
const sha=data=>createHash('sha256').update(data).digest('hex')
const step=text=>console.log('· '+text)

/** A binary file of the pinned commit, by its path in the repository, checked against the manifest. */
function blob(rel){
  const expected=manifest.binaries[rel]
  if(!expected)throw Error('manifest has no hash for '+rel)
  const cache=join(local,'assets',rel)
  if(existsSync(cache)&&sha(readFileSync(cache))===expected)return cache
  const repo=join(local,'assets','.git-objects')
  if(!existsSync(join(repo,'HEAD'))){
    mkdirSync(repo,{recursive:true})
    git(['init','--quiet','--bare'],repo)
    git(['remote','add','origin',manifest.source.repo],repo)
  }
  step('고정 커밋에서 '+rel.split('/').pop()+' 받는 중')
  git(['fetch','--quiet','--depth','1','--filter=blob:none','origin',manifest.source.commit],repo)
  const data=git(['cat-file','blob',manifest.source.commit+':'+rel],repo)
  if(sha(data)!==expected)throw Error(rel+' 해시가 매니페스트와 다릅니다.')
  mkdirSync(dirname(cache),{recursive:true})
  writeFileSync(cache,data)
  return cache
}

function checkVendor(){
  for(const [rel,hash] of Object.entries(manifest.files)){
    if(sha(readFileSync(join(vendor,rel)))!==hash){
      // a local change to a vendored file is allowed, but it is said out loud
      console.log('  vendor 변경됨 · '+rel)
    }
  }
}

async function engine(){
  step('문서 엔진 번들 (engine/entry.ts)')
  const out=join(local,'engine.tmp')
  rmSync(out,{recursive:true,force:true})
  await build({...bundleOptions([workspaces(vendor)]),entryPoints:[join(plugin,'engine','entry.ts')],
    outfile:join(out,'cli','engine.mjs'),nodePaths:[modules]})
  // the layout IeumOffice's resources.ts looks for beside the bundle (`../wasm`)
  mkdirSync(join(out,'wasm'))
  cpSync(blob('vendor/rhwp-core/rhwp_bg.wasm'),join(out,'wasm','rhwp_bg.wasm'))
  cpSync(blob('packages/hwp5-wasm/pkg/hwp5_wasm_bg.wasm'),join(out,'wasm','hwp5_bg.wasm'))
  cpSync(join(modules,'@embedpdf','pdfium','dist','pdfium.wasm'),join(out,'wasm','pdfium.wasm'))
  writeFileSync(join(out,'build.json'),JSON.stringify({source:manifest.source,built:new Date().toISOString()},null,1))
  rmSync(join(local,'engine'),{recursive:true,force:true})
  renameSync(out,join(local,'engine'))
}

const isLink=path=>{try{return lstatSync(path).isSymbolicLink()}catch{return false}}
function link(target,path){
  if(existsSync(path)||isLink(path))rmSync(path,{recursive:true,force:true})
  mkdirSync(dirname(path),{recursive:true})
  symlinkSync(target,path,'dir')
}

function editor(){
  step('한글 편집기 빌드 (rhwp-studio + IeumOffice 패치·플러그인)')
  // A staging copy keeps vendor/ieumoffice free of build output and links.
  const stage=join(local,'build','ieumoffice')
  for(const rel of ['apps/hwp','packages/ui','vendor/rhwp-core','tsconfig.base.json']){
    const target=join(stage,rel)
    if(rel==='apps/hwp'&&existsSync(target)){
      // keep the studio source cache (node_modules/.cache) between builds
      for(const name of readdirSync(target))if(name!=='node_modules')rmSync(join(target,name),{recursive:true,force:true})
    }else rmSync(target,{recursive:true,force:true})
    cpSync(join(vendor,rel),target,{recursive:true})
  }
  cpSync(blob('vendor/rhwp-core/rhwp_bg.wasm'),join(stage,'vendor','rhwp-core','rhwp_bg.wasm'))
  const app=join(stage,'apps','hwp')
  for(const name of ['vite','canvaskit-wasm','@noble','@rhwp/editor'])link(join(modules,name),join(app,'node_modules',name))
  link(join(stage,'vendor','rhwp-core'),join(app,'node_modules','@rhwp','core'))
  execFileSync(process.execPath,['scripts/build-studio.mjs','--force'],{cwd:app,stdio:['ignore','inherit','inherit']})
  const core=JSON.parse(readFileSync(join(stage,'vendor','rhwp-core','package.json'),'utf8'))
  const cache=join(app,'node_modules','.cache','rhwp-studio',core.rhwp.tag)
  // The studio build leaves its fonts out; the same pinned rhwp commit has them with their licenses.
  const patterns=git(['sparse-checkout','list'],cache).toString().trim().split('\n').filter(line=>line&&line!=='!/rhwp-studio/public/fonts')
  git(['sparse-checkout','set','--no-cone',...patterns,'/assets/fonts/'],cache)
  const out=join(local,'editor.tmp')
  rmSync(out,{recursive:true,force:true})
  cpSync(join(app,'public','studio'),join(out,'studio'),{recursive:true})
  cpSync(join(cache,'assets','fonts'),join(out,'studio','fonts'),{recursive:true,dereference:true})
  mkdirSync(join(out,'sdk'))
  for(const name of ['index.js','transport.js','document-agent-contract.js','package.json'])
    cpSync(join(modules,'@rhwp','editor',name),join(out,'sdk',name))
  writeFileSync(join(out,'build.json'),JSON.stringify({source:manifest.source,
    rhwp:{tag:core.rhwp.tag,commit:core.rhwp.commit,engine:core.version},sdk:'@rhwp/editor@'+JSON.parse(readFileSync(join(modules,'@rhwp','editor','package.json'))).version,
    plugin:'ieum-agent',built:new Date().toISOString()},null,1))
  rmSync(join(local,'editor'),{recursive:true,force:true})
  renameSync(out,join(local,'editor'))
}

const only=process.argv[2]
try{
  checkVendor()
  if(!only||only==='engine')await engine()
  if(!only||only==='editor')editor()
  console.log('빌드 완료 · .local/engine · .local/editor')
}catch(e){
  console.error('빌드하지 못했습니다. 네트워크와 git, npm 설치를 확인하세요.\n'+(e.message||e))
  process.exitCode=1
}
