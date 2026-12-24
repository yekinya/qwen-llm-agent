import {shop,searchPage} from '../_shared/shop.mjs'
import {integrated,naverSession} from '../_shared/naver.mjs'
const site={...naverSession,home:'https://shopping.naver.com/',
    search:'input[name=query],input[type=search],input[placeholder*="검색"]',
    card:'[class*="product_item"],[class*="product_list_item"],[class*="basicList_item"],[data-shp-contents-id]',
    title:'[class*="product_title"],[class*="product_link"],[class*="basicList_title"]',
    price:'[class*="price_num"],[class*="price_price"],[class*="price_area"]',
    link:'a[href*="shopping.naver.com"],a[href*="brand.naver.com"],a[href*="smartstore.naver.com"],a[href*="/catalog/"]'}

export async function products(page,site,source,filter,login){
  const direct=await searchPage(page,site,source,filter).catch(()=>({status:'검색창 또는 상품 목록 확인 실패',rows:[]}))
  if(direct.rows.length)return direct
  const body=await page.locator('body').innerText({timeout:800}).catch(()=>'')
  if(/verification|captcha|보안 확인|(?:접근|접속).{0,12}제한|자동입력|로봇/i.test(body)||/^HTTP (403|405|418|429)$/.test(direct.status))
    direct.status='쇼핑 접근 제한 · 브라우저에서 직접 확인 필요'
  else if(/서비스와 연결할 수 없|잠시 후 다시 확인/.test(body))direct.status='쇼핑 서비스 연결 실패'
  // Never silently downgrade an authenticated request or retry a challenge.
  if(login)return direct
  const result=await integrated(page,site,source,filter,true).catch(()=>({status:'통합검색 연결 실패',rows:[]}))
  return {status:direct.status+' / '+result.status,rows:result.rows}
}
export default request=>shop(site,request,products)
export {site}
