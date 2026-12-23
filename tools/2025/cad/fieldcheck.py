"""Atoll against the official REEFSCAPE field CAD: scoring, algae and climb geometry.

python fieldcheck.py path/to/FE-2025.STEP
"""

import json
import sys

import fcl
from base import *
from clash import Scene, pose_transforms, volume
from export import matrix, mesh
from OCP.IFSelect import IFSelect_RetDone
from OCP.STEPControl import STEPControl_Reader
from OCP.Bnd import Bnd_Box
from OCP.BRepBndLib import BRepBndLib
from robot import build

REEF = 32.75
FACE_Y = HY + D["chassis"]["bumper"] + REEF  # reef centre when the bumper touches the face


def solids_near(path, centre, radius, zmax=90):
    """Field solids (field axes, mm) whose box centre is near a point in inches."""
    r = STEPControl_Reader()
    assert r.ReadFile(path) == IFSelect_RetDone
    r.TransferRoots()
    out = []
    for s in cots._solids(r.OneShape()):
        b = Bnd_Box()
        BRepBndLib.Add_s(s, b)
        x0, y0, z0, x1, y1, z1 = [v / IN for v in b.Get()]
        if math.hypot((x0 + x1) / 2 - centre[0], (z0 + z1) / 2 - centre[1]) < radius and max(x1 - x0, y1 - y0, z1 - z0) > 1.5:
            out.append(s)
    return out


def field_to_robot(origin, x, y, outward="y"):
    """Field (x out of the reef face, y up, z) to robot axes with the origin placed at (x, y)."""
    t = gp_Trsf()
    # field x -> -robot y, field y -> robot z, field z -> -robot x
    t.SetValues(0, 0, -1, x * IN, -1, 0, 0, y * IN, 0, 1, 0, 0)
    return t.Multiplied(shift(-origin[0], 0, -origin[1]))


def coral_part():
    return Part("CORAL", "coral", pipe((0, 0, -CORAL_L / 2), (0, 0, CORAL_L / 2), 4.5, 4.0), "delrin")


BOUNDS = {}


def bounds(p, q):
    if id(p) not in BOUNDS:
        BOUNDS[id(p)] = mesh(p.shape, 0.4, 0.5)[0]
    w = (BOUNDS[id(p)] @ q[:3, :3].T + q[:3, 3]) / IN
    return w.min(0), w.max(0)


def min_gap(scene, moves, bodies, others):
    """Smallest mesh distance between moving bodies and a list of (Part, transform)."""
    best = (9e9, "", "")
    objs = []
    for p, t in others:
        v, f = mesh(p.shape, 3.0, 0.6) if p.massprops()[0] > 500 else mesh(p.shape, 0.6, 0.5)  # the ball is huge
        m = fcl.BVHModel()
        m.beginModel(len(v), len(f))
        m.addSubModel(v / IN, f)
        m.endModel()
        q = matrix(t)
        w = (v @ q[:3, :3].T + q[:3, 3]) / IN
        objs.append((p, t, fcl.CollisionObject(m, fcl.Transform(q[:3, :3], q[:3, 3] / IN)), w.min(0), w.max(0)))
    hits = []
    for p, t, body, o in scene.parts:
        if body not in bodies:
            continue
        u = moves[body].Multiplied(t) if body in moves else t
        q = matrix(u)
        o.setTransform(fcl.Transform(q[:3, :3], q[:3, 3] / IN))
        lo, hi = bounds(p, q)
        for p2, t2, o2, lo2, hi2 in objs:
            apart = np.linalg.norm(np.maximum(0, np.maximum(lo - hi2, lo2 - hi)))
            if apart > 6 or (apart > 0 and apart >= best[0]):
                continue
            res = fcl.DistanceResult()
            d = fcl.distance(o, o2, fcl.DistanceRequest(), res)
            if d <= 0:
                v = volume(p, u, p2, t2)
                if v > 0.003:
                    hits.append((round(v, 3), p.pn, p.name[:30], p2.pn))
                d = 0
            if d < best[0]:
                best = (d, p.pn + " " + p.name[:30], p2.pn)
    return best, sorted(hits, reverse=True)


def climb_check(s, up):
    """Latch, swing and hang, with a deep cage in the heads."""
    everything = ("stage1", "carriage", "arm", "ee_wheels_front", "ee_wheels_rear", "chassis", "intake", "climber", "climber_head")
    J = D["joints"]["climber"]
    pipes = [box(-0.6575, 0.6575, -0.6575, 0.6575, 0, 24)]
    cage_solids = [cyl((x, y, 0), (x, y, 24), 1.315) for x in (0, -6) for y in (3, -3)] + [box(-6.37, 0.37, -3.37, 3.37, 0.12, 0.87), box(-6.37, 0.37, -3.37, 3.37, 23.12, 23.87)]
    cage = Part("CAGE", "deep cage", compound(cage_solids + [cyl((-3, 0, 23.8), (-3, 0, 26.2), 0.5)]), "steel")
    lean, g = math.radians(J["cage_lean_deg"]), J["pin_to_pipe"]
    zl = None
    for frac in (1.0, 0.8, 0.6, 0.4, 0.2, 0.0):
        ang = J["out"] * frac
        psi = math.radians(J["home_from_vertical"] + ang)
        pin = V((J["pivot"][0] - J["arm"] * math.sin(psi), J["pivot"][1] - J["arm"] * math.cos(psi)))
        d = pin - V(J["saddle"])
        ph = max(0.0, math.atan2(d[0], d[1]) + math.asin((0.6575 + J["saddle_radius"] - g) / np.linalg.norm(d)))
        zl = pin[1] if zl is None else zl
        up_ = V((math.sin(ph), 0, math.cos(ph)))
        base = V((pin[0], 0, pin[1])) + g * V((-math.cos(ph), 0, math.sin(ph))) - up_ * (zl - 3.13)
        t = frame(base, up_, (math.cos(ph), 0, -math.sin(ph)))
        gap, hits = min_gap(s, pose_transforms(D["joints"]["elevator"]["home"], HOME, up, ang, math.degrees(ph) + J["out"] - ang), everything + ("bumpers",), [(cage, t)])
        eye = apply(t, (-3, 0, 26.24))
        print(f"cage swing {frac:.1f} lean {math.degrees(ph):.1f} overlap:", hits[:6], "eye", eye.round(2))
    m = json.loads((ROOT / "output/2025/mass.json").read_text())
    g = V(m["cg_all_in_home"])
    u = unit((eye[0] - g[0], 0, eye[2] - g[2]))
    pts = {"front bumper": (HX + 3.25, 0, 1.25), "rear bumper": (-HX - 3.25, 0, 1.25), "front wheel": (12.375 + 0.5, 0, 0.02), "rear wheel": (-12.375 - 0.5, 0, 0.02)}
    print("hang tilt %.1f deg" % math.degrees(math.atan2(eye[0] - g[0], eye[2] - g[2])), {k: round(29.37 - float((eye - V(q)) @ u), 2) for k, q in pts.items()}, "in above carpet")


if __name__ == "__main__":
    robot = build()
    s = Scene(robot)
    if len(sys.argv) < 2:  # no field STEP at hand: only the climb needs none
        climb_check(s, D["joints"]["intake"]["home"])
        sys.exit()
    reef = [Part(f"reef {i}", "reef", x, "steel") for i, x in enumerate(solids_near(sys.argv[1], (168.69, 0), 40))]
    print(len(reef), "reef solids")
    up = D["joints"]["intake"]["home"]
    moving = ("stage1", "carriage", "arm", "ee_wheels_front", "ee_wheels_rear")
    everything = moving + ("chassis", "intake", "intake_swing", *[f"roller_{k}" for k in ("A", "B", "C", "K1", "K2", "K3")], "climber")
    P = D["poses"]
    for side in (1, -1):
        for lv in ("L1", "L2", "L3", "L4", "algae_low", "algae_high"):
            branch = 0 if "algae" in lv or lv == "L1" else 6.47 * side
            # choose the robot position so the arm plane lines up with the branch
            t = field_to_robot((168.69, 0), ARM_X + branch, FACE_Y)
            pz, a = P[lv]["Pz"], P[lv]["arm"]
            mv = pose_transforms(pz, a, up)
            others = [(p, t) for p in reef if "algae" in lv or p.massprops()[0] < 500]  # coral goes on after the ball is cleared
            gap, hits = min_gap(s, mv, everything, others)
            print(f"{lv:10s} side {side:+d}  robot to reef gap {gap[0]:.2f} in ({gap[1]} / {gap[2]})", hits[:4])
            if "algae" not in lv:
                r, f = math.radians(a), math.radians(a + SKEW)
                c = (ARM_X, PIVOT_Y + ARM_R * math.cos(r), pz + ARM_R * math.sin(r))
                held = [(coral_part(), frame(c, (0, math.cos(f), math.sin(f))))]
                g2, h2 = min_gap(s, mv, everything, held)
                hits = [round(volume(held[0][0], held[0][1], p, t), 3) for p, t in others]
                nose = V(c) + V((0, math.cos(f), math.sin(f))) * CORAL_L / 2
                print(f"           coral overlap with reef {max(hits):.3f} in^3, nose at y={nose[1]:.2f} z={nose[2]:.2f}; robot/coral contact {[(h[0], h[2]) for h in h2[:5]]}")
    climb_check(s, up)
