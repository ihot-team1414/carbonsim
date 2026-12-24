"""Render one small picture, on the graphics chip if there is one. blender -b -P render_check.py -- out.png"""

import sys

import bpy

out = sys.argv[sys.argv.index("--") + 1]
bpy.ops.wm.read_factory_settings(use_empty=True)
s = bpy.context.scene
bpy.ops.mesh.primitive_monkey_add()
sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
cam.location, cam.rotation_euler, sun.rotation_euler, sun.data.energy = (0, -5, 0), (1.5708, 0, 0), (0.8, 0.3, 0), 4
s.collection.objects.link(sun)
s.collection.objects.link(cam)
s.camera = cam
s.render.engine = "CYCLES"
pr = bpy.context.preferences.addons["cycles"].preferences
kind = "CPU"
for k in ("OPTIX", "CUDA", "METAL"):
    try:
        pr.compute_device_type = k
    except TypeError:
        continue
    pr.get_devices()
    if any(d.type == k for d in pr.devices):
        kind = k
        for d in pr.devices:
            d.use = d.type == k
        s.cycles.device = "GPU"
        break
s.cycles.samples = 16
s.render.resolution_x, s.render.resolution_y, s.render.filepath = 320, 240, out
bpy.ops.render.render(write_still=True)
print("RENDERED ON", kind)
