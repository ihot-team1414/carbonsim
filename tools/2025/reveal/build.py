"""Build the reveal scene once: official field, the full CAD robot, stand-ins, game pieces and every light.

blender -b -P build.py            writes $REVEAL/reveal.blend
"""

import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from look import *
import bmesh

T0 = time.time()
s = reset("CYCLES", 64)
s.render.fps = 30
LOGS = [json.loads((HERE / f"{n}.json").read_text()) for n in ("solo", "traffic")]
MOST = lambda k: max(len(f[k]) for g in LOGS for f in g["frames"])


def join(obs, name):
    bpy.ops.object.select_all(action="DESELECT")
    for o in obs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    if len(obs) > 1:
        bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = name
    return o


import look

look.join = join

# ------------------------------------------------------------------- field
parts = field()
cage_parts, static = {}, {}
for o in parts:
    if o.type != "MESH":
        continue
    c, d = Vector(o["c"]), sorted(o.dimensions)
    if (abs(d[0] - 0.413) < 0.02 and abs(d[2] - 0.413) < 0.02) or (abs(d[2] - 0.302) < 0.01 and abs(d[0] - 0.114) < 0.01):
        bpy.data.objects.remove(o)  # the logs own every game piece
    elif abs(c.x) < 0.12 and c.z < 1.55 and any(k in o.name + o.data.name for k in ("GE-25201", "GE-25202", "eyenut", "eyebolt", "nylock", "washer", "chain", "Chain", "arabiner")):
        cage_parts.setdefault(min((1.0526, 2.143, 3.2337), key=lambda y: abs(abs(c.y) - y)) * (1 if c.y > 0 else -1), []).append(o)
    else:
        k = o.data.materials[0].name
        static.setdefault("barge " + k if abs(c.x) < 1.3 and k != "carpet" and not (abs(c.y) > 3.75 and max((o.matrix_world @ Vector(v)).z for v in o.bound_box) < 0.6) else k, []).append(o)  # the title shot leaves the barge out
for k, obs in static.items():
    for o in obs:  # joined meshes need one coordinate space for the textures
        o.data = o.data.copy() if o.data.users > 1 else o.data
        o.data.transform(o.matrix_world)
        o.matrix_world = Matrix()
    static[k] = join(obs, f"static {k}")
cages = {}
for y, obs in cage_parts.items():
    by = {}
    for o in obs:
        by.setdefault(o.data.materials[0].name, []).append(o)
    cages[y] = [join(v, f"cage {y:.1f} {k}") for k, v in by.items()]
    for o in cages[y]:
        o["home"] = [v for r in o.matrix_world for v in r]
print("FIELD TRIS", sum(len(o.data.polygons) for o in static.values()), f"{time.time() - T0:.0f} s", flush=True)

# ------------------------------------------------------------------- robot, every fastener
robot = Robot(ROOT / "output/2025/robot-full.glb")
print("ROBOT TRIS", sum(len(o.data.polygons) for e in robot.body.values() for o in e.children), sorted({m.name for e in robot.body.values() for o in e.children for m in o.data.materials}), flush=True)
for o in list(robot.body["bumpers"].children):
    bpy.data.objects.remove(o)
c_ = D["chassis"]
for o in bumper("1414 bumper", "1414", c_["length_x"] / 2, c_["width_y"] / 2, c_["bumper"], *c_["bumper_z"], material("bumper", (0.02, 0.098, 0.42), 0.6)):
    o.parent = robot.body["bumpers"]
peers = [peer(r["name"], r["side"]) for r in LOGS[1]["robots"][1:]]


# ------------------------------------------------------------------- game pieces
def clone(src, n):
    out = [src]
    for _ in range(n - 1):
        o = src.copy()
        s.collection.objects.link(o)
        out.append(o)
    return out


one = coral()
bm = bmesh.new()
bm.from_mesh(one.data)
bmesh.ops.bevel(bm, geom=[e for e in bm.edges if len(e.link_faces) == 2 and e.calc_face_angle(0) > 1.0], offset=0.0012, segments=3, affect="EDGES")
bm.to_mesh(one.data)
one.data.polygons.foreach_set("use_smooth", [True] * len(one.data.polygons))
one.data.set_sharp_from_angle(angle=math.radians(35))
corals = clone(one, MOST("coral"))
balls = clone(algae(), MOST("algae"))

# our cage with a real link chain, eye at the top of the frame
held = bpy.data.objects.new("our cage", None)
s.collection.objects.link(held)
bar, pcs = material("blue", BLUE, 0.4), []
for x in (3, -3):
    for y in (3, -3):
        bpy.ops.mesh.primitive_cylinder_add(radius=0.6575 * IN, depth=24 * IN, vertices=64, location=(x * IN, y * IN, 12 * IN))
        bpy.ops.object.shade_smooth_by_angle(angle=math.radians(35))
        pcs.append(bpy.context.object)
for z in (0.5, 23.5):
    bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, z * IN))
    bpy.context.object.scale = (6.75 * IN, 6.75 * IN, 0.75 * IN)
    pcs.append(bpy.context.object)
for o in pcs:
    o.data.materials.append(bar)
j = join(pcs, "our cage mesh")
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
j.parent = held
links = []
for i in range(26):
    bpy.ops.mesh.primitive_torus_add(major_radius=0.0125, minor_radius=0.0034, major_segments=28, minor_segments=12, location=(0, 0, (i + 0.5) / 26 - 0.5), rotation=(math.pi / 2, 0, math.pi / 2 * (i % 2)))
    o = bpy.context.object
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=False)
    bpy.ops.object.shade_smooth()
    o.scale = (0.82, 0.82, 1.75)  # link length in a chain of length 1; film.py stretches it to the real drop
    o.data.materials.append(material("field steel", (0.55, 0.57, 0.6), 0.42, 0.7))
    links.append(o)
chain = join(links, "our chain")
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

marks = letters()
signs = {}
font = bpy.data.fonts.load(look.FONT, check_existing=True)
for text in ("L1", "L2", "L3", "L4"):
    cu = bpy.data.curves.new("sign", "FONT")
    cu.body, cu.font, cu.size, cu.extrude, cu.align_x, cu.align_y, cu.resolution_u = text, font, 1.0, 0.006, "CENTER", "CENTER", 12
    o = bpy.data.objects.new(f"sign {text}", cu)
    s.collection.objects.link(o)
    bpy.context.view_layer.update()
    me = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(o)
    me.materials.clear()
    me.materials.append(material("sign", (0.9, 0.9, 0.88), 0.5, 0, 1, 1))
    signs[text] = bpy.data.objects.new(f"sign {text}", me)
    s.collection.objects.link(signs[text])
    signs[text].visible_shadow = False
dress()
round_edges(("aluminium", "6061 tube", "steel", "black aluminium", "black steel", "black plastic", "delrin", "electronics", "battery"), 0.0006)
round_edges(("field steel", "field grey", "red", "blue"), 0.0012)
round_edges(("coral",), 0.0008)

# ------------------------------------------------------------------- light. film.py sets every level per shot
s.view_settings.look = "AgX - Medium High Contrast"
n = s.world.node_tree
bg, out = n.nodes["Background"], next(x for x in n.nodes if x.type == "OUTPUT_WORLD")
env = n.nodes.new("ShaderNodeTexEnvironment")
env.image = bpy.data.images.load("/Applications/Blender.app/Contents/Resources/4.5/datafiles/studiolights/world/interior.exr")
room, lp, mx = n.nodes.new("ShaderNodeBackground"), n.nodes.new("ShaderNodeLightPath"), n.nodes.new("ShaderNodeMixShader")
room.name = "room"
bg.name = "dark"
hs = n.nodes.new("ShaderNodeHueSaturation")
hs.inputs["Saturation"].default_value = 0.10
n.links.new(env.outputs[0], hs.inputs["Color"])
n.links.new(hs.outputs[0], room.inputs[0])
bg.inputs[0].default_value, bg.inputs[1].default_value = (0.0016, 0.0022, 0.0036, 1), 1.0
n.links.new(lp.outputs["Is Camera Ray"], mx.inputs[0])
n.links.new(room.outputs[0], mx.inputs[1])
n.links.new(bg.outputs[0], mx.inputs[2])
n.links.new(mx.outputs[0], out.inputs[0])


def lamp_(name, loc, tgt, size, colour):
    o = area(loc, tgt, size, 1, colour)
    o.name = o.data.name = name
    o.visible_camera = False
    return o


for i, x in enumerate((-6.2, -2.1, 2.1, 6.2)):
    lamp_(f"key{i}", (x, -4.6, 7.6), (x * 0.92, 0.4, 0), 1.0, (1.0, 0.955, 0.90))
for i, x in enumerate((-5.0, 0.0, 5.0)):
    lamp_(f"back{i}", (x, 6.2, 6.6), (x * 0.9, 0, 0.3), 0.9, (0.72, 0.85, 1.0))
lamp_("endb", (-11.5, 0, 5.4), (-4.2, 0, 0.6), 1.4, (0.35, 0.58, 1.0))
lamp_("endr", (11.5, 0, 5.4), (4.2, 0, 0.6), 1.4, (1.0, 0.60, 0.50))
for k, col in (("rim", (0.80, 0.90, 1.0)), ("kick", (1.0, 0.93, 0.84)), ("strip", (1, 1, 1)), ("lagoon", (0.10, 0.85, 0.90)), ("deep", (0.03, 0.16, 0.85))):
    lamp_(k, (0, 0, 5), (0, 0, 0), 1.0, col)
bpy.data.lights["strip"].shape, bpy.data.lights["strip"].size_y = "RECTANGLE", 0.08
caustic_light("caustic", math.radians(80))

glow = material("lamp", (1.0, 0.97, 0.92), 0.4, 0, 1, 14)
dark = material("rig", (0.012, 0.012, 0.014), 0.5, 0.6)


def box(size, loc, mat):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc)
    o = bpy.context.object
    o.scale = size
    o.data.materials.append(mat)
    return o


rigging = []
for y, z in ((11.5, 6.6), (-13.5, 7.2)):
    for dz in (0, 0.4):
        rigging.append(box((30, 0.05, 0.05), (0, y, z + dz), dark))
    for i in range(31):
        o = box((0.03, 0.03, 0.55), (-15 + i, y, z + 0.2), dark)
        o.rotation_euler = (0, math.radians(38 if i % 2 else -38), 0)
        rigging.append(o)
    for i in range(8):
        x = -12.2 + i * 3.5
        rigging += [box((0.34, 0.26, 0.3), (x, y, z - 0.24), dark), box((0.24, 0.24, 0.02), (x, y, z - 0.40), glow)]
bpy.ops.object.select_all(action="DESELECT")
join(rigging, "rigging")

# haze: a thin even fog over the field, switched per shot
bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, 4.4))
haze = bpy.context.object
haze.name, haze.scale = "haze", (34, 30, 9)
hm = bpy.data.materials.new("haze")
hm.use_nodes = True
hn = hm.node_tree
hn.nodes.remove(hn.nodes["Principled BSDF"])
vs = hn.nodes.new("ShaderNodeVolumeScatter")
vs.inputs["Density"].default_value, vs.inputs["Anisotropy"].default_value = 0.02, 0.45
hn.links.new(vs.outputs[0], next(x for x in hn.nodes if x.type == "OUTPUT_MATERIAL").inputs["Volume"])
haze.data.materials.append(hm)
haze.visible_shadow = False

fl = bpy.data.materials["arena floor"].node_tree  # the hall floor falls away to black
fb = fl.nodes["Principled BSDF"]
for k in ("Base Color", "Roughness"):
    for l in list(fb.inputs[k].links):
        fl.links.remove(l)
fb.inputs["Base Color"].default_value, fb.inputs["Roughness"].default_value = (0.0025, 0.0027, 0.0032, 1), 1.0
fb.inputs["Specular IOR Level"].default_value = 0.0
for o in bpy.data.objects:
    if o.type == "MESH" and o.data.materials and o.data.materials[0] and o.data.materials[0].name in ("field poly", "net", "smoked polycarbonate"):
        o.visible_shadow = False

bpy.ops.outliner.orphans_purge(do_recursive=True)
s["names"] = json.dumps(dict(body={k: e.name for k, e in robot.body.items()}, root=robot.root.name, peers=[[e.name, t.name] for e, t in peers], corals=[o.name for o in corals], balls=[o.name for o in balls],
                             cages={str(k): [o.name for o in v] for k, v in cages.items()}, held=held.name, chain=chain.name, letters=[o.name for o in marks], signs={k: o.name for k, o in signs.items()}))
bpy.ops.file.pack_all()
f = HERE / "reveal.blend"
bpy.ops.wm.save_as_mainfile(filepath=str(f), compress=False)
print(f"SAVED {f.stat().st_size / 1e6:.0f} MB in {time.time() - T0:.0f} s", flush=True)
