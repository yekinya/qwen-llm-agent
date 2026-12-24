import {shop} from '../_shared/shop.mjs'
import {integrated,naverSession} from '../_shared/naver.mjs'

export default request=>shop(naverSession,request,(page,site,id,filter)=>integrated(page,site,id,filter,false))
