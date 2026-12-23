"""Interference check. Mesh BVHs find candidate pairs, solid booleans measure the real overlap.

python clash.py static          overlaps inside the docked robot
python clash.py motion          moving bodies against everything along the match paths
"""

import sys
from collections import defaultdict
from itertools import combinations

import fcl
import numpy as np
from base import *
from export import matrix, mesh
from robot import build

J, POSE = D["joints"], D["poses"]
EXPECT = ("belt", "chain", "bearing", "gear", "pulley", "sprocket", "sleeve", "spacer", "collar", "MK5n", "wheel", "MAXPlanetary", "217-", "ratchet", "Ratchet", "rope", "rounded hex", "vectored", "X60", "X44")


def volume(a, ta, b, tb):
    s = common(moved(a.shape, ta), moved(b.shape, tb))
    g = GProp_GProps()
    BRepGProp.VolumeProperties_s(s, g)
    return abs(g.Mass()) / IN**3


def pose_transforms(Pz, arm, intake, climber=0.0, head=None, swing_=0.0):
    e, a = J["elevator"], D["arm"]
    dz = Pz - e["home"]
    up = shift(z=dz)
    swing = up.Multiplied(turn((a["plane_x"], a["pivot_y"], e["home"]), (1, 0, 0), arm - J["arm"]["home"]))
    px, pz = J["intake"]["pivot"]
    fold = turn((px, 0, pz), (0, -1, 0), intake - J["intake"]["home"])
    hx, hz = J["intake"]["rollers"]["C"]  # the front roller arms pivot on roller C, given in the floor pose
    lift_ = fold.Multiplied(turn((px, 0, pz), (0, -1, 0), J["intake"]["home"])).Multiplied(turn((hx, 0, hz), (0, -1, 0), swing_)).Multiplied(turn((px, 0, pz), (0, 1, 0), J["intake"]["home"]))
    qx, qz = J["climber"]["pivot"]
    hook = turn((qx, 0, qz), (0, 1, 0), climber)
    if head is not None:  # latched: the head turns with the cage about its pin
        r = math.radians(J["climber"]["home_from_vertical"])
        pin = (qx - J["climber"]["arm"] * math.sin(r), 0, qz - J["climber"]["arm"] * math.cos(r))
        latched = hook.Multiplied(turn(pin, (0, 1, 0), head))
    at_head = latched if head is not None else hook
    return {"climber_head": at_head, **{f"latch_{k}": at_head for k in ("il", "ol", "ir", "or")}, "stage1": shift(z=dz / 2), "carriage": up, "arm": swing, "ee_wheels_front": swing, "ee_wheels_rear": swing,
            "intake": fold, **{f"roller_{k}": fold for k in ("B", "C", "K1", "K2", "K3")}, "intake_swing": lift_, "roller_A": lift_, "climber": hook}


class Scene:
    def __init__(self, robot, fasteners=False):
        cache = {}
        self.parts = []
        for p, t, body, path in robot.walk():
            if p.detail == "fastener" and not fasteners:
                continue
            if id(p) not in cache:
                v, f = mesh(p.shape, 0.4, 0.5)
                m = fcl.BVHModel()
                m.beginModel(len(v), len(f))
                m.addSubModel(v / IN, f)
                m.endModel()
                cache[id(p)] = m
            self.parts.append((p, t, "chassis" if body.startswith(("module", "wheel")) else body, fcl.CollisionObject(cache[id(p)])))

    def clashes(self, moves, bodies=None, same=False, limit=0.004):
        by = defaultdict(list)
        placed = []
        for i, (p, t, body, o) in enumerate(self.parts):
            u = moves[body].Multiplied(t) if body in moves else t
            m = matrix(u)
            o.setTransform(fcl.Transform(m[:3, :3], m[:3, 3] / IN))
            by[body].append(i)
            placed.append(u)
        out = []
        groups = [(b, b) for b in by] if same else [(a, b) for a, b in combinations(by, 2) if bodies is None or a in bodies or b in bodies]
        for a, b in groups:
            pairs = combinations(by[a], 2) if a == b else ((i, k) for i in by[a] for k in by[b])
            for i, k in pairs:
                oi, ok = self.parts[i][3], self.parts[k][3]
                if fcl.collide(oi, ok, fcl.CollisionRequest(), fcl.CollisionResult()):
                    v = volume(self.parts[i][0], placed[i], self.parts[k][0], placed[k])
                    if v > limit:
                        out.append((round(v, 3), a, self.parts[i][0].pn + " " + self.parts[i][0].name[:34], b, self.parts[k][0].pn + " " + self.parts[k][0].name[:34]))
        return sorted(out, reverse=True)


def paths():
    """Match motions as (label, Pz, arm, intake, climber) samples."""
    h, up = POSE["hover"], J["intake"]["home"]
    lift = lambda n, a, b, k=6: [(n, *(np.array(a) + (np.array(b) - a) * i / k)) for i in range(k + 1)]
    out = lift("dock to hover", (21.94, -111, up, 0), (h["Pz"], -111, up, 0), 4) + lift("grab, intake still down", (h["Pz"], -111, 0, 0), (21.94, -111, 0, 0), 5)
    out += lift("intake sweep", (h["Pz"], -111, up, 0), (h["Pz"], -111, J["intake"]["floor"], 0), 10)
    for k in ("L2", "L3", "L4", "algae_low", "algae_high"):
        p = POSE[k]
        clear = max(p["Pz"], 36.0)
        out += lift(f"rise for {k}", (h["Pz"], -111, up, 0), (clear, -111, up, 0), 3)
        out += lift(f"swing for {k}", (clear, -111, up, 0), (clear, p["arm"], up, 0), 8)
        if clear != p["Pz"]:
            out += lift(f"settle to {k}", (clear, p["arm"], up, 0), (p["Pz"], p["arm"], up, 0), 3)
    out += lift("algae to net", (51.4, 34, up, 0), (76, 34, up, 0), 4) + lift("net swing", (76, 34, up, 0), (76, 137, up, 0), 6)
    out += lift("algae carry", (51.4, 34, up, 0), (20, 80, up, 0), 6) + lift("processor", (20, 80, up, 0), (POSE["processor"]["Pz"], 34, up, 0), 4)
    st = POSE["start"]
    out += lift("start, preload", (st["Pz"], st["arm"], J["intake"]["start"], 0), (st["Pz"], st["arm"], up, 0), 3) + lift("start to L4", (st["Pz"], st["arm"], up, 0), (75.57, 9, up, 0), 6)
    out += lift("start to hover", (st["Pz"], st["arm"], up, 0), (36, 90, up, 0), 3) + lift("to hover", (36, 90, up, 0), (36, -111, up, 0), 8)
    out += lift("climber out", (22, -111, up, 0), (22, -111, up, J["climber"]["out"]), 6)
    return out


if __name__ == "__main__":
    s = Scene(build())
    mode = sys.argv[1] if len(sys.argv) > 1 else "static"
    if mode == "static":
        rows = s.clashes({}, same=True) + s.clashes({})
        for r in rows:
            if any(k in r[2] for k in EXPECT) and any(k in r[4] for k in EXPECT):
                continue
            print(r)
    else:
        seen = {}
        for label, pz, a, i, c in paths():
            for r in s.clashes(pose_transforms(pz, a, i, c), bodies=("stage1", "carriage", "arm", "ee_wheels_front", "ee_wheels_rear", "intake", "intake_swing", *[f"roller_{k}" for k in ("A", "B", "C", "K1", "K2", "K3")], "climber", "climber_head", "latch_il", "latch_ol", "latch_ir", "latch_or")):
                if all(any(w in q for w in EXPECT) for q in (r[2], r[4])) and r[1][:2] != "ee" and r[3][:2] != "ee":
                    continue
                k = (r[2], r[4])
                if k not in seen or r[0] > seen[k][0]:
                    seen[k] = (r[0], label, round(float(pz), 1), round(float(a)), round(float(i)), round(float(c)))
        for k, v in sorted(seen.items(), key=lambda q: -q[1][0]):
            print(v, *k, sep=" | ")
        print(len(seen), "moving clashes")
