import {screenContext} from '../screen.mjs'

const tools=[
  {name:'view_scroll',description:'문서를 맨 위(top), 맨 아래(bottom), 지정한 쪽(page), 다음 쪽(next), 이전 쪽(prev)으로 스크롤하고 현재 쪽을 알려 준다.',
    inputSchema:{type:'object',required:['to'],properties:{to:{type:'string',enum:['top','bottom','page','next','prev']},page:{type:'integer',minimum:1}}}},
  {name:'view_find',description:'지금 보는 쪽(또는 선택한 글 다음)부터 글을 찾아 선택하고 화면에 보이게 한다. 다시 부르면 다음 것을 찾는다. 쪽 번호와 앞뒤 글도 알려 준다.',
    inputSchema:{type:'object',required:['text'],properties:{text:{type:'string',minLength:1}}}},
  {name:'view_zoom',description:'화면 배율을 백분율(10~500)로 지정하거나 폭(width) 또는 한 쪽(page)에 맞춘다.',
    inputSchema:{type:'object',properties:{percent:{type:'integer',minimum:10,maximum:500},fit:{type:'string',enum:['width','page']}}}},
]

// Run inside the studio frame. The virtual scroll model knows the actual offsets
// of differently sized pages, including pages with no canvas currently mounted.
async function inView({name,input}){
  const {plugins,automation}=window.rhwpStudio
  const host=plugins.loaded.get('ieum-agent').facade
  const editor=host.deps.getInputHandler()
  const box=document.getElementById('scroll-container')
  const layout=editor.virtualScroll
  const pages=host.read(d=>d.pageCount())
  const horizontal=layout.isHorizontalMode()
  const last=()=>horizontal?box.scrollWidth-box.clientWidth:box.scrollHeight-box.clientHeight
  function visible(){
    const pos=horizontal?box.scrollLeft:box.scrollTop
    if(pos<=0)return 1
    if(pos>=last()-1)return pages
    return layout.getPageAtPoint(box.scrollLeft+box.clientWidth/2,box.scrollTop+box.clientHeight/2)+1
  }
  const paint=()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve())))
  const fail=output=>({output,isError:true})
  if(name==='screen'){
    const page=visible()
    const selection=host.getSelectionText()?.text??plugins.invoke('ieum-agent','selection',[]).segments?.map(s=>s.text).join(' ')
    return {page,pages,selection,elements:host.read(d=>window.qwenShell.pageElements(d,page-1))}
  }
  if(name==='view_scroll'){
    const {to,page}=input
    const target={top:1,bottom:pages,page,next:Math.min(visible()+1,pages),prev:Math.max(visible()-1,1)}[to]
    if(!Number.isInteger(target)||target<1||target>pages)return fail(`1~${pages}쪽 사이에서 이동할 쪽을 지정하세요.`)
    const n=target-1
    const offset=horizontal?layout.getPageLeft(n):layout.getPageOffset(n)
    const room=horizontal?box.clientWidth-layout.getPageWidth(n):box.clientHeight-layout.getPageHeight(n)
    const pos=to==='top'?0:to==='bottom'?last():offset-Math.max(0,room/2)
    if(horizontal)editor.viewportManager.setScrollLeft(pos)
    else editor.viewportManager.setScrollTop(pos)
    await paint()
    return {output:`현재 ${visible()}/${pages}쪽입니다.`}
  }
  if(name==='view_zoom'){
    const {percent,fit}=input
    if((percent!=null)===(fit!=null)||fit!=null&&!['page','width'].includes(fit)||
      percent!=null&&(!Number.isInteger(percent)||percent<10||percent>500))return fail('배율(10~500) 또는 폭·쪽 맞춤 중 하나를 지정하세요.')
    const cmd='view:zoom-'+(fit?'fit-'+fit:percent)
    if(automation.isEnabled(cmd)){
      if(!automation.execute(cmd).ok)return fail('화면 배율을 바꾸지 못했습니다.')
    }else if(percent!=null){
      // Only preset percentages have commands. Use the same setter as view:zoom-100.
      editor.viewportManager.setZoom(percent/100)
    }else return fail('지금은 화면 맞춤을 사용할 수 없습니다.')
    await paint()
    return {output:`화면 배율 ${Math.round(automation.getContext().zoom*100)}% · ${visible()}/${pages}쪽`}
  }
  if(name==='view_find'){
    if(!input.text?.trim())return fail('찾을 글을 입력하세요.')
    const caret=host.getSelectionText()?.end??host.getCaret()
    const {matches=[]}=plugins.invoke('ieum-agent','findMatches',[{query:input.text}])
    // Compare document addresses, including the control's position in the body
    // and each nested cell. A selection ends at the next search's starting point.
    const position=(sec,para,path,offset)=>{
      if(!path?.length)return [sec,para,offset,0]
      const at=host.read(d=>JSON.parse(d.getControlTextPositions(sec,para))[path[0].controlIndex])
      return [sec,para,at,1,...path.flatMap(c=>[c.controlIndex,c.cellIndex,c.cellParaIndex]),offset]
    }
    // Search from the caret when it is on the page in view (or text is selected);
    // after scrolling elsewhere, from the page in view. Past the end, wrap to the start.
    const shownPage=visible()
    const caretPage=(editor.cursor.getRect()?.pageIndex??-1)+1
    const fromCaret=caret&&(host.getSelectionText()||caretPage===shownPage)
    const start=fromCaret?position(caret.sectionIndex,caret.parentParaIndex,caret.cellPath,caret.charOffset):[]
    const after=m=>{
      if(!fromCaret)return (m.page??1)>=shownPage
      const pos=position(m.sec,m.para,m.path,m.offset)
      for(let i=0;i<start.length;i++)if(pos[i]!==start[i])return pos[i]>start[i]
      return true
    }
    const next=matches.find(after),match=next??matches[0]
    if(!match)return fail(`문서에서 "${input.text}"을(를) 찾지 못했습니다.`)
    // revealFindMatch selects the range and calls updateCaret, which scrolls it into view.
    const shown=plugins.invoke('ieum-agent','revealFindMatch',[match])
    if(!shown.ok||shown.enteredNote===false)return fail('찾은 글을 선택하지 못했습니다.')
    await paint()
    const page=(editor.cursor.getRect()?.pageIndex??match.page-1)+1
    return {output:`${next?'':'끝까지 찾아 처음부터 다시 찾음 · '}${page}/${pages}쪽 · ${match.beforeText}「${match.matchText}」${match.afterText}`}
  }
  return fail('지원하지 않는 보기 동작입니다.')
}

export function viewHwp(frame){
  return {id:'hwp-view',tools,
    systemPrompt:'첫 이미지는 지금 보이는 한글 편집기이고 이후 이미지는 사용자가 표시한 부분이다. 쪽 이동·찾아 선택·배율 변경은 보기 도구로 실행하며 작업 목록에 넣지 않는다.',
    async executeTool({name,input}){
      const result=await frame().evaluate(inView,{name,input})
      return {...result,mutated:false,summary:result.output}
    }}
}

export async function hwpScreen(page,frame,tools){
  const clip=await page.locator('#editor iframe').boundingBox()
  if(!clip)throw Error('한글 편집기 화면을 확인할 수 없습니다.')
  const state=await frame.evaluate(inView,{name:'screen'})
  const png=await page.screenshot({type:'png',clip})
  return {page:state.page,selection:state.selection,context:screenContext({...state,tools}),screenshot:{base64:png.toString('base64'),mime:'image/png'}}
}
