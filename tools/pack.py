"""Batch the two STEP sources into rigid material groups for the WebGL client."""
from pathlib import Path
import pickle
import sys

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from shared.cad.assembly import Assembly, solids

assembly = Assembly()
add = assembly.add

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
 field();robot();assembly.save('public/assembly.bin')
