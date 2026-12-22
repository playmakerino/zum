#!/usr/bin/env node
// map-to-json-dump.js (2026-12-22) - step 1 of turning the views placed by r / bc / br into json views: where the engine puts the print.
// The page is the last one that still had the numbers: git show 538ebd2:compositor/pattern-mockup.html > old.html
//   node map-to-json-dump.js <page.html with r/bc/br> <outdir> [garment,garment..]
// Per view: <id>.json (scale, body box, centre of every panel) + <id>.bin (Float32 x, y, LX, LY of the panels' pixels).
'use strict';
const fs=require('fs'), path=require('path'), os=require('os'), { createCanvas, loadImage, Image, ImageData }=require('canvas');
const [,, page, out, only]=process.argv; fs.mkdirSync(out,{recursive:true});
const html=fs.readFileSync(page,'utf8'), src=html.slice(html.indexOf('// ===== GARMENT DATA'), html.indexOf('// ===== END SHARED BLOCK ====='));
const eng=new Function('document','Image','ImageData','createImageBitmap','fetch','window', src+'\nreturn {GARMENTS,POSITIONS,viewId,analyzeGarment,buildQuads,panelExtents,bodyBr,bodyMode,xy:(G,k,x,y)=>{localXY(G,k,x,y);return [LX,LY];}};')
  ({createElement:()=>createCanvas(1,1)}, Image, ImageData, async b=>loadImage(Buffer.from(await b.arrayBuffer())), (u,o)=>fetch(u,o), {});
const A=path.join(os.tmpdir(),'zum-regress-assets'); fs.mkdirSync(A,{recursive:true});
async function get(url){ const p=path.join(A,url.split('/').pop().replace(/\?v=/,'_v')), png=/\.png/.test(url);
  if(!fs.existsSync(p)){ const r=await fetch(png?url+'&format=png':url,{headers:{Accept:'image/png'}}); if(!r.ok) throw new Error(url); fs.writeFileSync(p,Buffer.from(await r.arrayBuffer())); }
  return 'data:image/'+(png?'png':'jpeg')+';base64,'+fs.readFileSync(p).toString('base64'); }
(async()=>{ for(const g of Object.keys(eng.GARMENTS)){ if(only&&!only.split(',').includes(g)) continue; const D=eng.GARMENTS[g], ref=D.flats[D.bodyRef||0];
  const load=async(v,m)=>eng.analyzeGarment({...v,mock:await get(v.mock),map:await get(v.map)},m), BR=ref?eng.bodyBr(await load(ref,false),ref.r):0;
  for(const [v,m] of [...D.flats.map(v=>[v,false]),...D.models.map(v=>[v,true])]){ if(v.print) continue;
    const G=await load(v,m), W=G.w, H=G.h, id=eng.viewId(v); G.H=eng.buildQuads(G.mapQuads,W,H,G); const e=G.H?eng.panelExtents(G):G.ext, mode=eng.bodyMode(G,v);
    const bcAt=bc=>bc?eng.xy(G,1,bc[0]*W,bc[1]*H):null, pos={}; for(const p in eng.POSITIONS){ const o=eng.POSITIONS[p].views&&eng.POSITIONS[p].views[id]; if(o) pos[p]=bcAt(o.bc); }
    const P=[], buf=[]; const {ids,ebox:[x0,y0,x1,y1]}=G, EW=x1-x0+1;
    for(let k=1;k<=8;k++){ if(!(e.n[k]>0)) continue; const st=Math.max(1,Math.floor(Math.sqrt(e.n[k]/12000))), a=[];
      for(let y=y0;y<=y1;y+=st) for(let x=x0;x<=x1;x+=st) if(ids[(y-y0)*EW+x-x0]===k){ const q=eng.xy(G,k,x,y); a.push(x,y,q[0],q[1]); }
      P.push({ k, n:a.length/4, px:e.n[k], how:(G.H&&G.H[k]?'quad':'')+(G.fans&&G.fans[k]?'fan':'')+(G.axes[k]?'axis':'')||'flat', c:[e.sx[k]/e.n[k],e.sy[k]/e.n[k]] }); buf.push(Float32Array.from(a)); }
    fs.writeFileSync(path.join(out,id+'.bin'),Buffer.concat(buf.map(b=>Buffer.from(b.buffer)))); fs.writeFileSync(path.join(out,id+'.json'),JSON.stringify({ id, g, W, H, r:v.r, br:v.br||null, BR, mode:v.bc&&v.bc[0]>2?'none':mode, bc:v.bc&&v.bc[0]<=2?bcAt(v.bc):null, pos, panels:P })); }
  console.log(g,'BR',BR.toFixed(4)); } })().catch(e=>{ console.error(e); process.exit(1); });
