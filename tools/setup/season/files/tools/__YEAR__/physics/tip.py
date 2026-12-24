"""How hard can the robot stop, turn or be pushed before wheels lift? Statics from the CAD weights, for every named pose.

python tip.py      run cad/robot.py first, it writes the weights
A fast-moving mechanism adds to this. tools/2025/physics/tip.py shows how to simulate that.
"""

import json
import math
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "tools/__YEAR__/cad"))
from kit import apply  # noqa: E402
from pose import D, pose_transforms  # noqa: E402

WEIGHTS = ROOT / "output/__YEAR__/mass.json"
if not WEIGHTS.exists():
    sys.exit("Run cad/robot.py first: it writes the weights this needs.")
M = json.loads(WEIGHTS.read_text())["bodies"]
X, Y = (max(abs(w[i]) for w in D["chassis"]["wheel_centres"]) for i in (0, 1))
TILES = 1.1  # g the carpet can give four swerve modules, about

for name, pose in D["poses"].items():
    move, w, c = pose_transforms(pose), 0.0, [0.0] * 3
    for body, b in M.items():
        at = apply(move[body], b["cg"]) if body in move else b["cg"]
        w += b["lb"]
        c = [a + b["lb"] * float(q) for a, q in zip(c, at)]
    x, y, z = (q / w for q in c)
    g = {"braking": (X - x) / z, "speeding up": (X + x) / z, "cutting left": (Y + y) / z, "cutting right": (Y - y) / z}
    k, worst = min(g.items(), key=lambda q: q[1])
    print(f"{name:12s} {w:.0f} lb, centre of gravity {z:.1f} in up. Wheels lift at {worst:.2f} g when {k}" + ("" if worst > TILES else f"  <-- the carpet can give {TILES} g, so limit the driving"))
