"""How far can the end effector's wheels wear before pickups suffer? Rubber lost from the radius, and rubber gone slick.

python wear.py [runs per cell]     writes output/2025/wear.json
"""

import json
import sys
from multiprocessing import Pool

import numpy as np
from cycle import Cycle
from drive import MOVES, shuffle
from layout import EE, make
from model import ROOT
from trials import NAMES, friction, wilson


def one(a):
    worn, slick, i = a
    r, move = np.random.default_rng(500000 + i), NAMES[i % len(NAMES)]
    mu = friction(r)
    mu["flex"] *= slick
    e = dict(EE, rr=EE["rr"] - worn, rf=EE["rf"] - worn)
    c = Cycle(make(), mu=mu, mass=float(r.uniform(1.1, 1.8)), speed=float(r.uniform(5, 15)), offset=float(r.uniform(-3, 3)), yaw=float(r.uniform(-20, 20)), after=MOVES[move] if move in MOVES else shuffle(i), log=30, e=e)
    return worn, slick, c.run()


if __name__ == "__main__":
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 90
    cells = [(w, s) for w in (0.0, 1 / 16, 1 / 8, 3 / 16) for s in (1.0, 0.6)]
    with Pool(9) as p:
        R = p.map(one, [(w, s, i) for w, s in cells for i in range(n)], chunksize=4)
    out = {}
    for w, s in cells:
        q = [r for a, b, r in R if (a, b) == (w, s)]
        h = sum(r["held"] for r in q)
        rub = float(np.median([r["scrub"][0] for r in q if r["held"]] or [0]))
        out[f"{w:.4f}|{s}"] = dict(n=n, held=h, rub=rub)
        print(f"worn {w:.4f} in, grip x{s}: held {h} of {n} {np.round(wilson(h, n), 2).tolist()}, worst wheel rubs {rub:.1f} in along the coral", flush=True)
    (ROOT / "output/2025/wear.json").write_text(json.dumps(out))
