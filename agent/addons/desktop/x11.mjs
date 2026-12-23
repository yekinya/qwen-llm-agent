// Local X11 only. An XWayland client does not represent the Wayland desktop.
import {existsSync} from 'node:fs'

function unavailable(publicMessage){throw Object.assign(Error(),{publicMessage})}

export function linux(system,env=process.env,exists=existsSync){
  if(env.WAYLAND_DISPLAY||env.XDG_SESSION_TYPE==='wayland'||!/^:\d+(?:\.\d+)?$/.test(env.DISPLAY||''))
    unavailable('로컬 X11 세션이 필요합니다. Wayland와 원격 화면에서는 조작하지 않습니다.')
  const dialog='/usr/bin/zenity', mouse='/usr/bin/xdotool', capture='/usr/bin/import'
  const run=(...args)=>system(mouse,args.map(String)).toString().trim()
  return {
    inspect(){
      if(!exists(dialog)||!exists(mouse))unavailable('X11에서 zenity와 xdotool을 사용합니다. 두 도구를 확인하세요.')
      const [width,height]=run('getdisplaygeometry').split(/\s+/).map(Number)
      const focus=run('getactivewindow')
      if(!/^\d+$/.test(focus)||!width||!height)unavailable('현재 X11 창과 화면 크기를 확인하지 못했습니다.')
      return {screens:[{id:1,width,height,x:0,y:0}],focus,input:true,capture:exists(capture)}
    },
    confirm(description){
      system(dialog,['--question','--no-markup','--default-cancel','--timeout=40','--title=Qwen · 데스크탑',
        '--ok-label=한 번 허용','--cancel-label=취소','--text='+description],'',45000)
      return true
    },
    perform({op,points,focus,expires}){
      const [x,y,a,b]=points
      if(run('getactivewindow')!==focus||Date.now()>=expires)throw Error()
      if(op==='capture'){
        const data=system(capture,['-silent','-window','root','-crop',a+'x'+b+'+'+x+'+'+y,
          '-strip','-quality','88','jpeg:-'])
        if(data.length>=6000000)unavailable('미리보기 용량을 넘었습니다. 영역을 좁혀 주세요.')
        return {image:data.toString('base64')}
      }
      const move=['mousemove',x,y]
      if(op==='move')run(...move)
      else if(op==='drag'){
        try{run(...move,'mousedown',1,'sleep','0.1','mousemove',a,b)}
        finally{run('mouseup',1)}
      }else if(op==='scroll')run(...move,'click','--repeat',Math.abs(a),a>0?4:5)
      else if(op==='double-click')run(...move,'click','--repeat',2,'--delay',80,1)
      else if(op==='click'||op==='right-click')run(...move,'click',op==='click'?1:3)
      else throw Error()
      return {posted:true}
    },
    guidance:'X11 화면 캡처에 ImageMagick의 import가 필요합니다.',
  }
}
