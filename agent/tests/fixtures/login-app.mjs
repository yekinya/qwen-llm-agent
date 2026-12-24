// A small local app with a real login: form POST, session cookie, menus, a list page.
import {createServer} from 'node:http'
import {appendFileSync} from 'node:fs'
const sessions=new Set()
const page=(title,body)=>`<!doctype html><html lang="ko"><meta charset="utf-8"><title>${title}</title><body>${body}</body></html>`
const nav='<nav><a href="/dashboard">대시보드</a> <a href="/orders">주문 관리</a> <form method="post" action="/logout" style="display:inline"><button>로그아웃</button></form></nav>'
const server=createServer(async (req,res)=>{
  const url=new URL(req.url,'http://x'), sid=/sid=(\w+)/.exec(req.headers.cookie||'')?.[1]
  const authed=sessions.has(sid)
  let body=''; for await(const c of req)body+=c
  const send=(code,html,headers={})=>{res.writeHead(code,{'Content-Type':'text/html; charset=utf-8',...headers});res.end(html)}
  if(url.pathname==='/login'&&req.method==='POST'){
    const f=new URLSearchParams(body)
    if(process.env.LOGFILE)appendFileSync(process.env.LOGFILE,'login attempt user-length='+(f.get('user')||'').length+'\n')
    if(f.get('user')===process.env.APP_USER&&f.get('password')===process.env.APP_PASSWORD){
      const id=Math.random().toString(36).slice(2); sessions.add(id)
      return send(303,'',{'Set-Cookie':'sid='+id+'; HttpOnly; Path=/','Location':'/dashboard'})
    }
    return send(401,page('로그인','<p role="alert">아이디 또는 비밀번호가 올바르지 않습니다.</p><a href="/login">다시</a>'))
  }
  if(url.pathname==='/logout'&&req.method==='POST'){sessions.delete(sid);return send(303,'',{'Location':'/login'})}
  if(url.pathname==='/login'||url.pathname==='/')return send(200,page('로그인',
    '<h1>관리자 로그인</h1><form method="post" action="/login"><label>아이디 <input name="user"></label><label>비밀번호 <input name="password" type="password"></label><button>로그인</button></form>'))
  if(!authed)return send(303,'',{'Location':'/login'})
  if(url.pathname==='/dashboard')return send(200,page('대시보드',nav+'<h1>대시보드</h1><p class="welcome">환영합니다</p>'))
  if(url.pathname==='/orders')return send(200,page('주문 관리',nav+'<h1>주문 관리</h1><table><tr><th>번호</th><th>상품</th></tr>'+
    Array.from({length:10},(_,i)=>`<tr><td>${i+1}</td><td>상품 ${i+1}</td></tr>`).join('')+'</table><p class="total">합계 10건</p>'))
  send(404,page('없음','<h1>404</h1>'))
})
server.listen(+process.env.PORT,'127.0.0.1',()=>console.log('listening '+process.env.PORT))
