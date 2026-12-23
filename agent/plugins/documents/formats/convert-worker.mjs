import {once} from 'node:events'
import {existsSync,readFileSync} from 'node:fs'
import {basename} from 'node:path'
import {createConverter} from '@matbee/libreoffice-converter/server'
import wasmLoader from '@matbee/libreoffice-converter/wasm/loader'

process.once('disconnect',()=>process.exit(1))
const [{input,ext,targets}]=await once(process,'message')

// WASM gets bytes and a synthetic name. No links to the workspace are mounted.
const font=['/System/Library/Fonts/Supplemental/AppleGothic.ttf',
  '/usr/share/fonts/truetype/nanum/NanumGothic.ttf','/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc'].find(existsSync)
const converter=await createConverter({wasmLoader,fonts:font?[{filename:basename(font),data:readFileSync(font)}]:[]})
const result={}
for(const target of targets){
  const {data}=await converter.convert(input,{inputFormat:ext,outputFormat:target},'document.'+ext)
  result[target]=data
}
process.send(result)
