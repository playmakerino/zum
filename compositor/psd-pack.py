# psd-pack.py (TRIAL, 2026-12-22) - a Photoshop mockup (.psd) -> a light package: mock.jpg + map.png + set.json.
#   python psd-pack.py <mockup.psd> <outdir>
# The uploaded pattern always fits the print file (Sz, 4000 x 4800), as when the content of the smart object is replaced in Photoshop.
# Expected PSD (its layers, or those of its one artboard): the photo at the bottom, then one or more groups (group mask = the
# outline of what is in it) holding one smart object per fabric panel (own layer mask, or none = all of the group) and
# flat-colour smart objects for the trim, then the shading layers above the groups. The print files may be linked files. Colour, shading and folds are the engine's job, so the shading layers are left out.
#   mock.jpg  every visible layer below the first group
#   map.png   which layer is on top at each pixel: R = panel id x 20, 9 = trim, 0 = outside the garment
#   set.json  per panel the smart object's own Photoshop fields (Sz, Trnf, nonAffineTransform, warp, quiltWarp) + its file name;
#             files = on Front, the body print's box per print position (set it by eye in print-area-tuner.html)
# Anything in a group this cannot carry over stops the run with the name of the layer.
import sys, os, io, json, numpy as np
from PIL import Image
from psd_tools import PSDImage
sys.stdout.reconfigure(encoding='utf-8',errors='backslashreplace')   # layer names outside the console's code page must not stop the report below
src,out=sys.argv[1:3]; os.makedirs(out,exist_ok=True); Image.MAX_IMAGE_PIXELS=None
p=PSDImage.open(src); W,H=p.size
def fail(l,why): sys.exit(f'layer "{l.name}": {why}')
def conv(v):   # Photoshop descriptor -> plain JSON
    n=type(v).__name__
    if n=='UnitFloats': return [round(float(x),3) for x in v]
    if hasattr(v,'items'): return {k.decode().strip():conv(x) for k,x in v.items()}
    if n=='List': return [conv(x) for x in v]
    if n=='Enumerated': return v.enum.decode() if isinstance(v.enum,bytes) else getattr(v.enum,'name',str(v.enum))
    v=getattr(v,'value',v); return round(v,3) if isinstance(v,float) else v
def frame(im,l,t,bg=0):
    c=Image.new('L',(W,H),bg); c.paste(im,(l,t)); return np.asarray(c)
def mask(l):
    m=l.mask
    if not m or m.disabled: return np.full((H,W),255,np.uint8)
    if m.parameters and any(getattr(m.parameters,a,None) not in (None,0,255) for a in ('user_mask_density','user_mask_feather','vector_mask_density','vector_mask_feather')): fail(l,'mask with density or feather')
    return frame(m.topil().convert('L'),m.bbox[0],m.bbox[1],m.background_color)
order=list(p)
if len(order)==1 and order[0].kind=='artboard':
    if tuple(order[0].bbox)!=(0,0,W,H): sys.exit(f'the artboard {order[0].bbox} is not the whole document')
    order=list(order[0])
groups=[l for l in order if l.is_group() and l.visible]
if not groups: sys.exit('no visible group')
at=[order.index(g) for g in groups]; below=order[:at[0]]; above=order[at[-1]+1:]
for l in order[at[0]:at[-1]]:
    if l.visible and l not in groups: fail(l,'between two groups')
for g in groups:
    if g.blend_mode.name not in ('PASS_THROUGH','NORMAL') or g.opacity!=255: fail(g,'group blend mode / opacity')
    if g.has_vector_mask(): fail(g,'vector mask')
base=Image.new('RGBA',(W,H),(255,255,255,255))
for l in below:
    if not l.visible: continue
    if l.blend_mode.name!='NORMAL' or l.opacity!=255: fail(l,'photo layers must be Normal, 100%')
    c=Image.new('RGBA',(W,H)); c.paste(l.topil().convert('RGBA'),(l.left,l.top)); base=Image.alpha_composite(base,c)
ids=np.zeros((H,W),np.uint8); panels={}; free=[2,3,4,5,7,8]; trim=[]; loose=[]
stem=lambda f: os.path.splitext(f)[0]
is_body=lambda f: stem(f)=='Front'   # the one rule for the body's print file: the panel id below and `files` both go by it (the engine looks the box up by this exact name)
for g,l in [(g,l) for g in groups for l in g]:   # bottom to top: a later layer covers the ones under it
    if not l.visible: continue
    if l.kind!='smartobject': fail(l,f'{l.kind} layer, only smart objects can be carried over')
    if l.blend_mode.name!='NORMAL' or l.opacity!=255: fail(l,'blend mode / opacity')
    if l.clipping: fail(l,'clipping mask')
    if l.has_effects() and any(e.enabled for e in l.effects): fail(l,'layer effect')
    if l.has_vector_mask(): fail(l,'vector mask')
    d=next((conv(b.data.data) for b in l.tagged_blocks.values() if type(b.data).__name__=='SmartObjectLayerData'),None)
    if d is None: fail(l,'no smart object data')
    if d.get('filterFX'): fail(l,'smart filter')
    if l.smart_object.kind=='data': art=np.asarray(Image.open(io.BytesIO(l.smart_object.data)).convert('RGB').resize((64,64))).reshape(-1,3)
    else: a=np.asarray(l.topil().convert('RGBA')); art=a[a[...,3]==255][::97,:3]   # a linked file is not in the PSD: the layer's own pixels
    if art.std(0).max()<3: k=9; trim.append(l.name)   # one flat colour = trim
    else:
        if is_body(l.smart_object.filename) and 1 not in panels: k=1   # the body: takes the artwork file
        elif free: k=free.pop(0)
        else: fail(l,'more than 7 fabric panels')
        if not is_body(l.smart_object.filename) and stem(l.smart_object.filename).lower().startswith('front'): loose.append((l.name,l.smart_object.filename))
        panels[k]=dict(name=l.name,file=l.smart_object.filename,**{f:d[f] for f in ('Sz','Trnf','nonAffineTransform','warp','quiltWarp') if f in d})
    ids[(mask(l)>=128)&(mask(g)>=128)]=k
base.convert('RGB').save(f'{out}/mock.jpg',quality=92,subsampling=0)
Image.fromarray(np.repeat((ids*20)[...,None],3,2)).save(f'{out}/map.png',optimize=True)
files={'Front':[dict(name=k,SoLd=dict(Trnf=[x-763.5,y-763.5,x+763.5,y-763.5,x+763.5,y+763.5,x-763.5,y+763.5])) for k,x,y in (('default',2000,1890.5),('collar',2000,1707.26),('heart',2305.4,1508.75))]} if any(is_body(L['file']) for L in panels.values()) else {}
json.dump(dict(canvas=[W,H],files=files,panels=panels),open(f'{out}/set.json','w'),separators=(',',':'))
print(os.path.basename(src),f'{os.path.getsize(src)/1e6:.0f} MB ->',', '.join(f'{f} {os.path.getsize(out+"/"+f)/1024:.0f} KB' for f in ('mock.jpg','map.png','set.json')))
for k,v in panels.items(): print('  panel',k,v['name'],'<-',v['file'],int((ids==k).sum()),'px')
for n,f in loose: print(f'  WARNING "{n}": its print file "{f}" looks like the body file but is not named exactly Front, so it is packed as a plain panel without a body print box. Rename the file to Front and run again')
if 1 not in panels: print('  WARNING no body: no print file is named Front. Right for a photo without a body (socks); else ask the designer to name the body file Front')
if not trim: print('  WARNING no trim: no smart object in one flat colour')
print('  trim:',trim,int((ids==9).sum()),'px | left out (shading):',[l.name for l in above if l.visible])
