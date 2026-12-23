# One 4 m bay of hanging velour, path traced once. blender -b -P drape.py
import bpy, math, os, random
here=os.getcwd()
bpy.ops.wm.read_factory_settings(use_empty=True); sc=bpy.context.scene
sc.render.engine='CYCLES'; p=bpy.context.preferences.addons['cycles'].preferences; p.compute_device_type='METAL'; p.get_devices()
for d in p.devices: d.use=d.type=='METAL'
sc.cycles.device='GPU'; sc.cycles.samples=384; sc.cycles.use_denoising=True
W,H=4.0,4.9; random.seed(4)
nx,ny=1600,120; verts=[]; faces=[]
# Pleats gather at the pocket along the pipe and relax toward the hem. Periodic over the bay.
ks=[(9,.060,.3),(13,.030,1.9),(5,.045,4.4),(3,.030,2.2),(17,.010,.7)]
def z(u,v):                       # u 0..1 across, v 0..1 from floor
    a=2*math.pi*u; sway=.10*math.sin(a*2+1.3)*(1-v)**1.5+.05*math.sin(3*a+v*2.4)*(1-v)
    s=0
    for k,amp,ph in ks:
        grow=(.55+.75*(1-v)**.7) if k<20 else (1.15-.55*(1-v))
        s+=amp*grow*math.sin(k*(a+sway)+ph)
    s=.095*math.tanh(s/.095)*1.2
    return s+.0025*math.sin(29*a+7*v)+.003*math.sin(a*4+v*13)*(1-v)
for j in range(ny+1):
    for i in range(nx*3+1):
        u=i/nx-1; v=j/ny; verts.append((u*W,-z(u%1.0,v),v*H))
n=nx*3+1
for j in range(ny):
    for i in range(nx*3): a=j*n+i; faces.append((a,a+1,a+n+1,a+n))
me=bpy.data.meshes.new('d'); me.from_pydata(verts,[],faces); me.update(); o=bpy.data.objects.new('d',me); sc.collection.objects.link(o)
for poly in me.polygons: poly.use_smooth=True
m=bpy.data.materials.new('v'); m.use_nodes=True; b=m.node_tree.nodes['Principled BSDF']
b.inputs['Base Color'].default_value=(.5,.5,.5,1); b.inputs['Roughness'].default_value=1; b.inputs['Specular IOR Level'].default_value=0
b.inputs['Sheen Weight'].default_value=.6; b.inputs['Sheen Roughness'].default_value=.4; o.data.materials.append(m)
def area(x,y,zz,w,h,e,aim):
    l=bpy.data.lights.new('a','AREA'); l.shape='RECTANGLE'; l.size=w; l.size_y=h; l.energy=e; q=bpy.data.objects.new('a',l); q.location=(x,y,zz)
    from mathutils import Vector
    q.rotation_euler=(Vector(aim)-Vector((x,y,zz))).to_track_quat('-Z','Y').to_euler(); sc.collection.objects.link(q)
bpy.ops.mesh.primitive_plane_add(size=1,location=(2,-6,0)); g=bpy.context.object; g.scale=(20,12,1); mm=bpy.data.materials.new('f'); mm.use_nodes=True; mm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value=(.2,.2,.2,1); g.data.materials.append(mm)
area(-3,-9,8.5,2,2,1500,(2,0,2)); area(8,-8,8.5,2,2,700,(2,0,2)); area(2,-5,9,14,1.5,500,(2,0,2))
w=bpy.data.worlds.new('w'); sc.world=w; w.use_nodes=True; w.node_tree.nodes['Background'].inputs[0].default_value=(.05,.05,.05,1)
c=bpy.data.cameras.new('c'); c.type='ORTHO'; c.ortho_scale=H; cam=bpy.data.objects.new('c',c); cam.location=(W/2,-3,H/2); cam.rotation_euler=(math.pi/2,0,0); sc.collection.objects.link(cam); sc.camera=cam
sc.render.resolution_x=836; sc.render.resolution_y=1024; sc.render.image_settings.file_format='OPEN_EXR'; sc.view_settings.view_transform='Raw'
sc.render.filepath=here+'/drape.exr'; bpy.ops.render.render(write_still=True)
