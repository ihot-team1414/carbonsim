"""The intake as the physics sees it. `python layouts.py` publishes it to design.json for the CAD."""

import math

import numpy as np
from model import ARM, IN, LB, R_CORAL, baseline, soft


def dock(pts_front, back_top=13.4):
    """Side plates: tall back stop, cradle, then the ramp toward the bumper."""
    c, r = np.array((ARM["plane_x"], 10.5)), R_CORAL + 0.03
    arc = [tuple(c + r * np.array((math.cos(t), math.sin(t)))) for t in np.linspace(-math.pi, math.radians(-78), 10)]
    return [(c[0] - r, back_top)] + arc + list(pts_front)


PARAMS = {  # name: (first guess, spread, low, high)
    "k1x": (20.4, 0.4, 19.6, 21.2), "k1z": (1.7, 0.2, 1.45, 2.4), "k2x": (19.9, 0.2, 19.35, 20.6), "k2z": (4.3, 0.3, 3.6, 5.0), "k3x": (19.5, 0.2, 19.35, 20.1), "k3z": (6.8, 0.3, 6.2, 7.6),
    "ax": (23.8, 0.6, 22.8, 25.8), "az": (5.2, 0.25, 4.7, 6.2),
    "press": (6.0, 2.0, 2.5, 12.0), "rate": (3.0, 2.0, 0.0, 12.0), "damp": (0.15, 0.1, 0.05, 0.8), "top": (26.0, 4.0, 15.0, 40.0), "bdir": (70.0, 3.0, 64.0, 80.0), "bsq": (0.15, 0.15, -0.3, 0.5),
    "cx": (17.0, 0.6, 15.8, 19.0), "cz": (12.0, 0.4, 11.0, 13.2), "i1z": (6.95, 0.15, 6.7, 7.5), "slow": (1.0, 0.0, 0.5, 1.0),
    "vt": (79.0, 0.0, 25.0, 130.0), "gy": (-0.8, 0.25, -1.3, -0.3), "tx": (9.6, 0.3, 9.2, 10.4), "tz": (13.45, 0.15, 13.1, 13.9), "ux": (7.33, 0.15, 7.28, 7.8), "uz": (14.0, 0.15, 13.7, 14.4), "dock_half": (6.85, 0.15, 6.5, 7.2),
    "va": (158.0, 0.0, 90.0, 330.0), "vk": (188.0, 0.0, 90.0, 260.0), "vb": (88.0, 0.0, 60.0, 220.0), "vi": (130.0, 0.0, 70.0, 200.0),  # surface speeds, in/s, in the ratios the belts give
}
RA, RB, RC = 1.0, 1.0, 1.0
FOLDED, PIVOT_X, PIVOT_Z = math.radians(153), 13.55, 16.0  # starting pose


def wheels(half, mix, r=1.0, pitch=2.0, mid=0.0, w=0.49, skip=()):
    """2 in wheels at a pitch about `mid`: grippy inside `mix` of it, angled free rollers outside, which push toward it."""
    n = int(half // pitch) + 2
    ys = [mid + s * (pitch / 2 + pitch * i) for s in (1, -1) for i in range(n) if abs(mid + s * (pitch / 2 + pitch * i)) <= half + 0.1 and round(pitch / 2 + pitch * i) not in skip]
    return sorted([("flex", y - w, y + w, r) if abs(y - mid) < mix else ("vector", y - 0.49, y + 0.49, 0.97, mid) for y in ys], key=lambda q: q[0] != "flex")


def rollers(o):
    """Centres of the moving rollers in the floor pose."""
    RK = 1.0
    t = math.radians(o["bdir"])
    gap = RK + 2 * R_CORAL + RB - o["bsq"]
    return {"A": (o["ax"], o["az"], RA), "B": (o["k3x"] + gap * math.cos(t), o["k3z"] + gap * math.sin(t), RB), "C": (o["cx"], o["cz"], RC),
            "K1": (o["k1x"], o["k1z"], RK), "K2": (o["k2x"], o["k2z"], RK), "K3": (o["k3x"], o["k3z"], RK)}


def pivot(o):
    """Pivot x, and how much room the folded rollers need behind them. The 32T sprocket on the pivot must also stay inside the frame."""
    c, s = -math.cos(FOLDED), math.sin(FOLDED)
    return PIVOT_X, (1 + c) * PIVOT_X + s * PIVOT_Z - max(c * x + s * z + r for x, z, r in rollers(o).values())


def misfit(o):
    """Inches by which the folded intake overhangs the frame, hits the raised arm, or its rollers hit each other."""
    back = pivot(o)[1]
    r = rollers(o)
    bad = max(0, 6.7 - back)
    for a, b in (("A", "B"), ("B", "C"), ("K1", "K2"), ("K2", "K3")):
        bad += max(0, r[a][2] + r[b][2] + 0.2 - math.dist(r[a][:2], r[b][:2]))
    return bad


MID = -0.8  # the dock's centre line: the grab wheels sit right of the robot's centre
LANES = ((-6.42, -5.02), (3.22, 4.62))  # indexer belts
WH = 0.24  # half width of a 1/2 in wheel


def v2(**k):
    """Powered inner wall. Every surface that touches the coral on the way up is driven."""
    o = {n: v[0] for n, v in PARAMS.items()}
    o.update(I3=(5.98, 8.1), amps=100.0, hold=60.0, kv=4.1, fold_at="lift", sh=MID, unjam=-0.5, wait=0.38, mouth=0, ww=WH, tw=WH, askip=(), amix=6.1, kskip=(9,), cskip=(9,), bskip=(3, 7), ks=("K1", "K2", "K3"), lanes=LANES, mid=0, bar=None, i1y=((-8.85, -7.0), LANES[0], (-4.95, -2.8), (-2.70, -2.35), (-2.25, 3.15), LANES[1], (5.55, 8.85)), wall_z=(9.2, 12.4), wheel_r=1.125, guard=None, spin_cap=math.radians(90), ratios=(1.6, 2.0))
    o.update(k)
    L = baseline()
    sl, sh, e = 0.6875, o["sh"], o["dock_half"]
    r = rollers(o)
    at = {n: np.array(q[:2]) for n, q in r.items()}
    A, B, C = at["A"], at["B"], at["C"]  # the front roller swings about C's shaft
    arm = np.linalg.norm(A - C)
    vk, vi = o["vk"], o["vi"]
    px = pivot(o)[0]
    i1, i3, r3 = (14.2, o["i1z"]), o["I3"], 0.69
    top1, top3 = (i1[0], i1[1] + 0.69), (i3[0], i3[1] + r3 + 0.02)
    lanes = o["lanes"]
    walls = [(14.4, 9.8), (10.0, 8.0), (4.5, e), (1.7, e)]  # x, distance from the centre line
    U = [sh + s * q for s in (1, -1) for q in (4.4, 5.7)]  # a bearing plate hangs between each pair
    front = wheels(9.3, o["amix"], mid=sh, w=o["ww"], skip=o["askip"])
    pts = dock([(ARM["plane_x"] + 0.75, 8.0), (ARM["plane_x"] + 1.05, 7.2)])
    if o.get("nob"):  # study only: no roller above the wall
        r.pop("B")
    L.update({
        "name": "v2", "rest": 0.0, "stop": 0.0, "amps": o["hold"], "pivot": (px, PIVOT_Z), "arm_mass": 3.4, "arm_cg": (19.0, 9.0), "arm_inertia": 0.10,
        "outer": {"A": (tuple(A), front), **({} if o.get("nob") else {"B": (tuple(B), wheels(9.3, 99, mid=sh, w=o["ww"], skip=o["bskip"]))}), "C": (tuple(C), wheels(9.3, 0.0, mid=sh, skip=o["cskip"]))},
        "swing": {"A": {"hinge": tuple(C), "torque": o["press"] * LB * arm * IN, "rate": o["rate"], "damp": o["damp"], "range": (0.0, o["top"]), "guard": o["guard"]}}, "swing_y": 11.05,
        "roof": {**({"T": ((o["tx"], o["tz"]), [("flex", sh + y - o["tw"], sh + y + o["tw"], 1.0) for y in (-2, 2, -6, 6)])} if o["tx"] else {}),
                 **({"U": ((o["ux"], o["uz"]), [("flex", y - WH, y + WH, 1.0) for y in U])} if o["ux"] else {})},
        "motors": [(("A", "C") if o.get("nob") else ("A", "B", "C")) + (("T",) if o["tx"] else ()) + (("U",) if o["ux"] else ()), (*o["ks"], "I1", "I3")],
        "inner": {n: (tuple(at[n]), wheels(9.3, o["kv"], mid=sh, w=o["ww"], skip=o["kskip"])) for n in o["ks"]},
        "belts": [(*q, top1, top3, vi) for q in lanes], "fixed": {"I1": (i1, [("sleeve", *q, sl) for q in o["i1y"]]), "I3": (i3, [("sleeve", *q, r3) for q in lanes])},
        "speeds": {"A": o["va"], "B": o["vb"], "C": o["vb"], "T": o["vt"], "U": o["vt"], "K1": vk, "K2": vk, "K3": vk, "I1": vi, "I3": vi}, "roller_amps": o["amps"],
        "cheek": [((px, PIVOT_Z), tuple(C), 0.8), (tuple(C), tuple(B), 0.8)], "cheek_y": 10.75,
        "nose": [((o["k1x"], o["k1z"]), tuple(at["K3"]), 0.75), (tuple(at["K3"]), (o["k3x"] - 0.5, 11.0), 0.75)], "nose_y": 10.75,
        "floor": [(-4.85, pts, (-6.88, -4.63)), (3.1, pts, (2.83, 5.48))] + ([(0, pts[:9], (-2.1, 0.3))] if o["mid"] else []),
        "mid_y": o["gy"], "guides": [(p, q, *o["wall_z"]) for p, q in zip(walls, walls[1:])], "walls": walls,
        "wheel": {"x": 3.15, "r": o["wheel_r"], "surf": soft(18 * o.get("grip", 1.0), 0.35), "c": (3.0, -2.0), "w": (-0.53, 0.51), "half": 0.49},
        "slow": o["slow"], "fold_at": o["fold_at"], "pad": True, "cap": {"x0": 2.5, "x1": 3.8, "w": (1.6, 1.85), "lead": 0.35}, "hover": (28.6, -111.0),
        "bars": [o["bar"]] if o["bar"] else [], "unjam": o["unjam"], "wait": o["wait"], "mouth": o["mouth"], "spin_cap": o["spin_cap"], "ratios": o["ratios"],
    })
    return L


def publish():
    """Write this geometry into design.json. The CAD reads it from there, so the two cannot drift apart."""
    import json

    from model import D, ROOT

    L, r3 = v2(), lambda v: round(float(v), 3)
    J = D["joints"]["intake"]
    spec = {n: q for g in ("outer", "inner", "fixed", "roof") for n, q in L[g].items()}
    J["pivot"] = [r3(L["pivot"][0]), PIVOT_Z]
    J["rollers"] = {n: [r3(v) for v in q[0]] for n, q in spec.items()}
    J["wheels"] = {n: [[k, r3((y0 + y1) / 2), 0.5 if y1 - y0 < 0.6 else 0.98] for k, y0, y1, *_ in sorted(q[1], key=lambda w: w[1])] for n, q in spec.items() if n not in ("I1", "I3")}
    J.update(lanes=[list(q) for q in L["belts"] and LANES], walls=[list(q) for q in L["walls"]], wall_z=list(L["guides"][0][2:]), centre_y=MID, dock_y=L["mid_y"], press_lb=PARAMS["press"][0], swing_deg=PARAMS["top"][0], speeds=L["speeds"])
    for k in ("wall_grip_half", "dock_half", "float", "rollers_floor"):
        J.pop(k, None)
    (ROOT / "tools/2025/design.json").write_text(json.dumps(D, indent=2) + "\n")


def get(name, **k):
    return {"baseline": baseline, "v2": v2}[name](**k)


if __name__ == "__main__":
    publish()
