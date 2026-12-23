"""Rigid-body contact model of Atoll's floor intake, indexer, dock and end effector (MuJoCo).

The coral is a free body. Nothing tells it where to go: only contact with the carpet, the
bumper, the rollers, the plates and the wheels moves it. Inches in the layout, SI in the engine.
"""

import json
import math
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[3]
D = json.loads((ROOT / "tools/2025/design.json").read_text())
IN = 0.0254
LB = 4.4482
R_CORAL, L_CORAL = 2.25, 11.875
HX, HY, BUMP = D["chassis"]["length_x"] / 2, D["chassis"]["width_y"] / 2, D["chassis"]["bumper"]
Z0, Z1 = D["chassis"]["bumper_z"]
ARM = D["arm"]
KT, STALL, FREE = 4.05 / 275, 275.0, 7530 * 2 * math.pi / 60  # Kraken X44: N m per amp, amps, rad/s

# Friction against PVC. Low, middle, high. Nothing published covers PVC on Cordura, so the
# bumper range is wide on purpose.
MU = {"cloth": (0.15, 0.30, 0.45), "carpet": (0.30, 0.45, 0.60), "silicone": (0.60, 0.80, 1.00), "flex": (0.65, 0.85, 1.05),
      "belt": (0.50, 0.65, 0.80), "poly": (0.18, 0.28, 0.38), "metal": (0.20, 0.30, 0.40)}
MASS = (1.1, 1.45, 1.8)  # lb, the range in the 2025 manual


def f(*v):
    return " ".join(f"{x:.6g}" for x in v)


def soft(k_lb_in, zeta=0.35, m=0.65, d=0.3):
    """solref and solimp for a contact that behaves like a spring of k lb/in on a body of m kg."""
    k = k_lb_in * LB / IN
    kr = k * (1 - d) / m  # the engine multiplies by 1/d^2 and the impedance d
    b = 2 * zeta * math.sqrt(k / m) * (1 - d)
    return f'solref="{-kr:.6g} {-b:.6g}" solimp="{d} {d} 0.001"'


# Damping is set so about 40% of the speed comes back, livelier than PVC on foam or carpet should be.
CARPET, FOAM, HARD, SLEEVE, FLEX = soft(500, 0.33), soft(260, 0.33), soft(700, 0.33), soft(140, 0.4), soft(22, 0.35)

PAD = soft(60, 0.7)  # 1/2 in dense foam on the back stop


class Xml:
    def __init__(self):
        self.out, self.depth = [], 0
        self.geoms = {}

    def __call__(self, s):
        self.out.append(s)

    def geom(self, name, kind, size, pos=(0, 0, 0), quat=None, axis=None, mu=0.3, surf=HARD, fromto=None, rgba="0.6 0.6 0.65 1", mass=0.0, condim=1, spin=0.0, roll=0.0):
        a = f'name="{name}" type="{kind}" size="{f(*[s * IN for s in size])}" friction="{mu:.4g} {spin:.4g} {roll:.4g}" {surf} rgba="{rgba}" mass="{mass:.6g}" contype="0" conaffinity="1" condim="{condim}" priority="1"'
        if fromto:
            a += f' fromto="{f(*[v * IN for v in fromto])}"'
        else:
            a += f' pos="{f(*[v * IN for v in pos])}"'
            if axis is not None:
                a += f' zaxis="{f(*axis)}"'
            if quat is not None:
                a += f' quat="{f(*quat)}"'
        self(f"<geom {a}/>")

    def plate(self, name, a, b, half, y0, y1, side, **k):
        """Box along the x-z segment a-b, `half` deep, sitting on the `side` (+1 left, -1 right) of it."""
        a, b = np.array(a, float), np.array(b, float)
        d = b - a
        L = np.linalg.norm(d)
        d /= L
        n = np.array((-d[1], d[0])) * side
        c = (a + b) / 2 + n * half
        t = math.atan2(-d[1], d[0])  # about +y
        self.geom(name, "box", (L / 2, abs(y1 - y0) / 2, half), (c[0], (y0 + y1) / 2, c[1]), quat=(math.cos(t / 2), 0, math.sin(t / 2), 0), **k)


def roller(x, name, pos, spec, mu, spin=1):
    """Live roller. spec: list of (kind, y0, y1, radius). Positive joint speed feeds the coral inward."""
    x(f'<body name="{name}" pos="{f(pos[0] * IN, 0, pos[1] * IN)}">')
    x(f'<joint name="{name}" type="hinge" axis="0 {-spin} 0" armature="2e-5" damping="1e-5"/>')
    x('<inertial pos="0 0 0" mass="0.35" diaginertia="8e-3 5.5e-5 8e-3"/>')
    for j, (kind, y0, y1, r, *mid) in enumerate(spec):
        if kind == "vector":
            h = (-1 if (y0 + y1) / 2 > (mid or [0])[0] else 1) * spin  # toward the middle
            x.geom(f"{name}_{j}_vec{'+' if h > 0 else '-'}", "cylinder", (r, abs(y1 - y0) / 2), (0, (y0 + y1) / 2, 0), axis=(0, 1, 0), mu=mu["silicone"] * 0.9, surf=SLEEVE, rgba="0.15 0.15 0.16 1")
            continue
        n = max(1, round((y1 - y0) / 1.05))
        w = (y1 - y0) / n
        surf, m, c = {"sleeve": (SLEEVE, mu["silicone"], "0.75 0.35 0.12 1"), "flex": (FLEX, mu["flex"], "0.10 0.45 0.75 1"), "belt": (SLEEVE, mu["belt"], "0.2 0.2 0.2 1")}[kind]
        for i in range(n):
            x.geom(f"{name}_s{j}_{i}", "cylinder", (r, w / 2 - 0.01), (0, y0 + w * (i + 0.5), 0), axis=(0, 1, 0), mu=m, surf=surf, rgba=c)
    x("</body>")


# ---------------------------------------------------------------- layouts
SLEEVE_V = [("sleeve", -6.35, 6.35, 0.6875)] + [("vector", s * a, s * b, 0.95) for s in (1, -1) for a, b in ((6.5, 7.48), (8.5, 9.48))]
SLEEVE_W = [("sleeve", -9.8, 9.8, 0.6875)]
J = D["joints"]["intake"]


def baseline():
    """The intake shown on 22 December, before this study."""
    c, r = np.array((ARM["plane_x"], 10.5)), R_CORAL + 0.03
    f1 = np.array((13.0, 9.75))
    d = (f1 - c) / np.linalg.norm(f1 - c)
    n = np.array((-d[1], d[0]))
    arc = [tuple(c + r * np.array((math.cos(t), math.sin(t)))) for t in np.linspace(-math.pi * 0.98, math.atan2(-n[1], -n[0]), 12)]
    floor = arc + [tuple(f1 - n * r), (14.75, 7.05)]
    mid = [tuple(c + r * np.array((math.cos(t), math.sin(t)))) for t in np.linspace(-math.pi * 0.84, -math.pi * 0.2, 9)]
    return {
        "name": "baseline", "pivot": (12.0, 13.0), "rest": -3.0, "stop": -8.0, "amps": 12.0, "arm_mass": 3.6, "arm_cg": (18.6, 10.9), "arm_inertia": 0.10,
        "outer": {"A": ((22.6, 4.95), SLEEVE_V), "B": ((22.2, 8.4), SLEEVE_V), "C": ((17.7, 11.1), SLEEVE_W)},
        "motors": [("A", "B", "C"), ("I1", "I2")], "inner": {}, "fixed": {"I1": ((12.9, 6.86), [("sleeve", -5.3, 4.2, 0.6875)]), "I2": ((9.0, 7.2), [("sleeve", -5.3, 4.2, 0.6875)])},
        "speeds": {"A": 80, "B": 80, "C": 80, "I1": 67, "I2": 67}, "roller_amps": 40.0,
        "cheek": [((14.2, 14.6), (20.9, 10.6), 1.3), ((20.9, 10.6), (22.2, 8.4), 1.2)], "cheek_y": 11.0,
        "nose": [((22.2, 8.4), (22.6, 4.95), 0.95)], "nose_y": 11.25,
        "floor": [(-5.55, floor), (4.55, floor), (-0.4, mid)], "guides": [((14.3, 10.1), (7.6, 6.3), 7.6, 11.2)],
        "wheel": {"x": 3.0, "r": 1.0, "surf": soft(20, 0.35), "c": (3.0, -2.0), "w": (-0.53, 0.51), "half": 0.49},
        "cap": {"x0": 2.3, "x1": 3.7, "w": (1.6, 1.85), "lead": 0.0}, "load": (21.94, -111.0), "hover": (27.0, -111.0), "bumper_round": 1.0,
    }


def spin_rates(L):
    """Roller speeds in rad/s for the surface speeds in the layout (in/s)."""
    out = {}
    for group in ("outer", "inner", "fixed", "roof"):
        for n, (_, spec) in L.get(group, {}).items():
            out[n] = L["speeds"][n] / spec[0][3]
    return out


def build(L, mu, mass=1.45, corals=1, ee=True, k_wheel=1.0):
    x = Xml()
    x('<mujoco model="atoll">')
    x('<compiler angle="radian" autolimits="true" inertiafromgeom="auto" boundmass="1e-7" boundinertia="1e-9"/>')
    x('<option timestep="0.00025" integrator="implicitfast" cone="elliptic" solver="Newton" iterations="30" tolerance="1e-9"/>')
    x('<size memory="60M"/>')
    x('<visual><global offwidth="1280" offheight="720"/><headlight ambient="0.45 0.45 0.45" diffuse="0.6 0.6 0.6"/><map znear="0.02"/></visual>')
    x("<worldbody>")
    x.geom("carpet", "plane", (400, 400, 4), mu=mu["carpet"], surf=CARPET, rgba="0.24 0.25 0.27 1")
    m, a, b = mass * 0.45359, R_CORAL * IN, 2.0 * IN
    Ia, It = m * (a * a + b * b) / 2, m * (3 * (a * a + b * b) + (L_CORAL * IN) ** 2) / 12
    for i in range(corals):
        x(f'<body name="coral{i}" pos="{1 + 0.4 * i} 0 {R_CORAL * IN}" quat="0.70710678 0.70710678 0 0">')
        x(f'<freejoint name="coral{i}"/><inertial pos="0 0 0" mass="{m:.6g}" diaginertia="{f(It, It, Ia)}"/>')
        x(f'<geom name="coral{i}" type="cylinder" size="{f(a, L_CORAL * IN / 2)}" friction="0.3 0 0" {HARD} contype="1" conaffinity="1" condim="1" rgba="0.92 0.92 0.9 1"/>')
        x("</body>")
    x('<body name="robot">')
    x('<inertial pos="0 0 0.25" mass="60" diaginertia="5 5 5"/>')
    x('<joint name="bx" type="slide" axis="1 0 0" armature="2e5"/><joint name="by" type="slide" axis="0 1 0" armature="2e5"/><joint name="yaw" type="hinge" axis="0 0 1" armature="2e5"/>')
    # bumper, cut into slices so a coral rests on a line and not on one point
    R, face = L["bumper_round"], HX + BUMP
    n = 23
    for i in range(n):
        y0 = -HY - BUMP + (2 * (HY + BUMP)) * i / n
        y1 = y0 + 2 * (HY + BUMP) / n
        w = (y1 - y0) / 2 - 0.01
        x.geom(f"bumper_face_{i}", "box", (BUMP / 2, w, (Z1 - Z0) / 2 - R), (HX + BUMP / 2, (y0 + y1) / 2, (Z0 + Z1) / 2), mu=mu["cloth"], surf=FOAM, rgba="0.62 0.05 0.07 1")
        for z, t in ((Z1 - R, "top"), (Z0 + R, "low")):
            x.geom(f"bumper_{t}_{i}", "cylinder", (R, w), (face - R, (y0 + y1) / 2, z), axis=(0, 1, 0), mu=mu["cloth"], surf=FOAM, rgba="0.62 0.05 0.07 1")
        x.geom(f"bumper_deck_{i}", "box", ((BUMP - R) / 2, w, 0.4), (HX + (BUMP - R) / 2, (y0 + y1) / 2, Z1 - 0.4), mu=mu["cloth"], surf=FOAM, rgba="0.62 0.05 0.07 1")
    for s in (1, -1):
        x.geom(f"bumper_side_{s}", "box", (HX + 1, BUMP / 2, (Z1 - Z0) / 2), (-1, s * (HY + BUMP / 2), (Z0 + Z1) / 2), mu=mu["cloth"], surf=FOAM, rgba="0.62 0.05 0.07 1")
        x.geom(f"tower_{s}", "box", (4.2, 0.6, 4.6), (9.0, s * 13.2, 9.0), mu=mu["metal"], rgba="0.5 0.52 0.55 0.35")
    x.geom("rail", "box", (0.5, 14, 1), (14.5, 0, 2.75), mu=mu["metal"])
    for j, (y, pts, *wide) in enumerate(L["floor"]):
        for i, (p, q) in enumerate(zip(pts, pts[1:])):
            y0, y1 = wide[0] if wide and i < 6 else (y - 0.125, y + 0.125)  # the back stop is a padded block
            x.plate(f"dock_{j}_{i}", p, q, 0.12, y0, y1, -1, mu=mu["poly"], surf=PAD if L.get("pad") and i < 6 else HARD, rgba="0.35 0.4 0.45 0.6")
    for j, ((x0, y0), (x1, y1), z0, z1) in enumerate(L["guides"]):
        for s in (1, -1):
            c, t = ((x0 + x1) / 2, s * (y0 + y1) / 2 + L.get("mid_y", 0.0)), math.atan2(s * (y1 - y0), x1 - x0)
            nx, ny = -math.sin(t), math.cos(t)
            if ny * s < 0:
                nx, ny = -nx, -ny
            x.geom(f"guide_{j}_{s}", "box", (math.hypot(x1 - x0, y1 - y0) / 2, 0.125, (z1 - z0) / 2), (c[0] + nx * 0.125, c[1] + ny * 0.125, (z0 + z1) / 2),
                   quat=(math.cos(t / 2), 0, 0, math.sin(t / 2)), mu=mu["poly"], rgba="0.35 0.4 0.45 0.45")
    for j, (y0, y1, p, q, _) in enumerate(L.get("belts", [])):  # p at the front, q at the back
        x.plate(f"roll_belt_{j}", p, q, 0.12, y0, y1, 1, mu=mu["belt"], surf=SLEEVE, rgba="0.12 0.12 0.13 1")
    for j, (bx, bz, br) in enumerate(L.get("bars", [])):  # fixed cross tubes over the coral
        x.geom(f"dock_bar_{j}", "cylinder", (br, 11.0), (bx, 0, bz), axis=(0, 1, 0), mu=mu["poly"], rgba="0.6 0.62 0.66 1")
    for name, (pos, spec) in L["fixed"].items():
        roller(x, name, pos, spec, mu)
    for name, (pos, spec) in L.get("roof", {}).items():  # chassis rollers above the coral
        roller(x, name, pos, spec, mu, -1)
    # moving intake
    px, pz = L["pivot"]
    x(f'<body name="intake" pos="{f(px * IN, 0, pz * IN)}">')
    lim = f'range="{math.radians(L["stop"]):.5g} 2.4" solreflimit="0.006 1"' if L["stop"] > -5 else ""
    x(f'<joint name="intake" type="hinge" axis="0 -1 0" {lim} armature="{0.75e-5 * 43**2 * 2:.5g}" damping="0.05"/>')
    cx, cz = L["arm_cg"]
    I = L["arm_inertia"]
    x(f'<inertial pos="{f((cx - px) * IN, 0, (cz - pz) * IN)}" mass="{L["arm_mass"]}" diaginertia="{f(I, I, I)}"/>')
    off = lambda p: (p[0] - px, p[1] - pz)
    for s in (1, -1):
        for key, y in (("cheek", L["cheek_y"]), ("nose", L["nose_y"])):
            for i, (p, q, h) in enumerate(L[key]):
                p, q = off(p), off(q)
                dv = np.array(q) - p
                t = math.atan2(-dv[1], dv[0])
                x.geom(f"{key}_{s}_{i}", "box", (np.linalg.norm(dv) / 2 + h * 0.8, 0.125, h), ((p[0] + q[0]) / 2, s * (y + 0.125), (p[1] + q[1]) / 2),
                       quat=(math.cos(t / 2), 0, math.sin(t / 2), 0), mu=mu["poly"], rgba="0.55 0.57 0.6 0.35")
    sw = L.get("swing", {})
    for name, (pos, spec) in L["outer"].items():
        if name in sw:  # trailing arms: the roller hangs from another shaft and a spring holds it down
            hx, hz = sw[name]["hinge"]
            x(f'<body name="swing{name}" pos="{f((hx - px) * IN, 0, (hz - pz) * IN)}"><joint name="swing{name}" type="hinge" axis="0 -1 0" armature="1e-3" damping="{sw[name]["damp"]}" range="{f(*[math.radians(v) for v in sw[name]["range"]])}" solreflimit="0.004 0.7"/>')
            x(f'<inertial pos="{f((pos[0] - hx) / 2 * IN, 0, (pos[1] - hz) / 2 * IN)}" mass="0.30" diaginertia="3e-3 3e-3 3e-3"/>')
            for s_ in (1, -1):
                p, q = np.array((0.0, 0.0)), np.array((pos[0] - hx, pos[1] - hz))
                dv, t = q - p, math.atan2(-(q - p)[1], (q - p)[0])
                x.geom(f"nose_sw{name}_{s_}", "box", (np.linalg.norm(dv) / 2 + 0.6, 0.125, 0.7), (q[0] / 2, s_ * (L["swing_y"] + 0.125), q[1] / 2), quat=(math.cos(t / 2), 0, math.sin(t / 2), 0), mu=mu["poly"], rgba="0.35 0.37 0.4 0.5")
            roller(x, name, (pos[0] - hx, pos[1] - hz), spec, mu, -1)
            if sw[name].get("guard"):  # bar across the arms that shuts the gap above the front roller
                gx, gz, gr = sw[name]["guard"]
                x.geom(f"nose_bar{name}", "cylinder", (gr, L["swing_y"]), (gx - hx, 0, gz - hz), axis=(0, 1, 0), mu=mu["metal"], rgba="0.7 0.72 0.75 1")
            x("</body>")
        else:
            roller(x, name, off(pos), spec, mu, -1)
    for name, (pos, spec) in L["inner"].items():
        roller(x, name, off(pos), spec, mu)
    x("</body>")
    if ee:
        tool(x, L, mu, k_wheel)
    x("</body></worldbody>")
    # belts tie every roller to its motor, so speeds keep a fixed ratio
    w = spin_rates(L)
    x("<equality>")
    for group in L.get("motors", [tuple(w)]):
        for n_ in group[1:]:
            x(f'<joint joint1="{n_}" joint2="{group[0]}" polycoef="0 {w[n_] / w[group[0]]:.6g} 0 0 0" solref="0.002 1" solimp="0.95 0.99 0.001"/>')
    if ee:
        for j in range(1, 4):
            x(f'<joint joint1="wheel{j}" joint2="wheel0" polycoef="0 1 0 0 0" solref="0.002 1" solimp="0.95 0.99 0.001"/>')
    x("</equality>")
    x("</mujoco>")
    return "\n".join(x.out)


def tool(x, L, mu, k_wheel=1.0):
    """Elevator carriage, arm and end effector. Positive wheel speed pushes the coral out of the mouth."""
    W, C = L["wheel"], L["cap"]
    x(f'<body name="car" pos="{f(ARM["plane_x"] * IN, ARM["pivot_y"] * IN, 0)}">')
    x('<joint name="lift" type="slide" axis="0 0 1" armature="12"/><inertial pos="0 0 0" mass="4" diaginertia="0.05 0.05 0.05"/>')
    x('<body name="arm"><joint name="arm" type="hinge" axis="1 0 0" armature="0.35"/><inertial pos="0 0.2 0" mass="2.7" diaginertia="0.05 0.05 0.05"/>')
    k = math.radians(ARM["coral_axis_offset"])
    cd, wd = np.array((0, math.cos(k), math.sin(k))), np.array((0, -math.sin(k), math.cos(k)))
    o = np.array((0, ARM["length"], 0))
    at = lambda sx, c, w: tuple(np.array((sx, 0, 0)) + o + cd * c + wd * w)
    # frame of the end effector: X robot x, Y coral axis, Z away from the pivot
    qa = k / 2
    q = (math.cos(qa), math.sin(qa), 0, 0)
    idx = 0
    for sx in (1, -1):
        for c in W["c"]:
            p = at(sx * W["x"], c, 0)
            x(f'<body name="wheel{idx}" pos="{f(*[v * IN for v in p])}" quat="{f(*q)}">')
            x(f'<joint name="wheel{idx}" type="hinge" axis="0 0 {-sx}" armature="6e-5" damping="1e-5"/><inertial pos="0 0 0" mass="0.09" diaginertia="3e-5 3e-5 3e-5"/>')
            for i, w in enumerate(W["w"]):
                x.geom(f"wheel{idx}_{i}", "cylinder", (W["r"], W["half"]), (0, 0, w), mu=mu["flex"], surf=W["surf"], rgba="0.1 0.45 0.75 1")
            x("</body>")
            idx += 1
        w0, w1 = C["w"]
        c0, c1 = min(W["c"]) - 0.7, max(W["c"]) + 0.7
        lead = C["lead"]
        mid = (C["x0"] + C["x1"]) / 2
        x.geom(f"cap_{sx}", "box", ((C["x1"] - C["x0"]) / 2, (c1 - c0) / 2, (w1 - w0) / 2), at(sx * mid, (c0 + c1) / 2, (w0 + w1) / 2), quat=q, mu=mu["metal"], rgba="0.3 0.3 0.33 1")
        if lead:  # sloped lead-in below the cap
            t = sx * math.atan(0.8)
            n_ = np.array((math.cos(abs(t)), -math.sin(abs(t)))) * 0.06
            x.geom(f"lead_{sx}", "box", (0.06, (c1 - c0) / 2, lead * math.hypot(0.8, 1) / 2), at(sx * (C["x0"] + 0.4 * lead + n_[0]), (c0 + c1) / 2, w1 + lead / 2 + n_[1]),
                   quat=quat_mul(q, (math.cos(t / 2), 0, math.sin(t / 2), 0)), mu=mu["poly"], rgba="0.9 0.9 0.92 1")
        x.geom(f"rub_{sx}", "box", (0.2, 3.5, 0.115), at(sx * 0.42, 0.4, -2.385), quat=q, mu=mu["poly"], rgba="0.95 0.95 0.95 1")
    x.geom("wheelplate", "box", (4.0, 3.5, 0.125), at(0, 0.5, -2.625), quat=q, mu=mu["metal"], rgba="0.5 0.52 0.55 0.4")
    x("</body></body>")


def quat_mul(a, b):
    w, x, y, z = a
    W, X, Y, Z = b
    return (w * W - x * X - y * Y - z * Z, w * X + x * W + y * Z - z * Y, w * Y - x * Z + y * W + z * X, w * Z + x * Y - y * X + z * W)
