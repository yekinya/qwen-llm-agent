import {readFileSync} from 'node:fs'
import {dirname,join} from 'node:path'
import {fileURLToPath} from 'node:url'

// These identifiers select bundled, reviewed procedures only. Workspace notes
// and retrieval hits never decide which tool runs or confer authorization.
const routes=[
  ['resume',/^(?:계속|이어서|이전 작업|아까|방금|앞에서|하던|진행하던|resume\b|continue\b)/i],
  ['connect',/\/life\s+connect\b|\boauth\b|(?:계정|서비스|메일|캘린더|플러그인).{0,14}(?:연동|연결)|^(?!.*(?:mcp|외부\s*모델|llm)).{1,26}(?:연동|연결)\s*해\s*(?:줘|주세요)/i],
  ['privacy',/\[private:|개인정보|비밀번호|계정|로그인|인증정보|\/browse\b/i],
  ['skill',/스킬|\bskills?\b/i],
  ['plugin',/플러그인|커넥터|연결 설정|\bplugins?\b/i],
  ['control',/\/desktop\b|qwen desktop|(?:데스크[탑톱]|바탕화면|모니터).{0,16}(?:클릭|캡처|스크롤|드래그)/i],
  ['gui',/\b(?:gui|playwright|browser)\b|브라우저|화면\s*(?:캡처|관찰|검사)/i],
  ['automation',/워크플로|자동화|정기\s*실행|스케줄|매일.{0,30}(?:실행|조회|알림|확인)|\b(?:workflows?|automation|schedule[ds]?)\b/i],
  ['writing',/글쓰기|(?:글|원고|문서|문안|보고서|기고문|카피|초안|안내문|소개문)(?:을|를|도)?\s*(?:쓰|써|작[성문]|교정|수정|다듬|제작)|교정해|\b(?:writing|copywriting|proofread|draft)\b/i],
  ['agenda',/일정|캘린더|메일함|calendar/iu],
  ['remind',/알림|리마인|알려\s*줘야|remind/i],
  ['watch',/감시|관심사|모니터링|구독해/],
  ['compare',/상품|제품|쇼핑|추천해|가격 비교/],
  ['search',/찾아|검색|조사해|검색어|\bsearch\b/i],
  ['select',/그중|그 중|두 번째|첫 번째|추려/],
  ['save',/저장해|엑셀|pdf|내보내/i],
  ['send',/공유해|전송|(?<!내)보내줘|발송/],
  ['view',/보여줘|띄워줘|열어줘|출력해/],
  ['integration',/\bmcp(?![a-z0-9_])|외부\s*모델|연동/i],
  ['setup',/설치|환경 구성|패키지|의존성|\bbrew\b/i],
  ['git',/\bgit\b|커밋|브랜치/i],
  ['scene',/3d|three\.?js|게임|조경|셰이더/i],
  ['design',/웹사이트|홈페이지|디자인|레이아웃|웹\s*화면|\b(?:design|layout|website)\b/i],
  ['recovery',/실패|오류|장애|멈췄|복구/],
  ['inspect',/(?:코드|저장소|프로젝트)\s*(?:구조|분석|파악)|영향\s*분석|repo(?:sitory)?\s+map|inspect\s+code/i],
  ['build',/구현|코딩|개발|빌드|수정해|리팩터|코드\s*(?:수정|작성)|\b(?:implement(?:ation)?|coding|build|refactor)\b/i],
  ['quality',/검증|테스트|검수|리뷰|\b(?:verify|verification|review|tests?|qa)\b/i]
]

// Only first-party packages can declare a workflow. Their selectors are data,
// so planning never imports a renderer or runs plugin code.
const optional=new Map()
const agent=process.env.QWEN4_AGENT_DIR||join(dirname(fileURLToPath(import.meta.url)),'../..')
for(const id of ['documents']){
  try{
    if(process.env.QWEN4_WORKSPACE){
      try{
        const profile=JSON.parse(readFileSync(join(process.env.QWEN4_WORKSPACE,'.agent/cli/profile.json'),'utf8'))
        if(profile.disabledPlugins?.includes(id))continue
      }catch(e){if(e.code!=='ENOENT')continue}
    }
    const spec=JSON.parse(readFileSync(join(agent,'plugins',id,'workflow.json'),'utf8'))
    optional.set(id,{exclude:new RegExp(spec.exclude,'i'),covered:new Set(spec.covered)})
    routes.unshift([id,new RegExp(spec.match,'i')])
  }catch{}
}

export function workflows(text,phase,limit=4){
  let list=routes.filter(([id,rx])=>rx.test(text)&&!optional.get(id)?.exclude.test(text)).map(([id])=>id)
  for(const [id,rule] of optional)if(list.includes(id))list=list.filter(name=>!rule.covered.has(name))
  if(list.includes('connect')&&list.includes('integration')&&!/mcp|외부\s*모델/i.test(text))list.splice(list.indexOf('integration'),1)
  const focus={review:'quality',asset:'scene',shader:'scene',build:'build',code:'build'}[phase]
  return [...new Set([focus,...list].filter(Boolean))].slice(0,limit)
}

export function requestedProcedures(text,phase,lane) {
  const names=workflows(text,phase,Infinity)
  if(!lane||!routes.some(([name])=>name===lane))return names
  return [...new Set([lane,...names])]
}

// A procedure's body is retrieved under the knowledge budget. Its small
// dependency contract survives even when the body is outside the top four.
function procedure(id) {
  if(!routes.some(([name])=>name===id))return
  const dir=process.env.QWEN4_AGENT_DIR?join(process.env.QWEN4_AGENT_DIR,'defaults'):join(dirname(fileURLToPath(import.meta.url)),'..')
  const path='wiki/workflows/'+id+'.md'
  try{
    const [header,body]=readFileSync(join(dir,path),'utf8').split('\n# ')
    // Restricted scalar/list fields keep the offline fallback dependency-free.
    const raw=header.match(/^needs: \[([a-z, ]*)\]$/m)?.[1]
    const needs=raw?.split(',').map(s=>s.trim()).filter(Boolean)
    const evidence=header.match(/^evidence: (.+)$/m)?.[1]
    const channel=header.match(/^channel: ([a-z]+)$/m)?.[1]
    if(!Array.isArray(needs)||typeof evidence!=='string'||!evidence||evidence.length>60)return
    const [title,steps,guard]=body.trim().split('\n')
    const detail=title+' · '+steps+(['privacy','control','send','connect'].includes(id)?'\n'+guard:'')
    return {path,detail,lane:{id,needs,evidence,channel}}
  }catch{return undefined}
}

export function workflowGuide(text,phase,ids=workflows(text,phase),explicit=workflows(text,phase,Infinity)){
  const selected=[...new Set(explicit)]
  const cards=new Map([...new Set([...ids,...selected])].map(id=>[id,procedure(id)]))
  const lanes=selected.map(id=>cards.get(id)?.lane).filter(Boolean)
  for(const lane of lanes)lane.needs=lane.needs.filter(id=>lanes.some(l=>l.id===id))
  const waves=[],done=new Set()
  while(done.size<lanes.length){
    const ready=lanes.filter(l=>!done.has(l.id)&&l.needs.every(id=>done.has(id))).map(l=>l.id)
    if(!ready.length)break
    waves.push(ready)
    for(const id of ready)done.add(id)
  }
  const valid=done.size===lanes.length
  const loaded=[],lines=[]
  if(!valid)lines.push('위키 선행 조건 충돌 · 자동 배정 보류')
  else if(lanes.length){
    lines.push('선택한 절차 · '+waves.map(group=>group.join(' + ')).join(' → '))
    lines.push('완료 근거 · '+lanes.map(l=>l.id+'='+l.evidence).join(' / '))
    if(lanes.length>1)lines.push('독립 작업만 병행하고 같은 파일·화면 변경은 순서대로 한다. 별도 산출물이 없으면 한 작업에서 처리한다.')
  }
  for(const id of ids.slice(0,4)){
    const card=cards.get(id)
    if(!card)continue
    lines.push((selected.includes(id)?'':'검색 참고 · ')+card.detail)
    loaded.push(card.path)
  }
  return {loaded,lanes:valid?lanes:[],waves:valid?waves:[],text:lines.length?
    '작업별 점검 순서. 필요한 단계만 사용하고 이전 승인이나 예시를 실행 권한으로 해석하지 않는다.\n'+lines.join('\n'):''}
}
