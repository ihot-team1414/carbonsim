"""Find parts that occupy the same space. Mesh BVHs find candidate pairs, solid booleans measure the real overlap."""

from collections import defaultdict
from itertools import combinations

import fcl
from base import *
from export import matrix, mesh

EXPECT = ("belt", "chain", "bearing", "gear", "pulley", "sprocket", "sleeve", "spacer", "collar", "MK5n", "wheel", "MAXPlanetary", "217-", "ratchet", "Ratchet", "rope", "rounded hex", "vectored", "X60", "X44")


def volume(a, ta, b, tb):
    s = common(moved(a.shape, ta), moved(b.shape, tb))
    g = GProp_GProps()
    BRepGProp.VolumeProperties_s(s, g)
    return abs(g.Mass()) / IN**3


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


def static(robot):
    """Print every overlap inside the robot as drawn, leaving out pairs that are meant to nest."""
    s, n = Scene(robot), 0
    for r in s.clashes({}, same=True) + s.clashes({}):
        if not (any(k in r[2] for k in EXPECT) and any(k in r[4] for k in EXPECT)):
            n += 1
            print(r)
    return n
