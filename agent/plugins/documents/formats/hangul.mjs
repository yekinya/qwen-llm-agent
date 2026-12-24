// 본 제품은 한컴의 HWP 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다.
import {HwpDocument} from './rhwp.mjs'
import {applyParagraphs,composer} from './hangul-compose.mjs'
import {check,image,validatePages} from './common.mjs'
import {hwpRestriction,writeHwp} from './hwp-binary.mjs'
import {openHwpx,writeHwpx} from './hwpx-package.mjs'
import {measureLayout,verifyLayout,editLayout} from './hangul-layout.mjs'
import {indexHangul} from './hangul-index.mjs'
import {mergeCells,snapshot} from './hangul-merge.mjs'

function stage(name,fn){
  const fail=e=>{throw Error(name+' 실패 · '+String(e?.message??e).slice(0,240),{cause:e})}
  try{
    const result=fn()
    return result instanceof Promise?result.catch(fail):result
  }catch(e){fail(e)}
}

export function hangul(data,ext){
  const kind=ext.toUpperCase()
  const pkg=ext==='hwpx'?stage('HWPX 패키지 확인',()=>openHwpx(data)):null
  if(!pkg)check(data.subarray(0,8).toString('hex')==='d0cf11e0a1b11ae1','HWP 5 형식을 확인하세요.')
  const doc=stage(kind+' 읽기',()=>new HwpDocument(data))
  try{
    const info=JSON.parse(doc.getDocumentInfo())
    check(!info.encrypted && !info.hwp3Variant,'암호가 없고 HWP 5 이상인 문서를 사용하세요.')
    const count=validatePages(doc.pageCount())
    // An optional edit index must not veto a document the engine can draw.
    let index
    try{index=indexHangul(doc)}
    catch(e){index={blocks:[],issues:['편집 위치 확인 실패 · '+String(e?.message??e).slice(0,140)]}}
    const {blocks,locations,structure,issues}=index
    if(pkg?.reason)issues.push(pkg.reason)
    if(!pkg){
      try{const reason=hwpRestriction(data);if(reason)issues.push(reason)}
      catch(e){issues.push('HWP 원본 스트림 확인 필요 · '+e.message)}
    }
    const note=issues.length?'보기 전용 · '+issues[0]:'전체 구역의 본문과 표 셀 문단을 편집할 수 있습니다.'
    function encode(changes,options){
      if(pkg)return writeHwpx(pkg,changes,locations,report,options)
      const copy=new HwpDocument(data)
      try{
        const baseline=copy.exportHwp()
        applyParagraphs(copy,locations,changes)
        return writeHwp(data,baseline,copy.exportHwp(),new Set(changes.map(e=>locations.get(e.id).s)),report,options)
      }finally{copy.free()}
    }
    const report=[],live=composer(doc,index,encode)
    return {blocks,count,structure,close(){live.clear();doc.free()},compose:live.compose,alignment:live.alignment,
      layout:n=>editLayout(doc,n),
      merge:ids=>mergeCells({data,pkg,doc,index},ids),
      snapshot:()=>snapshot(index),
      note:note+(ext==='hwp'?' 본 제품은 한컴의 HWP 문서 파일(.hwp) 공개 문서를 참고하여 개발하였습니다.':''),
      render:n=>stage(kind+' '+(n+1)+'쪽 표시',()=>({src:image('svg+xml',doc.renderPageSvg(n))})),
      paper:n=>JSON.parse(doc.getPageInfo(n)),
      hasText:n=>JSON.parse(doc.getPageTextLayout(n)).runs.some(r=>/[가-힣a-z0-9]/i.test(r.text)),
      printPage(n){
        const {width,height}=this.paper(n)
        return {width,height,...this.render(n)}
      },
      measure:(pages,targets)=>stage(kind+' 배치 확인',()=>measureLayout(doc,pages,targets)),
      verify(next,edits){
        check(next.write&&next.structure===structure,'구역, 표 또는 병합 셀 구조가 달라져 저장을 중단했습니다.')
        for(const {id,align} of edits)if(align)
          check(next.alignment(id)===align,'문단 정렬이 유지되지 않아 저장하지 않았습니다.')
        return [verifyLayout(this,next,edits),...report].filter(Boolean).join(' · ')
      },
      write:issues.length?null:changes=>stage(kind+' 수정본 작성',()=>{
        report.length=0
        return encode(changes)
      })}
  }catch(e){doc.free();throw e}
}
