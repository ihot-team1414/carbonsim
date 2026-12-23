"""One simulated pickup in a single picture: the coral at a dozen moments, through a ghosted robot.

blender -b -P path.py            writes output/2025/renders/coral-path.png
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from mathutils import Quaternion
from scene import *

I = D["joints"]["intake"]


def trail(points, name="trail", radius=0.35, colour=(1.0, 0.33, 0.03)):
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions, cu.bevel_depth, cu.bevel_resolution = "3D", radius * IN, 4
    sp = cu.splines.new("POLY")
    sp.points.add(len(points) - 1)
    for p, q in zip(sp.points, points):
        p.co = (*q, 1)
    o = bpy.data.objects.new(name, cu)
    bpy.context.scene.collection.objects.link(o)
    cu.materials.append(material(name, colour, 0.4, 0, 1, 1.2))
    return o


def ghost(robot, alpha):
    """Fade everything but the parts that touch the coral."""
    for b, e in robot.body.items():
        if b.startswith(("roller_", "ee_wheels")):
            continue
        for o in e.children:
            for s in o.material_slots:
                m = s.material.copy()
                p = m.node_tree.nodes["Principled BSDF"]
                p.inputs["Alpha"].default_value = min(alpha, p.inputs["Alpha"].default_value)
                s.material = m


reset(samples=96, res=(2000, 1300))
world(0.45)
area((3.5, -2.0, 3.8), (0, 0, 0.6), 2.5, 300)
area((2.5, 3.5, 3.5), (0, 0.4, 1.0), 2.0, 180, (1, 0.94, 0.86))
area((-3.0, 0.5, 3.2), (0, 0, 0.8), 2.0, 160, (0.8, 0.88, 1))
plane(60, 0, carpet())
run = next(r for r in json.loads((ROOT / "output/2025/runs/speeds.json").read_text()) if r["title"] == "10 ft/s")
m = run["result"]["marks"]


def local(f):
    """Coral in the robot frame."""
    q = f["coral"][0]
    base = Matrix.Translation((f["base"][0], f["base"][1], 0)) @ Matrix.Rotation(f["base"][2], 4, "Z")
    return base.inverted() @ Matrix.Translation(q[:3]) @ Quaternion(q[3:]).to_matrix().to_4x4()


F = [f for f in run["frames"] if local(f).translation.x < 28 * IN and f["t"] < m["done"]]
last = F[-1]
r = Robot(ROOT / "output/2025/robot-bodies.glb")
r.pose(last["pz"], last["arm"], I["floor"])
ghost(r, 0.30)
trail([local(f).translation for f in F], radius=0.22)
t0 = F[0]["t"]
times = [t0, t0 + 0.05, t0 + 0.09, m["aboard"] - 0.05, m["aboard"], m["aboard"] + 0.05, m["aboard"] + 0.11, m["docked"], m["carry"], m["carry"] + 0.14, m["carry"] + 0.30, m["carry"] + 0.40, last["t"]]
for i, t in enumerate(times):
    o = coral(f"g{i}")
    k = i / (len(times) - 1)
    o.data.materials.clear()
    o.data.materials.append(material(f"ghost{i}", (0.90 - 0.75 * k, 0.16 + 0.22 * k, 0.02 + 0.65 * k), 0.45, 0, 1))
    o.matrix_world = local(min(F, key=lambda f: abs(f["t"] - t)))
camera((3.3, -1.75, 1.35), (0.22, 0.10, 0.68), 42)
out = ROOT / "output/2025/renders"
out.mkdir(parents=True, exist_ok=True)
shoot(out / "coral-path.png")
