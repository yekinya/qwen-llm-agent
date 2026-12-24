// A shop shaped like the ones the owner uses: a search box, a result list, a long product page whose
// "장바구니" button sits far below a header link of the same name, a confirm box after adding, and a cart.
import {createServer} from 'node:http'
const carts=new Map()   // sid → [product]
const sid=req=>/(?:^|; )sid=([a-f0-9]+)/.exec(req.headers.cookie||'')?.[1]
const header='<header><a href="/">숍</a> <form action="/search"><input name="q" placeholder="검색어" aria-label="검색어"><button>검색</button></form> <a href="/cart">장바구니</a></header>'
const page=(title,body)=>'<!doctype html><html lang="ko"><meta charset="utf-8"><title>'+title+'</title><body>'+header+'<main>'+body+'</main></body></html>'
const products=Array.from({length:12},(_,i)=>({no:1000+i,name:(i===0?'맑은샘 생수 2L 12병':'생수 상품 '+i)+'',price:9900+i*300}))
export const seen={adds:0,home:0}
export const shop=createServer((req,res)=>{
  const url=new URL(req.url,'http://x')
  let id=sid(req), cookie
  if(!id){id=[...crypto.getRandomValues(new Uint8Array(8))].map(b=>b.toString(16).padStart(2,'0')).join('');cookie='sid='+id+'; Path=/; HttpOnly'}
  const send=(status,text,type='text/html; charset=utf-8')=>{res.writeHead(status,{'Content-Type':type,...(cookie?{'Set-Cookie':cookie}:{})});res.end(text)}
  if(url.pathname==='/_adds')return send(200,String(seen.adds),'text/plain')
  if(url.pathname==='/')seen.home++
  if(url.pathname==='/')return send(200,page('숍','<h1>오늘의 상품</h1>'))
  if(url.pathname==='/search')return send(200,page(url.searchParams.get('q')+' - 검색','<h1>검색 결과</h1><ol>'+
    products.map(p=>'<li><a href="/products/'+p.no+'">'+p.name+'</a> '+p.price+'원</li>').join('')+'</ol>'))
  const product=/^\/products\/(\d+)$/.exec(url.pathname)
  if(product){
    const p=products.find(p=>p.no===+product[1])
    const filler=Array.from({length:120},(_,i)=>'<p>상세 설명 '+i+' · 이 상품은 깨끗한 물입니다. <a href="/products/'+(1000+i%12)+'">관련 상품 '+i+'</a></p>').join('')
    return send(200,page(p.name,'<h1>'+p.name+'</h1><p>'+p.price+'원</p>'+filler+
      '<div><button id="add">장바구니</button> <button>바로구매</button></div>'+
      '<script>document.getElementById("add").onclick=async()=>{await fetch("/cart/add?no='+p.no+'",{method:"POST"});if(confirm("장바구니에 담았습니다. 장바구니로 이동할까요?"))location.href="/cart"}</script>'))
  }
  if(url.pathname==='/cart/add'&&req.method==='POST'){
    seen.adds++
    const list=carts.get(id)||[];list.push(products.find(p=>p.no===+url.searchParams.get('no')));carts.set(id,list)
    return send(200,'{}','application/json')
  }
  if(url.pathname==='/cart'){
    const list=carts.get(id)||[]
    return send(200,page('장바구니','<h1>장바구니</h1>'+(list.length?'<ul>'+list.map(p=>'<li>'+p.name+' · '+p.price+'원</li>').join('')+'</ul>':'<p>장바구니에 담긴 상품이 없습니다.</p>')))
  }
  send(404,page('없음','<p>없는 페이지</p>'))
})
if(process.argv[1]&&import.meta.url==='file://'+process.argv[1])shop.listen(+process.env.PORT,'127.0.0.1',()=>console.log('ready'))
