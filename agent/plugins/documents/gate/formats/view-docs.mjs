import {screenContext} from '../screen.mjs'

function viewTools(slides){
  const maximum=slides?400:500
  return [
    {name:'view_scroll',description:slides?
      '첫 슬라이드(top), 마지막(bottom), 지정한 쪽(page), 다음(next), 이전(prev) 슬라이드를 선택한다.':
      '맨 위(top), 맨 아래(bottom), 지정한 쪽(page), 다음 쪽(next), 이전 쪽(prev)으로 스크롤하고 현재 쪽을 알려 준다.',
      inputSchema:{type:'object',required:['to'],properties:{to:{type:'string',enum:['top','bottom','page','next','prev']},page:{type:'integer',minimum:1}}}},
    {name:'view_find',description:'지금 보는 쪽 또는 선택한 글 다음부터 글을 찾아 선택하고 화면에 보인다. 끝까지 찾으면 처음부터 다시 찾는다. 쪽 번호와 앞뒤 글도 알려 준다.',
      inputSchema:{type:'object',required:['text'],properties:{text:{type:'string',minLength:1}}}},
    {name:'view_zoom',description:`화면 배율을 백분율(10~${maximum})로 지정하거나 폭(width) 또는 한 쪽(page)에 맞춘다.`,
      inputSchema:{type:'object',properties:{percent:{type:'integer',minimum:10,maximum},fit:{type:'string',enum:['width','page']}}}},
  ]
}

export function officeView(frame,kind='docs'){
  const slides=kind==='slides'
  return {id:kind+'-view',tools:viewTools(slides),
    systemPrompt:`첫 이미지는 지금 보이는 ${slides?'슬라이드':'워드'} 편집기이고 이후 이미지는 사용자가 표시한 부분이다. 쪽 이동·찾아 선택·배율 변경은 보기 도구로 실행하며 작업 목록에 넣지 않는다.`+
      (slides?' 보기 도구의 쪽 번호는 1부터, 편집 도구의 slideIndex는 0부터 센다. 이 창에는 외부 검색과 자동 생성 서비스가 없다. 현재 도구 목록의 기능만 사용한다.':''),
    async executeTool({name,input}){
      const result=await frame().evaluate(({name,input})=>window.qwenAgent.view(name,input),{name,input})
      return {...result,mutated:false,summary:result.output}
    }}
}

export async function officeScreen(page,frame,tools,kind='docs'){
  const clip=await page.locator('#editor').boundingBox()
  if(!clip)throw Error('문서 편집기 화면을 확인할 수 없습니다.')
  const state=await frame.evaluate(()=>window.qwenAgent.view('screen'))
  const png=await page.screenshot({type:'png',clip})
  return {page:state.page,selection:state.selection,context:screenContext({...state,tools,kind}),screenshot:{base64:png.toString('base64'),mime:'image/png'}}
}

export {officeView as viewDocs,officeScreen as docsScreen}
