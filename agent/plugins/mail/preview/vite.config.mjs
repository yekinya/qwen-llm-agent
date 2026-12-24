import {png,pdf} from './fixtures.mjs'
import {fileURLToPath} from 'node:url'
import {resolve} from 'node:path'
import {readFileSync} from 'node:fs'
import react from '../.local/velo/node_modules/@vitejs/plugin-react/dist/index.js'
import tailwind from '../.local/velo/node_modules/@tailwindcss/vite/dist/index.mjs'

const root=fileURLToPath(new URL('.',import.meta.url))
const velo=resolve(root,'../.local/velo')
const mocks=resolve(root,'tauri.mjs')
const assets={__PNG__:JSON.stringify(png()),__PDF__:JSON.stringify(pdf()),
  __SQL_WASM__:JSON.stringify(readFileSync(resolve(velo,'node_modules/sql.js/dist/sql-wasm.wasm'),'base64'))}

export function previewConfig(app){
  return {
    define:{...assets,'import.meta.env.VITE_SUITE_APP':JSON.stringify(app)},
    root, configFile:false, plugins:[react(),tailwind()],
    cacheDir:resolve(root,'../.local/preview-cache'),
    server:{host:'127.0.0.1',port:0,hmr:false,fs:{allow:[root,resolve(velo,'src'),resolve(velo,'node_modules'),resolve(root,'../../../ui'),resolve(root,'../.local/preview-cache')]}},
    resolve:{alias:[
      {find:/^@tauri-apps\/(?:api\/.*|plugin-.*)$/,replacement:mocks},
      {find:/^.*\/(?:email\/providerFactory|emailActions|remoteImage|utils\/crypto)$/,replacement:mocks},
      {find:/^\.\/shared\/(tokens|components)\.css$/,replacement:resolve(root,'../../../ui/$1.css')},
      {find:'@',replacement:resolve(velo,'src')},
      ...['react-dom','react'].map(find=>({find,replacement:resolve(velo,'node_modules',find)}))
    ]}
  }
}
export default () => previewConfig(process.env.SUITE_APP || process.env.VITE_SUITE_APP || 'mail')
