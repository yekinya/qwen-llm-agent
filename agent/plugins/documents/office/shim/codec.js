const views=new Map([DataView,Int8Array,Uint8Array,Uint8ClampedArray,Int16Array,Uint16Array,
  Int32Array,Uint32Array,globalThis.Float16Array,Float32Array,Float64Array,BigInt64Array,BigUint64Array]
  .filter(Boolean).map(View=>[View.name,View]))

function base64(bytes){
  if(bytes.toBase64)return bytes.toBase64()
  if(typeof Buffer!=='undefined')return Buffer.from(bytes.buffer,bytes.byteOffset,bytes.length).toString('base64')
  let raw=''
  for(let i=0;i<bytes.length;i+=32768)raw+=String.fromCharCode(...bytes.subarray(i,i+32768))
  return btoa(raw)
}

function fromBytes(data,type){
  const bytes=Uint8Array.fromBase64?Uint8Array.fromBase64(data):Uint8Array.from(atob(data),c=>c.charCodeAt(0))
  if(type==='ArrayBuffer')return bytes.buffer
  if(type==='Buffer')return typeof Buffer==='undefined'?bytes:Buffer.from(bytes.buffer)
  const View=views.get(type)
  if(!View)throw Error('Unknown IPC byte type: '+type)
  return new View(bytes.buffer)
}

function convert(value,read){
  if(typeof value==='function')return undefined
  if(value===null||typeof value!=='object')return value
  if(value instanceof Date)return value.toISOString()
  if(read&&typeof value.__qwenBytes==='string')return fromBytes(value.__qwenBytes,value.type)
  if(value instanceof ArrayBuffer||ArrayBuffer.isView(value)){
    if(read)return value
    // A Buffer or subarray may share its backing store with unrelated data.
    const bytes=new Uint8Array(value.buffer??value,value.byteOffset,value.byteLength)
    return {__qwenBytes:base64(bytes),type:value.constructor.name}
  }
  if(Array.isArray(value))return value.map(item=>convert(item,read))
  return Object.fromEntries(Object.entries(value).filter(([,v])=>typeof v!=='function')
    .map(([k,v])=>[k,convert(v,read)]))
}

export const encode=value=>convert(value,false)
export const decode=value=>convert(value,true)
