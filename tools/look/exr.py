import OpenEXR, numpy as np
def load(p):
    with OpenEXR.File(p) as f:
        ch=f.channels()
        k=next(iter(ch))
        a=ch[k].pixels
        if a.ndim==3: return a[...,:3].astype(np.float32)          # RGB
        return np.stack([ch[c].pixels for c in ('R','G','B')],-1).astype(np.float32)
