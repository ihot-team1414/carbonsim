"""Pictures of the CAD robot: alone, on the field, or a turntable film.

blender -b -P picture.py -- [studio|field|spin] [pose] [--samples=64] [--size=1920x1080]
Run cad/robot.py first. The field is drawn from field.json. If output/__YEAR__/cots/field.glb exists (make it with
cad/step2glb.py from FIRST's field STEP) that is used too. tools/2025/reveal has the full film setup, with cloud rendering.
"""

import json
import math
import subprocess
import sys
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[3]
D = json.loads((ROOT / "tools/__YEAR__/design.json").read_text())
F = json.loads((ROOT / "tools/__YEAR__/field.json").read_text())
OUT = ROOT / "output/__YEAR__/renders"
IN = 0.0254
args = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
OPT = dict(a[2:].split("=") for a in args if a.startswith("--"))
args = [a for a in args if not a.startswith("--")]
MODE = args[0] if args else "studio"
POSE = args[1] if len(args) > 1 else next(iter(D["poses"]), None)

if not (ROOT / "output/__YEAR__/robot-full.glb").exists():
    sys.exit("Run cad/robot.py first, without --quick: it makes the model this draws.")
bpy.ops.wm.read_factory_settings(use_empty=True)
s = bpy.context.scene


def paint(name, rgb, rough=0.6, alpha=1.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value, b.inputs["Roughness"].default_value, b.inputs["Alpha"].default_value = (*rgb, 1), rough, alpha
    return m


def box(size, loc, mat):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    o = bpy.context.object
    o.scale = size
    o.data.materials.append(mat)
    return o


def lamp(loc, target, size, watts, rgb=(1, 1, 1)):
    l = bpy.data.lights.new("lamp", "AREA")
    l.size, l.energy, l.color = size, watts, rgb
    o = bpy.data.objects.new("lamp", l)
    s.collection.objects.link(o)
    aim(o, loc, target)


def aim(o, eye, target):
    o.location = eye
    o.rotation_euler = (Vector(target) - Vector(eye)).to_track_quat("-Z", "Y").to_euler()


def robot(x=0.0, y=0.0, yaw=0.0):
    """The CAD robot in the chosen pose. Bodies move as design.json says."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(ROOT / "output/__YEAR__/robot-full.glb"))
    new = [o for o in bpy.data.objects if o not in before]
    root, stand = bpy.data.objects.new("robot", None), Matrix.Rotation(-math.pi / 2, 4, "X")  # the importer assumes Y up
    s.collection.objects.link(root)
    joints, pose = {j["body"]: (n, j) for n, j in D["joints"].items()}, D["poses"].get(POSE, {})

    def at(body):
        if body not in joints:
            return Matrix()
        n, j = joints[body]
        v = pose.get(n, j["home"]) - j["home"]
        axis = Vector(j["axis"]).normalized()
        if j["type"] == "turn":
            c = Vector(j["through"]) * IN
            move = Matrix.Translation(c) @ Matrix.Rotation(math.radians(v), 4, axis) @ Matrix.Translation(-c)
        else:
            move = Matrix.Translation(axis * v * IN)
        return at(j["parent"]) @ move

    for o in [o for o in new if o.type == "MESH"]:
        m = stand @ o.matrix_world
        o.parent = root
        o.matrix_local = at(o.name.split("|")[0]) @ m
    for o in new:
        if o.type != "MESH":
            bpy.data.objects.remove(o)
    root.matrix_world = Matrix.Translation((x, y, 0)) @ Matrix.Rotation(yaw, 4, "Z")
    return root


def field():
    """Boxes from field.json, centred on the origin. Field z points at the scoring table, which is -y here."""
    L, W = F["length"], F["width"]
    at = lambda x, z: (x - L / 2, W / 2 - z)
    colour = {"blue": paint("blue", (0.02, 0.09, 0.5)), "red": paint("red", (0.5, 0.02, 0.03))}
    grey, wall, piece = paint("obstacle", (0.16, 0.17, 0.19)), paint("wall", (0.55, 0.57, 0.6), 0.4), paint("piece", (0.75, 0.55, 0.08), 0.5)
    box((L, W, 0.01), (0, 0, -0.005), paint("carpet", (0.035, 0.036, 0.04), 0.95))
    for y in (W / 2, -W / 2):
        box((L, 0.05, 0.5), (0, y, 0.25), wall)
    for x, c in ((-L / 2, "blue"), (L / 2, "red")):
        box((0.05, W, 0.9), (x, 0, 0.45), colour[c])
    for o in [*F["obstacles"], *F["goals"]]:
        x0, x1, z0, z1 = o["box"]
        box((x1 - x0, z1 - z0, o["height"]), (*at((x0 + x1) / 2, (z0 + z1) / 2), o["height"] / 2), colour.get(o.get("side"), grey))
    for p in F["pieces"]:
        r = p["diameter"] / 2
        for q in p["starts"]:
            if p["shape"] == "tube":
                bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=p["length"], location=(*at(*q), r), rotation=(math.pi / 2, 0, 0.6))
            else:
                bpy.ops.mesh.primitive_uv_sphere_add(radius=r, segments=48, ring_count=24, location=(*at(*q), r))
            bpy.ops.object.shade_smooth_by_angle(angle=0.6)
            bpy.context.object.data.materials.append(piece)
    glb = ROOT / "output/__YEAR__/cots/field.glb"
    if glb.exists():
        bpy.ops.import_scene.gltf(filepath=str(glb))


w = bpy.data.worlds.new("w")
w.use_nodes = True
w.node_tree.nodes["Background"].inputs[0].default_value = (0.02, 0.024, 0.032, 1)
s.world = w
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
s.collection.objects.link(cam)
s.camera = cam
if MODE == "field":
    field()
    x, z, yaw = F["starts"]["blue"][0]
    c = Vector((x + 1.2 - F["length"] / 2, F["width"] / 2 - z, 0))
    robot(c.x, c.y, -yaw)
    for q in (-5, 0, 5):
        lamp((q, -4, 7), (q, 0, 0), 3, 900)
    lamp((c.x + 2, c.y + 3, 3), (*c.xy, 0.4), 1.5, 260, (0.8, 0.9, 1))
    cam.data.lens = 32
    aim(cam, c + Vector((2.6, -2.6 if c.y > 0 else 2.6, 1.7)), c + Vector((0.2, 0, 0.45)))
else:
    bpy.ops.mesh.primitive_plane_add(size=60)
    bpy.context.object.data.materials.append(paint("floor", (0.06, 0.064, 0.072), 0.5))
    root = robot(yaw=-0.7)
    lamp((2.4, -2.6, 3.2), (0, 0, 0.4), 2.0, 260)
    lamp((-2.6, -0.8, 2.2), (0, 0, 0.4), 1.4, 110, (0.7, 0.84, 1))
    lamp((0.6, 3.0, 2.8), (0, 0, 0.6), 1.3, 320, (1, 0.92, 0.82))
    cam.data.lens = 50
    aim(cam, (2.6, -2.6, 1.5), (0, 0, 0.42))

s.render.engine = "CYCLES"
pr = bpy.context.preferences.addons["cycles"].preferences
for kind in ("OPTIX", "CUDA", "METAL"):
    try:
        pr.compute_device_type = kind
    except TypeError:
        continue
    pr.get_devices()
    if any(d.type == kind for d in pr.devices):
        for d in pr.devices:
            d.use = d.type == kind
        s.cycles.device = "GPU"
        break
s.cycles.samples, s.cycles.use_denoising = int(OPT.get("samples", 64)), True
s.view_settings.view_transform, s.view_settings.look = "AgX", "AgX - Medium High Contrast"
s.render.resolution_x, s.render.resolution_y = map(int, OPT.get("size", "1920x1080").split("x"))
OUT.mkdir(parents=True, exist_ok=True)
if MODE == "spin":
    s.render.use_persistent_data, s.frame_start, s.frame_end, s.render.fps = True, 0, 119, 30
    for f, a in ((0, -0.7), (120, -0.7 + math.tau)):
        root.rotation_euler.z = a
        root.keyframe_insert("rotation_euler", index=2, frame=f)
    for c in root.animation_data.action.fcurves:
        for k in c.keyframe_points:
            k.interpolation = "LINEAR"
    s.render.filepath = str(OUT / "spin/####")
    bpy.ops.render.render(animation=True)
    subprocess.run(["ffmpeg", "-y", "-loglevel", "error", "-framerate", "30", "-i", str(OUT / "spin/%04d.png"), "-pix_fmt", "yuv420p", "-crf", "18", str(OUT / "spin.mp4")], check=True)
    print("SAVED", OUT / "spin.mp4")
else:
    s.render.filepath = str(OUT / f"{MODE}-{POSE}.png")
    bpy.ops.render.render(write_still=True)
    print("SAVED", s.render.filepath)
