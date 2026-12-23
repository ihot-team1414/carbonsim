"""Monte Carlo of whole pickups: carpet, cage, fold, handover, lift and arm swing.

python trials.py [trials per cell] [--resume]     writes output/2025/pickups.json and publishes the rates
python trials.py --publish                        only publishes the last results
"""

import json
import math
import sys
from collections import defaultdict
from multiprocessing import Pool

import numpy as np
from cycle import Cycle
from drive import MOVES, shuffle
from layout import make
from model import MU, ROOT, D


def friction(rng):
    """Every surface drawn on its own, evenly over the whole plausible range."""
    return {k: float(rng.uniform(v[0], v[2])) for k, v in MU.items()}


def one(a):
    tag, seed, kw = a
    rng, kw = np.random.default_rng(seed), dict(kw)
    move = kw.pop("move", "cruise")
    k = dict(mu=friction(rng), mass=float(rng.uniform(1.1, 1.8)), k_wheel=float(rng.uniform(0.6, 1.4)), log=30)
    k.update(kw)
    r = Cycle(make(**k.pop("L", {})), **k, after=MOVES[move] if move in MOVES else shuffle(seed)).run()
    return tag, r


def run(jobs, workers=9):
    out = defaultdict(list)
    with Pool(workers) as p:
        for tag, r in p.imap_unordered(one, jobs, chunksize=4):
            out[tag].append(r)
    return out


def wilson(k, n):
    """95% interval on a success rate."""
    if not n:
        return 0.0, 1.0
    z, p = 1.96, k / n
    c, h = (p + z * z / 2 / n) / (1 + z * z / n), z * np.sqrt(p * (1 - p) / n + z * z / 4 / n / n) / (1 + z * z / n)
    return float(max(0, c - h)), float(min(1, c + h))


NAMES = (*MOVES, "shuffle")
SPEEDS, OFFSETS, YAWS = (3, 6, 9, 12, 15), (0, 2, 4, 6, 8), (0, 15, 30, 45, 60, 75, 90)


def grid(n):
    """Three sets: moves that start once the coral is caged, the same moves from first touch, and a map of where and
    how crooked the coral may lie."""
    jobs = []
    for tag in ("caged", "touch"):
        for v in SPEEDS:
            for j, m in enumerate(NAMES):
                for i in range(n):
                    s = 100000 + v * 10000 + j * 1000 + i
                    r = np.random.default_rng(s)
                    k = dict(speed=float(v), offset=float(r.uniform(-3, 3)), yaw=float(r.uniform(-20, 20)), move=m)
                    jobs.append((f"{tag}|{v}|{m}", s, {**k, "early": float(r.uniform(0, 0.25))} if tag == "touch" else k))
    for o in OFFSETS:
        for y in YAWS:
            for i in range(2 * n):
                s = 900000 + o * 10000 + y * 200 + i
                r = np.random.default_rng(s)
                jobs.append((f"map|{o}|{y}", s, dict(speed=float(r.uniform(6, 14)), offset=float(o * r.choice([-1, 1])), yaw=float(y * r.choice([-1, 1])), move=NAMES[i % len(NAMES)])))
    return jobs


def tally(rows):
    mk = lambda r, a, b: r["marks"][b] - r["marks"][a] if a in r["marks"] and b in r["marks"] else None
    med = lambda q: round(float(np.median(q)), 3) if q else None
    return dict(n=len(rows), **{k: sum(bool(r[k]) for r in rows) for k in ("owned", "fed", "held")}, cage_s=med([v for r in rows if (v := mk(r, "touch", "owned")) is not None]),
                hand_s=med([v for r in rows if (v := mk(r, "owned", "lift")) is not None]), feed_s=med([v for r in rows if (v := mk(r, "feed", "lift")) is not None]), scrub=[r["scrub"] for r in rows if r["held"]][:20])


def path(points=9):
    """Mean route of a coral from first touch into the pocket: x and z in inches, front arm lift in degrees, seconds."""
    rows = []
    for i in range(24):
        r = np.random.default_rng(i)
        s = Cycle(make(), speed=float(r.uniform(7, 12)), offset=float(r.uniform(-1, 1)), yaw=float(r.uniform(-6, 6)), mu=friction(r), ee=False, until="owned", log=30)
        q = []
        while "owned" not in s.marks and s.d.time < 1.2:
            s.step()
            if s.n % 8 == 0 and "touch" in s.marks:
                p, _ = s.local()
                q.append((s.d.time, p[0], p[2], math.degrees(s.q("swing"))))
        if "owned" in s.marks:
            q = np.array(q)
            q = q[: np.argmax(np.hypot(q[:, 1] - q[-1, 1], q[:, 2] - q[-1, 2]) < 0.3) + 1]  # leave out the settling
            t = np.linspace(q[0, 0], q[-1, 0], points)
            rows.append(np.array([np.interp(t, q[:, 0], q[:, k]) for k in (1, 2, 3)] + [t - t[0]]))
    m = np.mean(rows, 0)
    m[2] = np.maximum(m[2], 0)
    return m.T


def publish(res):
    D = json.loads((ROOT / "tools/2025/design.json").read_text())  # others may have written to it since
    J = D["joints"]["intake"]
    rate = lambda cells: sum(c["held"] for c in cells) / max(1, sum(c["n"] for c in cells))
    p = path()
    J["coral_path"] = [[round(float(v), 2) for v in q[:3]] for q in p]
    J["coral_speed"] = round(float(np.hypot(*np.diff(p[:, :2], axis=0).T).sum() / p[-1, 3]), 1)
    fold = J["home"] / J["v"] + J["v"] / J["a"]  # seconds the joint profile takes. The rest of the handover is the time below
    J["hand_seconds"] = round(float(np.median([c["hand_s"] for c in res.values() if c["hand_s"]])) - fold, 3)
    J["odds"] = dict(offset_in=list(OFFSETS), yaw_deg=list(YAWS), held=[[round(rate([res[f"map|{o}|{y}"]]), 3) for y in YAWS] for o in OFFSETS],
                     speed_fps=list(SPEEDS), by_speed=[round(rate([res[f"{t}|{v}|{m}"] for t in ("caged", "touch") for m in NAMES]), 3) for v in SPEEDS])
    J["note"] = "Angles are measured up from the drawn floor pose. coral_path is the mean of 24 simulated pickups from first touch into the pocket: x, z in inches, lift of the front roller arms in degrees. odds are held rates from physics/trials.py by offset, angle and speed. hand_seconds runs from the end of the fold until the tool holds the coral."
    (ROOT / "tools/2025/design.json").write_text(json.dumps(D, indent=2) + "\n")
    show(res)


def show(res):
    s = lambda cells, k: sum(c[k] for c in cells)
    for t, name in (("caged", "moves once caged"), ("touch", "moves from first touch")):
        cells = [c for k, c in res.items() if k.startswith(t)]
        n, h = s(cells, "n"), s(cells, "held")
        print(f"{name}: held {h} of {n}, {h / n:.3f} {np.round(wilson(h, n), 3).tolist()}, caged {s(cells, 'owned')}, handed over {s(cells, 'fed')}")
        print("   by speed", {v: round(s([res[f'{t}|{v}|{m}'] for m in NAMES], "held") / s([res[f"{t}|{v}|{m}"] for m in NAMES], "n"), 3) for v in SPEEDS})
        print("   by move ", {m: round(s([res[f'{t}|{v}|{m}'] for v in SPEEDS], "held") / s([res[f"{t}|{v}|{m}"] for v in SPEEDS], "n"), 3) for m in NAMES})
    print("held, by inches off centre (down) and degrees crooked", YAWS)
    for o in OFFSETS:
        print(f"{o:4d} ", [round(res[f"map|{o}|{y}"]["held"] / res[f"map|{o}|{y}"]["n"], 2) for y in YAWS])
    every = list(res.values())
    print(f"all runs {s(every, 'n')}: caged {s(every, 'owned')}, of those held {s(every, 'held')}")
    print("median s: touch to caged", np.median([c["cage_s"] for c in every if c["cage_s"]]), " caged to lifting", np.median([c["hand_s"] for c in every if c["hand_s"]]))


if __name__ == "__main__":
    out = ROOT / "output/2025/pickups.json"
    if "--publish" in sys.argv:
        publish(json.loads(out.read_text()))
        sys.exit()
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 20
    done = json.loads(out.read_text()) if "--resume" in sys.argv and out.exists() else {}
    todo = [j for j in grid(n) if j[0] not in done]
    tags = list(dict.fromkeys(j[0] for j in todo))
    for k in range(0, len(tags), 9):  # save as it goes
        want = set(tags[k : k + 9])
        for tag, rows in run([j for j in todo if j[0] in want]).items():
            done[tag] = tally(rows)
        out.write_text(json.dumps(done))
        print(f"{min(k + 9, len(tags))} of {len(tags)} cells", flush=True)
    publish(done)
