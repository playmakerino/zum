// Writes the lines of the tuner's Copy into the json of the photos.
//   node apply-photo-numbers.js lines.txt [folder to write to instead of this one]
// A line: <view id> file=51% default=0,0,37.5% collar=0,-0.12,37.5% heart=0.14,-0.13,38.25% (sizes in % of the body's mesh; <print position>=x,y,size; a position left out stays as
// it is in the json; a 4th number = rotation in degrees).
// The code that turns it into json is the tuner's own (numsOf, withNums).
// Every line is checked against its json before the first file is written: an error in any line leaves every json as it was.
const fs=require('fs'), path=require('path'), [,,file,out=__dirname]=process.argv;
const cut=(t,a,b)=>{ const i=t.indexOf(a), j=t.indexOf(b,i); if(i<0||j<0) throw new Error('not found: '+a); return t.slice(i,j); };
const page=fs.readFileSync(path.join(__dirname,'pattern-mockup.html'),'utf8'), tuner=fs.readFileSync(path.join(__dirname,'print-area-tuner.html'),'utf8');
const nothing=new Proxy(function(){},{ get:(t,k)=>k===Symbol.toPrimitive?()=>0:nothing, apply:()=>nothing });   // the page's canvases, not used here
const T=new Function('document',cut(page,'// ===== GARMENT DATA','// ===== END SHARED BLOCK =====')+cut(tuner,'  // ---- the numbers of one photo','  // ---- end of the numbers')+`
  return { views:Object.values(GARMENTS).flatMap(g=>[...g.flats,...g.models]), viewId, numsOf, withNums };`)(nothing);
const jobs=fs.readFileSync(file,'utf8').split(/\r?\n/).filter(l=>l.trim()).map(l=>{ const [id,...f]=l.trim().split(/\s+/), n={ at:{} };
  const v=T.views.find(v=>T.viewId(v)===id); if(!v) throw new Error('no such photo: '+id);
  for(const x of f){ const [k,s='']=x.split('='), t=s.split(','), at=k==='file'?0:2, a=t.map((q,i)=>i===at?(/^[\d.]+%$/.test(q)?+q.slice(0,-1):NaN):q===''?NaN:+q); if(!a.every(isFinite)||(k==='file'?a.length!==1:a.length<3||a.length>4||!(a[2]>0))) throw new Error('cannot read "'+x+'" (sizes need a %; a line without % is from before 2026-12-23, when 400 was the whole mesh: divide by 4) in: '+l);
    if(k==='file') n.p=a[0]; else n.at[k]={ x:a[0], y:a[1], s:a[2], ...(a.length>3?{ a:a[3] }:{}) }; }
  if(!(n.p>0)) throw new Error('no file size in: '+l); return { id, v, n }; });
const todo=new Map();   // file to write -> its new text (a photo named on two lines: the second line goes on from the first)
for(const { id, v, n } of jobs){ const p=path.join(out,v.json), set=JSON.parse(todo.has(p)?todo.get(p).text:fs.readFileSync(path.join(__dirname,v.json),'utf8')), was=T.numsOf(set);
  for(const k in n.at){ if(!was.at[k]) throw new Error(id+' has no print position "'+k+'"'); n.at[k]={ ...was.at[k], ...n.at[k] }; }
  const now={ p:n.p, at:{ ...was.at, ...n.at } };
  todo.set(p,{ id, now, text:JSON.stringify(T.withNums(set,now)) }); }
for(const [p,{ id, now, text }] of todo){ fs.mkdirSync(path.dirname(p),{ recursive:true }); fs.writeFileSync(p,text); console.log(id,JSON.stringify(now)); }
