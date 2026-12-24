import {dictionary} from './config.mjs'

let vocabulary
// Unknown words must fit a reviewed interjection/reduplication pattern.
// Repetition alone is never evidence that a name is safe.
export function allowedExpression(word){
  if(typeof word!=='string'||!/^[가-힣ㄱ-ㅎ]{1,10}$/.test(word))return false
  if(!vocabulary){
    const {expressions,productive,blocked}=dictionary('lexicon')
    vocabulary={words:new Set(expressions),extra:new RegExp(productive),deny:new RegExp(blocked)}
  }
  return !vocabulary.deny.test(word) && (vocabulary.words.has(word)||vocabulary.extra.test(word))
}
