import {applyEdits,format} from 'jsonc-parser'
import formatXML from 'xml-formatter'
import {check,utf8,xml} from './common.mjs'

export function textFile(data,ext) {
  check(data.length<=4*1024*1024,'텍스트는 4MB까지 열 수 있습니다.')
  let text=utf8(data)
  check(!text.includes('\0'))
  const pretty=['json','xml'].includes(ext)
  if(ext==='json'){
    JSON.parse(text)
    text=applyEdits(text,format(text,undefined,{tabSize:2,insertSpaces:true}))
  }
  if(ext==='xml'){
    xml(text)
    text=formatXML(text,{indentation:'  ',collapseContent:true,lineSeparator:'\n'})
  }
  const pages=[],blocks=[]
  const parts=text.split(/(\r\n|\n|\r)/)
  for(let i=0;i<parts.length;i+=2) {
    const line=i/2,page=Math.floor(line/44)
    ;(pages[page]??=[]).push(parts[i])
    blocks.push({id:'L'+(line+1),text:parts[i],page,label:(line+1)+'행'})
  }
  return {blocks,count:pages.length,render:n=>({text:pages[n].join('\n')}),
    note:pretty?'데이터 보기 · 원본의 들여쓰기는 그대로 유지됩니다.':'UTF-8 · 줄 단위 편집',
    write:pretty?null:changes=>{
      const copy=parts.slice()
      for(const {id,after} of changes)copy[(Number(id.slice(1))-1)*2]=after
      return Buffer.from((data[0]===239&&data[1]===187&&data[2]===191?'\ufeff':'')+copy.join(''))
    }}
}
