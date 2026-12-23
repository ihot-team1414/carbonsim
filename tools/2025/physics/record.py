"""Run the pickups shown in the films and save every frame. render/pickup.py plays them back on the CAD.

python record.py                 all sets
python record.py speeds crooked  just those
"""

import json
import sys
from multiprocessing import Pool

import numpy as np
from drive import MOVES, go_to, shuffle
from layouts import MID, get
from model import ROOT
from run import Pickup
from trials import friction

OUT = ROOT / "output/2025/runs"
T = lambda title, **k: dict(title=title, **k)
SETS = {
    "speeds": [T(f"{v} ft/s", speed=v) for v in (5, 10, 15)],
    "slow": [T("10 ft/s", speed=10)],
    "crooked": [T("4 in to the left", speed=9, offset=4), T("4 in to the right", speed=9, offset=-4), T("20 deg crooked", speed=9, yaw=20), T("20 deg crooked, 3 in off", speed=12, yaw=-20, offset=3)],
    "mouth": [T(f"{v} ft/s", speed=v, gap=4.0) for v in (2, 5, 10)],
    "handoff": [T("Handoff", speed=9)],
    "driving": [T("Slam the brakes", speed=13, move="brake", early=0.05), T("Cut hard right", speed=13, move="right", early=0.05), T("Spin", speed=11, move="spin", early=0.05), T("Random full-effort jerks", speed=12, move="shuffle", seed=4, early=0.05)],
    "cycle": [T("Pickup on the run", speed=12, to=(2.98, -1.32, -150), offset=1.0, yaw=8, limit=3.4)],
}


def odds(n=40, first=0):
    """The first n random runs, taken as they come. Whatever fails, fails on camera."""
    out = []
    for i in range(first, first + n):
        r = np.random.default_rng(700000 + i)
        names = [*MOVES, "shuffle"]
        out.append(T(f"{i + 1}", speed=float(r.uniform(5, 15)), offset=float(r.uniform(-3, 3)), yaw=float(r.uniform(-20, 20)), move=names[i % len(names)], early=float(r.uniform(0, 0.25)), seed=i, random=True))
    return out


SETS["random"] = odds()
SETS["fails"] = [T("End-on coral", speed=9, yaw=90), T("60 deg crooked", speed=9, yaw=60, offset=2)]


def go(a):
    name, i, c, layout = a
    c = dict(c)
    seed, move = c.pop("seed", 0), c.pop("move", "cruise")
    k = dict(speed=c["speed"], offset=c.get("offset", 0.0) + (MID if layout == "v2" else 0.0), yaw=c.get("yaw", 0.0))
    if c.get("random"):
        rng = np.random.default_rng(700000 + seed)
        k.update(mu=friction(rng), mass=float(rng.uniform(1.1, 1.8)), k_wheel=float(rng.uniform(0.6, 1.4)))
    s = Pickup(get(layout), **k, after=go_to(c["to"][0], c["to"][1], np.radians(c["to"][2])) if "to" in c else MOVES[move] if move in MOVES else shuffle(seed), gap=c.get("gap", 14.0), early=c.get("early"), log=480, patience=1.8)
    r = s.run(c.get("limit", 3.0))
    n = 0
    while n < 480 * 0.6:  # keep rolling after the verdict
        s.step()
        n = len([1 for f in s.frames if f["t"] > r["t"]])
    keep = [dict(t=round(f["t"], 5), base=[round(float(v), 5) for v in f["base"]], intake=round(f["intake"], 3), pz=round(float(f["pz"]), 4), arm=round(f["arm"], 3), roll={q: round(float(v), 3) for q, v in f["roll"].items()},
                 swing={q: round(v, 3) for q, v in f["swing"].items()}, wheel=round(float(f["wheel"]), 4), coral=[[round(float(v), 5) for v in q] for q in f["coral"]], stage=f["stage"], touch={q: round(v, 1) for q, v in f["touch"].items()}, spin=round(f["spin"])) for f in s.frames]
    return dict(set=name, i=i, title=c["title"], setup=dict(speed=k["speed"], offset=c.get("offset", 0.0), yaw=k["yaw"], move=move), result=dict(held=r["held"], docked=r["docked"], pickup=r["pickup"], marks=r["marks"], peak={a: float(b) for a, b in r["peak_lb"].items()}), layout=layout, frames=keep)


def latches():
    """The climber backs into a hanging cage."""
    from latch import Grab

    out = []
    for title, k in (("Straight", dict(offset=0.0, yaw=0.0, v=1.6)), ("3/4 in off, 3 deg crooked", dict(offset=0.75, yaw=3.0, v=1.8, cage_yaw=2.0))):
        g = Grab(**k, log=480)
        r = g.run()
        print("latch", title, r)
        out.append(dict(set="latch", i=len(out), title=title, setup=k, result=r, frames=[{q: (np.round(v, 5).tolist() if q != "t" else round(v, 5)) for q, v in f.items()} for f in g.frames]))
    (OUT / "latch.json").write_text(json.dumps(out))


if __name__ == "__main__":
    want = sys.argv[1:] or [*SETS, "latch"]
    OUT.mkdir(parents=True, exist_ok=True)
    if "latch" in want:
        latches()
    jobs = [(n, i, c, "v2") for n in want if n in SETS for i, c in enumerate(SETS[n])]
    if not sys.argv[1:] or "old" in want:
        jobs += [("old", i, T(f"{v} ft/s", speed=v), "baseline") for i, v in enumerate((6, 10))]
    OUT.mkdir(parents=True, exist_ok=True)
    with Pool(10) as p:
        runs = p.map(go, jobs, chunksize=1)
    for n in {r["set"] for r in runs}:
        q = [r for r in runs if r["set"] == n]
        (OUT / f"{n}.json").write_text(json.dumps(q))
        print(n, " ".join(f"[{r['title']}: {'held' if r['result']['held'] else 'LOST'}]" for r in q), flush=True)
