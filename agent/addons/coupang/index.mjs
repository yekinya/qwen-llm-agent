import {shop} from '../_shared/shop.mjs'
const site={home:'https://www.coupang.com/', domains:['coupang.com','coupangcdn.com'],
    search:'input#headerSearchKeyword,input[name=q]', card:'li.search-product,li[class*="ProductUnit"],[data-product-id]',
    title:'.name,[class*="productName"],[class*="ProductName"]',price:'.price-value,[class*="PriceValue"],[class*="priceValue"]',
    link:'a[href*="/products/"]'}
export default request=>shop(site,request)
export {site}
