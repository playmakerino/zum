#!/usr/bin/env node
// psd-pack-render.js (TRIAL, 2026-12-22) - render a package of psd-pack.py with the engine + of pattern-mockup.html.
//   node psd-pack-render.js <packdir> <Pattern file> <out.png> [Front file] [trim=#rrggbb] [flat]
// Both print files are whole pieces of fabric laid out like the PSD's own (one file = the smart object's Sz).
// flat = white photo in place of the mock: only the geometry is drawn (to compare with Photoshop's own layer pixels).
'use strict';
const fs=require('fs'), path=require('path'), { createCanvas, loadImage, Image, ImageData }=require('canvas');
const [,, dir, patF, out, ...rest]=process.argv, flat=rest.includes('flat'), trim=(rest.find(a=>a.startsWith('trim='))||'').slice(5), frontF=rest.find(a=>a!=='flat'&&!a.startsWith('trim='));
const html=fs.readFileSync(path.join(__dirname,'pattern-mockup.html'),'utf8'), src=html.slice(html.indexOf('// ===== GARMENT DATA'), html.indexOf('// ===== END SHARED BLOCK ====='));
const eng=new Function('document','Image','ImageData','createImageBitmap','fetch','window', src+'\nreturn {analyzeGarment,compose,printJob,hexToRgb,parseHex};')
  ({createElement:()=>createCanvas(1,1)}, Image, ImageData, async b=>loadImage(Buffer.from(await b.arrayBuffer())), (u,o)=>fetch(u,o), {});
const uri=(b,t)=>'data:image/'+t+';base64,'+b.toString('base64');
(async()=>{
  const set=JSON.parse(fs.readFileSync(path.join(dir,'set.json'))), [cw,ch]=set.canvas;
  for(const L of Object.values(set.panels)) L.layers=[{ name:'file', PtFl:{ Scl:L.Sz.Wdth/10, phase:{ Hrzn:0, Vrtc:0 } } }];   // the file as it is, corner on corner
  let mock=fs.readFileSync(path.join(dir,'mock.jpg')), mt='jpeg';
  if(flat){ const c=createCanvas(cw,ch), d=c.getContext('2d'); d.fillStyle='#fff'; d.fillRect(0,0,cw,ch); mock=c.toBuffer('image/png'); mt='png'; }
  const first=set.panels[1]||Object.values(set.panels)[0], spec={ mock:uri(mock,mt), map:uri(fs.readFileSync(path.join(dir,'map.png')),'png'), name:dir+(flat?'-flat':''), print:set, r:first.Sz.Wdth/cw };
  const pat=await loadImage(patF), front=frontF?await loadImage(frontF):pat, G=await eng.analyzeGarment(spec,true);
  const J=eng.printJob(G,spec,front,{ rest:{ pat } },null), disp=eng.compose(J.G,front,spec.r,trim?eng.hexToRgb(eng.parseHex(trim)):null,J.o);
  const c=createCanvas(cw,ch), d=c.getContext('2d'); d.imageSmoothingQuality='high'; d.drawImage(disp,0,0,cw,ch); fs.writeFileSync(out,c.toBuffer('image/png')); console.log(out,'engine',G.w+'x'+G.h);
})();
