"""Replay a simulator log (tools/2025/match.ts --json) with the CAD robot on the official field.

blender -b -P match.py -- match.json out_dir "camera,t0,t1[,speed]" ... [--test]

Cameras: follow, reef, tool, intake, high, climb. Frames are 30 fps, numbered in cut order.
A caption track is written next to them as captions.json for tools/2025/render/cut.py.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from scene import *

args = sys.argv[sys.argv.index("--") + 1 :]
test, fine = "--test" in args, "--fine" in args  # fine: ray-traced light, for single stills
args = [a for a in args if a not in ("--test", "--fine")]
LOG = json.loads(Path(args[0]).read_text())
OUT = Path(args[1])
CUTS = [(c.split(",")[0], *[float(v) for v in c.split(",")[1:]]) for c in args[2:]]
F = LOG["frames"]
RATE = LOG["rate"]
SIDE = 1 if LOG["side"] == "blue" else -1
J = D["joints"]
C = J["climber"]


L_, W_ = LOG["field"]["length"] / 2, LOG["field"]["width"] / 2


def at(x, y, z):
    """Simulator point (origin in the corner, y up, z toward the scoring table) to Blender."""
    return Vector((x - L_, W_ - z, y))


def way(x, y, z):
    return Vector((x, -z, y))


def lerp(a, b, k):
    return a + (b - a) * k


def turn(a, b, k):
    return a + math.remainder(b - a, math.tau) * k


def peer(name, side):
    """Plain stand-in for the other robots: bumpers, frame, telescoping mast."""
    e = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(e)
    body = material("peer body", (0.09, 0.095, 0.105), 0.5, 0.4)
    metal = material("peer mast", (0.5, 0.52, 0.55), 0.4, 0.8)
    colour = material("blue" if side == "blue" else "red", BLUE if side == "blue" else RED, 0.4)

    def box(size, loc, mat, bevel=0.0):
        bpy.ops.mesh.primitive_cube_add(size=1)
        o = bpy.context.object
        o.scale = size
        o.location = loc
        bpy.ops.object.transform_apply(location=True)
        if bevel:
            m = o.modifiers.new("b", "BEVEL")
            m.width, m.segments = bevel, 4
        o.data.materials.append(mat)
        o.parent = e
        return o

    box((0.88, 0.88, 0.12), (0, 0, 0.10), colour, 0.05)
    box((0.68, 0.68, 0.10), (0, 0, 0.20), body, 0.01)
    box((0.30, 0.24, 0.16), (-0.12, 0.12, 0.32), body, 0.01)
    for y in (-0.17, 0.17):
        box((0.05, 0.03, 0.82), (0.02, y, 0.62), metal)
    top = [box((0.045, 0.026, 0.80), (0.02, y, 0.63), metal) for y in (-0.135, 0.135)]
    top.append(box((0.05, 0.30, 0.04), (0.02, 0, 1.02), metal))
    top.append(box((0.22, 0.20, 0.10), (0.16, 0, 0.92), body, 0.02))
    bpy.ops.object.text_add()
    t = bpy.context.object
    t.data.body, t.data.size, t.data.align_x, t.data.align_y = name, 0.10, "CENTER", "CENTER"
    t.data.materials.append(material("white tape", (0.8, 0.8, 0.8), 0.8))
    t.parent = e
    t.location, t.rotation_euler = (0.442, 0, 0.10), (math.pi / 2, 0, math.pi / 2)
    for o in top:
        o["z"] = o.location.z
    return e, top


def clone(src, n):
    out = []
    for i in range(n):
        o = src.copy()
        bpy.context.scene.collection.objects.link(o)
        o.hide_render = True
        out.append(o)
    src.hide_render = True
    return out


def cage_pose(angle, lean_on):
    """Near-pipe cage frame in the robot frame, from the climber arm angle in degrees."""
    psi = math.radians(C["home_from_vertical"] + angle)
    pin = Vector((C["pivot"][0] - C["arm"] * math.sin(psi), 0, C["pivot"][1] - C["arm"] * math.cos(psi)))
    d = pin - Vector((C["saddle"][0], 0, C["saddle"][1]))
    ph = max(0.0, math.atan2(d.x, d.z) + math.asin((0.6575 + C["saddle_radius"] - C["pin_to_pipe"]) / d.length)) if lean_on else 0.0
    out = math.radians(C["home_from_vertical"] + C["out"])
    grip = C["pivot"][1] - C["arm"] * math.cos(out) - 3.13
    up = Vector((math.sin(ph), 0, math.cos(ph)))
    base = pin + Vector((-math.cos(ph), 0, math.sin(ph))) * C["pin_to_pipe"] - up * grip
    centre = base + Vector((math.cos(ph), 0, -math.sin(ph))) * -3.0
    return Matrix.Translation(centre * IN) @ Matrix.Rotation(ph, 4, "Y"), ph


s = reset("BLENDER_EEVEE_NEXT", 64 if fine else 12 if test else 20, (1920, 1080) if not test else (960, 540))
world(0.6)
parts = field()
cage_parts = {}
for o in parts:
    if o.type != "MESH":
        continue
    c, d = Vector(o["c"]), sorted(o.dimensions)
    if (abs(d[0] - 0.413) < 0.02 and abs(d[2] - 0.413) < 0.02) or (abs(d[2] - 0.302) < 0.01 and abs(d[0] - 0.114) < 0.01):
        o.hide_render = True  # the log owns every game piece
    elif abs(c.x) < 0.12 and c.z < 1.55 and any(k in o.name + o.data.name for k in ("GE-25201", "GE-25202", "eyenut", "eyebolt", "nylock", "washer", "chain", "Chain", "arabiner")):
        cage_parts.setdefault(min((1.0526, 2.143, 3.2337), key=lambda y: abs(abs(c.y) - y)) * (1 if c.y > 0 else -1), []).append(o)
for x in (-5.5, 0, 5.5):
    area((x, -3.0, 7.5), (x, 0, 0), 4, 620)
    area((x, 4.5, 7.0), (x, 0, 0.5), 3, 380, (0.9, 0.95, 1))
robot = Robot(ROOT / "output/2025/robot-bodies.glb")
if LOG["side"] == "red":
    for m in bpy.data.materials:
        if m.name.startswith("bumper") and "mark" not in m.name:
            m.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (*RED, 1)
peers = [peer(r["name"], r["side"]) for r in LOG["robots"][1:]]
corals = clone(coral(), max(len(f["coral"]) for f in F))
balls = clone(algae(), max(len(f["algae"]) for f in F))
cam = camera((0, -6, 3), (0, 0, 0.5), 35)
line = None
# our cage, rebuilt so it can lean; CAD copies elsewhere stay put
bar = material("blue" if SIDE > 0 else "red", BLUE if SIDE > 0 else RED, 0.4)


def our_cage():
    e = bpy.data.objects.new("our cage", None)
    s.collection.objects.link(e)
    for x in (3, -3):
        for y in (3, -3):
            bpy.ops.mesh.primitive_cylinder_add(radius=0.6575 * IN, depth=24 * IN, location=(x * IN, y * IN, 12 * IN))
            bpy.context.object.parent = e
            bpy.context.object.data.materials.append(bar)
    for z in (0.5, 23.5):
        bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, z * IN))
        o = bpy.context.object
        o.scale = (6.75 * IN, 6.75 * IN, 0.75 * IN)
        o.parent = e
        o.data.materials.append(bar)
    bpy.ops.mesh.primitive_cylinder_add(radius=0.008, depth=1)
    ch = bpy.context.object
    ch.data.materials.append(material("field steel", (0.55, 0.57, 0.6), 0.42, 0.7))
    return e, ch


held, chain = our_cage()
held.hide_render = True
for o in [*held.children, chain]:
    o.hide_render = True


def show(t):
    """Pose everything at match time t. Returns 1414's position, heading and the tool point."""
    i = min(len(F) - 2, max(0, int(t * RATE)))
    k = min(1.0, max(0.0, t * RATE - i))
    a, b = F[i], F[i + 1]
    p, q = a["robots"][0], b["robots"][0]
    pos = at(*[lerp(p[n], q[n], k) for n in range(3)])
    yaw, pitch = -turn(p[3], q[3], k), lerp(p[4], q[4], k)
    base = Matrix.Translation(pos) @ Matrix.Rotation(yaw, 4, "Z") @ Matrix.Rotation(pitch, 4, "Y")
    robot.root.matrix_world = base
    u, v = a["atoll"], b["atoll"]
    g = lambda n: lerp(u[n], v[n], k)
    pz, arm, hook = g("elevator") / IN, math.degrees(g("arm")), math.degrees(g("climber"))
    on = u["cage"] >= 0 and u["climb"] > 0
    m, lean = cage_pose(hook, on)
    robot.pose(pz, arm, math.degrees(g("intake")), hook, steer=[-turn(x[0], y[0], k) for x, y in zip(u["modules"], v["modules"])],
               roll=[lerp(x[1], y[1], k) for x, y in zip(u["modules"], v["modules"])], head=math.degrees(lean) + C["out"] - hook if on else None, front=math.degrees(g("front")), jaw=math.degrees(g("jaw")))
    for o in [*held.children, chain]:
        o.hide_render = not on
    for y, group in cage_parts.items():
        mine = on and abs(a["cages"][u["cage"] + (0 if SIDE > 0 else 3)][1] - W_ + y) < 0.6
        for o in group:
            o.hide_render = mine
    if on:
        held.matrix_world = base @ m
        eye = held.matrix_world @ Vector((0, 0, 26.2 * IN))
        hang = Vector((eye.x, eye.y, 62 * IN))
        chain.matrix_world = Matrix.Translation((eye + hang) / 2) @ Matrix.Scale((hang - eye).length, 4, Vector((0, 0, 1)))
    for (e, top), x, y in zip(peers, a["robots"][1:], b["robots"][1:]):
        e.matrix_world = Matrix.Translation(at(*[lerp(x[n], y[n], k) for n in range(3)])) @ Matrix.Rotation(-turn(x[3], y[3], k), 4, "Z")
        lift = max(0.0, lerp(x[5], y[5], k))
        for o in top:
            o.location.z = o["z"] + lift
    nxt = {c[0]: c for c in b["coral"]}
    for o, c in zip(corals, a["coral"] + [None] * (len(corals) - len(a["coral"]))):
        o.hide_render = c is None
        if c:
            d = nxt.get(c[0], c)
            axis = way(*[lerp(c[n], d[n], k) for n in (5, 6, 7)])
            if axis.length < 1e-6:
                axis = Vector((0, 0, 1))
            o.matrix_world = Matrix.Translation(at(*[lerp(c[n], d[n], k) for n in (2, 3, 4)])) @ axis.to_track_quat("Z", "X").to_matrix().to_4x4()
    nxt = {c[0]: c for c in b["algae"]}
    for o, c in zip(balls, a["algae"] + [None] * (len(balls) - len(a["algae"]))):
        o.hide_render = c is None or c[1] == 6
        if c:
            d = nxt.get(c[0], c)
            o.matrix_world = Matrix.Translation(at(*[lerp(c[n], d[n], k) for n in (2, 3, 4)]))
    slot_, mouth, _ = slot(pz, arm)
    return pos, yaw, base @ slot_, a


def view(kind, pos, yaw, tool):
    f = Vector((math.cos(yaw), math.sin(yaw), 0))
    l = Vector((-f.y, f.x, 0))
    if kind == "follow":  # from the open side, so the reef stays behind the robot
        out = pos - Vector((-REEF_X * SIDE, 0, 0))
        out.z = 0
        out = out.normalized() if out.length > 0.1 else -l
        e = pos + out * 3.3 + Vector((0, 0, 1.75))
        e.x = max(-7.6, min(7.6, e.x))
        e.y = max(-3.7, min(3.7, e.y))
        return e, pos + Vector((0, 0, 0.72)), 30
    if kind == "reef":
        return Vector((-REEF_X * SIDE + 2.9 * SIDE, -2.9, 2.35)), Vector((-REEF_X * SIDE, 0, 1.0)).lerp(pos + Vector((0, 0, 0.9)), 0.4), 30
    if kind == "net":
        return Vector((-4.3 * SIDE, pos.y - 2.5, 1.5)), Vector((-0.9 * SIDE, pos.y, 1.55)), 30
    if kind == "tool":
        return tool + f * 1.35 + l * -1.0 + Vector((0, 0, 0.45)), tool + Vector((0, 0, -0.12)), 38
    if kind == "intake":
        return pos + f * 2.2 + l * 1.3 + Vector((0, 0, 0.75)), pos + f * 0.42 + Vector((0, 0, 0.24)), 40
    if kind == "climb":
        return pos + l * 2.9 - f * 1.4 + Vector((0, 0, 0.9)), pos - f * 0.15 + Vector((0, 0, 0.62)), 36
    return Vector((-3.0 * SIDE, -9.5, 7.0)), Vector((-1.2 * SIDE, 0, 0.2)), 30


OUT.mkdir(parents=True, exist_ok=True)
frame_, captions, trace = 0, [], []
for cut in CUTS:
    kind, t0, t1 = cut[:3]
    speed = cut[3] if len(cut) > 3 else 1.0
    eye = tgt = None
    t, dt = t0, speed / 30
    trace = [show(max(0, t0 - 0.02 * n))[2] for n in range(40, 0, -1)] if kind != "high" else []
    while t < t1 - 1e-6:
        pos, yaw, tool, a = show(t)
        e, g, lens = view(kind, pos, yaw, tool)
        w = 1.0 if eye is None else (0.10 if kind != "tool" else 0.25)
        eye, tgt = (e, g) if eye is None else (eye.lerp(e, w), tgt.lerp(g, max(w, 0.18)))
        aim(cam, eye, tgt)
        cam.data.lens = lens
        carried = [Vector(at(*c[2:5])) for c in a["coral"] if c[1] in (3, 4, 5) and (Vector(at(*c[2:5])) - pos).length < 2.4]
        ours = min(carried, key=lambda c: min((c - tool).length, (c - pos).length), default=None)
        trace = (trace + [ours])[-45:] if ours else trace[1:]
        pts = [q for q in trace if q is not None]
        if line:
            bpy.data.objects.remove(line)
            line = None
        if kind != "high" and ours and len(pts) > 2 and max((x - y).length for x, y in zip(pts, pts[1:])) < 0.6:
            cu = bpy.data.curves.new("trail", "CURVE")
            cu.dimensions, cu.bevel_depth = "3D", 0.008
            sp = cu.splines.new("POLY")
            sp.points.add(len(pts) - 1)
            for n, q in enumerate(pts):
                sp.points[n].co, sp.points[n].radius = (*q, 1), (n + 1) / len(pts)
            line = bpy.data.objects.new("trail", cu)
            s.collection.objects.link(line)
            cu.materials.append(material("trail", (1.0, 0.33, 0.03), 0.4, 0, 1, 1.5))
        captions.append(dict(t=round(t, 3), phase=a["phase"], score=a["score"], kind=kind, speed=speed))
        if not test or frame_ % 30 == 0:
            s.render.filepath = str(OUT / f"{frame_:05d}.png")
            bpy.ops.render.render(write_still=True)
        frame_ += 1
        t += dt
(OUT / "captions.json").write_text(json.dumps(captions))
print("FRAMES", frame_, flush=True)
