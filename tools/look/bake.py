# Path trace the light on the carpet and the view from the middle of the field.
# blender -b -P tools/look/bake.py -- 2023 <centre x> <centre z>, from output/look
import bpy, sys, math, os
from mathutils import Vector
season, cx, cz = sys.argv[sys.argv.index('--')+1:][:3]; cx=float(cx); cz=float(cz)
samples=int(os.environ.get('SAMPLES','512'))
here=os.getcwd()
bpy.ops.wm.read_factory_settings(use_empty=True)
sc=bpy.context.scene
sc.render.engine='CYCLES'
pref=bpy.context.preferences.addons['cycles'].preferences
pref.compute_device_type='METAL'; pref.get_devices()
for d in pref.devices: d.use=d.type=='METAL'
sc.cycles.device='GPU'; sc.cycles.samples=samples; sc.cycles.max_bounces=6; sc.cycles.diffuse_bounces=4
sc.cycles.transparent_max_bounces=16; sc.cycles.caustics_reflective=False; sc.cycles.caustics_refractive=False
bpy.ops.import_scene.gltf(filepath=f'{here}/field-{season}.glb')
for m in bpy.data.materials:
    if m.name.startswith('clear'):
        nt=m.node_tree; nt.nodes.clear()
        o=nt.nodes.new('ShaderNodeOutputMaterial'); mix=nt.nodes.new('ShaderNodeMixShader'); mix.inputs[0].default_value=.12
        t=nt.nodes.new('ShaderNodeBsdfTransparent'); g=nt.nodes.new('ShaderNodeBsdfDiffuse')
        g.inputs[0].default_value=(.6,.62,.65,1)
        nt.links.new(t.outputs[0],mix.inputs[1]); nt.links.new(g.outputs[0],mix.inputs[2]); nt.links.new(mix.outputs[0],o.inputs[0])
    else:
        b=next((n for n in m.node_tree.nodes if n.type=='BSDF_PRINCIPLED'),None)
        if b and m.name.startswith('metal'):
            b.inputs['Roughness'].default_value=.45; b.inputs['Metallic'].default_value=.8
            c=b.inputs['Base Color'].default_value; f=.62/max(c[0],c[1],c[2],.01)
            b.inputs['Base Color'].default_value=(c[0]*f,c[1]*f,c[2]*f,1)
# three (x,y,z) -> blender (x,-z,y)
P=lambda x,y,z:(x,-z,y)
def mat(name,col,rough=1):
    m=bpy.data.materials.new(name); m.use_nodes=True; b=m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value=(*col,1); b.inputs['Roughness'].default_value=rough
    b.inputs['Specular IOR Level'].default_value=0 if rough==1 else .5
    return m
def plane(name,x,y,z,w,d,m,rot=(0,0,0)):
    bpy.ops.mesh.primitive_plane_add(size=1,location=P(x,y,z),rotation=rot); o=bpy.context.object; o.name=name
    o.scale=(w,d,1); bpy.ops.object.transform_apply(location=False,rotation=False,scale=True); o.data.materials.append(m); return o
carpet=plane('carpet',cx,0,cz,22.5552,9.144,mat('carpetm',(.075,.075,.077)))
floor=plane('floor',cx,-.035,cz,60,50,mat('floorm',(.09,.09,.095),.3))
drape=mat('drape',(.05,.05,.055))
for sx in (-1,1): plane('d',cx+sx*15.2,2.45,cz,22.4,4.9,drape,(math.pi/2,0,math.pi/2))
for sz in (-1,1): plane('d',cx,2.45,cz+sz*11.2,30.4,4.9,drape,(math.pi/2,0,0))
# The show rig. Field positions match shared/view/rig.ts.
def spot(at,aim,watts,color,angle,blend=1,r=.12):
    l=bpy.data.lights.new('l','SPOT'); l.energy=watts; l.color=color; l.spot_size=math.radians(angle); l.spot_blend=blend; l.shadow_soft_size=r
    o=bpy.data.objects.new('l',l); o.location=P(*at); d=Vector(P(*aim))-Vector(o.location); o.rotation_euler=d.to_track_quat('-Z','Y').to_euler(); sc.collection.objects.link(o)
white=(1,.965,.92)
for s in (-1,1):
    for i in range(8): x=(i-3.5)*2.45; spot((cx+x,6.9,cz+s*5.9),(cx+x*.94,0,cz-s*1.5),1500,white,66)
for i in range(4):
    for j in (-1,1): spot((cx+(i-1.5)*4.4,8.2,cz+j*1.3),(cx+(i-1.5)*4.4,0,cz+j*1.5),900,white,72)
red,blue,violet=(1,.03,.05),(.03,.16,1),(.30,.10,1)
plus,minus=(blue,red) if season=='2023' else (red,blue)
for s,c in ((1,plus),(-1,minus)):
    # Saturated pools on the slab behind the drivers, spilling a little over the wall.
    for z in (-4.2,0,4.2): spot((cx+s*14.4,5.6,cz+z),(cx+s*12.3,0,cz+z),1250,c,78)
    for z in (-3.1,0,3.1): spot((cx+s*12.6,5.2,cz+z),(cx+s*6.2,0,cz+z*.8),380,c,58)
    for z in (-7.5,-2.5,2.5,7.5): spot((cx+s*14.7,.2,cz+z),(cx+s*15.15,4.6,cz+z),420,c,80)
for s in (-1,1):
    for i in range(6):
        x=(i-2.5)*4.9
        spot((cx+x,5.6,cz+s*10.6),(cx+x,0,cz+s*8.9),190,violet,80)
        spot((cx+x,.2,cz+s*10.7),(cx+x,4.6,cz+s*11.15),330,violet if i%2 else (.08,.2,1),80)
w=bpy.data.worlds.new('w'); sc.world=w; w.use_nodes=True; nt=w.node_tree
env=nt.nodes.new('ShaderNodeTexEnvironment'); env.image=bpy.data.images.load(f'{here}/hall.hdr')
tint=nt.nodes.new('ShaderNodeMix'); tint.data_type='RGBA'; tint.blend_type='MULTIPLY'; tint.inputs['Factor'].default_value=1; tint.inputs['B'].default_value=(.35,.55,1,1)
nt.links.new(env.outputs[0],tint.inputs['A']); nt.links.new(tint.outputs['Result'],nt.nodes['Background'].inputs[0]); nt.nodes['Background'].inputs[1].default_value=.10
sc.view_settings.view_transform='Raw'
def bake(o,W,H,name):
    img=bpy.data.images.new(name,W,H,float_buffer=True,alpha=False); img.colorspace_settings.name='Non-Color'
    nt=o.data.materials[0].node_tree; n=nt.nodes.new('ShaderNodeTexImage'); n.image=img; nt.nodes.active=n
    bpy.ops.object.select_all(action='DESELECT'); o.select_set(True); bpy.context.view_layer.objects.active=o
    sc.render.bake.use_pass_color=False; sc.render.bake.margin=2
    bpy.ops.object.bake(type='DIFFUSE',pass_filter={'DIRECT','INDIRECT'})
    img.filepath_raw=f'{here}/{name}.exr'; img.file_format='OPEN_EXR'; img.save()
if 'SKIP' not in os.environ:
    bake(carpet,1024,416,f'light-{season}')
    bake(floor,360,300,f'floor-{season}')
# A small mirror ball's view from the middle of the carpet.
cam=bpy.data.cameras.new('c'); cam.type='PANO'; cam.panorama_type='EQUIRECTANGULAR' if hasattr(cam,'panorama_type') else 'EQUIRECTANGULAR'
o=bpy.data.objects.new('c',cam); sc.collection.objects.link(o); o.location=P(cx+.9,.7,cz+.35); o.rotation_euler=(math.pi/2,0,-math.pi/2); sc.camera=o
sc.render.resolution_x=1024; sc.render.resolution_y=512; sc.cycles.samples=max(64,samples//2); sc.cycles.use_denoising=True
sc.render.image_settings.file_format='OPEN_EXR'; sc.render.image_settings.color_depth='32'
for l in bpy.data.objects:
    if l.type=='LIGHT': l.visible_camera=False          # the app adds the lenses at full strength
sc.render.filepath=f'{here}/probe-{season}.exr'
bpy.ops.render.render(write_still=True)
