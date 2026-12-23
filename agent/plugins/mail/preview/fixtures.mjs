// Small, deterministic binary fixtures for the offline mail provider.
import {crc32,deflateSync} from 'node:zlib'

function u32(n){
  const bytes=Buffer.alloc(4)
  bytes.writeUInt32BE(n)
  return bytes
}
function chunk(type,bytes){
  const data=Buffer.concat([Buffer.from(type),bytes])
  return Buffer.concat([u32(bytes.length),data,u32(crc32(data))])
}

export function png(){
  const w=800,h=480
  const pixels=Buffer.alloc((w*3+1)*h)
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    const far=218+Math.sin(x/79)*44+Math.cos(x/36)*18
    const near=266+Math.sin(x/95-1)*40+Math.cos(x/44)*16
    const water=y>317
    const reflected=water?634-y+Math.sin(y*3)*4:y
    const sun=(x-529)**2+(y-142)**2<57**2
    const color=reflected>near?0x224658:reflected>far?0x799598:sun?0xe58151:0xf4e4c9
    const i=y*(w*3+1)+x*3+1
    const tint=water?Math.floor(20+Math.sin(y*2)*6):-Math.floor((317-y)/22)
    for(let c=0;c<3;c++)pixels[i+c]=Math.min(255,((color>>(16-c*8))&255)+tint)
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),
    chunk('IHDR',Buffer.concat([u32(w),u32(h),Buffer.from([8,2,0,0,0])])),
    chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]).toString('base64')
}

export function pdf(){
  const drawing='0.98 0.94 0.88 rg 0 0 400 560 re f\n0.16 0.32 0.36 rg 32 98 336 224 re f\nBT /F 32 Tf 32 462 Td (SPRING  /  03) Tj ET\n'
  const objects=['<< /Type /Catalog /Pages 2 0 R >>','<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 560] /Resources << /Font << /F 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>','<< /Length '+drawing.length+' >>\nstream\n'+drawing+'endstream']
  let data='%PDF-1.4\n', xref='xref\n0 6\n0000000000 65535 f \n'
  objects.forEach((item,i)=>{
    xref+=String(data.length).padStart(10,'0')+' 00000 n \n'
    data+=(i+1)+' 0 obj\n'+item+'\nendobj\n'
  })
  return Buffer.from(data+xref+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n'+data.length+'\n%%EOF\n').toString('base64')
}
