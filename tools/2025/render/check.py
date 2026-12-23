"""Fast workbench sheets: blender -b -P check.py -- out_prefix "az,el,zoom,Pz,arm,intake,climber[,cx,cz,span]" ..."""
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import bpy
from mathutils import Matrix, Vector
from rig import *

args = sys.argv[sys.argv.index("--") + 1 :]
bpy.ops.wm.read_factory_settings(use_empty=True)
r = Robot(ROOT / "output/2025/robot-bodies.glb")
sc = bpy.context.scene
sc.render.engine = "BLENDER_WORKBENCH"
s = sc.display.shading
s.light, s.color_type, s.show_cavity, s.cavity_type = "STUDIO", "MATERIAL", True, "BOTH"
s.show_shadows, s.shadow_intensity = True, 0.25
sc.display.render_aa = "8"
sc.view_settings.view_transform = "Standard"
w = bpy.data.worlds.new("w")
w.color = (0.55, 0.57, 0.6)
sc.world = w
sc.render.resolution_x, sc.render.resolution_y = 1400, 1050
cam = bpy.data.objects.new("c", bpy.data.cameras.new("c"))
sc.collection.objects.link(cam)
sc.camera = cam
cam.data.type, cam.data.clip_end = "ORTHO", 100
for m in bpy.data.materials:
    c = m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value
    a = m.node_tree.nodes["Principled BSDF"].inputs["Alpha"].default_value
    m.diffuse_color = (*[min(1, x * 1.5 + 0.02) for x in c[:3]], a)
for i, v in enumerate(args[1:]):
    n = [float(x) for x in v.split(",")]
    az, el, span, pz, arm, inn, cl = n[:7]
    tgt = Vector(((n[7] if len(n) > 7 else 0) * IN, 0, (n[8] if len(n) > 8 else 20) * IN))
    r.pose(pz, arm, inn, cl, front=n[9] if len(n) > 9 else 0, jaw=n[10] if len(n) > 10 else 0)
    a, e = math.radians(az), math.radians(el)
    d = Vector((math.cos(e) * math.cos(a), math.cos(e) * math.sin(a), math.sin(e)))
    cam.data.ortho_scale = span * IN
    aim(cam, tgt + d * 10, tgt)
    sc.render.filepath = f"{args[0]}{i}.png"
    bpy.ops.render.render(write_still=True)
