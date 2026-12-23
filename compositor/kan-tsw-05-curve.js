#!/usr/bin/env node
// kan-tsw-05-curve.js (2026-12-22) - KAN-TSW-05 (women-tshirt-5) alone: its curved body and chest were drawn by hand in Photoshop and live
// in kan-tsw-05-drawn.json (PRINT_KAN_TSW_05 of pattern-mockup-v2.html until 2026-12-23); the old map is flat there. Run between the two map-to-json steps:
//   node kan-tsw-05-curve.js <folder of map-to-json-dump.js> <outdir>   then   python map-to-json-fit.py <outdir> mock-json women-tshirt-5
// It takes the photo's samples and swaps the body's places on the print for those of the drawn surface, at the photo's own scale and centre.
'use strict';
const fs=require('fs'), path=require('path'), { createCanvas, Image, ImageData }=require('canvas'), [,, from, to]=process.argv, id='women-tshirt-5';
const run=(page,ret)=>{ const h=fs.readFileSync(path.join(__dirname,page),'utf8'), s=h.slice(h.indexOf('// ===== GARMENT DATA'),h.indexOf('// ===== END SHARED BLOCK ====='));
  return new Function('document','Image','ImageData','createImageBitmap','fetch','window',s+'\nreturn '+ret)({ createElement:()=>createCanvas(1,1) },Image,ImageData,0,0,{}); };
const drawn=JSON.parse(fs.readFileSync(path.join(__dirname,'kan-tsw-05-drawn.json'),'utf8')), eng=run('pattern-mockup.html','{ patchTable, xy:(T,W,x,y)=>{ uvXY(T,W,x,y); return [LX,LY]; } }');
const V=JSON.parse(fs.readFileSync(path.join(from,id+'.json'))), b=fs.readFileSync(path.join(from,id+'.bin')), a=new Float32Array(b.buffer.slice(b.byteOffset,b.byteOffset+b.length));
const L=drawn.panels[1], cw=drawn.canvas[0], T=eng.patchTable(L,cw,V.W,V.H,1), repeat=L.layers.find(l=>l.PtFl).PtFl.Scl*10, q=L.layers.find(l=>l.SoLd).SoLd.Trnf;
const c=[(q[0]+q[2])/2,(q[1]+q[7])/2], k=V.r*V.W/repeat; let at=0;
for(const p of V.panels) for(let i=0;i<p.n;i++,at+=4) if(p.k===1){ const e=eng.xy(T,V.W,a[at],a[at+1]); p.how='curved';
  a[at+2]=(e[0]*cw/V.W-c[0])*k+V.bc[0]; a[at+3]=(e[1]*cw/V.W-c[1])*k+V.bc[1]; }
fs.mkdirSync(to,{recursive:true}); fs.writeFileSync(path.join(to,id+'.json'),JSON.stringify(V)); fs.writeFileSync(path.join(to,id+'.bin'),Buffer.from(a.buffer));
