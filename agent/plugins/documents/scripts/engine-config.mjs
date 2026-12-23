// esbuild options shared by scripts/vendor.mjs (inside the pinned checkout) and
// scripts/build.mjs (from vendor/ieumoffice). They follow IeumOffice's own CLI
// bundle (packages/cli/build.mjs) except for the output format: ESM, run in-process.
import {existsSync,readFileSync} from 'node:fs'
import {join,resolve} from 'node:path'

// Vite `?raw` imports: the op guides are markdown files bundled as text.
const rawText={name:'raw-text',setup(b){
  b.onResolve({filter:/\?raw$/},args=>({path:resolve(args.resolveDir,args.path.replace(/\?raw$/,'')),namespace:'raw-text'}))
  b.onLoad({filter:/.*/,namespace:'raw-text'},args=>({contents:readFileSync(args.path,'utf8'),loader:'text'}))
}}

// `@genoffice/<name>[/sub]` from the vendored workspace packages, by their package.json exports.
export function workspaces(root){
  return {name:'genoffice-workspaces',setup(b){
    b.onResolve({filter:/^@genoffice\//},args=>{
      const [,name,sub='']=args.path.match(/^@genoffice\/([^/]+)(?:\/(.*))?$/)
      const dir=['packages','apps'].map(top=>join(root,top,name)).find(path=>existsSync(join(path,'package.json')))
      if(!dir)return {errors:[{text:'not vendored: '+args.path}]}
      const exports=JSON.parse(readFileSync(join(dir,'package.json'),'utf8')).exports??{}
      const key=sub?'./'+sub:'.'
      let target=exports[key]
      if(typeof target==='object'&&target)target=target.import??target.default
      if(!target){
        const pattern=Object.keys(exports).find(k=>k.endsWith('/*')&&key.startsWith(k.slice(0,-1)))
        if(pattern)target=exports[pattern].replace('*',key.slice(pattern.length-1))
      }
      if(typeof target!=='string')return {errors:[{text:'no export '+key+' in @genoffice/'+name}]}
      return {path:resolve(dir,target)}
    })
    // The patched Hangul engine ships inside the vendored tree.
    b.onResolve({filter:/^@rhwp\/core$/},()=>({path:join(root,'vendor','rhwp-core','rhwp.js')}))
  }}
}

export function bundleOptions(extraPlugins=[]){
  return {bundle:true,platform:'node',target:'node22',format:'esm',jsx:'automatic',logLevel:'warning',
    // jsdom reads its own files at run time; electron and mermaid are never reached headless
    external:['electron','jsdom','mermaid'],
    loader:{'.css':'empty','.ttf':'empty','.woff':'empty','.woff2':'empty','.svg':'empty','.png':'empty'},
    banner:{js:"import {createRequire as __qwenRequire} from 'node:module';const require=__qwenRequire(import.meta.url);"},
    plugins:[rawText,...extraPlugins]}
}
