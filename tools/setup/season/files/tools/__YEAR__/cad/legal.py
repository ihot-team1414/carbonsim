"""Size and weight against the rules in design.json, in every named pose. Put this season's limits there first."""

import json

from base import *
from export import OUT, matrix, mesh
from pose import pose_transforms
from robot import build

if __name__ == "__main__":
    robot, R, cache, bad = build(), D["rules"], {}, []
    around = 4 * (HX + HY)
    print(f"frame perimeter {around:.0f} in (limit {R['perimeter']})")
    bad += ["perimeter"] * (around > R["perimeter"])
    if (OUT / "mass.json").exists():
        lb = json.loads((OUT / "mass.json").read_text())["robot_lb"]
        print(f"weight {lb} lb (limit {R['robot_lb']}), from the last run of robot.py")
        bad += ["weight"] * (lb > R["robot_lb"])
    for name, pose in D["poses"].items():
        m, lo, hi = pose_transforms(pose), np.full(3, 9e9), np.full(3, -9e9)
        for p, t, body, _ in robot.walk():
            if body == "bumpers":
                continue
            if id(p) not in cache:
                cache[id(p)] = mesh(p.shape, 0.5, 0.6)[0] / IN
            q = matrix(m[body].Multiplied(t) if body in m else t)
            v = cache[id(p)] @ q[:3, :3].T + q[:3, 3] / IN
            lo, hi = np.minimum(lo, v.min(0)), np.maximum(hi, v.max(0))
        top, reach = float(hi[2]), float(max(hi[0] - HX, -HX - lo[0], hi[1] - HY, -HY - lo[1]))
        print(f"{name:12s} height {top:5.1f} in, {reach:4.1f} in past the frame, lowest point {lo[2]:.2f} in")
        if name == "start":
            bad += ["start height"] * (top > R["start_height"]) + ["start pose sticks out"] * (reach > 0.05)
        bad += [f"{name}: reach"] * (reach > R["reach"])
    print("problems:", ", ".join(bad) or "none")
