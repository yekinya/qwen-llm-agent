// Shared by the hub and the CLI display path. The capture keeps whole
// addresses at odd indices when splitting text for delivery.
export const addressToken=/(?<![\w.%+-])(u[a-z2-7]{8}@(?:[\w-]+\.)+[a-z]{2,63}\b)/gi
const unfinished=/(?<![\w.%+-])u(?:[a-z2-7]{0,8}|[a-z2-7]{8}@[\w.-]*)$|[\uD800-\uDBFF]$/i

export class AddressStream {
  #tail=''
  #left=''

  push(part,final=false){
    // Even a complete-looking domain can grow in the next delta. Retain
    // left context too, so a split inside a longer local part isn't a match.
    const text=this.#left+this.#tail+part
    const end=final?text.length:(unfinished.exec(text)?.index??text.length)
    this.#tail=text.slice(end)
    const ready=text.slice(0,end)
    const parts=ready.split(addressToken)
    parts[0]=parts[0].slice(this.#left.length)
    this.#left=!final && /[\w.%+-]$/.test(ready)?'x':''
    return parts
  }
}
