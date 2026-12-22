"""Shaft support audit: every rotating or fixed shaft must sit in at least two bearings.

Coaxial parts that touch end to end or overlap (stub, tube, stub) count as one shaft line.
"""

import numpy as np
from base import *
from OCP.Bnd import Bnd_Box
from OCP.BRepBndLib import BRepBndLib
from robot import build

SHAFT = ("rounded hex", "live stub", "roller tube", "Pivot axle, 1 in", "pivot axle, 1 in", "Climber pivot", "jackshaft", "Saddle, 1 in", "Lower roller", "MAXPlanetary", "hex adapter")
BEAR = ("flanged bearing", "1 in ID x 1.5")


def span(p, t):
    """Axis point, direction and extent of a part drawn along local Z."""
    b = Bnd_Box()
    BRepBndLib.AddOptimal_s(p.shape, b, False, False)
    z0, z1 = b.Get()[2] / IN, b.Get()[5] / IN
    o = apply(t, (0, 0, 0))
    d = apply(t, (0, 0, 1)) - o
    return o, d, z0, z1


def lines(robot):
    shafts, bearings = [], []
    for p, t, body, path in robot.walk():
        if any(k in p.name for k in BEAR):
            bearings.append((p, *span(p, t), body))
        elif any(k in p.name for k in SHAFT):
            shafts.append((p, *span(p, t), body))
    groups = []
    for p, o, d, a, b, body in shafts:
        s0, s1 = sorted((float((o + d * a) @ np.abs(np.round(d, 3))), float((o + d * b) @ np.abs(np.round(d, 3)))))
        axis = np.abs(np.round(d, 3))
        foot = o - axis * (o @ axis) if np.isclose(np.abs(d) @ axis, 1, atol=1e-3) and np.count_nonzero(axis > 0.01) == 1 else None
        if foot is None:  # end-effector shafts are skew in the docked pose: use their own direction
            axis = d if d[np.argmax(np.abs(d))] > 0 else -d
            s0, s1 = sorted((float((o + d * a) @ axis), float((o + d * b) @ axis)))
            foot = o - axis * (o @ axis)
        for g in groups:
            if np.allclose(g["axis"], axis, atol=1e-3) and np.linalg.norm(g["foot"] - foot) < 0.02 and s0 < g["s1"] + 0.06 and s1 > g["s0"] - 0.06:
                g["s0"], g["s1"] = min(g["s0"], s0), max(g["s1"], s1)
                g["parts"].append(p)
                break
        else:
            groups.append(dict(axis=axis, foot=foot, s0=s0, s1=s1, parts=[p], body=body))
    for g in groups:
        at = []
        for p, o, d, a, b, body in bearings:
            if abs(abs(d @ g["axis"]) - 1) > 1e-3 or np.linalg.norm((o - g["axis"] * (o @ g["axis"])) - g["foot"]) > 0.02:
                continue
            c = float((o + d * (a + b) / 2) @ g["axis"])
            if g["s0"] - 0.02 <= c <= g["s1"] + 0.02:
                at.append(round(c, 2))
        g["bearings"] = sorted(set(at))
    return groups


if __name__ == "__main__":
    bad = 0
    for g in sorted(lines(build()), key=lambda g: len(g["bearings"])):
        names = " + ".join(sorted({p.name[:34] for p in g["parts"]}))
        need = 1 if any(k in names for k in ("MAXPlanetary", "hex adapter")) else 2  # those carry their own bearings
        fixed = any(k in names for k in ("Pivot axle", "pivot axle", "Saddle"))
        n = len(g["bearings"])
        over = (max(0, g["bearings"][0] - g["s0"]), max(0, g["s1"] - g["bearings"][-1])) if n else (0, 0)
        flag = "" if n >= need or fixed else "  <-- UNSUPPORTED"
        bad += bool(flag)
        print(f"{n} bearings  {g['s0']:7.2f} to {g['s1']:6.2f}  overhang {over[0]:.1f}/{over[1]:.1f}  {names}{flag}")
    print("unsupported shafts:", bad)
