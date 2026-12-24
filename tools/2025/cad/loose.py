"""Is every part attached? Lists groups of parts that touch nothing else in their own moving body.

python loose.py       a belt that runs onto another body's pulley is expected
"""

from collections import defaultdict

import fcl
import numpy as np
from base import *
from solids import Scene
from export import matrix, mesh
from robot import build

GAP = 0.03  # in

if __name__ == "__main__":
    s, bodies = Scene(build(), fasteners=True), defaultdict(list)
    for p, t, b, o in s.parts:
        m = matrix(t)
        o.setTransform(fcl.Transform(m[:3, :3], m[:3, 3] / IN))
        w = mesh(p.shape, 0.4, 0.5)[0] / IN @ m[:3, :3].T + m[:3, 3] / IN
        bodies[b].append((p, o, w.min(0), w.max(0)))
    count = 0
    for b, parts in bodies.items():
        lo, hi, up = np.array([q[2] for q in parts]), np.array([q[3] for q in parts]), list(range(len(parts)))

        def root(i):
            while up[i] != i:
                up[i] = up[up[i]]
                i = up[i]
            return i

        for i in range(len(parts)):
            for k in map(int, np.where(((lo <= hi[i] + GAP) & (hi >= lo[i] - GAP)).all(1))[0]):
                if k > i and root(i) != root(k):
                    x, y = parts[i][1], parts[k][1]
                    if fcl.collide(x, y, fcl.CollisionRequest(), fcl.CollisionResult()) or fcl.distance(x, y, fcl.DistanceRequest(), fcl.DistanceResult()) < GAP:
                        up[root(i)] = root(k)
        groups = defaultdict(list)
        for i in range(len(parts)):
            groups[root(i)].append(i)
        for g in sorted(groups.values(), key=len)[:-1]:
            count += 1
            print(f"loose in {b}:", [f"{parts[i][0].pn} {parts[i][0].name[:30]}" for i in g][:4], "at", ((lo[g].min(0) + hi[g].max(0)) / 2).round(1))
    print(f"{sum(map(len, bodies.values()))} parts in {len(bodies)} bodies, {count} loose groups")
