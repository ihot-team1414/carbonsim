"""Interference check for Atoll, drawn and along its match paths.

python clash.py static          overlaps inside the docked robot
python clash.py motion          moving bodies against everything along the match paths
"""

import sys

import numpy as np
from robot import build
from solids import *

J, POSE = D["joints"], D["poses"]
MOVING = ("stage1", "carriage", "arm", "ee_front", "ee_rear", "jaw_front", "jaw_rear", "intake", "intake_swing", "roller_A", "roller_K", "climber", "climber_head", "latch_l", "latch_r")


def pose_transforms(Pz, arm, intake, climber=None, head=None, swing_=0.0, jaw=0.0):
    e, a = J["elevator"], D["arm"]
    climber = J["climber"]["home"] if climber is None else climber
    dz = Pz - e["home"]
    up = shift(z=dz)
    swing = up.Multiplied(turn((a["plane_x"], a["pivot_y"], e["home"]), (1, 0, 0), arm - J["arm"]["home"]))
    px, pz = J["intake"]["pivot"]
    fold = turn((px, 0, pz), (0, -1, 0), intake - J["intake"]["home"])
    hx, hz = J["intake"]["hinge"]  # the front roller arms turn on this shaft, given in the floor pose
    lift_ = fold.Multiplied(turn((px, 0, pz), (0, -1, 0), J["intake"]["home"])).Multiplied(turn((hx, 0, hz), (0, -1, 0), swing_)).Multiplied(turn((px, 0, pz), (0, 1, 0), J["intake"]["home"]))
    qx, qz = J["climber"]["pivot"]
    hook = turn((qx, 0, qz), (0, 1, 0), climber - J["climber"]["home"])
    at_head = hook
    if head is not None:  # latched: the head turns with the cage about the cross tube
        r = math.radians(J["climber"]["home_from_vertical"] + J["climber"]["home"])
        pin = (qx - J["climber"]["arm"] * math.sin(r), 0, qz - J["climber"]["arm"] * math.cos(r))
        at_head = hook.Multiplied(turn(pin, (0, 1, 0), head))
    r, f = math.radians(J["arm"]["home"]), math.radians(J["arm"]["home"] + a["coral_axis_offset"])
    cd, wd = V((0, math.cos(f), math.sin(f))), V((0, -math.sin(f), math.cos(f)))
    s0 = V((a["plane_x"], a["pivot_y"] + a["length"] * math.cos(r), e["home"] + a["length"] * math.sin(r)))
    open_ = {n: swing.Multiplied(turn(s0 + V((s * a["jaw"]["hinge"][0], 0, 0)) + cd * a["jaw"]["hinge"][1], wd, -s * jaw)) for s, n in ((1, "front"), (-1, "rear"))}
    return {"stage1": shift(z=dz / 2), "carriage": up, "arm": swing, "ee_front": swing, "ee_rear": swing, "jaw_front": open_["front"], "jaw_rear": open_["rear"],
            "intake": fold, "roller_K": fold, "intake_swing": lift_, "roller_A": lift_, "climber": hook, "climber_head": at_head, "latch_l": at_head, "latch_r": at_head}


LOAD = J["arm"]["home"]


def paths():
    """Match motions as (label, Pz, arm, intake, climber, front roller lift, jaw opening) samples."""
    up, fl, st0 = J["intake"]["home"], J["intake"]["floor"], J["climber"]["home"]
    h, load = POSE["hover"]["Pz"], POSE["load"]["Pz"]
    pad = lambda p: tuple(p) + (st0, 0.0, 0.0)[len(p) - 3:] if len(p) < 6 else tuple(p)
    lift = lambda n, a, b, k=6: [(n, *(np.array(pad(a)) + (np.array(pad(b)) - pad(a)) * i / k)) for i in range(k + 1)]
    out = lift("fold with a coral", (h, LOAD, fl, st0, 26, 0), (h, LOAD, up, st0, 20, 0), 14) + lift("fold empty", (h, LOAD, fl), (h, LOAD, up), 14)
    out += lift("press onto the coral", (h, LOAD, up, st0, 10, 2), (load, LOAD, up, st0, 0, 2), 6) + lift("lift away", (load, LOAD, up), (load + 8, LOAD, up), 5) + lift("intake back down", (load + 8, LOAD, up), (load + 8, LOAD, fl), 14)
    for k in ("L1", "L2", "L3", "L4", "algae_low", "algae_high"):
        p = POSE[k]
        clear = max(p["Pz"], load + 8)
        for deg in (up, fl):
            out += lift(f"swing for {k}", (clear, LOAD, deg), (clear, p["arm"], deg), 9)
            if abs(clear - p["Pz"]) > 0.1:
                out += lift(f"settle to {k}", (clear, p["arm"], deg), (p["Pz"], p["arm"], deg), 4)
    r = POSE["carry_coral"]  # ready to score: the arm is out while the intake works
    out += lift("intake while ready", (r["Pz"], r["arm"], up), (r["Pz"], r["arm"], fl), 12) + lift("ready to L4", (r["Pz"], r["arm"], fl), (POSE["L4"]["Pz"], POSE["L4"]["arm"], fl), 8) + lift("start to ready", (POSE["start"]["Pz"], 90, up), (r["Pz"], r["arm"], up), 6)
    a, n, c = POSE["algae_high"], POSE["net"], POSE["carry_algae"]
    out += lift("algae grab", (a["Pz"], a["arm"], up, st0, 0, 0), (a["Pz"], a["arm"], up, st0, 0, 40), 4)
    out += lift("algae to net", (a["Pz"], a["arm"], up, st0, 0, 37), (n["Pz"], a["arm"], up, st0, 0, 37), 4) + lift("net swing", (n["Pz"], a["arm"], up, st0, 0, 37), (n["Pz"], n["arm"], up, st0, 0, 37), 7)
    out += lift("algae carry", (a["Pz"], a["arm"], up, st0, 0, 37), (c["Pz"], c["arm"], up, st0, 0, 37), 7) + lift("processor", (c["Pz"], c["arm"], up, st0, 0, 37), (POSE["processor"]["Pz"], POSE["processor"]["arm"], up, st0, 0, 37), 5)
    st = POSE["start"]
    out += lift("start to hover", (st["Pz"], st["arm"], up), (load + 8, 90, up), 5) + lift("to hover", (load + 8, 90, up), (load + 8, LOAD, up), 9)
    out += lift("start, intake drops", (23.6, st["arm"], up), (23.6, st["arm"], fl), 12)
    out += lift("climber down to the cage", (load + 8, LOAD, up, st0), (load + 8, LOAD, up, J["climber"]["out"]), 8)
    return out


def pull():
    """The climb: arms from the latching angle to home, the head square on the cage pipes all the way."""
    sys.path.insert(0, str(ROOT / "tools/2025/physics"))
    from cage import pose

    c, load = J["climber"], POSE["load"]["Pz"] + 8
    for a in np.linspace(c["out"], 0, 16):
        lean = math.degrees(pose(a)["lean"])
        yield "climb", load, LOAD, J["intake"]["home"], a, 0, 0, lean + c["out"] - a


if __name__ == "__main__":
    mode = sys.argv[1] if len(sys.argv) > 1 else "static"
    if mode == "static":
        static(build())
    else:
        s, seen = Scene(build()), {}
        for label, pz, a, i, c, fr, jw, *hd in [*paths(), *pull()]:
            for r in s.clashes(pose_transforms(pz, a, i, c, hd[0] if hd else None, fr, jw), bodies=MOVING):
                if all(any(w in q for w in EXPECT) for q in (r[2], r[4])) and r[1][:2] not in ("ee", "ja") and r[3][:2] not in ("ee", "ja"):
                    continue
                k = (r[2], r[4])
                if k not in seen or r[0] > seen[k][0]:
                    seen[k] = (r[0], label, round(float(pz), 1), round(float(a)), round(float(i)), round(float(c)), round(float(fr)), round(float(jw)))
        for k, v in sorted(seen.items(), key=lambda q: -q[1][0]):
            print(v, *k, sep=" | ")
        print(len(seen), "moving clashes")
