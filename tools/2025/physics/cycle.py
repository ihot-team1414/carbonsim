"""One pickup: drive at a coral, cage it between two rollers and a plate, fold, hand it over, lift it away.

python cycle.py [speed ft/s] [offset in] [yaw deg] [--sheet out.png]
"""

import math
import sys

import mujoco
import numpy as np
from friction import Friction
from layout import ARM, EE, make
from model import BUMP, CARPET, FOAM, D, FREE, HX, HY, IN, KT, L_CORAL, LB, MU, R_CORAL, STALL, Z0, Z1, Xml, f, quat_mul, roller, soft

DT = 0.00025
CALM = math.radians(D["chassis"]["drive"]["calm_deg_s"])
GEAR = 50.0  # intake pivot: 5:1, 4:1, 12:30


def wheels(pattern, r=1.0, pitch=2.0):
    """2 in wheels across a roller, right to left. f: grippy, 1/2 in wide. < and >: angled wheel that pushes right or left. .: none."""
    out = []
    for i, c in enumerate(pattern):
        y = (i - (len(pattern) - 1) / 2) * pitch
        if c == "f":
            out.append(("flex", y - 0.24, y + 0.24, r))
        elif c in "<>":
            out.append(("vector", y - 0.49, y + 0.49, r - 0.03, 50.0 if c == ">" else -50.0))
    return sorted(out, key=lambda q: q[0] != "flex")


def build(o, mu, mass=1.45, ee=True, k_wheel=1.0, e=EE):
    x = Xml()
    x('<mujoco model="atoll"><compiler angle="radian" autolimits="true" inertiafromgeom="auto" boundmass="1e-7" boundinertia="1e-9"/>')
    x(f'<option timestep="{DT}" integrator="implicitfast" cone="elliptic" solver="Newton" iterations="30" tolerance="1e-9"/><size memory="60M"/>')
    x('<visual><global offwidth="1280" offheight="720"/><headlight ambient="0.45 0.45 0.45" diffuse="0.6 0.6 0.6"/><map znear="0.02"/></visual><worldbody>')
    x.geom("carpet", "plane", (400, 400, 4), mu=mu["carpet"], surf=CARPET, rgba="0.24 0.25 0.27 1")
    m, a, b = mass * 0.45359, R_CORAL * IN, 2.0 * IN
    Ia, It = m * (a * a + b * b) / 2, m * (3 * (a * a + b * b) + (L_CORAL * IN) ** 2) / 12
    x(f'<body name="coral0" pos="1 0 {R_CORAL * IN}" quat="0.70710678 0.70710678 0 0"><freejoint name="coral0"/><inertial pos="0 0 0" mass="{m:.6g}" diaginertia="{f(It, It, Ia)}"/>')
    x(f'<geom name="coral0" type="cylinder" size="{f(a, L_CORAL * IN / 2)}" friction="0.3 0 0" {soft(700, 0.33)} contype="1" conaffinity="1" condim="1" rgba="0.92 0.92 0.9 1"/></body>')
    x('<body name="robot"><inertial pos="0 0 0.25" mass="60" diaginertia="5 5 5"/>')
    x('<joint name="bx" type="slide" axis="1 0 0" armature="2e5"/><joint name="by" type="slide" axis="0 1 0" armature="2e5"/><joint name="yaw" type="hinge" axis="0 0 1" armature="2e5"/>')
    chassis(x, mu)
    intake(x, o, mu)
    if ee:
        hand(x, o, mu, k_wheel, e)
    x("</body></worldbody><equality>")
    x(f'<joint joint1="A" joint2="K" polycoef="0 {o["va"] / o["vk"]:.6g} 0 0 0" solref="0.002 1" solimp="0.95 0.99 0.001"/>')
    if ee:
        for j, g in ((1, e["rr"] / e["rf"]), (2, 1), (3, e["rr"] / e["rf"])):  # belts step up so every wheel has the same surface speed
            x(f'<joint joint1="wheel{j}" joint2="wheel0" polycoef="0 {g:.6g} 0 0 0" solref="0.002 1" solimp="0.95 0.99 0.001"/>')
    x("</equality></mujoco>")
    return "\n".join(x.out)


def chassis(x, mu):
    # bumper in slices, so a coral rests on a line and not on one point
    rb, face, n = 1.0, HX + BUMP, 23
    c = dict(mu=mu["cloth"], surf=FOAM, rgba="0.10 0.20 0.55 1")
    for i in range(n):
        y0 = -HY - BUMP + (2 * (HY + BUMP)) * i / n
        y1 = y0 + 2 * (HY + BUMP) / n
        w = (y1 - y0) / 2 - 0.01
        x.geom(f"bumper_face_{i}", "box", (BUMP / 2, w, (Z1 - Z0) / 2 - rb), (HX + BUMP / 2, (y0 + y1) / 2, (Z0 + Z1) / 2), **c)
        for z, t in ((Z1 - rb, "top"), (Z0 + rb, "low")):
            x.geom(f"bumper_{t}_{i}", "cylinder", (rb, w), (face - rb, (y0 + y1) / 2, z), axis=(0, 1, 0), **c)
        x.geom(f"bumper_deck_{i}", "box", ((BUMP - rb) / 2, w, 0.4), (HX + (BUMP - rb) / 2, (y0 + y1) / 2, Z1 - 0.4), **c)
    metal = dict(mu=mu["metal"], rgba="0.5 0.52 0.55 0.25")
    for s in (1, -1):
        x.geom(f"bumper_side_{s}", "box", (HX + 1, BUMP / 2, (Z1 - Z0) / 2), (-1, s * (HY + BUMP / 2), (Z0 + Z1) / 2), **c)
        x.geom(f"tower_{s}", "box", (3.7, 3.1, 1.3), (11.2, s * 10.9, 4.85), **metal)  # swerve modules
        x.geom(f"tower_post_{s}", "box", (1.0, 0.75, 2.3), (13.0, s * 7.1, 6.0), **metal)
    x.geom("rail", "box", (0.5, 14, 1), (14.5, 0, 2.75), **metal)
    x.geom("floor_deck", "box", (6.5, 7.7, 0.6), (7.5, 0, 2.5), mu=mu["poly"], rgba="0.3 0.32 0.35 0.6")
    x.geom("rail_mast", "box", (1.0, 8, 20), (-0.5, 0, 22), mu=mu["metal"], rgba="0.6 0.62 0.65 0.15")


def intake(x, o, mu):
    px, pz, ck, bk, hx, hz = o["px"], o["pz"], o["cheek"], o["back"], o["hx"], o["hz"]
    off = lambda p: (p[0] - px, p[1] - pz)
    x(f'<body name="intake" pos="{f(px * IN, 0, pz * IN)}">')
    x(f'<joint name="intake" type="hinge" axis="0 -1 0" range="0 {math.radians(o["fold"] + 6):.5g}" solreflimit="0.006 1" armature="{0.75e-5 * GEAR**2 * 2:.5g}" damping="0.05"/>')
    x(f'<inertial pos="{f(6.0 * IN, 0, -0.5 * IN)}" mass="4.6" diaginertia="0.07 0.07 0.07"/>')

    def bar(name, p, q, h, y, half, **k):
        p, q = np.array(off(p)), np.array(off(q))
        dv = q - p
        t = math.atan2(-dv[1], dv[0])
        x.geom(name, "box", (np.linalg.norm(dv) / 2 + 0.01, half, h), ((p[0] + q[0]) / 2, y, (p[1] + q[1]) / 2), quat=(math.cos(t / 2), 0, math.sin(t / 2), 0), **k)

    poly = dict(mu=mu["poly"], rgba="0.55 0.57 0.6 0.35")
    clear = dict(mu=mu["poly"], rgba="0.35 0.4 0.45 0.5")
    for s in (1, -1):
        y = s * (ck + 0.125)
        bar(f"cheek_{s}_0", (o["kx"], o["kz"]), (bk + 0.4, 7.0), 0.9, y, 0.125, **poly)
        bar(f"cheek_{s}_1", (bk + 0.4, 5.5), (hx, hz), 1.2, y, 0.125, **poly)
        bar(f"cheek_{s}_2", (hx, hz), (px, pz), 0.9, y, 0.125, **poly)
        # side guide: slides an off-centre coral to the middle as it goes in
        (x0, y0), (x1, y1) = (o["guidex"], ck - 0.05), (bk + 0.1, o["side"])
        t = math.atan2(s * (y1 - y0), x1 - x0)
        n = np.array((-math.sin(t), math.cos(t)))
        n = n if n[1] * s > 0 else -n
        z0, z1 = o["kz"] + 1.35, o["hood"] + 0.2
        x.geom(f"plate_side_{s}", "box", (math.hypot(x1 - x0, y1 - y0) / 2, 0.06, (z1 - z0) / 2), ((x0 + x1) / 2 + n[0] * 0.06 - px, s * (y0 + y1) / 2 + n[1] * 0.06, (z0 + z1) / 2 - pz), quat=(math.cos(t / 2), 0, 0, math.sin(t / 2)), **clear)
    w = ck / 12
    for i in range(12):  # back plate and hood, sliced so a coral rests on a line
        y = -ck + w * (2 * i + 1)
        bar(f"plate_{i}", (bk - 0.12, o["kz"] + 1.4), (bk - 0.12, o["back_top"]), 0.12, y, w - 0.01, **clear)
        bar(f"plate_hood_{i}", (bk - 0.05, o["hood"] + 0.12), (bk + 2.9, o["hood"] + 0.12 + 2.95 * o["slope"]), 0.12, y, w - 0.01, **clear)
    roller(x, "K", off((o["kx"], o["kz"])), wheels(o["K"], pitch=o["pitch"]), mu)
    x(f'<body name="swing" pos="{f((hx - px) * IN, 0, (hz - pz) * IN)}"><joint name="swing" type="hinge" axis="0 -1 0" armature="1e-3" damping="{o["damp"]}" range="0 {math.radians(o["open"]):.5g}" solreflimit="0.004 0.7"/>')
    dv = np.array((o["ax"] - hx, o["az"] - hz))
    x(f'<inertial pos="{f(dv[0] / 2 * IN, 0, dv[1] / 2 * IN)}" mass="0.45" diaginertia="4e-3 4e-3 4e-3"/>')
    t = math.atan2(-dv[1], dv[0])
    for s in (1, -1):
        x.geom(f"nose_{s}", "box", (np.linalg.norm(dv) / 2 + 0.5, 0.125, 0.6), (dv[0] / 2, s * (ck + 0.92), dv[1] / 2), quat=(math.cos(t / 2), 0, math.sin(t / 2), 0), **poly)
    roller(x, "A", tuple(dv), wheels(o["A"], pitch=o["pitch"]), mu, -1)
    x("</body></body>")


def hand(x, o, mu, k_wheel, e):
    """End effector. Rear wheels on fixed shafts, front wheels on sprung jaws that turn about those shafts."""
    x(f'<body name="car" pos="{f(o["armx"] * IN, ARM["pivot_y"] * IN, 0)}"><joint name="lift" type="slide" axis="0 0 1" armature="12"/><inertial pos="0 0 0" mass="4.8" diaginertia="0.05 0.05 0.05"/>')
    x('<body name="arm"><joint name="arm" type="hinge" axis="1 0 0" armature="0.45"/><inertial pos="0 0.2 0" mass="4.2" diaginertia="0.07 0.07 0.07"/>')
    k = math.radians(ARM["skew"])
    cd, wd = np.array((0, math.cos(k), math.sin(k))), np.array((0, -math.sin(k), math.cos(k)))
    at = lambda sx, c, w: tuple(np.array((sx, ARM["length"], 0)) + cd * c + wd * w)
    q = (math.cos(k / 2), math.sin(k / 2), 0, 0)  # x robot x, y coral axis, z away from the pivot
    lo, hi, J = e["lo"], e["hi"], e["cf"] - e["cr"]

    def wheel(j, sx, pos, r, quat=None):
        x(f'<body name="wheel{j}" pos="{f(*[v * IN for v in pos])}"' + (f' quat="{f(*quat)}"' if quat else "") + f'><joint name="wheel{j}" type="hinge" axis="0 0 {-sx}" armature="6e-5" damping="1e-5"/><inertial pos="0 0 0" mass="0.09" diaginertia="3e-5 3e-5 3e-5"/>')
        h = (hi - lo) / 2
        for i in range(2):
            x.geom(f"wheel{j}_{i}", "cylinder", (r, h / 2 - 0.01), (0, 0, lo + h * (i + 0.5)), mu=mu["flex"], surf=soft(18 * k_wheel * h, 0.35), rgba="0.95 0.45 0.1 1")
        x("</body>")

    for n, sx in enumerate((1, -1)):
        pos = at(sx * e["xr"], e["cr"], 0)
        wheel(2 * n, sx, pos, e["rr"], q)
        x(f'<body name="jaw{n}" pos="{f(*[v * IN for v in pos])}" quat="{f(*q)}"><joint name="jaw{n}" type="hinge" axis="0 0 {-sx}" armature="1.5e-4" damping="0.004" range="0 1.35" solreflimit="0.004 0.7"/>')
        x('<inertial pos="0 0.08 0" mass="0.4" diaginertia="8e-4 8e-4 8e-4"/>')
        fx = sx * (e["xf"] - e["xr"])
        wheel(2 * n + 1, sx, (fx, J, 0), e["rf"])
        x.geom(f"cap_j{n}", "box", (0.6, 1.0, 0.125), (fx, J, hi + 0.195), mu=mu["metal"], rgba="0.3 0.3 0.33 1")
        t, L = sx * math.atan(0.8), e["lead"]
        nx, nz = math.cos(abs(t)) * 0.06, -math.sin(abs(t)) * 0.06
        x.geom(f"lead_{n}", "box", (0.06, 1.0, L * math.hypot(0.8, 1) / 2), (fx + sx * (-0.55 + 0.4 * L + nx), J, hi + 0.32 + L / 2 + nz), quat=(math.cos(t / 2), 0, math.sin(t / 2), 0), mu=mu["poly"], rgba="0.9 0.9 0.92 1")
        x("</body>")
        x.geom(f"cap_{n}", "box", (0.85, 1.0, 0.125), at(sx * (e["xr"] - 0.05), e["cr"], hi + 0.495), quat=q, mu=mu["metal"], rgba="0.3 0.3 0.33 1")
        x.geom(f"rub_{n}", "box", (0.15, 1.45, 0.35), at(sx * 0.9, -3.2, -2.09 - 0.35), quat=q, mu=mu["poly"], rgba="0.95 0.95 0.95 1")
    x.geom("wheelplate", "box", (5.0, 1.8, 0.125), at(0, -3.0, -2.925), quat=q, mu=mu["metal"], rgba="0.5 0.52 0.55 0.4")
    x("</body></body>")


KINDS = (("cap", 1), ("lead", 1), ("rub", 2), ("wheelplate", 1), ("wheel", 3), ("bumper", 4), ("cheek", 5), ("plate", 5), ("nose", 5), ("carpet", 6), ("tower", 5), ("rail", 5), ("floor", 5), ("coral", 0))


class Cycle:
    vmax = (122 * IN, 550 * IN, math.radians(450), math.radians(2800))  # lift speed and acceleration, arm speed and acceleration

    def __init__(self, o=None, speed=8.0, offset=0.0, yaw=0.0, mu=None, mass=1.45, after=None, patience=1.8, log=240, k_wheel=1.0, gap=6.0, early=None, until="done", ee=True, e=EE, calm=CALM):
        self.calm = calm  # rad/s
        self.o, self.speed, self.e = o or make(), speed * 12 * IN, e
        o = self.o
        self.mu = {**{k: v[1] for k, v in MU.items()}, **(mu or {})}
        self.m = mujoco.MjModel.from_xml_string(build(o, self.mu, mass, ee, k_wheel, e))
        self.d = mujoco.MjData(self.m)
        m, d = self.m, self.d
        self.ee, self.after, self.early, self.until, self.patience = ee, after, early, until, patience
        self.j = {m.joint(i).name: (m.jnt_qposadr[i], m.jnt_dofadr[i]) for i in range(m.njnt)}
        self.gname = [m.geom(i).name for i in range(m.ngeom)]
        self.kind = np.array([next((v for k, v in KINDS if n.startswith(k)), 7) for n in self.gname])
        a, yw, q = self.j["coral0"], math.radians(yaw), np.zeros(4)
        x = (o["ax"] + 1.0 + gap + R_CORAL * abs(math.cos(yw)) + L_CORAL / 2 * abs(math.sin(yw))) * IN
        mujoco.mju_quatZ2Vec(q, np.array((math.sin(-yw), math.cos(yw), 0.0)))
        d.qpos[a[0] : a[0] + 7] = (x, offset * IN, R_CORAL * IN, *q)
        d.qvel[self.j["K"][1]], d.qvel[self.j["A"][1]], d.qvel[self.j["bx"][1]] = o["vk"], o["va"], self.speed
        if ee:
            self.goal = [(o["pz_load"] + o["hover"]) * IN, math.radians(ARM["load"])]
            d.qpos[self.j["lift"][0]], d.qpos[self.j["arm"][0]] = self.goal
            self.pz_ref, self.pz_v, self.arm_ref, self.arm_v = self.goal[0], 0.0, self.goal[1], 0.0
        mujoco.mj_forward(m, d)
        self.friction = Friction(m, d, self.kind, mass * 0.45359)
        self.stage, self.t_stage, self.marks = "approach", 0.0, {}
        self.om, self.world, self.vx, self.vy = 0.0, [self.speed, 0.0], self.speed, 0.0
        self.fold_ref = self.fold_v = self.fold_goal = 0.0
        self.frames, self.every, self.n = [], round(1 / log / DT), 0
        self.still, self.pace, self.amps, self.wheel_at, self.amax = 0.0, 1.0, [], 0.0, 40.0
        self.peak = np.zeros(8)

    def q(self, n):
        return self.d.qpos[self.j[n][0]]

    def v(self, n):
        return self.d.qvel[self.j[n][1]]

    def local(self):
        """Coral centre and axis in the robot frame, inches."""
        a = self.j["coral0"]
        p, qv = self.d.qpos[a[0] : a[0] + 3], self.d.qpos[a[0] + 3 : a[0] + 7]
        c, s = math.cos(self.q("yaw")), math.sin(self.q("yaw"))
        dx, dy = p[0] - self.q("bx"), p[1] - self.q("by")
        ax = np.zeros(3)
        mujoco.mju_rotVecQuat(ax, np.array((0, 0, 1.0)), qv)
        return np.array((dx * c + dy * s, -dx * s + dy * c, p[2])) / IN, np.array((ax[0] * c + ax[1] * s, -ax[0] * s + ax[1] * c, ax[2]))

    def in_intake(self):
        """The same in the intake's own frame, as drawn in the floor pose."""
        p, ax = self.local()
        c, s = math.cos(-self.q("intake")), math.sin(-self.q("intake"))
        dx, dz = p[0] - self.o["px"], p[2] - self.o["pz"]
        return np.array((self.o["px"] + dx * c - dz * s, p[1], self.o["pz"] + dx * s + dz * c)), np.array((ax[0] * c - ax[2] * s, ax[1], ax[0] * s + ax[2] * c))

    def held(self):
        """Coral position in the end effector: across, along the coral, away from the pivot (inches), and tilt (deg)."""
        a, k = self.q("arm"), math.radians(ARM["skew"])
        p, ax = self.local()
        o = np.array((self.o["armx"], ARM["pivot_y"] + ARM["length"] * math.cos(a), self.q("lift") / IN + ARM["length"] * math.sin(a)))
        cd, wd = np.array((0, math.cos(a + k), math.sin(a + k))), np.array((0, -math.sin(a + k), math.cos(a + k)))
        r = p - o
        return np.array((r[0], r @ cd, r @ wd)), math.degrees(math.acos(min(1.0, abs(ax @ cd))))

    def drive(self):
        """Chassis: whatever the driver does, starting `early` seconds after first touch, or once the coral is caged."""
        ax = ay = al = 0.0
        if self.after:
            t0 = self.marks.get("touch") if self.early is not None else self.marks.get("owned")
            if t0 is not None and self.d.time >= t0 + (self.early or 0):
                ax, ay, al = self.after(self.d.time - t0 - (self.early or 0), self)
        if self.calm and "press" in self.marks and abs(self.om) > self.calm:  # drive code: turn gently while a coral changes hands and swings out
            al = -math.copysign(40.0, self.om)
        elif self.calm and "press" in self.marks:
            al = max((-self.calm - self.om) / DT, min((self.calm - self.om) / DT, al))
        yaw = self.q("yaw")
        c, s = math.cos(yaw), math.sin(yaw)
        self.world[0] += (ax * c - ay * s) * DT
        self.world[1] += (ax * s + ay * c) * DT
        self.om += al * DT
        self.vx, self.vy = self.world[0] * c + self.world[1] * s, -self.world[0] * s + self.world[1] * c
        for n, w in zip(("bx", "by", "yaw"), (*self.world, self.om)):
            self.d.qfrc_applied[self.j[n][1]] = 1.0e5 * (w - self.v(n)) / DT

    def step(self):
        d, o = self.d, self.o
        F, bias = d.qfrc_applied, d.qfrc_bias
        F[:] = 0
        self.drive()
        # intake pivot: profiled position, current limit and motor curve
        vm, am = math.radians(o["vfold"]), math.radians(o["afold"])
        e = self.fold_goal - self.fold_ref
        want = math.copysign(min(vm, math.sqrt(2 * am * 0.6 * abs(e))), e) if abs(e) > 1e-6 else 0.0
        self.fold_v += max(-am * DT, min(am * DT, want - self.fold_v))
        self.fold_ref += self.fold_v * DT
        w = self.v("intake")
        lim = min(90 * KT * GEAR * 0.85, max(0.0, STALL * (1 - abs(w) * GEAR / FREE)) * KT * GEAR * 0.85)
        F[self.j["intake"][1]] += max(-lim, min(lim, 900 * (self.fold_ref - self.q("intake")) + 14 * (self.fold_v - w))) + bias[self.j["intake"][1]]
        reach = math.dist((o["ax"], o["az"]), (o["hx"], o["hz"])) * IN
        F[self.j["swing"][1]] += bias[self.j["swing"][1]] - o["press"] * LB * reach - o["rate"] * self.q("swing")
        gear = o["vk"] / (0.8 * FREE)  # both rollers on one X44
        w = self.v("K")
        i = max(-self.amax, min(self.amax, (o["vk"] * self.pace - w) / gear * 2.0))
        i = max(-STALL * (1 + w / gear / FREE), min(STALL * (1 - w / gear / FREE), i))
        F[self.j["K"][1]] += i * KT / gear * 0.9
        if self.ee:
            self.profile()
            F[self.j["lift"][1]] += max(-900, min(900, 6.5e4 * (self.pz_ref - self.q("lift")) + 8000 * (self.pz_v - self.v("lift")))) + 9.9 * 9.81
            F[self.j["arm"][1]] += max(-110, min(110, 3000 * (self.arm_ref - self.q("arm")) + 80 * (self.arm_v - self.v("arm")))) + bias[self.j["arm"][1]]
            iw = max(-60, min(60, 90 * (self.wheel_at - self.q("wheel0")) - 3.0 * self.v("wheel0")))  # position hold, 4:1
            F[self.j["wheel0"][1]] += iw * KT * 4 * 0.9
            for n in (0, 1):
                F[self.j[f"jaw{n}"][1]] -= self.e["jaw"] * LB * 5.0 * IN + self.e["jrate"] * self.q(f"jaw{n}")
        mujoco.mj_step(self.m, d)
        self.friction()
        self.peak = np.maximum(self.peak, self.friction.load)
        self.n += 1
        if self.n % 40 == 0:
            self.amps.append(abs(i))
        if self.n % 8 == 0:
            self.logic(8 * DT)
        if self.n % self.every == 0:
            self.record()

    def profile(self):
        for ref, vel, goal, v, a in (("pz_ref", "pz_v", self.goal[0], *self.vmax[:2]), ("arm_ref", "arm_v", self.goal[1], *self.vmax[2:])):
            x, u = getattr(self, ref), getattr(self, vel)
            e = goal - x
            want = math.copysign(min(v, math.sqrt(2 * a * abs(e))), e) if abs(e) > 1e-7 else 0.0
            u += max(-a * DT, min(a * DT, want - u))
            if abs(e) < 2e-5 and abs(u) < a * DT * 2:
                x, u = goal, 0.0
            setattr(self, ref, x + u * DT)
            setattr(self, vel, u)

    def enter(self, stage):
        self.stage, self.t_stage = stage, self.d.time
        self.marks[stage] = self.d.time

    def logic(self, dt):
        """What the robot code does from its own sensors: two range sensors in the hood, one in the end effector, one at the coral's end."""
        o, t = self.o, self.d.time
        since = t - self.t_stage
        if "touch" not in self.marks and self.friction.load[7] > 0:
            self.marks["touch"] = t
        if self.stage == "approach":
            p, ax = self.in_intake()
            ends = [p + ax * h for h in (L_CORAL / 2, -L_CORAL / 2)]
            seat = all(q[0] < o["back"] + R_CORAL + 0.45 and q[2] > o["kz"] + 2.0 for q in ends)
            self.still = self.still + dt if seat else 0.0
            if self.still > 0.02:
                self.enter("owned")
                self.fold_goal = math.radians(o["fold"])
                self.pace = o["carry"]
        elif self.stage == "owned" and self.ee:
            lid = (o["pz_load"] + o["cap"]) * IN
            if self.goal[0] > lid + 1e-4 and self.q("intake") > self.fold_goal - math.radians(o["duck"]):
                self.goal[0] = lid  # the end effector comes down as a lid while the intake is still arriving
            elif abs(self.q("intake") - self.fold_goal) < math.radians(1.5) and abs(self.v("intake")) < 0.6 and abs(self.pz_ref - lid) < 0.3 * IN:
                self.enter("feed")
                self.pace, self.amax = -o["feed"], 60.0
        elif self.stage == "feed":
            h, _ = self.held()
            self.still = self.still + dt if h[2] < o["cap"] + 0.75 and abs(h[0]) < 0.8 else 0.0
            if self.still > o["perch"] or since > 0.45:
                self.goal[0] = o["pz_load"] * IN
                self.pace = -0.2
                self.enter("press")
        elif self.stage == "press" and abs(self.pz_ref - self.goal[0]) < 1e-4 and since > 0.02:
            self.enter("grip")
        elif self.stage == "grip" and since > 0.04:
            self.goal[0] = D["poses"]["L3"]["Pz"] * IN
            self.enter("lift")
        elif self.stage == "lift" and since > 0.12:
            if "centre" not in self.marks:
                self.marks["centre"] = t  # the wheels roll the coral lengthwise until the end sensor sees it
                self.wheel_at = self.q("wheel0") - self.held()[0][1] / self.e["rr"]
            self.fold_goal = 0.0
            self.goal[1] = math.radians(D["poses"]["L3"]["arm"])
            if since > 0.8:
                self.enter("done")

    def record(self):
        d, a = self.d, self.j["coral0"][0]
        r = dict(t=d.time, base=(self.q("bx"), self.q("by"), self.q("yaw")), intake=math.degrees(self.q("intake")), front=math.degrees(self.q("swing")), roll=dict(A=math.degrees(self.q("A")), K=math.degrees(self.q("K"))), coral=d.qpos[a : a + 7].copy(), stage=self.stage, pz=0.0, arm=0.0, jaw=0.0, wheel=0.0)
        if self.ee:
            r.update(pz=self.q("lift") / IN, arm=math.degrees(self.q("arm")), jaw=math.degrees((self.q("jaw0") + self.q("jaw1")) / 2), wheel=math.degrees(self.q("wheel0")))
        self.frames.append(r)

    def run(self, limit=3.2, view=None):
        while self.d.time < limit and self.stage != "done" and self.until not in self.marks:
            self.step()
            if view:
                view(self)
            if self.stage == "approach" and self.d.time > self.patience + 0.1:
                break
        return self.result()

    def result(self):
        r = dict(t=round(self.d.time, 3), owned="owned" in self.marks, fed="lift" in self.marks, held=False, stage=self.stage)
        if self.ee and self.stage == "done":
            h, tilt = self.held()
            r.update(offset=[round(float(v), 2) for v in h], tilt=round(tilt, 1), held=bool(abs(h[0]) < 0.4 and abs(h[2]) < 0.6 and abs(h[1]) < 0.6 and tilt < 6))
        r["marks"] = {k: round(v, 3) for k, v in self.marks.items()}
        r["peak_lb"] = [round(float(v) / LB, 1) for v in self.peak]
        w = self.friction.scrub[self.kind == 3]
        if len(w):  # worst wheel: inches rubbed along its axle, inches in all, joules, peak lb
            r["scrub"] = [round(float(v), 2) for v in (w[:, 0].max() / IN, w[:, 1].max() / IN, w[:, 2].max(), w[:, 3].max() / LB)]
        r["amps"] = round(float(np.percentile(self.amps, 95)), 1) if self.amps else 0
        return r


def sheet(s, path, span=(0.0, 1.0), eye=(90, -3, 0.9), look=None, n=12, w=480, h=360):
    """Contact sheet of one run, times from first touch."""
    from PIL import Image, ImageDraw

    r, cam, shots = mujoco.Renderer(s.m, h, w), mujoco.MjvCamera(), []
    look = look or (s.o["armx"] + 4, s.o["zd"] - 5)

    def view(s):
        if s.n % 16:
            return
        cam.lookat[:] = (s.q("bx") + look[0] * IN, s.q("by"), look[1] * IN)
        cam.azimuth, cam.elevation, cam.distance = eye
        r.update_scene(s.d, cam)
        shots.append((s.d.time, s.stage, r.render().copy()))

    res = s.run(view=view)
    t0 = s.marks.get("touch", 0.1)
    im = Image.new("RGB", (w * 4, h * ((n + 3) // 4)))
    for i, t in enumerate(np.linspace(t0 + span[0], t0 + span[1], n)):
        q = min(shots, key=lambda a: abs(a[0] - t))
        p = Image.fromarray(q[2])
        ImageDraw.Draw(p).text((6, 6), f"{q[0] - t0:.3f} {q[1]}", fill=(255, 255, 0))
        im.paste(p, (w * (i % 4), h * (i // 4)))
    im.save(path)
    return res


if __name__ == "__main__":
    a = [q for q in sys.argv[1:] if not q.startswith("--")]
    out = a.pop() if "--sheet" in sys.argv else None
    s = Cycle(speed=float(a[0]) if a else 8.0, offset=float(a[1]) if len(a) > 1 else 0.0, yaw=float(a[2]) if len(a) > 2 else 0.0)
    print(sheet(s, out) if out else s.run())
