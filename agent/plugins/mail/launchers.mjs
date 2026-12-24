import {chmodSync, mkdirSync, writeFileSync} from 'node:fs'
import {join, resolve} from 'node:path'
import {appIcon, brand} from '../../branding/brand.mjs'

const bundles = {mail:'Mailbox',contacts:'Contacts',calendar:'Calendar'}
const {apps} = brand()

export function bundleConfig(kind,profile='default') {
  if (!Object.hasOwn(bundles,kind) || !['default','test'].includes(profile)) throw Error('앱 설정을 확인하세요.')
  const test = profile==='test'
  const config = {
    productName:apps[kind].name+(test?' 테스트':''),
    identifier:'com.qwen.local'+kind+(test?'.test':''),
    ...(kind==='mail'?{}:{plugins:{'deep-link':{desktop:{schemes:[]}}}}),
  }
  return {config,output:bundles[kind]+(test?'Test':'')+'.app',binary:bundles[kind].toLowerCase()}
}

// macOS launches each signed app directly. Desktop entries on Linux point to
// the corresponding executable and carry no cross-process window arguments.
export function buildLaunchers(dir,profile,platform=process.platform,icon=appIcon) {
  if(platform==='darwin')return
  if(platform!=='linux'||profile!=='default')throw Error('지원하지 않는 실행 환경입니다.')
  mkdirSync(dir,{recursive:true})
  for(const kind of Object.keys(bundles)){
    const {config,binary}=bundleConfig(kind,profile)
    const file=join(dir,kind+'.desktop')
    const path=join(dir,binary).replaceAll('%','%%').replace(/["\x60$\\]/g,'\\$&').replaceAll('\\','\\\\')
    writeFileSync(file,`[Desktop Entry]
Type=Application
Name=${config.productName}
Exec="${path}"
Icon=${icon(kind,256).replaceAll('\\','\\\\')}
Terminal=false
Categories=Office;
`)
    chmodSync(file,0o755)
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
  const [, ,profile='default',kind,field]=process.argv
  if(!kind)buildLaunchers(join(import.meta.dirname,'.local'),profile)
  else {
    const meta=bundleConfig(kind,profile)
    console.log(field==='config'?JSON.stringify(meta.config):meta.config[field]??meta[field])
  }
}
