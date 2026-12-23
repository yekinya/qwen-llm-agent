// The relay accepts only these bounded, declarative inputs. Validate on both sides.
function number(value,min,max){
  if(!/^\d{1,5}$/.test(value)||+value<min||+value>max)throw Error('숫자 범위 '+min+'~'+max)
  return +value
}
function tuple(value,bounds){
  const fields=value.split(',')
  if(fields.length!==bounds.length)throw Error('좌표 및 크기를 쉼표로 구분하세요.')
  return fields.map((v,i)=>number(v,0,bounds[i]))
}
export function recipe(args){
  if(!Array.isArray(args)||args.length%2||args.length>14||args.some(s=>typeof s!=='string'||s.length>40))
    throw Error('촬영 옵션 확인 · qwen browser --help')
  const actions=[], settings=new Map()
  for(let i=0;i<args.length;i+=2){
    const key=args[i], value=args[i+1]
    if(['--size','--clip','--delay','--pdf'].includes(key)&&!settings.has(key))settings.set(key,value)
    else if(['--key','--wait','--drag','--click','--scroll','--type','--hover'].includes(key)&&actions.length<4)actions.push([key,value])
    else throw Error('알 수 없거나 중복된 옵션 또는 조작 4회 초과 · qwen browser --help')
  }
  const size=(settings.get('--size')??'1280x720').split('x')
  if(size.length!==2)throw Error('--size 1280x720 형식으로 지정하세요.')
  const width=number(size[0],240,1920),height=number(size[1],180,1920)
  if(width*height>1920*1080)throw Error('화면은 최대 1920×1080 픽셀 면적입니다.')
  const delay=number(settings.get('--delay')??'500',0,5000)
  let clip
  if(settings.has('--clip')){
    const [x,y,w,h]=tuple(settings.get('--clip'),[width,height,width,height])
    if(!w||!h||x+w>width||y+h>height)throw Error('촬영 영역이 화면 범위를 벗어났습니다.')
    clip={x,y,width:w,height:h}
  }
  const steps=actions.map(([name,value])=>{
    switch(name){
      case '--key': {
        const parts=value.split(':')
        if(parts.length>2||!/^([a-z0-9]|Space|Tab|Enter|Escape|Arrow(Up|Down|Left|Right))$/.test(parts[0]))throw Error('지원하지 않는 키')
        return {type:'key',key:parts[0],ms:number(parts[1]??'150',1,3000)}
      }
      case '--wait': return {type:'wait',ms:number(value,1,4000)}
      case '--scroll':
        if(!/^-?[1-9]\d{0,3}$/.test(value))throw Error('스크롤은 ±1~9999 픽셀입니다.')
        return {type:'scroll',dy:+value}
      case '--click': return {type:'click',points:tuple(value,[width-1,height-1])}
      case '--hover': return {type:'hover',points:tuple(value,[width-1,height-1])}
      // Text goes to the element focused by an earlier click. Printable characters only.
      case '--type':
        if(typeof value!=='string'||!/^[^\p{Cc}\p{Cf}]{1,80}$/u.test(value))throw Error('입력 문자열은 제어 문자 없이 1~80자입니다.')
        return {type:'type',text:value,ms:250}
      case '--drag': return {type:'drag',points:tuple(value,[width-1,height-1,width-1,height-1])}
    }
  })
  if(steps.reduce((sum,s)=>sum+(s.ms??250),delay)>10000)throw Error('대기와 입력 시간 합계는 최대 10초입니다.')
  // The printed page is saved beside the screenshots after the last step.
  const paper=settings.get('--pdf')?.toLowerCase()
  if(paper!==undefined&&!['a4','a3','letter'].includes(paper))throw Error('--pdf a4 | a3 | letter')
  return {viewport:{width,height},delay,clip,steps,pdf:paper&&(paper==='letter'?'Letter':paper.toUpperCase())}
}

// Freeze only the captured pixels. Page scripts, simulation and user input keep running.
export async function sequence(page,plan,shots,PNG){
  let previous
  async function snap(step){
    const elapsedMs=Math.round(await page.evaluate(()=>performance.now()))
    const bytes=await page.screenshot({type:'png',clip:plan.clip,timeout:4500})
    const {width,height,data}=PNG.sync.read(bytes)
    let changedPct
    if(previous){
      let changed=0
      for(let i=0;i<data.length;i+=4)
        if(Math.max(Math.abs(data[i]-previous[i]),Math.abs(data[i+1]-previous[i+1]),Math.abs(data[i+2]-previous[i+2]))>=12)changed++
      changedPct=+(100*changed/(width*height)).toFixed(3)
    }
    previous=data
    shots.push({id:shots.length?'step'+shots.length:'start',width,height,step,elapsedMs,changedPct,png:bytes.toString('base64')})
  }
  await page.waitForTimeout(plan.delay)
  await snap({type:'start'})
  for(const step of plan.steps){
    if(step.type==='key'){
      await page.keyboard.down(step.key)
      try{await page.waitForTimeout(step.ms);await snap(step)}
      finally{await page.keyboard.up(step.key)}
      continue
    }
    if(step.type==='click')await page.mouse.click(...step.points)
    if(step.type==='hover')await page.mouse.move(...step.points)
    if(step.type==='type')await page.keyboard.type(step.text)
    if(step.type==='scroll')await page.mouse.wheel(0,step.dy)
    if(step.type==='drag'){
      const [x,y,toX,toY]=step.points
      await page.mouse.move(x,y)
      await page.mouse.down()
      await page.mouse.move(toX,toY,{steps:10})
      await page.mouse.up()
    }
    await page.waitForTimeout(step.ms??180)
    await snap(step)
  }
}
