"""Atoll against the official REEFSCAPE field: every scoring and algae pose at the reef, then the climb.

python fieldcheck.py      needs output/2025/cots/field.glb, see step2glb.py
"""

import math
import sys

import fcl
import trimesh
from atoll import *
from clash import MOVING, Scene, pose_transforms, pull
from export import matrix, mesh
from robot import build

REEF_X, FACE, BRANCH = 168.69, D["reef"]["face_from_centre"], D["reef"]["branch_y"]
CORAL = Part("CORAL", "coral", pipe((0, 0, -CORAL_L / 2), (0, 0, CORAL_L / 2), 4.5, 4.0), "delrin")
UP, FLOOR = D["joints"]["intake"]["home"], D["joints"]["intake"]["floor"]


def obj(v, f, r=np.eye(3), p=np.zeros(3)):
    """Collision mesh with its bounding box."""
    v = np.asarray(v, float) @ np.asarray(r).T + p
    m = fcl.BVHModel()
    m.beginModel(len(v), len(f))
    m.addSubModel(v, np.asarray(f))
    m.endModel()
    return fcl.CollisionObject(m), v.min(0), v.max(0)


BOX = {}


def box_of(p, q):
    if id(p) not in BOX:
        v = mesh(p.shape, 0.4, 0.5)[0]
        lo, hi = v.min(0), v.max(0)
        BOX[id(p)] = np.array([(x, y, z) for x in (lo[0], hi[0]) for y in (lo[1], hi[1]) for z in (lo[2], hi[2])])
    w = (BOX[id(p)] @ q[:3, :3].T + q[:3, 3]) / IN
    return w.min(0), w.max(0)


def reef():
    """Reef parts in inches: x out of the face toward the robot, y along the face, z up, origin at the reef centre."""
    s = trimesh.load(ROOT / "output/2025/cots/field.glb")
    stand = trimesh.transformations.rotation_matrix(math.pi, (1, 0, 0))  # the mesh is stored upside down
    out = []
    for node in s.graph.nodes_geometry:
        t, name = s.graph[node]
        g = s.geometry[name].copy()
        g.apply_transform(stand @ t)
        v = g.vertices / 0.0254
        c = (v.min(0) + v.max(0)) / 2
        size = np.sort(np.ptp(v, 0))
        if math.hypot(c[0] + REEF_X, c[1]) > 40 or v[:, 2].max() < 0.6 or size[2] < 1.0:
            continue
        w = np.c_[v[:, 0] + REEF_X, v[:, 1], v[:, 2]]
        ball = name.startswith("GE-25501")  # two half shells each
        out.append((name, "algae" if ball else "reef", w, g.faces))
    return out


def to_robot(w, face, plane, branch, off=0.0):
    """Reef points seen from a robot parked with its left bumper `off` inches from a face, arm plane on `branch` inches along it."""
    a = math.radians(60 * face)
    n, t = np.array((math.cos(a), math.sin(a))), np.array((-math.sin(a), math.cos(a)))
    out, along = w[:, :2] @ n, w[:, :2] @ t
    # robot +y looks at the reef, robot +x runs along the face
    return np.c_[plane + along - branch, HY + D["chassis"]["bumper"] + FACE + off - out, w[:, 2]]


def gap(s, moves, others, bodies=MOVING + ("chassis",)):
    """Smallest distance from the robot to a list of (name, collision object), and every overlap."""
    best, hits = (9e9, "", ""), []
    lows, highs = np.array([x[1][1] for x in others]), np.array([x[1][2] for x in others])
    for p, t, body, o in s.parts:
        if body not in bodies:
            continue
        q = matrix(moves[body].Multiplied(t) if body in moves else t)
        lo, hi = box_of(p, q)
        apart = np.linalg.norm(np.maximum(0, np.maximum(lo - highs, lows - hi)), axis=1)
        near = np.argsort(apart)
        if apart[near[0]] > min(best[0], 8):
            continue
        o.setTransform(fcl.Transform(q[:3, :3], q[:3, 3] / IN))
        for k in near:
            if apart[k] > min(best[0], 8):
                break
            name, (x, *_) = others[k]
            d = fcl.distance(o, x, fcl.DistanceRequest(), fcl.DistanceResult())
            if d <= 0:
                hits.append((p.name[:34], name[:28]))
            elif d < best[0]:
                best = (d, p.name[:34], name[:28])
    return best, hits


def reef_check(s):
    parts, P = reef(), D["poses"]
    print(len(parts), "reef parts from the official field,", sum(k == "algae" for _, k, *_ in parts), "algae")
    # a face whose ball sits low, for the low pose; the next face has a high ball
    level = {}
    for name, k, w, f in parts:
        if k == "algae":
            c = (w.min(0) + w.max(0)) / 2
            level[round(math.degrees(math.atan2(c[1], c[0])) / 60) % 6] = c
    low = next(k for k, c in level.items() if c[2] < 45)
    high = next(k for k, c in level.items() if c[2] > 45)
    for lv in ("L1", "L2", "L3", "L4", "algae_low", "algae_high"):
        for side in (1, -1) if lv in ("L2", "L3", "L4") else (0,):
            face = high if lv == "algae_high" else low
            here = [(n, obj(to_robot(w, face, ARM_X, side * BRANCH, P[lv].get("stand_off", 0.0)), f)) for n, k, w, f in parts if k == "reef"]
            pz, a = P[lv]["Pz"], P[lv]["arm"]
            for angle, tag in ((UP, ""),):
                best, hits = gap(s, pose_transforms(pz, a, angle, jaw=37 if "algae" in lv else 2), here)
                print(f"{lv:10s} {'right left'.split()[side > 0] if side else 'middle':6s} {tag:11s} robot clears the reef by {best[0]:.2f} in ({best[1]} / {best[2]})", "OVERLAPS " + str(sorted(set(hits))[:5]) if hits else "")
            if lv[0] == "L" and lv != "L1":
                r, f_ = math.radians(a), math.radians(a + SKEW)
                c = V((ARM_X, PIVOT_Y + ARM_R * math.cos(r), pz + ARM_R * math.sin(r)))
                u = V((0, math.cos(f_), math.sin(f_)))
                v, f = mesh(CORAL.shape, 0.3, 0.4)
                for push in (0.0, 2.0, 4.0, 5.0, 6.0, 8.0):
                    q = matrix(frame(c + u * push, u))
                    x, lo, hi = obj(v / IN, f, q[:3, :3], q[:3, 3] / IN)
                    close = [(n, o[0]) for n, o in here if np.linalg.norm(np.maximum(0, np.maximum(lo - o[2], o[1] - hi))) < 4]
                    d = min(((fcl.distance(x, o, fcl.DistanceRequest(), fcl.DistanceResult()), n) for n, o in close), default=(9, "anything"))
                    print(f"             coral pushed {push:.0f} in out: {'touches ' + d[1][:30] if d[0] <= 0 else f'clear by {d[0]:.2f} in of ' + d[1][:30]}")


def climb_check(s):
    """A deep cage held square in the head through the whole pull."""
    sys.path.insert(0, str(ROOT / "tools/2025/physics"))
    from cage import hang, pose

    solids = [cyl((x, y, 0), (x, y, 24), 1.315) for x in (0, -6) for y in (3, -3)] + [box(-6.69, 0.69, -3.69, 3.69, 0.0, 0.38), box(-6.69, 0.69, -3.69, 3.69, 23.62, 24.0), cyl((-3, 0, 23.8), (-3, 0, 26.2), 0.5)]
    cages = [mesh(x, 0.3, 0.4) for x in solids]
    names = ["near pipe", "near pipe", "far pipe", "far pipe", "bottom plate", "top plate", "eye"]
    for label, pz, arm, inn, a, *_, head in pull():
        c = pose(a)
        u, n = V((c["u"][0], 0, c["u"][1])), V((c["n"][0], 0, c["n"][1]))
        t = matrix(frame((c["base"][0], 0, c["base"][1]), u, -n))
        here = [(k, obj(v / IN, f, t[:3, :3], t[:3, 3] / IN)) for k, (v, f) in zip(names, cages)]
        _, hits = gap(s, pose_transforms(pz, arm, inn, a, head), here, MOVING + ("chassis", "bumpers"))
        print(f"arms {a:5.1f} deg out, cage leans {math.degrees(c['lean']):4.1f}:", sorted({h for h in hits if not any(k in h[0] for k in ("Saddle", "Latch ear", "Cross tube"))})[:6] or "clear")
    _, tilt, low = hang()
    print(f"hangs {abs(tilt):.1f} deg off level, clear of the carpet by", {k: round(v, 1) for k, v in low.items()})


if __name__ == "__main__":
    s = Scene(build())
    if "climb" not in sys.argv:
        reef_check(s)
    climb_check(s)
