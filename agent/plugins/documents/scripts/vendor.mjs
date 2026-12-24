// Re-vendors IeumOffice sources into vendor/ieumoffice. Maintainers only: the
// normal setup builds from vendor/ieumoffice and never runs this.
//
// It needs a full checkout of the pinned commit with its npm workspaces
// installed (.local/ieum-cli, made by `node scripts/vendor.mjs --fetch`). It
// bundles engine/entry.ts there with esbuild and copies exactly the
// first-party files the bundle reaches, the files the Hangul editor build
// needs, the license files, and a manifest of npm packages and binary assets.
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {cpSync,existsSync,mkdirSync,readFileSync,readdirSync,rmSync,statSync,writeFileSync} from 'node:fs'
import {dirname,join,relative,resolve} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'

const plugin=dirname(dirname(fileURLToPath(import.meta.url)))
export const PIN={repo:'https://github.com/pblsketch/ieumoffice.git',commit:'2b4a2cfa9f75928261d012e9cb4265028d6f8355'}
const SRC=join(plugin,'.local','ieum-cli')
const OUT=join(plugin,'vendor','ieumoffice')
const git=(args,cwd)=>execFileSync('git',args,{cwd,stdio:['ignore','pipe','inherit']}).toString().trim()
const sha=data=>createHash('sha256').update(data).digest('hex')

// Files the Hangul editor build (scripts/editor.mjs) reads, besides the bundle's.
const EDITOR=['apps/hwp/package.json','apps/hwp/scripts','apps/hwp/studio-plugin','packages/ui/package.json',
  'packages/ui/tsconfig.json','packages/ui/src/wheel-zoom.ts','vendor/rhwp-core/package.json','vendor/rhwp-core/LICENSE',
  'vendor/rhwp-core/README.md','vendor/rhwp-core/THIRD_PARTY_LICENSES.md','vendor/rhwp-core/patches',
  'vendor/rhwp-core/rhwp.js','vendor/rhwp-core/rhwp.d.ts','vendor/rhwp-core/rhwp_bg.wasm.d.ts']
const ALWAYS=['LICENSE','NOTICE','tsconfig.base.json']
// Read by path at run time (packages/cli/src/resources.ts), so not in the bundle's inputs.
export const RUNTIME=['vendor/rhwp-core/rhwp_bg.wasm','packages/hwp5-wasm/pkg/hwp5_wasm_bg.wasm']
// Binary files are not copied into the repository: the build takes them from the
// pinned commit and checks these hashes.
const BINARY=/\.(wasm|png|jpe?g|gif|ico|ttf|otf|woff2?|pdf|hwp|hwpx|docx|xlsx|pptx|zip)$/i

function fetchSource(){
  if(existsSync(join(SRC,'.git'))&&git(['rev-parse','HEAD'],SRC)===PIN.commit)return
  rmSync(SRC,{recursive:true,force:true})
  mkdirSync(SRC,{recursive:true})
  git(['init','--quiet'],SRC)
  git(['remote','add','origin',PIN.repo],SRC)
  git(['fetch','--quiet','--depth','1','--filter=blob:none','origin',PIN.commit],SRC)
  git(['sparse-checkout','set','--no-cone','/*','!/apps/mobile/','!/docs/'],SRC)
  git(['checkout','--quiet','FETCH_HEAD'],SRC)
  execFileSync('npm',['ci','--ignore-scripts','--no-audit','--no-fund'],{cwd:SRC,stdio:'inherit',
    env:{...process.env,ELECTRON_SKIP_BINARY_DOWNLOAD:'1',PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD:'1'}})
}

async function closure(){
  const {build}=await import(pathToFileURL(join(SRC,'node_modules','esbuild','lib','main.js')).href)
  const entry=join(SRC,'.qwen-entry.ts')
  writeFileSync(entry,readFileSync(join(plugin,'engine','entry.ts'),'utf8').replaceAll('../vendor/ieumoffice/','./'))
  try{
    const result=await build({...(await import(pathToFileURL(join(plugin,'scripts','engine-config.mjs')).href)).bundleOptions(),
      entryPoints:[entry],write:false,outfile:join(SRC,'.qwen-out.mjs'),metafile:true,absWorkingDir:SRC})
    return result.metafile.inputs
  }finally{rmSync(entry,{force:true})}
}

function walk(path){
  if(!existsSync(path))throw Error('vendor: missing '+path)
  if(statSync(path).isFile())return [path]
  return readdirSync(path).flatMap(name=>walk(join(path,name)))
}

const lock=()=>JSON.parse(readFileSync(join(SRC,'package-lock.json'),'utf8')).packages

async function main(){
  if(process.argv.includes('--fetch'))fetchSource()
  if(!existsSync(join(SRC,'.git'))||git(['rev-parse','HEAD'],SRC)!==PIN.commit)
    throw Error('IeumOffice '+PIN.commit.slice(0,10)+' checkout with npm workspaces is needed: node scripts/vendor.mjs --fetch')
  const inputs=await closure()
  const files=new Set(),npm={}
  const packages=lock()
  for(const raw of Object.keys(inputs)){
    const path=raw.replace(/^raw-text:/,'')
    const rel=relative(SRC,resolve(SRC,path))
    const module=rel.match(/^(.*?node_modules\/((?:@[^/]+\/)?[^/]+))/)
    if(module){
      const entry=packages[module[1]]
      if(!entry)throw Error('vendor: no lock entry for '+module[1])
      if(entry.link||entry.resolved?.startsWith('file:'))throw Error('vendor: linked package '+module[2])
      if(npm[module[2]]&&npm[module[2]]!==entry.version)throw Error('vendor: two versions of '+module[2])
      npm[module[2]]=entry.version
      continue
    }
    if(rel==='.qwen-entry.ts')continue
    if(rel.startsWith('..'))throw Error('vendor: input outside the checkout: '+raw)
    files.add(rel)
  }
  // Each workspace package the bundle reaches keeps its package.json (exports) and tsconfig.
  for(const rel of [...files]){
    const top=rel.match(/^((?:apps|packages)\/[^/]+)\//)?.[1]
    if(!top)continue
    for(const name of ['package.json','tsconfig.json'])if(existsSync(join(SRC,top,name)))files.add(join(top,name))
  }
  for(const item of [...ALWAYS,...EDITOR])for(const path of walk(join(SRC,item)))files.add(relative(SRC,path))
  // jsdom is loaded at run time by the Word engine, never bundled
  npm.jsdom=packages['node_modules/jsdom'].version
  const binaries={}
  rmSync(OUT,{recursive:true,force:true})
  for(const rel of [...files].sort()){
    if(BINARY.test(rel)){binaries[rel]=sha(readFileSync(join(SRC,rel)));continue}
    mkdirSync(dirname(join(OUT,rel)),{recursive:true})
    cpSync(join(SRC,rel),join(OUT,rel))
  }
  for(const rel of RUNTIME)binaries[rel]=sha(readFileSync(join(SRC,rel)))
  const copied=[...files].filter(rel=>!BINARY.test(rel)).sort()
  writeFileSync(join(OUT,'manifest.json'),JSON.stringify({
    source:PIN,license:'Apache-2.0 (IeumOffice, GenOffice); vendor/rhwp-core MIT (rhwp)',
    entry:'engine/entry.ts',files:Object.fromEntries(copied.map(rel=>[rel,sha(readFileSync(join(SRC,rel)))])),
    npm:Object.fromEntries(Object.entries(npm).sort()),binaries},null,1)+'\n')
  console.log('vendor/ieumoffice · '+copied.length+'개 소스 · npm '+Object.keys(npm).length+'개 · 바이너리 '+Object.keys(binaries).length+'개')
}
main().catch(e=>{console.error(e.message||e);process.exitCode=1})
