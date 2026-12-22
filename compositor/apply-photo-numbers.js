// Writes the lines of the tuner's Copy into the json of the photos.
//   node apply-photo-numbers.js lines.txt [folder to write to instead of this one]
// A line: <view id> pattern=341.4 x=0 y=0 size=152.7 (all but pattern are optional: left out = as it is in the json; rotation=<degrees> works too).
// The code that turns it into json is the tuner's own (numsOf, withNums).
const fs=require('fs'), path=require('path'), [,,file,out=__dirname]=process.argv, KEYS={ pattern:'p', x:'x', y:'y', size:'s', rotation:'a' };
const cut=(t,a,b)=>{ const i=t.indexOf(a), j=t.indexOf(b,i); if(i<0||j<0) throw new Error('not found: '+a); return t.slice(i,j); };
const page=fs.readFileSync(path.join(__dirname,'pattern-mockup.html'),'utf8'), tuner=fs.readFileSync(path.join(__dirname,'print-area-tuner.html'),'utf8');
const nothing=new Proxy(function(){},{ get:(t,k)=>k===Symbol.toPrimitive?()=>0:nothing, apply:()=>nothing });   // the page's canvases, not used here
const T=new Function('document',cut(page,'// ===== GARMENT DATA','// ===== END SHARED BLOCK =====')+cut(tuner,'  // ---- the numbers of one photo','  // ---- end of the numbers')+`
  return { views:Object.values(GARMENTS).flatMap(g=>[...g.flats,...g.models]), viewId, numsOf, withNums };`)(nothing);
const jobs=fs.readFileSync(file,'utf8').split(/\r?\n/).filter(l=>l.trim()).map(l=>{ const [id,...f]=l.trim().split(/\s+/), n={};
  const v=T.views.find(v=>T.viewId(v)===id); if(!v) throw new Error('no such photo: '+id);
  for(const x of f){ const [k,s]=x.split('='); if(!KEYS[k]||s===undefined||s===''||!isFinite(s)) throw new Error('cannot read "'+x+'" in: '+l); n[KEYS[k]]=+s; }
  if(!(n.p>0)) throw new Error('no pattern in: '+l); if('s' in n&&!(n.s>0)) throw new Error('size must be above 0 in: '+l); return { id, v, n }; });
for(const { id, v, n } of jobs){ const set=JSON.parse(fs.readFileSync(path.join(__dirname,v.json),'utf8')), was=T.numsOf(set), p=path.join(out,v.json);
  if(!was.s&&['x','y','s','a'].some(k=>n[k])) throw new Error(id+' has no body print');
  fs.mkdirSync(path.dirname(p),{ recursive:true }); fs.writeFileSync(p,JSON.stringify(T.withNums(set,{ ...was, ...n }))); console.log(id,JSON.stringify({ ...was, ...n })); }
