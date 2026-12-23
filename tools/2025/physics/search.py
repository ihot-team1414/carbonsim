"""Cross-entropy search over roller positions, speeds and spring settings.

python search.py out.json [generations] [population]
"""

import json
import sys
import time
from multiprocessing import Pool

import numpy as np
from layouts import PARAMS, get, misfit
from model import MU
from drive import MOVES, shuffle
from run import Pickup


def cases(n, seed=1, speeds=(3, 16), off=4.0, yaw=25):
    """Even spread of speed, offset, angle, friction, coral weight."""
    from scipy.stats import qmc

    u = qmc.Sobol(8, seed=seed).random(n)
    out = []
    for q in u:
        mu = {k: v[0] + (v[2] - v[0]) * w for (k, v), w in zip(MU.items(), (q[3], q[4], q[5], q[5], q[6], q[6], q[4]))}
        out.append(dict(speed=speeds[0] + (speeds[1] - speeds[0]) * q[0], offset=off * (2 * q[1] - 1), yaw=yaw * (2 * q[2] - 1), mu=mu, mass=1.1 + 0.7 * q[7], move=len(out)))
    return out


def trial(a):
    k, c = a
    c = dict(c)
    n = c.pop("move")
    names = [*MOVES, "shuffle", "cruise", "turn_and_go"]
    m = names[n % len(names)]
    r = Pickup(get("v2", **k), **c, log=30, patience=1.0, until="docked", after=MOVES.get(m) or shuffle(n)).run(1.9)
    x, _, z = r["pos"]
    if r["docked"]:
        return 1.0 - 0.15 * min(1.5, r["marks"]["docked"] - 0.1)
    if z > 7.2 and 1 < x < 18:
        return 0.45 + 0.2 * (18 - x) / 14
    if r["pickup"]:
        return 0.15
    return 0.12 * max(0, min(1, (z - 2.25) / 6))


if __name__ == "__main__":
    out, gens, pop = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
    names = [n for n, v in PARAMS.items() if v[1] > 0]
    lo, hi = (np.array([PARAMS[n][i] for n in names]) for i in (2, 3))
    mean, sd = (np.array([PARAMS[n][i] for n in names]) for i in (0, 1))
    rng = np.random.default_rng(3)
    best = (-1, None)
    with Pool(10) as pool:
        for g in range(gens):
            C = cases(32 if g < 6 else 64, seed=g)
            X = np.clip(rng.normal(mean, sd, (pop, len(names))), lo, hi)
            X[0] = mean
            if best[1] is not None:
                X[1] = best[1]
            t = time.time()
            r = np.array(pool.map(trial, [(dict(zip(names, map(float, x))), c) for x in X for c in C], chunksize=8)).reshape(pop, len(C))
            s = r.mean(1) - 0.4 * np.array([misfit(dict(zip(names, map(float, x)))) for x in X])
            order = np.argsort(-s)
            elite = X[order[: max(8, pop // 6)]]
            mean, sd = 0.3 * mean + 0.7 * elite.mean(0), 0.3 * sd + 0.7 * elite.std(0) + 0.02 * (hi - lo) * 0.9**g
            best = (float(s[order[0]]), X[order[0]])
            print(f"gen {g} {time.time() - t:.0f}s best {s[order[0]]:.3f} docked {np.mean(r[order[0]] > 0.7):.2f} mean {s.mean():.3f} centre {s[0]:.3f}", flush=True)
            json.dump({"mean": dict(zip(names, map(float, mean))), "best": dict(zip(names, map(float, best[1]))), "score": best[0]}, open(out, "w"), indent=1)
