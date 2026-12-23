"""How far can the grab wheels wear before the handoff suffers? Radius lost to wear, and rubber gone slick.

python wear.py [runs per cell]
"""

import json
import sys

import numpy as np
from layouts import MID
from model import ROOT
from trials import NAMES, friction, run, wilson

if __name__ == "__main__":
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 20
    jobs = []
    for worn in (0.0, 1 / 16, 1 / 8, 3 / 16):
        for slick in (1.0, 0.6):
            for j, m in enumerate(NAMES):
                for i in range(n):
                    s = 500000 + j * 1000 + i
                    r = np.random.default_rng(s)
                    mu = friction(r)
                    mu["flex"] *= slick
                    jobs.append((f"{worn:.4f}|{slick}", s, dict(speed=float(r.uniform(6, 15)), offset=float(r.uniform(-2, 2)) + MID, yaw=float(r.uniform(-12, 12)), move=m, mu=mu, L=dict(wheel_r=1.125 - worn))))
    R = run(jobs)
    out = {}
    for k in sorted(R):
        d, h = (sum(bool(r[q]) for r, _ in R[k]) for q in ("docked", "held"))
        out[k] = dict(docked=d, held=h, scrub=float(np.median([r["scrub"][0] for r, _ in R[k] if r["held"]] or [0])))
        w, s = k.split("|")
        print(f"worn {float(w):.3f} in, grip x{s}: held {h} of {d} seated, {h / d:.3f} {np.round(wilson(h, d), 3).tolist()}, rubs {out[k]['scrub']:.1f} in along the coral")
    (ROOT / "output/2025/wear.json").write_text(json.dumps(out))
