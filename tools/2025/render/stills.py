"""Hero stills: blender -b -P stills.py -- [name ...]"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from scene import *

OUT = ROOT / "output/2025/renders"
OUT.mkdir(parents=True, exist_ok=True)
ROBOT = ROOT / "output/2025/robot-full.glb"
want = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
P = D["poses"]
UP = D["joints"]["intake"]["home"]


def backdrop():
    """Seamless sweep: floor curving up into a wall behind the robot."""
    m = material("studio", (0.115, 0.122, 0.135), 0.55)
    n, w = 24, 14
    pts = [(-12.0, 0.0)] + [(3.2 + 2.2 * math.sin(a), 2.2 - 2.2 * math.cos(a)) for a in [i * math.pi / 2 / n for i in range(n + 1)]] + [(5.4, 12.0)]
    v = [(p[0], y, p[1]) for p in pts for y in (-w, w)]
    f = [(2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2) for i in range(len(pts) - 1)]
    me = bpy.data.meshes.new("sweep")
    me.from_pydata(v, [], f)
    me.polygons.foreach_set("use_smooth", [True] * len(f))
    o = bpy.data.objects.new("sweep", me)
    bpy.context.scene.collection.objects.link(o)
    o.rotation_euler = (0, 0, math.radians(135))  # wall opposite the camera
    me.materials.append(m)


def studio(name, yaw, eye, target, lens=60, **pose):
    if want and name not in want:
        return
    s = reset(samples=160)
    world(0.35)
    backdrop()
    area((2.5, -2.5, 3.5), (0, 0, 0.5), 2.2, 260)
    area((-3.2, -1.0, 2.2), (0, 0, 0.6), 1.6, 120, (0.75, 0.85, 1))
    area((0.5, 3.2, 3.0), (0, 0, 0.8), 1.5, 220, (1, 0.92, 0.82))
    r = Robot(ROBOT)
    r.pose(**pose)
    r.place(0, 0, math.radians(yaw))
    if "coral" in name:
        pass
    camera(eye, target, lens, 8)
    shoot(OUT / f"{name}.png")
    return r


def on_field(name, setup, eye, target, lens=40, samples=128):
    if want and name not in want:
        return
    reset(samples=samples)
    world(0.55)
    field()
    for x in (-5, 0, 5):
        area((x, -3.0, 7.5), (x, 0, 0), 4, 700)
        area((x, 4.5, 7.0), (x, 0, 0.5), 3, 420, (0.9, 0.95, 1))
    r = Robot(ROBOT)
    e, t = setup(r) or (eye, target)
    camera(e or eye, t or target, lens)
    shoot(OUT / f"{name}.png")


H = D["joints"]["elevator"]["home"]
studio("hero-start", -58, (2.9, -2.9, 1.55), (0, 0, 0.53), 52, Pz=P["start"]["Pz"], arm=P["start"]["arm"])
studio("hero-rear", 128, (2.9, -2.9, 1.6), (0, 0, 0.53), 52, Pz=H, arm=P["load"]["arm"])
studio("hero-intake", -66, (2.7, -2.7, 1.35), (0.06, -0.02, 0.50), 50, Pz=P["hover"]["Pz"], arm=P["hover"]["arm"], intake=0)
studio("hero-arm", -52, (1.9, -1.9, 1.15), (0.08, 0.05, 0.62), 58, Pz=P["hover"]["Pz"], arm=P["hover"]["arm"])
studio("hero-climb", 140, (2.4, -2.4, 1.5), (-0.1, 0, 0.62), 52, Pz=P["load"]["Pz"] + 8, arm=P["load"]["arm"], climber=D["joints"]["climber"]["out"])
studio("hero-l4", -150, (4.1, -4.1, 1.75), (0.0, 0, 1.02), 52, Pz=P["L4"]["Pz"], arm=P["L4"]["arm"])


def l4(r):
    p, yaw = at_face(r, 1, 1)
    r.pose(P["L4"]["Pz"], P["L4"]["arm"], UP)
    hold(coral(), r, P["L4"]["Pz"], P["L4"]["arm"])
    out = (p - Vector((-REEF_X, 0, 0))).normalized()
    side = Vector((-out.y, out.x, 0))
    c = Vector((p.x, p.y, 0))
    return c + side * 3.5 + out * 1.9 + Vector((0, 0, 1.5)), c - out * 0.30 + Vector((0, 0, 1.04))


def net(r):
    r.place(-1.35, 2.4, math.radians(-90))
    r.pose(P["net"]["Pz"], P["net"]["arm"], UP)
    a = algae("algae held")
    hold_algae(a, r, P["net"]["Pz"], P["net"]["arm"])
    return Vector((-2.1, -2.3, 1.35)), Vector((-0.75, 2.4, 1.42))


on_field("field-l4", l4, None, None, 34)
on_field("field-net", net, None, None, 30)
