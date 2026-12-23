"""Resize, encode and place every picture the renderer imports."""
import cv2, numpy as np, os
from exr import load
from pathlib import Path
root=Path(__file__).resolve().parents[2]
S='sources/'; O=str(root/'shared/view/photo')+'/'
place=lambda n: O+n+'.webp' if n[-4:] not in ('2023','2024') and n!='station' else str(root/'src')+'/'+(n[-4:] if n!='station' else '2023')+'/renderer/photo/'+n.split('-')[0]+'.webp'
def save(n,a,q=78): 
    cv2.imwrite(place(n),(np.clip(a,0,1)*255+.5).astype(np.uint8),[cv2.IMWRITE_WEBP_QUALITY,q]); print(n,a.shape,os.path.getsize(place(n))//1024,'KB')
gray=lambda p:cv2.imread(p,cv2.IMREAD_GRAYSCALE).astype(np.float32)/255
# hall
g=np.load('hall.npy'); e=np.clip(g/.45,0,1)**(1/2.4)
save('hall',cv2.resize(e,(4096,1024),interpolation=cv2.INTER_AREA),70)
for s in ('2023','2024'):
    # Everything is relative to the light on the open middle of the field.
    l=load(f'light-{s}.exr')[...,::-1]; h,w=l.shape[:2]; mid=l[int(h*.25):int(h*.75),int(w*.4):int(w*.6)]; full=np.median(mid[...,1]); print(s,'full',full)
    d=cv2.bilateralFilter(l/full,5,.12,1.6); save('light-'+s,(np.clip(d/1.6,0,1))**.5,86)
    f=load(f'floor-{s}.exr')[...,::-1]/full; f=cv2.GaussianBlur(f,(0,0),1.3); save('floor-'+s,(np.clip(f/1.6,0,1))**.5,88)
    p=load(f'probe-{s}.exr')[...,::-1]; p=cv2.resize(p,(512,256),interpolation=cv2.INTER_AREA)
    save('probe-'+s,(np.clip(p/full/1.2,0,1))**(1/2.4),84)
    save('wear-'+s,cv2.imread(f'wear-{s}.png').astype(np.float32)/255,58)
c=gray(S+'Carpet012/Carpet012_1K-JPG_Color.jpg')**2.2
c/=cv2.GaussianBlur(c,(0,0),60,borderType=cv2.BORDER_REFLECT_101)      # keep the fibres, lose the photo's own light
print('carpet spread',c.std()); save('carpet',np.repeat((np.clip(c/3,0,1)**(1/2.2))[...,None],3,2),62)
# Slab: photographed concrete, light stains kept, colour taken off.
k=cv2.resize(gray(S+'hangar_concrete_floor/Diffuse.jpg'),(1024,1024),interpolation=cv2.INTER_AREA)**2.2; r=cv2.resize(gray(S+'hangar_concrete_floor/Rough.jpg'),(1024,1024),interpolation=cv2.INTER_AREA)
k/=k.mean(); print('slab',k.std(),r.mean(),r.std()); save('slab',np.stack([r*0+.5,np.clip(.5+(r-r.mean())*2,0,1),np.clip(k/3,0,1)**(1/2.2)],-1),66)
# Scribbled polycarbonate: R,G slope, B haze+scratch
def nrm(p,n=512): 
    a=cv2.imread(p).astype(np.float32)/255; return cv2.resize(a,(n,n),interpolation=cv2.INTER_AREA)
sc=cv2.resize(gray(S+'Scratches002/Scratches002_1K-JPG_Opacity.jpg'),(1024,1024)); sc3=cv2.resize(gray(S+'Scratches003/Scratches003_1K-JPG_Opacity.jpg'),(1024,1024))
sm=1-cv2.resize(gray(S+'Smear001/Smear001_1K-JPG_Roughness.jpg'),(1024,1024)); print('scratch',sc.mean(),sc3.mean(),sm.mean(),sm.std())
save('scratch',np.stack([np.clip(.5+(sm-sm.mean())*.8,0,1),sc3,sc],-1),66)
b=nrm(S+'Scratches001/Scratches001_1K-JPG_NormalGL.jpg'); bo=cv2.resize(gray(S+'Scratches001/Scratches001_1K-JPG_Opacity.jpg'),(512,512),interpolation=cv2.INTER_AREA)
mr=cv2.resize(gray(S+'Metal009/Metal009_1K-JPG_Roughness.jpg'),(512,512),interpolation=cv2.INTER_AREA); mn=nrm(S+'Metal009/Metal009_1K-JPG_NormalGL.jpg')
print('metal',mr.mean(),mr.std(),mn.reshape(-1,3).std(0),b.reshape(-1,3).std(0),bo.mean())
save('brushed',np.stack([np.clip(.5+(mr-mr.mean())*1.6+.35*(bo-bo.mean()),0,1),mn[...,1],mn[...,2]],-1),80)     # B: wear, G,R slope
d=nrm(S+'DiamondPlate008C/DiamondPlate008C_1K-JPG_NormalGL.jpg'); dr=cv2.resize(gray(S+'DiamondPlate008C/DiamondPlate008C_1K-JPG_Roughness.jpg'),(512,512)); print('dia',dr.mean(),dr.std())
save('diamond',np.stack([np.clip(.5+(dr-dr.mean()),0,1),d[...,1],d[...,2]],-1),80)
dr=load('drape.exr').mean(-1); dr=cv2.resize(np.clip(dr/np.percentile(dr,99.5),0,1)**(1/2.2),(832,1024),interpolation=cv2.INTER_AREA)
save('drape',np.repeat(dr[...,None],3,2),76)
st=cv2.imread('station.png').astype(np.float32)/255; save('station',st,70)
