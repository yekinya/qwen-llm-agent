import {DOMParser} from '@xmldom/xmldom'
import {unzipSync} from 'fflate'

export function check(ok,reason='문서 형식이나 내용을 확인하세요.') {
  if(!ok) throw Error(reason)
}
export const utf8=bytes=>new TextDecoder('utf-8',{fatal:true}).decode(bytes)
export function xml(text) {
  check(!/<!DOCTYPE|<!ENTITY/i.test(text),'외부 선언이 있는 XML은 열 수 없습니다.')
  return new DOMParser({onError(level){if(level!=='warning')throw Error('XML 구문 오류')}})
    .parseFromString(text,'application/xml')
}
export function archive(data,extract=true,{hangul=false}={}) {
  let total=0
  const seen=new Set()
  return unzipSync(data,{filter({name,originalSize}) {
    total+=originalSize
    check(total<=128*1024*1024 && seen.size<5000,'압축 해제 한도를 넘었습니다.')
    check(!seen.has(name)&&!name.startsWith('/')&&!name.includes('\\')&&
      !name.split('/').some(k=>k==='..'||k==='__proto__'),'잘못된 압축 경로입니다.')
    seen.add(name)
    // HWPX can contain Hancom's default empty script parts. They are inert
    // package data. Validate the exact parts in the HWPX adapter before edits.
    const script=hangul&&/^Scripts\/(?:headerScripts|sourceScripts)?$/.test(name)
    check(script||!/(?:vbaProject\.bin|_xmlsignatures\/|META-INF\/.*signatures|[sS]cripts\/|Basic\/)/i.test(name),
      '매크로나 서명이 포함된 파일은 별도 검토가 필요합니다.')
    return extract
  }})
}
export function changedRange(a,b) {
  const left=[...a],right=[...b]
  let start=0,end=0
  while(start<Math.min(left.length,right.length)&&left[start]===right[start])start++
  while(end<Math.min(left.length,right.length)-start&&left.at(-1-end)===right.at(-1-end))end++
  return {start,count:left.length-start-end,value:right.slice(start,right.length-end).join('')}
}
export function validatePages(n) {
  check(n>0&&n<=1000,'표시 가능한 페이지 수는 1~1,000쪽입니다.')
  return n
}
export const image=(type,data)=>'data:image/'+type+';base64,'+Buffer.from(data).toString('base64')
