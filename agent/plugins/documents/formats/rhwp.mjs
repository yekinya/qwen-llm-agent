import {readFileSync} from 'node:fs'

// Only load the packaged WASM or the maintainer's fixed local build. Never
// accept a module URL from the document, the project or a model tool call.
const local=process.env.QWEN_DOCUMENTS_RHWP==='local'
const url=local?new URL('../.local/rhwp/qwen-pkg/rhwp.js',import.meta.url):new URL(import.meta.resolve('@rhwp/core'))
const engine=await import(url.href)
engine.initSync({module:readFileSync(new URL('rhwp_bg.wasm',url))})
export const HwpDocument=engine.HwpDocument
