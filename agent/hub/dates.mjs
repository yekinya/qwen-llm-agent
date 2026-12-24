// Spoke results carry epoch numbers (date: 1797047366000) and UTC strings.
// The model misread them in a live run (12-12 reported as 12-19), so the
// model-facing view shows the owner's local time with its offset instead.
// The ISO form stays valid input for since/until on the way back.
const dateKey=/^(?:date|at|start|end|due|[a-z_]*_at)$/

function pad(n){return String(n).padStart(2,'0')}

export function localIso(ms){
  const d=new Date(ms)
  const offset=-d.getTimezoneOffset()
  const sign=offset>=0?'+':'-'
  const abs=Math.abs(offset)
  return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+'T'+
    pad(d.getHours())+':'+pad(d.getMinutes())+':'+pad(d.getSeconds())+sign+pad(Math.floor(abs/60))+':'+pad(abs%60)
}

function convert(key,value){
  if(!dateKey.test(key))return value
  if(typeof value==='number'&&Number.isFinite(value)){
    // 2001-09-09 .. 2100-01-01, in milliseconds or seconds.
    if(value>=1e12&&value<4.1e12)return localIso(value)
    if(value>=1e9&&value<4.1e9)return localIso(value*1000)
    return value
  }
  if(typeof value==='string'&&/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?Z$/.test(value)){
    const ms=Date.parse(value)
    return Number.isFinite(ms)?localIso(ms):value
  }
  return value
}

export function localizeDates(data){
  return JSON.parse(JSON.stringify(data,(key,value)=>{
    // MCP repeats structuredContent as JSON text in content[].text.
    if(key==='text'&&typeof value==='string'&&/^\s*[\[{]/.test(value)){
      let parsed
      try{parsed=JSON.parse(value)}catch{}
      if(parsed)return JSON.stringify(parsed,(k,v)=>convert(k,v))
    }
    return convert(key,value)
  }))
}
