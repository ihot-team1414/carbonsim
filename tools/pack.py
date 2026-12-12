"""Batch the two STEP sources into rigid material groups for the WebGL client."""
from collections import defaultdict
import pickle,gzip,numpy as np,json,struct
batches=defaultdict(list)
def add(body,surface,v,f):
 batches[body,surface].append((v,f))
def get(name):
 items,meshes=pickle.load(open('cad/'+name+'.pkl','rb'))
 for i,(path,key,tm) in enumerate(items):
  v,f=meshes[key]
  yield i,path,key,v@tm[:3,:3].T+tm[:3,3],f
def field():
 for i,path,k,v,f in get('field'):
  if not path:continue
  # Double loading station with one of its sliding shelves aligned at z=0.
  if path[0]=='NAUO34' and k>=91 and k not in [130,134,135,136,137,138,178,179,180]:
   mat='glass' if k in (142,163,168,172,174) else 'dark' if k in (132,165,166,182,183) else 'steel' if k in (147,155,169) else 'rail'
   # Manual 5.6.2 allows both shelves to slide out from under the guard.
   # Align the first extended shelf to the pickup lane, keeping the fixed
   # polycarbonate divider clear of the 540 mm wide roller assembly.
   shift=0 if 'NAUO2973' in path else 520 if 'NAUO2992' in path else 284
   add('high',mat,v-[-7914,0,2198.4-shift],f)
  # Single chute. Turn the guardrail so both stations face the practice lane.
  if path[0]=='NAUO37' and k>=324 and k not in [355,373]:
   mat='glass' if k in (337,341,345,359) else 'dark' if k in (324,342,364,370) else 'rail'
   w=v-[-5955.5,0,4090]
   add('low',mat,np.stack([-w[:,2],w[:,1],w[:,0]],axis=1),f)
  if len(path)<2 or path[0]!='NAUO42': continue
  sub=int(path[1][4:])
  if sub not in [1255,1263,1264,1265,1266,1267,1268,1269,1270,1282,1292,1293,1294,1298,1299,1300,1301,1302,1307]: continue
  if k<206 or k in [209,231,272]: continue
  mat='rail'
  if k in [230]: mat='tape'
  if k in [229,241]: mat='pole'
  if k in [222,242,244,297]: mat='dark'
  if k==270: mat='ramp'
  if k in [283,284,293,294,295,298]: mat='glass'
  if k in [224,237,238,279,281,291]: mat='steel'
  add('field',mat,v- [6892.6,0,-1260.2],f)
def bake():
 from embreex.rtcore_scene import EmbreeScene
 from embreex.mesh_construction import TriangleMesh
 scenes={}
 for (body,surface),parts in batches.items():
  if surface=='glass':continue
  s=scenes.setdefault(body,EmbreeScene())
  for v,f in parts: TriangleMesh(s,np.ascontiguousarray(v,dtype='f'),np.ascontiguousarray(f,dtype='i'))
 return scenes
def occlusion(scene,vn):
 # Uniform low discrepancy directions, oriented around the face normal.
 v=vn[:,:3].astype('f')*.1
 n=vn[:,3:].astype('f')*.001
 origin=v+.38*n
 amount=np.zeros(len(v),'f')
 count=24
 for i in range(count):
  y=(i+.5)*2/count-1
  r=np.sqrt(1-y*y); theta=i*2.39996323
  rays=n+np.array([r*np.cos(theta),y,r*np.sin(theta)],'f')
  rays/=np.maximum(.0001,np.linalg.norm(rays,axis=1))[:,None]
  d=scene.run(origin,rays,query='DISTANCE')
  amount+=np.maximum(0,1-d/88)
 return np.rint(255*(1-.87*amount/count)).astype('u1')
def save():
 scenes=bake()
 payload=bytearray()
 info=[]
 for (body,surface),parts in batches.items():
  vs=[];fs=[];offset=0
  for v,f in parts:
   vs.append(v)
   fs.append(f+offset);offset+=len(v)
  v=np.vstack(vs)
  f=np.vstack(fs)
  u=v[f[:,1]]-v[f[:,0]];w=v[f[:,2]]-v[f[:,0]]
  fn=np.cross(u,w)
  norms=np.linalg.norm(fn,axis=1)
  good=norms>.0001
  f=f[good];fn=fn[good]/norms[good,None]
  n=np.zeros_like(v)
  for i in range(3): np.add.at(n,f[:,i],fn)
  n/=np.maximum(.0001,np.linalg.norm(n,axis=1))[:,None]
  assert np.abs(v).max()<3276
  vn=np.c_[np.rint(v*10),np.rint(n*1000)].astype('<i2')
  vn,idx=np.unique(vn,axis=0,return_inverse=True)
  f=idx.ravel()[f]
  print(body,surface,len(parts),len(vn),len(f))
  info.append([body,surface,len(vn),f.size])
  payload.extend(vn.tobytes());payload.extend(f.astype('<u4').tobytes())
  payload.extend(occlusion(scenes[body],vn).tobytes());payload.extend(b' ' * (-len(payload)%4))
 header=json.dumps(info).encode()
 header+=b' '*(-len(header)%4)
 open('public/assembly.bin','wb').write(gzip.compress(struct.pack('<I',len(header))+header+payload,5,mtime=0))
def solids(v,f):
 # extract.py walks the STEP solids in order, with separate vertices per face.
 # Close one shell at a time so touching parts (plate/standoff, tube/socket)
 # do not get welded together and assigned the same material.
 _,mapping=np.unique(np.round(v,4),axis=0,return_inverse=True)
 edges=set()
 start=0
 for end,(a,b,c) in enumerate(mapping.ravel()[f].tolist(),1):
  for u,w in ((a,b),(b,c),(c,a)):
   if u==w:continue
   edge=(min(u,w),max(u,w))
   if edge in edges:edges.remove(edge)
   else:edges.add(edge)
  if not edges:
   vid,face=np.unique(f[start:end],return_inverse=True)
   yield v[vid],face.reshape(-1,3)
   start=end
 if edges:raise ValueError("Unclosed STEP shell")

# Arm V4 and Intake and Wrist V2 MANIFOLD_SOLID_BREP order in robot.step.
arm_surfaces=[
 ('base','plate'),     # 0502 outer gearbox plate
 ('upper','steel'),    # V2-0504 elbow shaft
 ('base','steel'),     # 0529
 ('lower','carbon'),   # Part 3
 ('base','steel'),     # 0506 six-hole spacer
 ('upper','plate'),    # V2-0505 elbow socket
 ('upper','steel'),    # sleeve bearing
 ('upper','dark'),     # shoulder tube sleeve
 ('base','steel'),     # 0511 shoulder shaft
 ('upper','steel'),    # 0528
 ('upper','carbon'),   # 0513
 ('lower','plate'),    # V2-0503 elbow socket
 ('upper','belt'),     # Part 5 long chain
 ('base','machined'),  # 64T spur gear
 ('upper','plate'),    # 0530 shoulder socket
 ('base','steel'),     # 0508 cross standoff
]
wrist_surfaces=[
 ('hand','dark'),      # 0607 HTD pulley
 None,                 # 0609 roller tube replaced by client tread
 ('hand','dark'),      # 0618 HTD pulley
 ('lower','printed'),  # 0614 herringbone sector and tube socket
 ('hand','steel'),     # 0604
 ('hand','printed'),   # 0613 mating herringbone pinion
 ('hand','machined'),  # 60T spur gear
 ('hand','steel'),     # 0616
 ('hand','steel'),     # 0615
]
pivots={'base':(323.85,0,0),'upper':(323.85,146.05,86.367),'lower':(392.94,1234.27,-60.164),'hand':(798.05,528.03,59.846)}
def robot():
 def part(body,mat,v,f):
  x,y,ang=pivots[body]; t=np.deg2rad(-ang)
  m=np.array([[np.cos(t),np.sin(t),0],[-np.sin(t),np.cos(t),0],[0,0,-1]])
  w=(v[:,[0,2,1]]-[x,y,-323.85])@m
  add(body,mat,w,f)
 for i,path,k,v,f in get('robot'):
  if k in (248,267):
   parts=list(solids(v,f))
   surfaces=arm_surfaces if k==248 else wrist_surfaces
   for assignment,(w,t) in zip(surfaces,parts,strict=True):
    if assignment:part(*assignment,w,t)
   if k==248:
    # Only one 0502 is exported. Reflect it across the centre of the
    # 114.3 mm standoff to seat the opposite plate against its far end.
    plate,tri=parts[0]
    post=parts[-1][0][:,1]
    assert np.allclose(np.ptp(plate,axis=0),[413.24,6.35,199.91],atol=.02)
    assert np.isclose(np.ptp(post),114.3) and np.isclose(plate[:,1].min(),post.max())
    other=plate.copy()
    other[:,1]=post.min()+post.max()-plate[:,1]
    part('base','plate',other,tri[:,::-1])
  elif k==268:continue # replaced by closed belly pan
  elif i>=1198:
   if k==256:continue # Paired compliant roller assemblies are drawn in the client.
   mat='steel'
   if k in (257,254):mat='plate'
   if k in (228,258,261,264):mat='dark'
   if k==259:mat='belt'
   if k in (229,266,262):mat='machined'
   part('hand',mat,v,f)
  elif i>=1109:
   # Include both 12T hub sprockets below the deck, their shafts and the
   # two short chain loops, as well as the 36T and 48T plate sprockets.
   if 'Sprocket' in path[-1]:mat='sprocket'
   elif k==240:mat='belt'
   elif k==237:mat='plate'
   elif k==239 or (k==232 and np.isclose(v[:,0].mean(),169,atol=1)):mat='steel'
   else:continue
   part('upper' if v[:,2].mean()>450 else 'base',mat,v,f)
  elif i==6:part('base','bumper',v,f)
  elif i<=8:part('base','steel',v,f)
  elif k==66:part('base','iron',v,f) # Keep the hubs without MAXSwerve plates.
if __name__=='__main__':
 field();robot();save()
