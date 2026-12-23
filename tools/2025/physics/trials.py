"""Monte Carlo of whole pickups: carpet, wall, indexer, dock, end effector, lift and arm swing.

python trials.py [trials per cell]     writes output/2025/pickups.json and publishes the rates
python trials.py --publish             only publishes the last results
"""

import json
import math
import sys
from collections import defaultdict
from multiprocessing import Pool

import numpy as np
from drive import MOVES, shuffle
from layouts import MID, get
from model import ARM, MU, ROOT, D
from run import Pickup


def friction(rng):
    """Every surface drawn on its own, evenly over the whole plausible range."""
    return {k: float(rng.uniform(v[0], v[2])) for k, v in MU.items()}


def one(a):
    tag, seed, kw = a
    rng = np.random.default_rng(seed)
    move = kw.pop("move", "cruise")
    k = dict(mu=friction(rng), mass=float(rng.uniform(1.1, 1.8)), k_wheel=float(rng.uniform(0.6, 1.4)), log=30)
    k.update(kw)
    lay = k.pop("layout", "v2")
    r = Pickup(get(lay, **k.pop("L", {})), **k, after=MOVES[move] if move in MOVES else shuffle(seed)).run(3.2)
    return tag, r, {**k, "move": move}


def run(jobs, workers=9):
    out = defaultdict(list)
    with Pool(workers) as p:
        for tag, r, k in p.imap_unordered(one, jobs, chunksize=4):
            out[tag].append((r, k))
    return out


def wilson(k, n):
    """95% interval on a success rate."""
    if not n:
        return 0.0, 1.0
    z, p = 1.96, k / n
    c, h = (p + z * z / 2 / n) / (1 + z * z / n), z * np.sqrt(p * (1 - p) / n + z * z / 4 / n / n) / (1 + z * z / n)
    return float(max(0, c - h)), float(min(1, c + h))


def line(tag, rows):
    n = len(rows)
    c = [sum(bool(r[k]) for r, _ in rows) for k in ("pickup", "docked", "held")]
    t = [r["marks"]["docked"] - r["marks"].get("touch", 0) for r, _ in rows if r["docked"]]
    return dict(tag=tag, n=n, pickup=c[0] / n, docked=c[1] / n, held=c[2] / n, ci=wilson(c[2], n), dock_s=float(np.median(t)) if t else None)


NAMES = (*MOVES, "shuffle")
SPEEDS, OFFSETS, YAWS = (3, 6, 9, 12, 15), range(-5, 6), (0, 15, 30, 45, 60, 90)


def grid(n):
    """Three sets: moves that start once the coral is over the bumper, the same moves from first touch, and a map of
    where and how crooked the coral may lie."""
    jobs = []
    for tag in ("speed", "early"):
        for v in SPEEDS:
            for j, m in enumerate(NAMES):
                for i in range(n):
                    s = 100000 + v * 10000 + j * 1000 + i
                    r = np.random.default_rng(s)
                    k = dict(speed=float(v), offset=float(r.uniform(-3, 3)) + MID, yaw=float(r.uniform(-20, 20)), move=m)
                    jobs.append((f"{tag}|{v}|{m}", s, {**k, "early": float(r.uniform(0, 0.25))} if tag == "early" else k))
    for o in OFFSETS:
        for y in YAWS:
            for i in range(n):
                s = 900000 + (o + 5) * 10000 + y * 100 + i
                r = np.random.default_rng(s)
                jobs.append((f"map|{o}|{y}", s, dict(speed=float(r.uniform(6, 14)), offset=o + MID, yaw=float(y * r.choice([-1, 1])), move=NAMES[i % len(NAMES)])))
    return jobs


def path(points=14):
    """Mean route of a coral from first touch to the dock: x and z in inches, front arm lift in degrees, seconds."""
    rows = []
    for i in range(24):
        r = np.random.default_rng(i)
        s = Pickup(get("v2"), speed=float(r.uniform(7, 12)), offset=MID + float(r.uniform(-1, 1)), yaw=float(r.uniform(-6, 6)), mu=friction(r), ee=False, until="docked", log=30)
        q = []
        while "docked" not in s.marks and s.d.time < 1.6:
            s.step()
            p = s.local()[0] if s.n % 8 == 0 else (99, 0, 0)
            if p[0] < 25.6:
                q.append((s.d.time, p[0], p[2], math.degrees(s.q("swingA"))))
        if "docked" in s.marks:
            q = np.array(q)
            q = q[: np.argmax(np.hypot(q[:, 1] - ARM["plane_x"], q[:, 2] - 10.5) < 0.6) + 1]  # leave out the settling
            t = np.linspace(q[0, 0], q[-1, 0], points)
            rows.append(np.array([np.interp(t, q[:, 0], q[:, k]) for k in (1, 2, 3)] + [t - t[0]]))
    m = np.mean(rows, 0)
    m[:2, -1] = ARM["plane_x"], 10.5
    return m.T


def publish(res):
    """Measured odds go into design.json; the web simulator reads them there."""
    J = D["joints"]["intake"]
    rate = lambda k: res[k]["held"] / res[k]["n"]
    J["odds"] = {"offset_in": list(range(6)), "yaw_deg": list(YAWS), "held": [[round((rate(f"map|{o}|{y}") + rate(f"map|{-o}|{y}")) / 2, 3) for y in YAWS] for o in range(6)],
                 "speed_fps": list(SPEEDS), "by_speed": [round(sum(res[f"speed|{v}|{m}"]["held"] for m in NAMES) / sum(res[f"speed|{v}|{m}"]["n"] for m in NAMES), 3) for v in SPEEDS]}
    m = path()
    J["coral_path"] = [[round(float(v), 2) for v in p[:3]] for p in m]
    J["coral_speed"] = round(float(np.hypot(*np.diff(m[:, :2], axis=0).T).sum() / m[-1, 3]), 1)
    J["note"] = "Angles are measured up from the drawn floor pose. The cassette rests on its stops while a coral comes in and stays down until the end effector has closed on it, then folds. coral_path is the mean of 24 simulated pickups: x, z in inches, lift of the front roller arm in degrees. odds are held rates from physics/trials.py by offset, angle and speed. No station pose: the human player drops coral on the carpet and the robot takes it on the roll."
    (ROOT / "tools/2025/design.json").write_text(json.dumps(D, indent=2) + "\n")


if __name__ == "__main__":
    out = ROOT / "output/2025/pickups.json"
    if "--publish" not in sys.argv:
        jobs = grid(int(sys.argv[1]) if len(sys.argv) > 1 else 100)
        res = json.loads(out.read_text()) if "--resume" in sys.argv else {}
        R = run([q for q in jobs if q[0] not in res])
        for t, rows in R.items():
            held = [r for r, _ in rows if r["held"]]
            res[t] = dict(n=len(rows), pickup=sum(r["pickup"] for r, _ in rows), docked=sum(r["docked"] for r, _ in rows), held=len(held), popped=sum(r["popped"] for r, _ in rows), dock_s=[r["marks"]["docked"] - r["marks"].get("touch", 0) for r, _ in rows if r["docked"]],
                          off=[r["offset"] for r in held], tilt=[r["tilt"] for r in held], scrub=[r["scrub"] for r in held], peak=[r["peak_lb"] for r, _ in rows], fails=[dict(speed=k["speed"], offset=k["offset"] - MID, yaw=k["yaw"], move=k["move"], stage=r["stage"]) for r, k in rows if not r["held"]])
        out.write_text(json.dumps(res, default=float))
    res = json.loads(out.read_text())
    for tag in ("speed", "early"):
        a = [v for k, v in res.items() if k.startswith(tag)]
        k, n = sum(v["held"] for v in a), sum(v["n"] for v in a)
        print(f"{tag}: held {k} of {n}, {k / n:.3f}, 95% interval {wilson(k, n)}")
    publish(res)
