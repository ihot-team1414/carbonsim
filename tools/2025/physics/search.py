"""Search the intake layout: hard pickups, ordinary pickups with violent driving, the handover, and time.

python search.py [minutes] [seed]     prints every improvement as arguments for layout.P
"""

import json
import random
import sys
import time
from multiprocessing import Pool

import numpy as np
from drive import MOVES, shuffle
from layout import P, make, turned
from model import MU

V = dict(  # step, low, high
    kx=(0.12, 19.45, 20.1), kz=(0.1, 1.6, 2.3), ax=(0.15, 23.2, 24.2), az=(0.1, 4.45, 5.1), hx=(0.3, 18.0, 19.6), hz=(0.25, 10.4, 11.4), hood=(0.12, 7.1, 7.9), slope=(0.06, 0.1, 0.45),
    press=(1.5, 5.0, 15.0), rate=(1.0, 0.0, 8.0), tilt=(0.8, 2.0, 6.5), feed=(0.07, 0.25, 0.8), cap=(0.1, 0.7, 1.4), side=(0.1, 6.6, 7.4), guidex=(0.25, 21.8, 24.0), carry=(0.1, 0.3, 1.0))
CLEAR = 0.92  # the jaws reach this far below the coral's middle


def fits(o):
    p = (o["px"], o["pz"])
    top = max(turned((o["kx"], o["kz"]), p, o["fold"])[1], turned((o["ax"], o["az"]), p, o["fold"])[1]) + 1.0
    return 6.95 < o["armx"] < 7.75 and top < o["zd"] - CLEAR


def jobs(seed):
    r = np.random.default_rng(seed)
    draw = lambda: dict(mu={k: float(r.uniform(v[0], v[2])) for k, v in MU.items()}, mass=float(r.uniform(1.1, 1.8)), k_wheel=float(r.uniform(0.7, 1.3)))
    out = [("hard", None, dict(speed=float(r.uniform(3, 13)), offset=of * float(r.choice((-1, 1))), yaw=(y + float(r.uniform(-7, 7))) * float(r.choice((-1, 1))), until="owned", ee=False, patience=1.5, **draw()))
           for y, ofs in ((90, (0, 1.5, 3.5, 6)), (75, (0, 3, 6)), (58, (0, 3, 7))) for of in ofs for _ in range(6)]
    names = [*MOVES, "shuffle"]
    return out + [("full", names[i % len(names)], dict(speed=float(r.uniform(3, 15)), offset=float(r.uniform(-6, 6)), yaw=float(r.uniform(-40, 40)), early=float(r.uniform(0, 0.25)), **draw())) for i in range(63)]


def one(a):
    from cycle import Cycle

    layout, seed, i = a
    kind, move, k = jobs(seed)[i]
    return kind, Cycle(make(**layout), log=30, after=MOVES[move] if move in MOVES else shuffle(i) if move else None, **k).run()


def score(pool, layout, seed):
    n = len(jobs(seed))
    R = pool.map(one, [(layout, seed, i) for i in range(n)], chunksize=2)
    H, F = ([r for k, r in R if k == q] for q in ("hard", "full"))
    h, w, f = np.mean([r["owned"] for r in H]), np.mean([r["owned"] for r in F]), np.mean([r["held"] for r in F])
    t1 = np.median([r["marks"]["owned"] - r["marks"]["touch"] for r in H + F if r["owned"]] or [2])
    t2 = np.median([r["marks"]["lift"] - r["marks"]["owned"] for r in F if "lift" in r["marks"]] or [2])
    return 0.35 * h + 0.2 * w + 0.45 * f - 0.1 * max(0, t1 - 0.12) - 0.1 * max(0, t2 - 0.5), [round(float(q), 3) for q in (h, w, f, t1, t2)]


if __name__ == "__main__":
    minutes, seed = float(sys.argv[1]) if len(sys.argv) > 1 else 30, int(sys.argv[2]) if len(sys.argv) > 2 else 1
    random.seed(seed)
    t0, pop = time.time(), []
    base = {k: P[k] for k in (*V, "A", "K")}
    print("start fits:", fits(make(**base)))
    with Pool(8) as pool:
        while time.time() - t0 < minutes * 60:
            g = dict(base) if not pop else dict(random.choice(sorted(pop, key=lambda q: -q[0])[:6])[2])
            if pop:
                for k, (s, lo, hi) in V.items():
                    if random.random() < 0.3:
                        g[k] = round(float(np.clip(g[k] + random.gauss(0, s), lo, hi)), 3)
                for k in "AK":
                    if random.random() < 0.3:
                        w = list(g[k])
                        w[random.randrange(len(w))] = random.choice("f<>>f<.")
                        g[k] = "".join(w)
                if not fits(make(**g)):
                    continue
            s, a = score(pool, g, 3)
            if len(pop) < 3 or s > sorted(q[0] for q in pop)[-min(6, len(pop))]:  # promising: confirm on fresh draws
                more = [score(pool, g, q) for q in (4, 5)]
                s, a = (s + sum(q[0] for q in more)) / 3, np.mean([a, *[q[1] for q in more]], 0).round(3).tolist()
            else:
                s -= 0.03
            pop.append((s, a, g))
            if s >= max(q[0] for q in pop):
                print(f"{(time.time() - t0) / 60:.0f} min, {len(pop)} layouts: {s:.4f} caged hard {a[0]} easy {a[1]}, held {a[2]}, {a[3]} s to cage, {a[4]} s to hand over\n  ", json.dumps(g), flush=True)
