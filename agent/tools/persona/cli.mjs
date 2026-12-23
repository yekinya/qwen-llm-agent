import {dirname} from 'node:path'
import {pathToFileURL} from 'node:url'
import {configPath,loadConfig,validateConfig} from '../../openclaude/src/local/persona/config.mjs'
import {openStore,atomic} from '../../openclaude/src/local/persona/store.mjs'
import {axes,baseline,frequent} from '../../openclaude/src/local/persona/scorecard.mjs'

function status(config,{profile,thread,stats},bestie){
  const base=baseline(profile,config)
  const ranks=counts=>frequent(counts,5).map(([k,n])=>k+' '+n).join(', ')||'자료 없음'
  return [
    '오너 말투 · '+(config.enabled?'켬':'끔')+' · 강도 '+config.strength+' · '+(config.pin?'고정 '+config.pin:config.learn?'이력 학습':'학습 중지'),
    '절친 모드 · '+(bestie?'켬':'끔'),
    '기본 성향 · 표본 '+profile.samples+'개 (신뢰도 반영)',
    axes.map(k=>k[0]+'/'+k[1]+' '+base[k].toFixed(2)).join(' · '),
    '격식 · '+ranks(profile.register),'사투리 · '+ranks(profile.dialect),'애용 어휘 · '+ranks(profile.lexicon),
    '최근 작업 · '+thread.turn+'턴'+(thread.pending?' · 종료 기록 대기':''),
    ...axes.map(k=>k+' '+thread.states[k].phase+' ×'+thread.states[k].intensity.toFixed(2)),
    '말투 보정 호출 · '+stats.calls+'/'+stats.reviews+' ('+(100*stats.calls/(stats.reviews||1)).toFixed(1)+'%) · 누적 '+stats.elapsedMs+'ms'
  ].join('\n')
}
export function command(args,path=configPath,root){
  const [op='status',value,word]=args
  if(op==='bestie'){
    if(args.length!==2||!['on','off','status'].includes(value))throw Error('사용법 · qwen persona bestie on|off|status')
    return '절친 모드 · '+(openStore(root).bestie(value,loadConfig(path))?'켬':'끔')
  }
  if(op==='word'){
    const config=loadConfig(path)
    if(value==='list'&&args.length===2)return config.expressions.join('\n')||'등록한 표현이 없습니다.'
    if(!['add','remove'].includes(value)||args.length!==3)throw Error('사용법 · qwen persona word add|remove <표현> 또는 word list')
    const words=new Set(config.expressions)
    if(value==='add')words.add(word)
    else words.delete(word)
    config.expressions=[...words]
    atomic(path,validateConfig(config),dirname(path))
    return '애용 표현 · '+config.expressions.length+'개'
  }
  if(args.length>(op==='pin'?2:1)||!['status','reset','on','off','pin','unpin'].includes(op)||op==='pin'&&!value)
    throw Error('사용법 · qwen persona status|reset|on|off|pin <MBTI>|unpin|word|bestie')
  const config=loadConfig(path)
  if(op==='status'){
    const store=openStore(root)
    return status(config,store.latest(),config.bestie.allowed&&store.bestie('status',config))
  }
  if(op==='reset'){
    openStore(root).reset()
    return '기본 성향, 작업별 점수와 보정 통계를 초기화했습니다. 설정은 유지했습니다.'
  }
  if(op==='on'||op==='off')config.enabled=op==='on'
  else config.pin=op==='pin'?value.toUpperCase():null
  atomic(path,validateConfig(config),dirname(path))
  return '오너 말투 · '+(config.enabled?'켬':'끔')+' · '+(config.pin?'고정 '+config.pin:'고정 해제')
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{console.log(command(process.argv.slice(2)))}
  catch(error){console.error(error.message);process.exitCode=2}
}
