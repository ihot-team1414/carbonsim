"""Run the pickups shown in the films and save every frame. render/pickup.py plays them back on the CAD.

python record.py                 all sets
python record.py speeds crooked  just those
"""

import json
import sys
from multiprocessing import Pool

import numpy as np
from cycle import Cycle
from drive import MOVES, go_to, shuffle
from model import ROOT
from trials import friction

OUT = ROOT / "output/2025/runs"
T = lambda title, **k: dict(title=title, **k)
SETS = {
    "speeds": [T(f"{v} ft/s", speed=v) for v in (5, 10, 15)],
    "slow": [T("10 ft/s", speed=10)],
    "crooked": [T("45 deg crooked", speed=8, yaw=45), T("75 deg crooked", speed=8, yaw=75), T("End-on", speed=8, yaw=90), T("4 in off centre", speed=8, offset=4), T("6 in off centre", speed=8, offset=-6), T("35 deg crooked, 4 in off", speed=8, yaw=-35, offset=4)],
    "handover": [T("Handover", speed=9, offset=2, yaw=12)],
    "driving": [T("Slam the brakes", speed=13, move="brake", early=0.05), T("Cut hard right", speed=13, move="right", early=0.05), T("Spin", speed=11, move="spin", early=0.05), T("Random full-effort jerks", speed=12, move="shuffle", seed=4, early=0.05)],
    "cycle": [T("Pickup on the run", speed=12, to=(3.077, -1.284, -150), offset=2.0, yaw=25, limit=3.6)],
}


def odds(n=40, first=0):
    """The first n random runs, taken as they come. Whatever fails, fails on camera."""
    out = []
    for i in range(first, first + n):
        r = np.random.default_rng(700000 + i)
        names = [*MOVES, "shuffle"]
        out.append(T(f"{i + 1}", speed=float(r.uniform(4, 15)), offset=float(r.uniform(-5, 5)), yaw=float(r.uniform(-40, 40)), move=names[i % len(names)], early=float(r.uniform(0, 0.25)), seed=i, random=True))
    return out


SETS["random"] = odds()


def go(a):
    name, i, c = a
    c = dict(c)
    seed, move = c.pop("seed", 0), c.pop("move", "cruise")
    k = dict(speed=c["speed"], offset=c.get("offset", 0.0), yaw=c.get("yaw", 0.0))
    if c.get("random"):
        rng = np.random.default_rng(700000 + seed)
        k.update(mu=friction(rng), mass=float(rng.uniform(1.1, 1.8)), k_wheel=float(rng.uniform(0.6, 1.4)))
    s = Cycle(**k, after=go_to(c["to"][0], c["to"][1], np.radians(c["to"][2])) if "to" in c else MOVES[move] if move in MOVES else shuffle(seed), gap=c.get("gap", 14.0), early=c.get("early"), log=480, patience=1.8)
    r = s.run(c.get("limit", 3.2))
    end = s.d.time
    while s.d.time < end + 0.5:  # keep rolling after the verdict
        s.step()
    q = lambda v, n=4: [round(float(x), n) for x in v]
    keep = [dict(t=round(f["t"], 5), base=q(f["base"], 5), intake=round(f["intake"], 3), front=round(f["front"], 3), jaw=round(f["jaw"], 2), pz=round(float(f["pz"]), 4), arm=round(f["arm"], 3), roll={n: round(v, 1) for n, v in f["roll"].items()}, wheel=round(f["wheel"], 1), coral=q(f["coral"], 5), stage=f["stage"]) for f in s.frames]
    return dict(set=name, i=i, title=c["title"], setup=dict(**{n: k[n] for n in ("speed", "offset", "yaw")}, move=move), result=dict(held=r["held"], owned=r["owned"], marks=r["marks"]), frames=keep)


def latches():
    """The climber backs into a hanging cage."""
    from latch import Grab

    out = []
    for title, k in (("Straight", dict(offset=0.0, yaw=0.0, v=1.6)), ("1 in off centre, 4 deg crooked", dict(offset=1.0, yaw=4.0, v=1.8, cage_yaw=2.0))):
        g = Grab(**k, log=480)
        r = g.run()
        print("latch", title, r)
        out.append(dict(set="latch", i=len(out), title=title, setup=k, result=r, frames=[{q: (np.round(v, 5).tolist() if q != "t" else round(v, 5)) for q, v in f.items()} for f in g.frames]))
    (OUT / "latch.json").write_text(json.dumps(out))


def balls():
    """One algae ball off the reef at middling friction."""
    from algae import Algae

    a = Algae(mu=0.9, side=0.4, high=0.3, seed=3, log=240)
    r = a.run()
    print("algae", r)
    (OUT / "algae.json").write_text(json.dumps([dict(set="algae", i=0, title="Algae", setup={}, result=r, frames=a.frames)]))


if __name__ == "__main__":
    want = sys.argv[1:] or [*SETS, "latch", "algae"]
    OUT.mkdir(parents=True, exist_ok=True)
    if "latch" in want:
        latches()
    if "algae" in want:
        balls()
    jobs = [(n, i, c) for n in want if n in SETS for i, c in enumerate(SETS[n])]
    with Pool(9) as p:
        runs = p.map(go, jobs, chunksize=1)
    for n in dict.fromkeys(r["set"] for r in runs):
        q = [r for r in runs if r["set"] == n]
        (OUT / f"{n}.json").write_text(json.dumps(q))
        print(n, " ".join(f"[{r['title']}: {'held' if r['result']['held'] else 'LOST'}]" for r in q), flush=True)
