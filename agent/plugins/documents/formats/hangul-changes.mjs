import {diffChars} from 'diff'
import {changedRange} from './common.mjs'

// Apply independent edits from the end. Earlier offsets stay anchored to
// the original text and the engine keeps intervening runs and their styles.
export function paragraphChanges(before,after){
  if(before===after)return []
  const whole=changedRange(before,after)
  if(!whole.count||!whole.value)return [whole]
  const old=[...before].slice(whole.start,whole.start+whole.count).join('')
  // Bound diff work when the user replaces the entire paragraph.
  const parts=diffChars(old,whole.value,{maxEditLength:512})
  if(!parts)return [whole]
  const ranges=[]
  let offset=whole.start,current
  for(const part of parts){
    if(part.added||part.removed){
      if(!current){
        current={start:offset,count:0,value:''}
        ranges.push(current)
      }
      if(part.added)current.value+=part.value
      else current.count+=part.count
    }else current=undefined
    if(!part.added)offset+=part.count
  }
  return ranges.reverse()
}
