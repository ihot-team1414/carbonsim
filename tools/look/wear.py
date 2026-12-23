# Carpet wear from where robots actually drove. python wear.py 2023|2024
# R: rubber left by skidding treads. G: pile brushed pale. B: broad soiling.
import cv2, json, numpy as np, sys
season=sys.argv[1]
rng=np.random.default_rng(int(season))
Wm,Hm=22.5552,9.144
W,H=4096,1660
sx,sy=W/Wm,H/Hm
rubber=np.zeros((H,W),np.float32); pale=np.zeros((H,W),np.float32); soil=np.zeros((H,W),np.float32)
half=.31                                             # wheel positions on the chassis
def smooth(n,k,amp):
    m=max(4,int(n/k)+4); c=rng.normal(0,amp,m)
    return np.interp(np.linspace(0,m-1,n),np.arange(m),c)
def splat(img,x,y,w):
    u=(x+Wm/2)*sx-.5; v=(y+Hm/2)*sy-.5
    i=np.floor(u).astype(int); j=np.floor(v).astype(int); f=u-i; g=v-j
    for di,a in((0,1-f),(1,f)):
        for dj,b in((0,1-g),(1,g)):
            ii=i+di; jj=j+dj; ok=(ii>=0)&(ii<W)&(jj>=0)&(jj<H)
            np.add.at(img,(jj[ok],ii[ok]),(w*a*b)[ok].astype(np.float32))
tracks=[np.array(t,np.float64).reshape(-1,3) for t in json.load(open(f'tracks-{season}.json'))]
# Robots spend their time where the recorded and simulated paths go.
for t in tracks:
    for sign in (1,-1):
        n=len(t); m=rng.random(n)<.5
        splat(soil,sign*t[m,0]+rng.normal(0,.25,m.sum()),t[m,1]+rng.normal(0,.25,m.sum()),np.ones(m.sum()))
busy=cv2.GaussianBlur(cv2.resize(soil,(512,208),interpolation=cv2.INTER_AREA),(0,0),9)
yy,xx=np.mgrid[0:208,0:512]; X0=(xx+.5)/512*Wm-Wm/2; Y0=(yy+.5)/208*Hm-Hm/2
inside=(np.abs(X0)<8.2)&(np.abs(Y0)<4.0)
prob=np.sqrt(np.clip(busy/np.percentile(busy[inside],97),0,1.2))*inside+.38*inside
prob/=prob.sum(); cdf=np.cumsum(prob.ravel())
def spot():
    i=np.searchsorted(cdf,rng.random()); return X0.ravel()[i]+rng.normal(0,.05),Y0.ravel()[i]+rng.normal(0,.05)
# A tread that lets go for a moment. All four wheels follow the same motion, and
# each grips or slides by itself, so marks come in loose families of arcs.
def manoeuvre():
    x,y=spot(); T=rng.uniform(.22,1.1); dt=.004; n=int(T/dt); k=np.arange(n)*dt
    speed=rng.uniform(.2,4.2); head=rng.uniform(0,2*np.pi); om=rng.normal(0,3.4)
    if rng.random()<.22: speed*=.08; om=rng.choice([-1,1])*rng.uniform(2.5,8)
    acc=rng.normal(0,5.5,2)
    vx=speed*np.cos(head)+acc[0]*k; vy=speed*np.sin(head)+acc[1]*k
    px=x+np.cumsum(vx)*dt; py=y+np.cumsum(vy)*dt; yaw=rng.uniform(0,6.28)+om*k
    c,sn=np.cos(yaw),np.sin(yaw); h=rng.uniform(.26,.34)
    for wx in (-h,h):
        for wy in (-h,h):
            if rng.random()<.3: continue
            X=px+wx*c-wy*sn; Y=py+wx*sn+wy*c
            ux=np.gradient(X,dt); uy=np.gradient(Y,dt); v=np.hypot(ux,uy)+1e-6
            a,bb=np.sort(rng.uniform(0,1,2)); q=k/T
            env=np.clip((q-a)/.12,0,1)*np.clip((bb-q)/.25,0,1)*np.clip(.85+.3*np.interp(k,np.linspace(0,T,5),rng.normal(0,1,5)),.4,1.5)
            env*=rng.choice([.3,.7,1.4,2.4],p=[.5,.27,.15,.08])
            d=np.clip((v*dt/.0028).astype(int),1,40); idx=np.repeat(np.arange(n),d); fr=np.concatenate([np.arange(m)/m for m in d])
            xx_=X[idx]+ux[idx]*dt*fr; yy_=Y[idx]+uy[idx]*dt*fr
            nx=-uy[idx]/v[idx]; ny=ux[idx]/v[idx]; e=env[idx]
            m=e>.01
            if not m.any(): continue
            slew=rng.uniform(.3,1)                        # a sideways tyre prints wide
            for off,amp,spr in((-.018*slew,.85,.0009),(.018*slew,.5,.0009),(0,.035,.011*slew)):
                o=off+rng.normal(0,spr,m.sum()); splat(rubber,xx_[m]+nx[m]*o,yy_[m]+ny[m]*o,e[m]*amp)
            o=rng.uniform(-.02,.02,len(e)); sg=np.sign(np.cos(np.arctan2(uy[idx[0]],ux[idx[0]])-.6))
            splat(pale,xx_+nx*o,yy_+ny*o,np.full(len(e),.55*sg))
for _ in range(4000): manoeuvre()
def noise(cells,seed,octaves=4,aspect=Wm/Hm):
    r=np.random.default_rng(seed); out=np.zeros((H,W),np.float32); a=1
    for o in range(octaves):
        g=r.normal(0,1,(int(cells*2**o)+3,int(cells*aspect*2**o)+3)).astype(np.float32)
        out+=a*cv2.resize(g,(W,H),interpolation=cv2.INTER_CUBIC); a*=.55
    return out
# Fibre breaks every mark up along the pile.
fibre=np.clip(.82+.20*noise(820,5,1),.3,1.4)
rub=1-np.exp(-rubber*.5*fibre)
rub=cv2.GaussianBlur(rub,(0,0),.38)
# Everyone's shoes and the dolly wheels leave faint curls too.
extra=np.zeros((H*1,W*1),np.uint8)
for _ in range(1500):
    x,y=rng.uniform(0,W),rng.uniform(0,H); a=rng.uniform(0,6.28); L=rng.uniform(12,95); k=rng.normal(0,.03); pts=[]
    for i in range(int(L/4)): pts.append((x,y)); x+=4*np.cos(a); y+=4*np.sin(a); a+=k*4+rng.normal(0,.05)
    if len(pts)>2: cv2.polylines(extra,[np.int32(np.array(pts)*8)],False,int(rng.uniform(25,120)),1,cv2.LINE_AA,3)
rub=1-(1-rub)*(1-extra.astype(np.float32)/255*.55*np.clip(fibre,0,1))
pal=cv2.GaussianBlur(pale,(0,0),1.6)/3.2
pal=np.tanh(pal)*np.clip(.6+.5*noise(60,9,3),0,1.4)
s=cv2.GaussianBlur(soil,(0,0),26); s/=np.percentile(s,99.5)
blot=noise(5,21,5)*.5
broad=np.clip(.5+.17*blot-.22*(s-.35),0,1)
out=np.stack([np.clip(broad,0,1),np.clip(.5+.5*pal,0,1),np.clip(rub,0,1)],-1)   # BGR
print(season,'rubber mean',rub.mean(),'p99',np.percentile(rub,99))
cv2.imwrite(f'wear-{season}.png',(out*255+.5).astype(np.uint8))
for q in (60,72):
    cv2.imwrite(f'wear-{season}-{q}.webp',(out*255+.5).astype(np.uint8),[cv2.IMWRITE_WEBP_QUALITY,q])
