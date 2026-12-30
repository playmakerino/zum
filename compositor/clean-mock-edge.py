# Remove the white fringe of a garment from its mock, along the edge of its map (2x the mock).
#   python clean-mock-edge.py <mock.jpg> <map.png> <out.jpg>
# In the photo the white fabric bleeds 1-3 px into the background: a dark print leaves it as a white line, and growing the map
# instead turns it into a dark line on light prints. So the pixels just outside the map take the background colour next to them,
# and the pixels just inside take the fabric next to them.
import sys,numpy as np
from PIL import Image
from scipy import ndimage as N
mock,mp,out=sys.argv[1:4]; OUT,INN,FAR=3,2,4   # px cleaned outside / inside the map edge; max extra distance to the source pixel
m=np.asarray(Image.open(mock).convert('RGB')).astype(float); H,W=m.shape[:2]
M=np.asarray(Image.open(mp).convert('L'))>0; assert M.shape==(2*H,2*W)
c=M.reshape(H,2,W,2).mean((1,3)); fab=c==1; bg=c==0
r=m.copy()
do=N.distance_transform_edt(~fab); di=N.distance_transform_edt(fab)
def fill(target,src):
    d,(iy,ix)=N.distance_transform_edt(~src,return_indices=True)
    t=target&(d<=FAR+2); r[t]=m[iy[t],ix[t]]; return t.sum(),(target&~t).sum()
print(fill(~fab&(do<=OUT),bg&(do>OUT)), fill(fab&(di<=INN),fab&(di>INN)))
Image.fromarray(r.round().astype('uint8')).save(out,quality=95,subsampling=0)
