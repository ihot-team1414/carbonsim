"""R102/R104/R105 envelope check: start height, frame overhang and reach past the frame in every pose."""

import numpy as np
from base import *
from clash import pose_transforms
from export import matrix, mesh
from robot import build

robot, cache = build(), {}
up, fl = D["joints"]["intake"]["home"], D["joints"]["intake"]["floor"]
poses = {k: (v["Pz"], v["arm"], fl if k == "hover" else D["joints"]["intake"]["start"] if k == "start" else up, None) for k, v in D["poses"].items() if "Pz" in v}
poses["climber out"] = (D["poses"]["load"]["Pz"], D["joints"]["arm"]["home"], up, D["joints"]["climber"]["out"])
print(f"frame perimeter {2 * (2 * HX + 2 * HY):.0f} in (limit 120)")
for name, (pz, arm, i, c) in poses.items():
    m, lo, hi, who = pose_transforms(pz, arm, i, c), np.full(3, 9e9), np.full(3, -9e9), [""] * 3
    for p, t, body, _ in robot.walk():
        if body == "bumpers":
            continue
        if id(p) not in cache:
            cache[id(p)] = mesh(p.shape, 0.5, 0.6)[0] / IN
        q = matrix(m[body].Multiplied(t) if body in m else t)
        v = cache[id(p)] @ q[:3, :3].T + q[:3, 3] / IN
        for a in range(3):
            if v[:, a].max() > hi[a]:
                hi[a], who[a] = v[:, a].max(), p.name[:26]
        lo = np.minimum(lo, v.min(0))
    over = dict(front=hi[0] - HX, rear=-HX - lo[0], left=hi[1] - HY, right=-HY - lo[1])
    print(f"{name:13s} height {hi[2]:5.1f}  past frame:", {k: round(float(v), 2) for k, v in over.items()}, "lowest", round(float(lo[2]), 2), "top:", who[2])
