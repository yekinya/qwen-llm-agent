import { readFileSync, existsSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

export const cache = fileURLToPath(new URL('./.cache/', import.meta.url))
export const revision = '761b726dd34fb83930e26aab4e9ac3899aa1fa78'
export const hashes = {
  'tokenizer_config.json':'a1d6bc8734a6f635dc158508bef000f8e2e5a759c7d92f984b2c86e5ff53425b',
  'tokenizer.json':'0b44a9d7b51c3c62626640cda0e2c2f70fdacdc25bbbd68038369d14ebdf4c39',
  'model_quantized.onnx':'f80102d3f2a1229f387d3c81909990d8945513e347b0eab049f7de3c6f98c193'
}
export const hash = value => createHash('sha256').update(value).digest('hex')
export const available = () => Object.keys(hashes).every(f=>existsSync(join(cache,f)))
export const vectorKey = text => hash(revision + ':v1:' + text)

// Only setup downloads assets. All inference uses pinned, local files.
let instance
async function load() {
  const [{Tokenizer}, ort] = await Promise.all([import('@huggingface/tokenizers'),import('onnxruntime-node')])
  function checked(file) {
    const buf = readFileSync(join(cache, file))
    if (hash(buf)!==hashes[file]) throw Error('임베딩 파일 무결성 오류 · '+file)
    return buf
  }
  const tokenizer = new Tokenizer(JSON.parse(checked('tokenizer.json')),JSON.parse(checked('tokenizer_config.json')))
  const session = await ort.InferenceSession.create(checked('model_quantized.onnx'), {
    executionProviders:['cpu'], intraOpNumThreads:2, interOpNumThreads:1, enableCpuMemArena:false
  })
  return async text => {
    const ids=tokenizer.encode(text).ids
    if (ids.length>256) ids.splice(255,ids.length-256)
    const tensor = a=>new ort.Tensor('int64',BigInt64Array.from(a,BigInt),[1,ids.length])
    const inputs={input_ids:tensor(ids),attention_mask:tensor(ids.map(()=>1))}
    if(session.inputNames.includes('token_type_ids')) inputs.token_type_ids=tensor(ids.map(()=>0))
    const output = (await session.run(inputs)).last_hidden_state
    if (output?.dims[2]!==384) throw Error('임베딩 차원 오류')
    // A single unpadded sequence. Normalization cancels the mean divisor.
    const vec=new Float32Array(384)
    for(let i=0;i<output.data.length;i++) vec[i%384]+=output.data[i]
    const norm=Math.hypot(...vec)
    if(!Number.isFinite(norm)||!norm) throw Error('임베딩 정규화 실패')
    return vec.map(v=>v/norm)
  }
}
export async function embed(text, query=false){
  const run=await (instance??=load())
  return run((query?'query: ':'passage: ')+text.slice(0,1600))
}
