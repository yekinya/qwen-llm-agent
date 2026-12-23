const aliases=new Map(Object.entries({
  '캡처':'capture','캡쳐':'capture','스크린샷':'capture','클릭':'click','영역클릭':'click-region',
  '우클릭':'right-click','더블클릭':'double-click','이동':'move','스크롤':'scroll','드래그':'drag',
}))
const sizes=new Map(Object.entries({
  capture:[0,4],click:[2],'click-region':[4],'double-click':[2],'right-click':[2],move:[2],drag:[4],scroll:[3],
}))
const verbs=new Map(Object.entries({
  capture:'화면 캡처',click:'클릭','click-region':'영역 중앙 클릭','double-click':'더블 클릭',
  'right-click':'오른쪽 클릭',move:'포인터 이동',drag:'드래그',scroll:'스크롤',
}))
export function parse(args){
  const line=args.join(' ').replace(/(\d),\s*(?=-?\d)/g,'$1 ')
  if(line.includes(','))return
  const tokens=line.split(' ')
  let screen=1
  if(tokens.at(-2)==='--display'){
    if(!/^[1-9]\d?$/.test(tokens.at(-1)))return
    screen=Number(tokens.at(-1))
    tokens.splice(-2)
  }
  const full=tokens[0]==='전체'
  if(full)tokens.shift()
  if(/^-?\d+$/.test(tokens[0])){
    const i=tokens.findIndex(v=>!(/^-?\d+$/.test(v)))
    if(i<1||!aliases.has(tokens[i].replace(/해(?:줘|주세요)?$/,''))||
       !(i===tokens.length-1||(i===tokens.length-2&&['줘','주세요'].includes(tokens.at(-1)))))return
    tokens.unshift(...tokens.splice(i))
  }
  let op=tokens.shift()
  const verb=op?.replace(/해(?:줘|주세요)?$/,'')
  if(aliases.has(verb)){
    if(op.endsWith('해')&&['줘','주세요'].includes(tokens[0]))tokens.shift()
    op=aliases.get(verb)
  }
  if(!sizes.get(op)?.includes(tokens.length)||tokens.some(v=>!(/^-?\d{1,5}$/.test(v))))return
  if(full&&(op!=='capture'||tokens.length))return
  const points=tokens.map(Number)
  if(points.some((v,i)=>v<0&&!(op==='scroll'&&i===2)))return
  if(op==='scroll'&&(!points[2]||Math.abs(points[2])>20))return
  return {op,screen,points,scope:op==='capture'?'capture':'input'}
}

export function plan(cmd,info){
  if(!cmd||!info?.screens)return
  const d=info.screens[cmd.screen-1]
  if(!d||!(d.width>0&&d.height>0))return
  const inside=(x,y)=>x>=0&&y>=0&&x<d.width&&y<d.height
  const [x,y,a,b]=cmd.points
  let op=cmd.op, points=cmd.points
  let detail='('+x+', '+y+')'
  if(op==='capture'&&!points.length){
    points=[0,0,d.width,d.height]
    detail='전체 화면'
  }else if(!inside(x,y))return
  else if(op==='capture'||op==='click-region'){
    if(a<=0||b<=0||!inside(x+a-1,y+b-1))return
    detail+='부터 '+a+' × '+b
    if(op==='click-region'){
      op='click'
      points=[x+Math.floor(a/2),y+Math.floor(b/2)]
      detail+=' → ('+points.join(', ')+')'
    }
  }else if(op==='drag'){
    if(!inside(a,b))return
    detail+=' → ('+a+', '+b+')'
  }else if(op==='scroll')detail+=' · '+(a>0?'위':'아래')+'로 '+Math.abs(a)+'줄'
  return {op,points,display:d,focus:info.focus,description:
    cmd.screen+'번 화면 ('+d.width+' × '+d.height+') · '+verbs.get(cmd.op)+'\n'+detail}
}
