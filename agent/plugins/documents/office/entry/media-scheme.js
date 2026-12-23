// Slide pictures arrive as genoffice-slide-media://archive/<id>?mime=… URLs that
// the Electron main process serves. A browser refuses those for CORS-mode loads
// (the slide renderer sets crossOrigin), so map them to the window's own origin,
// where the host answers with the same main-process handler.
const scheme='genoffice-slide-media:'
const map=value=>typeof value==='string'&&value.startsWith(scheme)
  ?location.origin+'/__slide-media/'+encodeURIComponent(value):value
const src=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,'src')
Object.defineProperty(HTMLImageElement.prototype,'src',{...src,set(value){src.set.call(this,map(value))}})
const setAttribute=Element.prototype.setAttribute
Element.prototype.setAttribute=function(name,value){
  return setAttribute.call(this,name,/^(?:src|href|xlink:href)$/i.test(name)?map(value):value)
}
const setAttributeNS=Element.prototype.setAttributeNS
Element.prototype.setAttributeNS=function(ns,name,value){
  return setAttributeNS.call(this,ns,name,/(?:^|:)href$/i.test(name)?map(value):value)
}
const fetch=window.fetch
window.fetch=(input,init)=>fetch(typeof input==='string'?map(input):input instanceof URL?map(input.href):input,init)
