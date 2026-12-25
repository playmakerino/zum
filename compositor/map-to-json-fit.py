# map-to-json-fit.py (2026-12-22) - step 2 of turning the views placed by r / bc / br into json views.
#   python map-to-json-fit.py <dump dir of map-to-json-dump.js> <outdir> <garment,garment..>|--all
# The third argument is required: every json written replaces the one in <outdir>, and with it the numbers set in the tuner
# (apply-photo-numbers.js). --all = every view of the dump.
# Per view one set (same fields as psd-pack.py): each fabric panel = one smart object on a 4000 x 4800 print file, with a plain
# transform when the panel is flat, else one split warp over the part of the file the panel uses. `files` = what lies on the
# print files: Sz = Scl x 10, the size of the print file = of one repeat, the body print's box (1527 file px) per print position.
import sys, os, json, glob, math, numpy as np
from scipy.sparse import coo_matrix, vstack, identity, diags, bmat
from scipy.sparse.linalg import splu
if len(sys.argv)!=4 or not sys.argv[3].strip(', '): sys.exit('usage: python map-to-json-fit.py <dump dir> <outdir> <garment or view id,..>|--all   (name what to rewrite: a json written here loses the numbers set in the tuner)')
src,out=sys.argv[1:3]; only=None if sys.argv[3]=='--all' else [x for x in sys.argv[3].split(',') if x]; os.makedirs(out,exist_ok=True)
CW=1600; BOX=1527; BC=(2000,1890.5); AT=dict(default=(0,0),collar=(0,-.12),heart=(.2,-.25))   # canvas width of the set; body print box: size and centre on the Front file; AT: where each print position lies from there, share of BOX
NOBR={'romper':490,'blanket':380,'zipHoodie':380,'compressionSocks':340}   # products without a body print: size of one repeat, free choice
def files(panels):
    h=BOX/2
    return {'Front':[dict(name=n,SoLd=dict(Trnf=[round(BC[0]+dx*BOX+a*h,3) if i%2==0 else round(BC[1]+dy*BOX+a*h,3) for i,a in enumerate((-1,-1,1,-1,1,1,-1,1))])) for n,(dx,dy) in AT.items()]} if any(L['file']=='Front' for L in panels) else {}
def bern(t): a=1-t; return np.stack([a*a*a,3*t*a*a,3*t*t*a,t*t*t],1)
def basis(u,cuts):   # place on the file -> patch index, place in the patch
    n=len(cuts)-1; q=np.clip(np.searchsorted(cuts,u,side='right')-1,0,n-1); return q,(u-cuts[q])/(cuts[q+1]-cuts[q])
def design(u,v,cx,cy):
    nc=3*(len(cx)-1)+1; nr=3*(len(cy)-1)+1; qx,s=basis(u,cx); qy,t=basis(v,cy); bs,bt=bern(s),bern(t); N=len(u); r=np.arange(N)
    I=np.concatenate([r]*16); J=np.concatenate([(3*qy+i)*nc+3*qx+j for i in range(4) for j in range(4)]); D=np.concatenate([bt[:,i]*bs[:,j] for i in range(4) for j in range(4)])
    return coo_matrix((D,(I,J)),shape=(N,nc*nr)).tocsr(),nc,nr
def smooth(nc,nr):   # second differences of the control net, both ways and across
    g=np.arange(nc*nr).reshape(nr,nc); R=[]
    def add(rows,w):
        I=np.repeat(np.arange(rows[0][0].size),len(rows)); J=np.stack([a.ravel() for a,_ in rows],1).ravel(); D=np.tile([c*w for _,c in rows],rows[0][0].size)
        R.append(coo_matrix((D,(I,J)),shape=(rows[0][0].size,nc*nr)))
    if nc>2: add([(g[:,:-2],1),(g[:,1:-1],-2),(g[:,2:],1)],1)
    if nr>2: add([(g[:-2],1),(g[1:-1],-2),(g[2:],1)],1)
    add([(g[:-1,:-1],1),(g[:-1,1:],-1),(g[1:,:-1],-1),(g[1:,1:],1)],.7)
    return vstack(R).tocsr()
def ctrl(c): n=len(c)-1; return np.array([c[i//3]+(c[min(i//3+1,n)]-c[i//3])*(i%3)/3 for i in range(3*n+1)])
def slopes(u,v,x,y):   # file px per photo px around every sample (the samples lie on a grid): how far the print moves when the photo is off by one px
    d=np.min(np.diff(np.unique(np.round(x,3)))); I,J=np.round((x-x.min())/d).astype(int)+1,np.round((y-y.min())/d).astype(int)+1; at=np.full((J.max()+2,I.max()+2),-1); at[J,I]=np.arange(len(u)); G=np.zeros((len(u),2,2))
    for c,(a,b) in enumerate(((at[J,I-1],at[J,I+1]),(at[J-1,I],at[J+1,I]))):
        me=np.arange(len(u)); a,b=np.where(a<0,me,a),np.where(b<0,me,b); n=np.maximum((a!=me).astype(int)+(b!=me),1)*d
        for r,z in enumerate((u,v)): G[:,r,c]=(z[b]-z[a])/n
    U,s,Vt=np.linalg.svd(G); m=np.median(s[s>0]); J=np.linalg.pinv(G,rcond=.02); s=np.clip(s/m,.3,CAP); return (U*s[:,None,:])@Vt,J   # 1 = the panel's usual slope; J = photo px per file px
CAP=6
def beyond(u,v,x,y,J,a0,a1,b0,b1,pull):   # points of the file the panel does not reach: each hangs on the nearest point of the panel and runs on from it as the panel does there, pull times as far
    from scipy.spatial import cKDTree
    n=70; U,V=[z.ravel() for z in np.meshgrid(np.linspace(a0,a1,n),np.linspace(b0,b1,n))]; T=cKDTree(np.stack([u,v],1)); gap=3*np.median(T.query(np.stack([u,v],1),k=2)[0][:,1])
    d,j=T.query(np.stack([U,V],1),k=12); w=1/(d+gap/3); w/=w.sum(1)[:,None]; o=d[:,0]>gap; U,V,j,w=U[o],V[o],j[o],w[o]
    e=np.einsum('nkij,nkj->nki',J[j],np.stack([U[:,None]-u[j],V[:,None]-v[j]],2)); return U,V,(w*(x[j]+pull*e[:,:,0])).sum(1),(w*(y[j]+pull*e[:,:,1])).sum(1)
def fit(u,v,x,y,cx,cy,hold,pull,G,far=None):
    # The residual is weighed by G, so that what is kept small is the error of the print, not of the photo: near a silhouette the cloth
    # is squeezed and one px on the photo is many px of the print.
    # Where the panel does not reach, the mesh is led by hold (it runs on like the panel as a whole, its affine) or by far (see beyond),
    # which on a bent limb keeps it from folding back over the panel
    A,nc,nr=design(u,v,cx,cy); S=smooth(nc,nr); N=len(u); w=1e-3*N/(nc*nr); gu,gv=np.meshgrid(ctrl(cx),ctrl(cy)); g=np.arange(nc*nr).reshape(nr,nc)
    wt=(G**2).sum(1); m=np.asarray(A.power(2).T@wt.mean(1)).ravel(); free=1/(1+m/(np.percentile(m,90)*1e-3)); a=np.r_[g[:,:-1].ravel(),g[:-1].ravel()]; b=np.r_[g[:,1:].ravel(),g[1:].ravel()]; n=len(a); r=np.arange(n)
    q=np.sqrt(hold*N/(nc*nr)*free[a]*free[b]); D=coo_matrix((np.r_[-q,q],(np.r_[r,r],np.r_[a,b])),shape=(n,nc*nr)).tocsr(); cf=np.linalg.lstsq(np.stack([u,v,np.ones(N)],1),np.stack([x,y],1),rcond=None)[0]
    P=np.stack([gu.ravel(),gv.ravel(),np.ones(nc*nr)],1)@cf; R=w*(S.T@S)+D.T@D+1e-9*N*identity(nc*nr); xy=(G[:,:,0]*G[:,:,1]).sum(1)
    W=lambda d: A.T@diags(d)@A; M=bmat([[W(wt[:,0])+R,W(xy)],[W(xy),W(wt[:,1])+R]]).tocsc(); DD=D.T@D; F=[0,0]
    if far is not None:
        B,_,_=design(far[0],far[1],cx,cy); q=.1*N/len(far[0]); O=q*(B.T@B); M=(M+bmat([[O,None],[None,O]])).tocsc(); F=[q*(B.T@far[2]),q*(B.T@far[3])]
    s=splu(M).solve(np.r_[A.T@(wt[:,0]*x+xy*y)+DD@P[:,0]+F[0],A.T@(xy*x+wt[:,1]*y)+DD@P[:,1]+F[1]]); X,Y=s[:nc*nr],s[nc*nr:]; d=np.stack([A@X-x,A@Y-y],1)
    return X,Y,np.hypot(*np.einsum('nij,nj->ni',G,d).T),nc,nr
def cover(X,Y,cx,cy,u,v,x,y):   # share of the panel's points where another part of the mesh lies on top: a part turned over, or one from far away on the file
    from scipy.spatial import cKDTree
    n=260; gu=np.linspace(cx[0],cx[-1],n); gv=np.linspace(cy[0],cy[-1],n); U,V=[z.ravel() for z in np.meshgrid(gu,gv)]; A,_,_=design(U,V,cx,cy); px,py=A@X,A@Y
    a,b=px.reshape(n,n),py.reshape(n,n); det=np.gradient(a,axis=1)*np.gradient(b,axis=0)-np.gradient(a,axis=0)*np.gradient(b,axis=1)
    i=np.arange(0,len(u),max(1,len(u)//4000)); q=np.stack([x[i],y[i]],1); T=cKDTree(np.stack([px,py],1)); d,j=T.query(q,k=8); far=np.hypot(U[j]-u[i][:,None],V[j]-v[i][:,None])>.12*max(np.ptp(u),np.ptp(v)); bad=(far&(d<np.maximum(3,2*d[:,:1]))).any(1)
    mine=np.sign(det.ravel()[cKDTree(np.stack([U,V],1)).query(np.stack([u[i],v[i]],1))[1]].sum())
    over=det.ravel()*mine<-1e-3*np.median(np.abs(det))
    if over.any(): bad|=cKDTree(np.stack([px[over],py[over]],1)).query(q)[0]<2
    return float(bad.mean())
rows=[]
for f in sorted(glob.glob(src+'/*.json')):
    V=json.load(open(f))
    if only and V['g'] not in only and V['id'] not in only: continue
    raw=np.fromfile(f[:-4]+'bin',np.float32).reshape(-1,4).astype(float); W=V['W']; k0=CW/W
    scl=NOBR.get(V['g']) or round(BOX/V['BR']/10,1); s=V['r']*W/(scl*10)   # engine px per file px
    panels={}; at=0; rep=[]
    todo=[]
    for P in V['panels']: todo.append((P,raw[at:at+P['n']],False)); at+=P['n']
    if V['br'] and V['mode']!='none': todo.append((*todo[0][:2],True))   # a photo that had its own br: the body print is a smart object of its own, that much larger
    own=None
    for P,q,big in todo:
        k=P['k']; x,y=q[:,0]*k0,q[:,1]*k0
        body=k==1 and V['g'] not in NOBR and V['mode']!='none'
        o=(V['bc'] or P['c']) if body else (P['c'] if k==1 else (0,0)); c=BC if body else (2000,2400)
        z=s*V['br']/V['BR'] if big else s
        u=c[0]+(q[:,2]-o[0])/z; v=c[1]+(q[:,3]-o[1])/z
        L=dict(name=f'panel {k}',file='Front' if body else 'Pattern',Sz=dict(Wdth=4000,Hght=4800))
        # flat: photo = affine of the file
        A=np.stack([u,v,np.ones_like(u)],1); cf,_,_,_=np.linalg.lstsq(A,np.stack([x,y],1),rcond=None); e=np.hypot(*(A@cf-np.stack([x,y],1)).T)
        if e.max()<.05:
            T=(np.array([[0,0,1],[4000,0,1],[4000,4800,1],[0,4800,1]])@cf).ravel(); T=[round(float(a),3) for a in T]
            L.update(Trnf=T,nonAffineTransform=T,warp=dict(warpStyle='warpNone',bounds=dict(Top=0,Left=0,Btom=4800,Rght=4000),uOrder=4,vOrder=4)); err=e; size='flat'
        else:
            mu=.02*np.ptp(u)+20; mv=.02*np.ptp(v)+20; a0,a1,b0,b1=u.min()-mu,u.max()+mu,v.min()-mv,v.max()+mv; asp=(b1-b0)/(a1-a0); best=None; G,J=slopes(u,v,x,y)
            for hold,pull in ((1e-3,None),(1e-2,None),(1e-6,1),(1e-6,.5),(1e-6,.2),(1e-6,.05)):
                far=beyond(u,v,x,y,J,a0,a1,b0,b1,pull) if pull else None
                top=None
                for n in (1,2,3,4,6,8,11,15):   # patches along the short side and the long side, until the mesh follows the panel
                    gx,gy=(min(n,12),min(max(1,round(n*asp**.5)),20)) if asp>=1 else (min(max(1,round(n*asp**-.5)),20),min(n,12))
                    cx,cy=np.linspace(a0,a1,gx+1),np.linspace(b0,b1,gy+1); X,Y,e,nc,nr=fit(u,v,x,y,cx,cy,hold,pull,G,far); p=np.percentile(e,99)
                    if top is None or p<top[0]*.85: top=(p,X,Y,e,nc,nr,cx,cy,gx,gy)
                    if p<.35 and e.max()<1.5: break
                fold=cover(top[1],top[2],top[6],top[7],u,v,x,y); cost=top[0]+100*fold
                if best is None or cost<bc: best,bc,bf,bh=top,cost,fold,(hold,pull)
                if fold<.0005: break
            p,X,Y,err,nc,nr,cx,cy,gx,gy=best; size=f'{gx}x{gy}'; r=lambda a:[round(float(t),1) for t in a]
            X,Y=np.array(r(X)),np.array(r(Y)); l,rt,t,b=X.min(),X.max(),Y.min(),Y.max(); T=[float(z) for z in (l,t,rt,t,rt,b,l,b)]
            none=dict(warpStyle='warpNone',bounds=dict(Top=0,Left=0,Btom=4800,Rght=4000),uOrder=4,vOrder=4)
            L.update(Trnf=T,nonAffineTransform=T,warp=none,quiltWarp=dict(warpStyle='warpCustom',bounds=none['bounds'],uOrder=4,vOrder=4,deformNumRows=nr,deformNumCols=nc,
                customEnvelopeWarp=dict(quiltSliceX=dict(quiltSliceX=r(cx)),quiltSliceY=dict(quiltSliceY=r(cy)),meshPoints=dict(Hrzn=X.tolist(),Vrtc=Y.tolist()))))
        if big: own=L
        else: panels[k]=L
        rep.append(dict(fold=0 if size=='flat' else round(100*bf,2),hold=0 if size=='flat' else bh,k=k,how=P['how'],px=P['px'],mesh=size,p50=round(float(np.median(err)),2),p99=round(float(np.percentile(err,99)),2),max=round(float(err.max()),1),off2=round(100*float((err>2).mean()),2)))
    for L in [*panels.values(),*([own] if own else [])]: L['Sz']=dict(Wdth=round(scl*10,4),Hght=round(scl*12,4))   # the size of the print file; the mesh stays 4000 x 4800 (warp bounds)
    json.dump(dict(canvas=[CW,round(V['H']*k0)],files=files([*panels.values(),*([own] if own else [])]),panels=panels,**(dict(body=own) if own else {})),open(f'{out}/{V["id"]}.json','w'),separators=(',',':'))
    rows.append(dict(id=V['id'],g=V['g'],scl=scl,box=round((V['br'] or V['BR'])/V['BR'],3) if V['BR'] else None,panels=rep))
json.dump(rows,open(f"{out}/_fit-{(only[0]+"-"+str(len(only))) if only else "all"}.report","w"))
print(only,len(rows),'views')
