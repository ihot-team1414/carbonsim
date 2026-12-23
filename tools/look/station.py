# Tread rubber and scratches on the charge station. One leaf is 1.22 m across the hinge by 2.44 m.
import cv2, numpy as np
rng=np.random.default_rng(8); W,H=1024,1024            # u along the driving direction (1.93 m), v across (2.44 m)
pxu,pxv=W/1.93,H/2.44
rub=np.zeros((H,W),np.float32); scr=np.zeros((H,W),np.float32)
def noise(cu,cv_,seed,o=4):
    r=np.random.default_rng(seed); out=np.zeros((H,W),np.float32); a=1
    for k in range(o):
        g=r.normal(0,1,(int(cv_*2**k)+3,int(cu*2**k)+3)).astype(np.float32); out+=a*cv2.resize(g,(W,H),interpolation=cv2.INTER_CUBIC); a*=.6
    return out
# Rows of spinning wheels: short dark dabs dragged along the direction of travel.
for _ in range(2600):
    cu,cv0=rng.beta(1.1,1.1)*W,np.clip(rng.normal(.5,.27),.02,.98)*H
    L=rng.gamma(2.2,.045)*pxu; w=rng.uniform(.008,.034)*pxv; a=rng.normal(0,.13)+(rng.random()<.12)*rng.uniform(-1,1)
    amp=rng.choice([.12,.3,.6],p=[.55,.33,.12]); m=np.zeros((H,W),np.float32) if False else None
    x0,x1=int(max(0,cu-L-4)),int(min(W,cu+L+4)); y0,y1=int(max(0,cv0-L*abs(np.sin(a))-w-4)),int(min(H,cv0+L*abs(np.sin(a))+w+4))
    if x1<=x0 or y1<=y0: continue
    yy,xx=np.mgrid[y0:y1,x0:x1]; dx,dy=xx-cu,yy-cv0; s=dx*np.cos(a)+dy*np.sin(a); t=-dx*np.sin(a)+dy*np.cos(a)
    e=np.clip((L-np.abs(s))/(L*.45),0,1)*np.clip((w*.5-np.abs(t))/1.6+.5,0,1)
    rub[y0:y1,x0:x1]+=amp*e
grain=np.clip(.62+.55*noise(12,190,3,3),0,1.5); patch=np.clip(.75+.6*noise(4,5,4,4),.1,1.7)
# Countless short scuffs, a few millimetres wide, fill in between the big ones.
fine=np.zeros((H,W),np.uint8)
for _ in range(26000):
    x,y=rng.uniform(0,W),rng.uniform(0,H); a=rng.normal(0,.3) if rng.random()<.8 else rng.uniform(0,3.1); L=rng.gamma(1.6,7)
    p0=(int(8*(x-L*np.cos(a))),int(8*(y-L*np.sin(a)))); p1=(int(8*(x+L*np.cos(a))),int(8*(y+L*np.sin(a))))
    cv2.line(fine,p0,p1,int(rng.choice([45,110,210],p=[.6,.3,.1])),int(rng.choice([1,2],p=[.75,.25])),cv2.LINE_AA,3)
rub=rub*.8+fine.astype(np.float32)/255*1.25
rub=1-np.exp(-rub*1.15*grain*patch)
canvas=np.zeros((H,W),np.uint8)
for _ in range(1500):
    x,y=rng.uniform(0,W),rng.uniform(0,H); a=rng.normal(0,.5) if rng.random()<.7 else rng.uniform(0,3.1); L=rng.gamma(2,45); k=rng.normal(0,.0045); pts=[]
    for i in range(int(L/5)+2): pts.append((x,y)); x+=5*np.cos(a); y+=5*np.sin(a); a+=5*k
    cv2.polylines(canvas,[np.int32(np.array(pts)*8)],False,int(rng.choice([50,110,220],p=[.6,.3,.1])),1,cv2.LINE_AA,3)
haze=np.clip(.45+.3*noise(5,6,12,5)+.25*noise(6,120,13,2),0,1)
out=np.stack([np.clip(haze,0,1),canvas/255.,np.clip(rub,0,1)],-1)
cv2.imwrite('station.png',(out*255).astype(np.uint8))
