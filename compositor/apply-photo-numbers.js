// Writes the lines of the tuner's Copy into the json of the photos.
//   node apply-photo-numbers.js lines.txt [folder to write to instead of this one]
// A line: <view id> pattern=341.4 x=0 y=0 size=152.7 rotation=0. The code that turns it into json is the tuner's own (applyOwn).
const fs=require('fs'), path=require('path'), [,,file,out=__dirname]=process.argv;
const cut=(t,a,b)=>{ const i=t.indexOf(a), j=t.indexOf(b,i); if(i<0||j<0) throw new Error('not found: '+a); return t.slice(i,j); };
const page=fs.readFileSync(path.join(__dirname,'pattern-mockup.html'),'utf8'), tuner=fs.readFileSync(path.join(__dirname,'print-area-tuner.html'),'utf8');
const nothing=new Proxy(function(){},{ get:(t,k)=>k===Symbol.toPrimitive?()=>0:nothing, apply:()=>nothing });   // the page's canvases, not used here
const T=new Function('document',cut(page,'// ===== GARMENT DATA','// ===== END SHARED BLOCK =====')+`
  const fmt=(n,d)=>+(+n).toFixed(d), RAW=new Map(), rawKey=v=>v.json, GOF=new Map(); for(const g in GARMENTS) for(const v of [...GARMENTS[g].flats,...GARMENTS[g].models]) GOF.set(v,g);
  const gOf=v=>GOF.get(v), OWN0={ z:1, x:0, y:0, s:1, a:0 };
`+cut(tuner,'  const sizeOf=','\n')+'\n'+cut(tuner,'  const sameOwn=','\n')+'\n'+cut(tuner,'  const cornersOf=','  function ownOf')+cut(tuner,'  function applyOwn','  const uploaded=')+cut(tuner,'  function baseSizes','\n\n')+`
  return { views:[...GOF.keys()], viewId, RAW, baseSizes, applyOwn, fmt };`)(nothing);
const jobs=fs.readFileSync(file,'utf8').split(/\r?\n/).filter(l=>l.trim()).map(l=>{ const [id,...f]=l.trim().split(/\s+/), n=Object.fromEntries(f.map(x=>x.split('=')).map(([k,v])=>[k,+v]));
  const v=T.views.find(v=>T.viewId(v)===id); if(!v) throw new Error('no such photo: '+id); for(const k of ['pattern','x','y','size','rotation']) if(!isFinite(n[k])) throw new Error('no '+k+' in: '+l); return { id, v, n }; });
for(const { id, v, n } of jobs){ const set=JSON.parse(fs.readFileSync(path.join(__dirname,v.json),'utf8')); T.RAW.set(v.json,set); const B=T.baseSizes(v), near=x=>Math.abs(x-1)<1e-4?1:x;
  const o={ z:near(T.fmt(n.pattern/B.z,5)), x:n.x, y:n.y, s:near(T.fmt(n.size/B.s,5)), a:n.rotation }, p=path.join(out,v.json);
  fs.mkdirSync(path.dirname(p),{ recursive:true }); fs.writeFileSync(p,JSON.stringify(T.applyOwn(set,o))); console.log(id,JSON.stringify(o)); }
