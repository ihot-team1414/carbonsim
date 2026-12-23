"""Films of recorded physics runs, played back on the real CAD. Nothing here moves a coral: physics/record.py did.

blender -b -P pickup.py -- <film> [still seconds]
films: speeds mouth side crooked handoff driving cycle random fails old new latch
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from mathutils import Quaternion
from scene import *

RUNS, FRAMES = ROOT / "output/2025/runs", ROOT / "output/2025/frames"
args = sys.argv[sys.argv.index("--") + 1 :]
OLD = args[0] == "old"
J = D["joints"]["intake"]
PX, PZ = J["pivot"]
ROLL = J.get("rollers", {})
OUTER, ROOF = ("A", "B", "C"), ("T", "U")
CX, HOVER = D["arm"]["plane_x"], D["poses"]["hover"]["Pz"]


def load_runs(name):
    return json.loads((RUNS / f"{name}.json").read_text())


def at(run, t):
    """Frame at time t, blended between the two nearest."""
    f = run["frames"]
    if t <= f[0]["t"]:
        return f[0]
    if t >= f[-1]["t"]:
        return f[-1]
    dt = f[1]["t"] - f[0]["t"]
    i = min(len(f) - 2, max(0, int((t - f[0]["t"]) / dt)))
    a, b = f[i], f[i + 1]
    k = min(1.0, max(0.0, (t - a["t"]) / (b["t"] - a["t"])))
    mix = lambda p, q: p + (q - p) * k
    out = {n: mix(a[n], b[n]) for n in ("intake", "pz", "arm", "wheel")}
    out["base"] = [mix(p, q) for p, q in zip(a["base"], b["base"])]
    out["roll"] = {n: mix(a["roll"][n], b["roll"][n]) for n in a["roll"]}
    out["swing"] = {n: mix(a["swing"][n], b["swing"][n]) for n in a["swing"]}
    out["coral"] = [[*(mix(p, q) for p, q in zip(u[:3], v[:3])), *Quaternion(u[3:]).slerp(Quaternion(v[3:]), k)] for u, v in zip(a["coral"], b["coral"])]
    out["stage"] = a["stage"]
    return out


T_ = lambda x, z: Matrix.Translation((x * IN, 0, z * IN))
RY = lambda deg: Matrix.Rotation(math.radians(deg), 4, "Y")
about = lambda x, z, deg: T_(x, z) @ RY(deg) @ T_(-x, -z)


class Player:
    """One robot and its coral, driven by a recorded run."""

    def __init__(self, run, glb, place=(0, 0, 0)):
        self.run = run
        self.world = Matrix.Translation((place[0], place[1], 0)) @ Matrix.Rotation(math.radians(place[2]), 4, "Z")
        self.turn = math.radians(place[2])
        self.r = Robot(glb, f"r{len(bpy.data.objects)}")
        self.c = coral(f"c{len(bpy.data.objects)}")
        self.c.data.materials.clear()
        self.c.data.materials.append(material("film coral", (0.93, 0.94, 0.92), 0.4))
        self.end = run["frames"][-1]["t"]

    def show(self, t):
        f = at(self.run, t)
        x, y, yaw = f["base"]
        here = self.world @ Vector((x, y, 0))
        self.r.place(here.x, here.y, yaw + self.turn)
        self.r.pose(f["pz"], f["arm"], f["intake"])
        fold = about(PX, PZ, -f["intake"])
        undo = about(PX, PZ, J["home"])  # bodies are drawn folded; this brings them to the floor pose
        body = self.r.body
        for n, w in f["roll"].items():
            b = body.get(f"roller_{n}")
            if not b:
                continue
            rx, rz = ROLL[n]
            sense = 1 if n in OUTER + ROOF else -1
            spin = about(rx, rz, sense * math.degrees(w))
            if n in ("T", "U", "I1", "I3"):
                b.matrix_local = spin
            elif n == "A":
                b.matrix_local = fold @ about(*ROLL["C"], -f["swing"].get("A", 0.0)) @ spin @ undo
            else:
                b.matrix_local = fold @ spin @ undo
        if "intake_swing" in body:
            body["intake_swing"].matrix_local = fold @ about(*ROLL["C"], -f["swing"].get("A", 0.0)) @ undo
        q = f["coral"][0]
        self.c.matrix_world = self.world @ Matrix.Translation(q[:3]) @ Quaternion(q[3:]).to_matrix().to_4x4()
        self.base = here
        self.yaw = yaw + self.turn
        return f


def floor(pitch=12 * IN, x0=-12, x1=14):
    """Carpet with a tape line every foot, so speed is visible."""
    plane(60, 0, carpet())
    m = material("tape", (0.42, 0.43, 0.45), 0.8)
    n = int((x1 - x0) / pitch)
    v, f = [], []
    for i in range(n):
        for a, b, c, d in ((x0 + i * pitch, -9, 0.006, 18), (-9 + 0, -9 + i * pitch, 18, 0.006)):
            k = len(v)
            v += [(a, b, 0.0012), (a + c, b, 0.0012), (a + c, b + d, 0.0012), (a, b + d, 0.0012)]
            f.append((k, k + 1, k + 2, k + 3))
    me = bpy.data.meshes.new("tape")
    me.from_pydata(v, [], f)
    o = bpy.data.objects.new("tape", me)
    bpy.context.scene.collection.objects.link(o)
    me.materials.append(m)


def dark_behind():
    """Even light from the sky, but a dark backdrop for the camera."""
    n = bpy.context.scene.world.node_tree
    bg = n.nodes["Background"]
    back, path, mix = n.nodes.new("ShaderNodeBackground"), n.nodes.new("ShaderNodeLightPath"), n.nodes.new("ShaderNodeMixShader")
    back.inputs[0].default_value, back.inputs[1].default_value = (0.012, 0.014, 0.019, 1), 1.0
    n.links.new(path.outputs["Is Camera Ray"], mix.inputs[0])
    n.links.new(bg.outputs[0], mix.inputs[1])
    n.links.new(back.outputs[0], mix.inputs[2])
    n.links.new(mix.outputs[0], next(q for q in n.nodes if q.type == "OUTPUT_WORLD").inputs[0])


def rigged(power=1.0):
    """Lights that travel with the robot."""
    world(0.55)
    dark_behind()
    out = []
    for loc, tgt, size, p, c in (((2.6, -2.2, 2.8), (0.2, 0, 0.3), 1.6, 130, (1, 1, 1)), ((1.6, 2.6, 2.4), (0.2, 0, 0.3), 1.4, 90, (1, 0.94, 0.86)), ((-2.2, -0.6, 2.6), (0, 0, 0.4), 1.4, 70, (0.8, 0.88, 1))):
        o = area(loc, tgt, size, p * power, c)
        out.append((o, Vector(loc)))
    return out


def follow(lights_, p):
    for o, loc in lights_:
        o.location = loc + Vector((p.x, p.y, 0))


def ease(k):
    k = min(1.0, max(0.0, k))
    return k * k * (3 - 2 * k)


FULL, LIGHT = ROOT / "output/2025/robot-full.glb", ROOT / "output/2025/robot-bodies.glb"
GLB_OLD = ROOT / "output/2025/robot-old.glb"


def film(name, run, tag, res, fps, slow, t0, t1, view, glb=FULL, samples=12, lens=45, clip=None, setup=None, place=(0, 0, 0), thin=None):
    """Render one run. slow: real seconds per film second is 1/slow. view(player, frame, t) -> eye, target."""
    s = reset("BLENDER_EEVEE_NEXT", samples, res)
    s.view_settings.look = "AgX - Punchy"
    lamps = rigged()
    if setup:
        setup()
    else:
        floor()
    p = Player(run, glb, place)
    if thin:  # small tiles do not need every tooth
        for b in p.r.body.values():
            for o in b.children:
                m = o.modifiers.new("thin", "DECIMATE")
                m.ratio = thin
                bpy.context.view_layer.objects.active = o
                bpy.ops.object.modifier_apply(modifier="thin")
    cam = camera((2, -2, 1), (0, 0, 0.3), lens)
    if clip:
        cam.data.clip_start = clip
    out = FRAMES / name / tag
    out.mkdir(parents=True, exist_ok=True)
    n = 0
    slow_ = slow if callable(slow) else lambda t: slow
    t = t0
    one = float(args[args.index("still") + 1]) if "still" in args else None
    if one is not None:
        t, t1 = one, one + 1e-6
    while t < t1:
        f = p.show(t)
        follow(lamps, p.base)
        eye, tgt = view(p, f, t)
        aim(cam, eye, tgt)
        s.render.filepath = str(out / f"{n:04d}.png")
        bpy.ops.render.render(write_still=True)
        t += 1 / fps / slow_(t)
        n += 1
    (out / "meta.json").write_text(json.dumps(dict(title=run["title"], result=run["result"], setup=run["setup"], frames=n)))
    print("FILM", name, tag, n, flush=True)


def chase(dx, dy, z, tx=0.30, ty=0.0, tz=0.22):
    """Camera that keeps station on the robot without turning with it."""
    return lambda p, f, t: (p.base + Vector((dx, dy, z)), p.base + Vector((tx, ty, tz)))


def stuck(eye, tgt):
    """Camera bolted to the robot: it turns too."""
    def v(p, f, t):
        m = Matrix.Translation(p.base) @ Matrix.Rotation(p.yaw, 4, "Z")
        return m @ Vector(eye), m @ Vector(tgt)
    return v


def lifted(run, extra=0.16):
    """A moment after the lift starts, or a second after the coral came aboard if it never did."""
    m = run["result"]["marks"]
    return m["lift"] + extra if "lift" in m else m.get("aboard", 0.6) + 1.0


name = args[0]
pick = [int(a) for a in args[1:2] if a.isdigit()]
runs = load_runs({"side": "slow", "new": "slow"}.get(name, name))
if pick:
    runs = [r for r in runs if r["i"] in pick]
SIDE = -6.95 * IN  # section plane of the cutaways, just outside the end of a docked coral
if name == "speeds":
    for r in runs:
        film(name, r, f"{r['i']}", (640, 960), 30, 8, 0.02, lifted(r, 0.02) - 0.0, chase(1.25, -0.95, 0.62, 0.43, -0.02, 0.20), lens=52)
elif name == "mouth":  # close on the two outer rollers, stripes on the coral show its spin
    d = 3.0
    base_init = Player.__init__

    def striped(self, *a, **k):
        base_init(self, *a, **k)
        me = self.c.data
        me.materials.append(material("stripe", (0.85, 0.12, 0.02), 0.5))
        me.materials.append(material("stripe b", (0.02, 0.10, 0.45), 0.5))
        for f in me.polygons:
            c = f.center
            a_ = math.degrees(math.atan2(c.y, c.x)) % 360
            if math.hypot(c.x, c.y) > 1.9 * IN and (a_ < 24 or 180 < a_ < 204):
                f.material_index = 1 if a_ < 24 else 2

    Player.__init__ = striped
    for r in runs:
        t0 = next(f["t"] for f in r["frames"] if "A" in f["touch"]) - 0.03
        film(name, r, f"{r['i']}", (640, 960), 30, 20, t0, r["result"]["marks"]["aboard"] + 0.05, chase(0.555, -d, 0.185, 0.555, 0, 0.185), lens=255, clip=d + SIDE)
elif name == "side":
    d = 3.0
    film(name, runs[0], "0", (1920, 1080), 30, 14, 0.03, lifted(runs[0], 0.10), chase(0.33, -d, 0.24, 0.33, 0, 0.24), lens=88, clip=d + SIDE)
elif name == "crooked":
    for r in runs:
        film(name, r, f"{r['i']}", (960, 540), 30, 7, 0.05, lifted(r, 0.05), chase(1.25, -0.35, 1.25, 0.36, -0.02, 0.16), lens=48)
elif name == "handoff":
    r = runs[0]
    t0 = r["result"]["marks"]["docked"] - 0.16
    d = 3.0
    film(name, r, "side", (960, 1080), 30, 9, t0, lifted(r, 0.16), chase(0.10, -d, 0.40, 0.10, 0, 0.40), lens=120, clip=d + SIDE)
    e = 3.0
    film(name, r, "front", (960, 1080), 30, 9, t0, lifted(r, 0.16), chase(e, -0.02, 0.40, 0, -0.02, 0.40), lens=120, clip=e - 8.3 * IN)
elif name == "driving":
    d = 3.0
    for r in runs:
        film(name, r, f"{r['i']}-out", (960, 1080), 30, 5, 0.10, lifted(r, 0.35), chase(1.35, -1.75, 1.35, 0.12, 0, 0.30), lens=48)
        film(name, r, f"{r['i']}-cut", (960, 1080), 30, 5, 0.10, lifted(r, 0.35), stuck((0.20, -d, 0.33), (0.20, 0, 0.33)), lens=100, clip=d + SIDE)
elif name == "random":
    for r in runs:
        film(name, r, f"{r['i']:02d}", (240, 216), 30, 2.5, 0.10, max(1.35, min(1.7, lifted(r, 0.3))), chase(1.35, -1.35, 0.85, 0.25, 0, 0.26), glb=LIGHT, samples=6, lens=48, thin=0.12)
elif name == "fails":
    for r in runs:
        film(name, r, f"{r['i']}", (960, 1080), 30, 6, 0.05, 1.05, chase(1.45, -1.25, 0.95, 0.30, 0, 0.22), lens=50)
elif name == "old":
    for r in runs:
        film(name, r, f"{r['i']}", (960, 1080), 30, 6, 0.05, 1.05, chase(1.45, -1.25, 0.75, 0.30, 0, 0.22), glb=GLB_OLD, lens=50)
elif name == "new":  # the same camera as "old"
    film(name, runs[0], "0", (960, 1080), 30, 6, 0.05, 1.05, chase(1.45, -1.25, 0.75, 0.30, 0, 0.22), lens=50)
elif name == "cycle":
    r = runs[0]

    def court():
        world(0.55)
        field()
        for x in (-5, 0, 5):
            area((x, -3.0, 7.5), (x, 0, 0), 4, 700)
            area((x, 4.5, 7.0), (x, 0, 0.5), 3, 420, (0.9, 0.95, 1))

    place = (-0.6, -2.4, 180)  # runs at the blue reef and stops at a branch
    wide = lambda p, f, t: (Vector((-6.3, -3.5, 2.1)), Vector((-2.6, -1.9, 0.45)))

    def near(p, f, t):
        k = ease((t - 0.95) / 0.75)
        return p.base + Vector((-1.6, -1.35, 1.05)).lerp(Vector((-2.0, -1.75, 1.75)), k), p.base + Vector((-0.12, 0, 0.36)).lerp(Vector((-0.05, 0.1, 0.85)), k)

    film(name, r, "real", (1920, 1080), 60, 1, 0.0, 2.6, wide, lens=30, setup=court, place=place)
    film(name, r, "slow", (1920, 1080), 30, 4, 0.12, 2.2, near, lens=34, setup=court, place=place)
elif name == "latch":
    K = D["joints"]["climber"]
    H, OUT_ = K["latch"], K["out"]
    PSI = math.radians(K["home_from_vertical"] + OUT_)
    PINX, PINZ = K["pivot"][0] - K["arm"] * math.sin(PSI), K["pivot"][1] - K["arm"] * math.cos(PSI)

    def cage_():
        e = bpy.data.objects.new("cage", None)
        bpy.context.scene.collection.objects.link(e)
        bar = material("cage red", (0.55, 0.03, 0.03), 0.4)
        for x in (3, -3):
            for y in (3, -3):
                bpy.ops.mesh.primitive_cylinder_add(radius=0.6575 * IN, depth=24 * IN, location=(x * IN, y * IN, -13.5 * IN), vertices=48)
                bpy.context.object.parent = e
                bpy.context.object.data.materials.append(bar)
        for z in (-1.1, -25.6):
            bpy.ops.mesh.primitive_cube_add(size=1, location=(0, 0, z * IN))
            o = bpy.context.object
            o.scale = (7.375 * IN, 7.375 * IN, 0.38 * IN)
            o.parent = e
            o.data.materials.append(bar)
        bpy.ops.mesh.primitive_cylinder_add(radius=0.007, depth=1)
        c = bpy.context.object
        c.data.materials.append(material("chain", (0.5, 0.5, 0.52), 0.4, 0.8))
        return e, c

    mix = lambda a, b, k: [p + (q - p) * k for p, q in zip(a, b)]
    want = int(args[1]) if len(args) > 1 and args[1].isdigit() else None
    for r in load_runs("latch"):
        if want not in (None, r["i"]):
            continue
        for tag, res, eye, tgt, lens, clip in (("wide", (960, 1080), (-0.98, -0.98, 0.98), (-0.48, 0.0, 0.53), 58, None), ("top", (960, 1080), (-0.50, 0.001, 3.0), (-0.50, 0.0, 0.5), 250, 3.0 - 23.2 * IN)):
            s = reset("BLENDER_EEVEE_NEXT", 14, res)
            s.view_settings.look = "AgX - Punchy"
            lamps = rigged()
            area((-1.6, -1.6, 2.2), (-0.45, 0, 0.5), 1.0, 45)
            floor()
            rb = Robot(FULL)
            for b in rb.body:
                if b.startswith("latch"):
                    for o in rb.body[b].children:
                        o.data.materials.clear()
                        o.data.materials.append(material("gate", (0.95, 0.42, 0.03), 0.35))
            e, ch = cage_()
            cam = camera((0, 0, 2), (0, 0, 0), lens)
            if clip:
                cam.data.clip_start = clip
            out = FRAMES / name / f"{r['i']}-{tag}"
            out.mkdir(parents=True, exist_ok=True)
            F_, t, n = r["frames"], 0.35, 0
            top = None
            while t < F_[-1]["t"]:
                i = min(len(F_) - 2, int((t - F_[0]["t"]) * 480))
                a, b, k = F_[i], F_[i + 1], min(1, max(0, (t - F_[i]["t"]) * 480))
                x, y, yaw = mix(a["base"], b["base"], k)
                rb.place(x, y, yaw)
                rb.pose(D["poses"]["carry_coral"]["Pz"], -111, J["home"], OUT_)
                hook = about(*K["pivot"], OUT_)
                tip = about(PINX, PINZ, sum(mix(a["head"], b["head"], k)) / 2)
                rb.body["climber_head"].matrix_local = tip @ hook
                for g, which, side_, sg in zip(mix(a["gate"], b["gate"], k), ("il", "ol", "ir", "or"), (1, 1, -1, -1), (-1, 1, 1, -1)):
                    q = Matrix.Translation(((PINX + H["gate_x"]) * IN, side_ * H["gate_y"][0 if which[0] == "i" else 1] * IN, 0))
                    rb.body[f"latch_{which}"].matrix_local = tip @ q @ Matrix.Rotation(math.radians(sg * g), 4, "Z") @ q.inverted() @ hook
                c = mix(a["cage"], b["cage"], k)
                e.matrix_world = Matrix.Translation(c[:3]) @ Quaternion(c[3:]).normalized().to_matrix().to_4x4()
                if top is None:
                    top = Vector((F_[0]["cage"][0], F_[0]["cage"][1], 61.6 * IN))
                v = Vector(c[:3]) - top
                ch.matrix_world = Matrix.Translation(top + v / 2) @ v.to_track_quat("Z", "X").to_matrix().to_4x4() @ Matrix.Scale(v.length, 4, Vector((0, 0, 1)))
                here = Vector((x, y, 0))
                follow(lamps, here)
                aim(cam, here + Vector(eye), here + Vector(tgt))
                if tag == "top":
                    cam.rotation_euler = (0, 0, -math.pi / 2)
                s.render.filepath = str(out / f"{n:04d}.png")
                if "still" not in args or n in (int(args[args.index("still") + 1]),):
                    bpy.ops.render.render(write_still=True)
                t += 1 / 30 / 3.5
                n += 1
            (out / "meta.json").write_text(json.dumps(dict(title=r["title"], result=r["result"], setup=r["setup"], frames=n)))
            print("FILM", name, r["i"], tag, n, flush=True)
