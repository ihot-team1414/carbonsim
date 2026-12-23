"""Does the robot tip, and does swinging the arm rock it or bend the mast?

python tip.py [--publish]     writes output/2025/tip.json, and the drive limits to design.json

The whole robot stands on four wheels that are free to lift. The mast bends and twists on springs half as stiff as the
hand calculations in cad/loads.py, to allow for bolts and bearings. Driving is a push on every part at once, which is what the robot
feels when the carpet slows it down. Body weights and centres come from the CAD (output/2025/mass.json).
"""

import json
import math
import sys
from multiprocessing import Pool

import mujoco
import numpy as np
from model import IN, LB, ROOT, D, Xml, f

DT, G = 0.0005, 9.81
M = json.loads((ROOT / "output/2025/mass.json").read_text())["bodies"]
J, POSE, A = D["joints"], D["poses"], D["arm"]
HOME = J["elevator"]["home"]
ARM = ("arm", "ee_front", "ee_rear", "jaw_front", "jaw_rear")
UP = (*ARM, "carriage", "stage1")
AX, AY = 12.375, 11.375  # wheel centres
MAST = (-0.5, 5.0)  # x of the mast, z where it leaves the braced base
CORAL = 1.45
# lb/in at the carriage at full height, and in-lb/rad: half of what cad/loads.py gives
SWAY, PITCH, TWIST = 250.0, 190.0, 7000.0
# by elevator height: how fast the arm may swing and speed up, and how hard the robot may drive
LIMITS = D.get("limits") or dict(Pz=[21, 38, 50, 64, 79], arm_v=[450, 450, 380, 270, 200], arm_a=[2800, 2800, 2000, 1300, 900], drive_g=[0.8, 0.6, 0.5, 0.4, 0.33])
TIRE = 900.0  # lb/in, tread and carpet under one wheel


def centre(names):
    w = sum(M[n]["lb"] for n in names)
    return w, sum(M[n]["lb"] * np.array(M[n]["cg"]) for n in names) / w


def build(ballast=0.0):
    x = Xml()
    x(f'<mujoco model="tip"><compiler angle="radian" autolimits="true"/><option timestep="{DT}" integrator="implicitfast" cone="elliptic"/><worldbody>')
    x('<geom name="carpet" type="plane" size="50 50 1" friction="3 0 0" condim="3"/>')
    base = [n for n in M if n not in UP]
    w, c = centre(base)
    w, c = w + 3.5 + ballast, (w * c + 3.5 * np.array((0, 0, 4.0)) + ballast * np.array((0, 0, 1.6))) / (w + 3.5 + ballast)
    kg = w * 0.45359
    I = [kg * ((a * IN) ** 2 + (b * IN) ** 2) / 12 for a, b in ((28, 9), (30, 9), (30, 28))]
    x(f'<body name="base"><freejoint name="base"/><inertial pos="{f(*c * IN)}" mass="{kg:.5g}" diaginertia="{f(*I)}"/>')
    k = TIRE * LB / IN
    for i, (sx, sy) in enumerate(((1, 1), (1, -1), (-1, 1), (-1, -1))):
        x(f'<geom name="w{i}" type="sphere" size="{2 * IN:.5g}" pos="{f(sx * AX * IN, sy * AY * IN, 2 * IN)}" friction="3 0 0" condim="3" solref="{-k / 14:.6g} {-2 * 0.25 * math.sqrt(k / 14):.6g}" solimp="0.95 0.95 0.001"/>')
    top = (POSE["L4"]["Pz"] - MAST[1]) * IN
    m_top = 20 * 0.45359
    x(f'<body name="mast" pos="{f(MAST[0] * IN, 0, MAST[1] * IN)}"><inertial pos="0 0 {10 * IN:.4g}" mass="0.05" diaginertia="1e-3 1e-3 1e-3"/>')
    for n, ax, kt, r in (("sway", "1 0 0", SWAY * LB / IN * top**2, top), ("pitch", "0 1 0", PITCH * LB / IN * top**2, top), ("twist", "0 0 1", TWIST * LB * IN, 9 * IN)):
        x(f'<joint name="{n}" type="hinge" axis="{ax}" stiffness="{kt:.5g}" damping="{2 * 0.04 * math.sqrt(kt * m_top * r * r):.5g}"/>')

    def slider(name, parent, names, gear):
        w, c = centre(names)
        at = c - np.array((MAST[0], 0, MAST[1]))
        kg = w * 0.45359
        x(f'<body name="{name}"><joint name="{name}" type="slide" axis="0 0 1" armature="{gear}"/><inertial pos="{f(*at * IN)}" mass="{kg:.5g}" diaginertia="{f(*[kg * 0.012] * 3)}"/>')

    slider("stage1", "mast", ("stage1",), 0.5)
    x("</body>")
    slider("car", "mast", ("carriage",), 6)
    x(f'<body name="arm" pos="{f((A["plane_x"] - MAST[0]) * IN, A["pivot_y"] * IN, (HOME - MAST[1]) * IN)}"><joint name="arm" type="hinge" axis="1 0 0"/>')
    # drawn hanging at the home angle. Turn every centre back to arm = 0
    t = -math.radians(J["arm"]["home"])
    pts = []
    for n in ARM:
        q = np.array(M[n]["cg"]) - (A["plane_x"], A["pivot_y"], HOME)
        pts.append((M[n]["lb"], np.array((q[0], q[1] * math.cos(t) - q[2] * math.sin(t), q[1] * math.sin(t) + q[2] * math.cos(t)))))
    pts.append((CORAL, np.array((0, A["length"], 0))))
    w = sum(p[0] for p in pts)
    c = sum(p[0] * p[1] for p in pts) / w
    own = (0.055, 0.03, 0.055)  # kg m2, the pieces about their own centres
    I = [own[0] + sum(p[0] * 0.45359 * IN**2 * ((p[1] - c) ** 2)[[1, 2]].sum() for p in pts), own[1] + sum(p[0] * 0.45359 * IN**2 * ((p[1] - c) ** 2)[[0, 2]].sum() for p in pts), own[2] + sum(p[0] * 0.45359 * IN**2 * ((p[1] - c) ** 2)[[0, 1]].sum() for p in pts)]
    x(f'<inertial pos="{f(*c * IN)}" mass="{w * 0.45359:.5g}" diaginertia="{f(*I)}"/></body></body></body></body></worldbody></mujoco>')
    build.arm = dict(lb=w, cg_in=float(np.hypot(c[1], c[2])), inertia=I[0] + w * 0.45359 * IN**2 * float(c[1] ** 2 + c[2] ** 2))
    return "\n".join(x.out)


class Tip:
    def __init__(self, Pz, arm, ballast=0.0, free=False):
        self.free = free  # ignore the height limits
        self.m = mujoco.MjModel.from_xml_string(build(ballast))
        self.d = mujoco.MjData(self.m)
        self.j = {self.m.joint(i).name: (self.m.jnt_qposadr[i], self.m.jnt_dofadr[i]) for i in range(self.m.njnt)}
        self.ref, self.vel, self.goal = [Pz * IN, math.radians(arm)], [0.0, 0.0], [Pz * IN, math.radians(arm)]
        self.lim = [[J["elevator"]["v"] * IN, J["elevator"]["a"] * IN], [math.radians(J["arm"]["v"]), math.radians(J["arm"]["a"])]]
        self.put()
        self.push = np.zeros(2)
        for _ in range(int(0.8 / DT)):
            self.step()
        self.zero = self.hand()
        self.d.time = 0.0

    def put(self):
        z = self.ref[0] - HOME * IN
        for n, v in (("stage1", z / 2), ("car", z), ("arm", self.ref[1])):
            self.d.qpos[self.j[n][0]] = v
        mujoco.mj_forward(self.m, self.d)

    def step(self):
        m, d = self.m, self.d
        if not self.free:
            z = self.ref[0] / IN, max(self.ref[0], self.goal[0]) / IN  # speed for the height now, braking for the highest point of the move
            self.lim[1] = [math.radians(np.interp(h, LIMITS["Pz"], LIMITS[k])) for h, k in zip(z, ("arm_v", "arm_a"))]
        for i in (0, 1):
            v, a = self.lim[i]
            e = self.goal[i] - self.ref[i]
            want = math.copysign(min(v, math.sqrt(2 * a * abs(e))), e) if abs(e) > 1e-7 else 0.0
            self.vel[i] += max(-a * DT, min(a * DT, want - self.vel[i]))
            self.ref[i] += self.vel[i] * DT
        z, vz = self.ref[0] - HOME * IN, self.vel[0]
        m.opt.gravity[:] = (*self.push, -G)
        F = d.qfrc_applied
        for n, q, v, k, c in (("stage1", z / 2, vz / 2, 9e4, 900), ("car", z, vz, 9e4, 1400), ("arm", self.ref[1], self.vel[1], 2500, 60)):
            a, b = self.j[n]
            F[b] = k * (q - d.qpos[a]) + c * (v - d.qvel[b]) + d.qfrc_bias[b]
        mujoco.mj_step(m, d)

    def hand(self):
        """Where the coral slot is against where the joints say it should be, inches, in the world."""
        b = self.m.body("arm").id
        p = self.d.xpos[b] + self.d.xmat[b].reshape(3, 3) @ np.array((0, A["length"] * IN, 0))
        q = self.d.qpos[self.j["base"][0]:][:3]
        a = self.d.qpos[self.j["arm"][0]]
        z = self.d.qpos[self.j["car"][0]] + HOME * IN
        return (p - (q[0] + A["plane_x"] * IN, q[1] + A["pivot_y"] * IN + A["length"] * IN * math.cos(a), q[2] + z + A["length"] * IN * math.sin(a))) / IN

    def wheels(self):
        """Load on each wheel, lb."""
        out, w = np.zeros(4), np.zeros(6)
        for i in range(self.d.ncon):
            mujoco.mj_contactForce(self.m, self.d, i, w)
            out[max(self.d.contact[i].geom)-1] += w[0] / LB
        return out

    def lean(self):
        R = np.zeros(9)
        mujoco.mju_quat2Mat(R, self.d.qpos[self.j["base"][0] + 3 :][:4])
        return math.degrees(math.acos(max(-1.0, min(1.0, R[8]))))


def run(Pz, arm, goal=None, g=0.0, way=(0, 1), v=4.5, T=2.0, ballast=0.0, hold=None, free=False, ramp=0.12):
    """Push the robot `way` at g for as long as a stop from v m/s lasts, while the joints go to `goal`. The push builds up and fades over `ramp` seconds."""
    s = Tip(Pz, arm, ballast, free)
    if goal:
        s.goal = [goal[0] * IN, math.radians(goal[1])]
    way = np.array(way, float) / np.hypot(*way)
    stop = hold or (v / (g * G) if g else 0.0)
    least, lean, sway, late, there, log = 999.0, 0.0, 0.0, 0.0, 0.0, []
    while s.d.time < T:
        k = min(1.0, s.d.time / ramp, max(0.0, (stop + ramp - s.d.time) / ramp)) if stop else 0.0
        s.push = way * g * G * k
        s.step()
        if round(s.d.time / DT) % 8 == 0:
            q = s.wheels()
            # the lightest side or corner pair, so one wheel skipping over the carpet does not count as tipping
            side = min(q[0] + q[1], q[2] + q[3], q[0] + q[2], q[1] + q[3])
            e = float(np.linalg.norm((s.hand() - s.zero)))
            least, lean, sway = min(least, side), max(lean, s.lean()), max(sway, e)
            if e > 0.5:
                late = s.d.time
            if max(abs(a - b) for a, b in zip(s.ref, s.goal)) > 1e-3:
                there = s.d.time
            log.append((s.d.time, side, s.lean(), e, *q))
            if s.lean() > 40:
                break
    return dict(side_lb=round(least, 1), lean=round(lean, 2), sway=round(sway, 2), settled=round(late, 2), fell=lean > 30, arrives=round(there, 2), log=log)


def limit(a):
    """Hardest stop at one height, and a full swing at the same time, that keeps some weight on every side and that does not fall."""
    Pz, arm, way, swing, ballast = a
    ok = []
    for test in (lambda r: r["side_lb"] > 7.0, lambda r: not r["fell"]):
        lo, hi = 0.0, 1.6
        while hi - lo > 0.01:
            g = (lo + hi) / 2
            r = run(Pz, swing if swing is not None else arm, (Pz, arm), g=max(g, 0.01), way=way, ballast=ballast, T=1.6)
            lo, hi = (g, hi) if test(r) else (lo, g)
        ok.append(round(lo, 2))
    return ok


WAYS = {"left": (0, 1), "right": (0, -1), "ahead": (1, 0), "back": (-1, 0), "corner": (0.7, 0.72)}

if __name__ == "__main__":
    xml = build()
    a, alpha, om = build.arm, math.radians(J["arm"]["a"]), math.radians(J["arm"]["v"])
    total = sum(v["lb"] for v in M.values()) + 3.5 + CORAL
    kg = a["lb"] * 0.45359
    print(f"arm with a coral: {a['lb']:.1f} lb, centre {a['cg_in']:.1f} in from the pivot, {a['inertia']:.3f} kg m2")
    print(f"  starting torque {a['inertia'] * alpha / LB / IN:.0f} in-lb, sideways push {kg * a['cg_in'] * IN * alpha / LB:.0f} lb starting and {kg * a['cg_in'] * IN * om**2 / LB:.0f} lb at full speed")
    print(f"  the robot needs {total * AY:.0f} in-lb to lift a side, all in {total:.0f} lb")
    res = {}
    l4, l3, ready, hang = POSE["L4"], POSE["L3"], POSE["carry_coral"], POSE["load"]["arm"]
    cases = {
        "L4 height, hanging to scoring": (l4["Pz"], hang, (l4["Pz"], l4["arm"])),
        "L4 height, scoring back to hanging": (l4["Pz"], l4["arm"], (l4["Pz"], hang)),
        "L4 height, over the top to the net": (POSE["net"]["Pz"], l4["arm"], (POSE["net"]["Pz"], POSE["net"]["arm"])),
        "L3 height, hanging to scoring": (l3["Pz"], hang, (l3["Pz"], l3["arm"])),
        "ready to L4, lift and arm together": (ready["Pz"], ready["arm"], (l4["Pz"], l4["arm"])),
        "ready to L3, lift only": (ready["Pz"], ready["arm"], (l3["Pz"], l3["arm"])),
        "after the handover, out to ready": (POSE["hover"]["Pz"], hang, (ready["Pz"], ready["arm"])),
        "L4 back to hover, together": (l4["Pz"], l4["arm"], (POSE["hover"]["Pz"], hang)),
    }
    for free in (True, False):
        print(f"\nparked, {'full speed at any height' if free else 'arm limited by height'}")
        for n, q in cases.items():
            r = run(*q, free=free)
            res[f"{'full' if free else 'limited'}|{n}"] = {k: v for k, v in r.items() if k != "log"}
            print(f"  {n:38s} least on a side {r['side_lb']:5.1f} of {total / 2:.0f} lb  lean {r['lean']:.2f} deg  coral sways {r['sway']:.2f} in, within 0.5 in after {r['settled']:.2f} s, there at {r['arrives']:.2f} s")
    if "--quick" in sys.argv:
        sys.exit()
    print("\nhardest stop from 15 ft/s, g: all sides stay loaded / does not fall", list(WAYS))
    heights = (ready["Pz"], POSE["hover"]["Pz"], l3["Pz"], 50, 60, 70, l4["Pz"])
    pts = [(h, l4["arm"] if h > 60 else l3["arm"], w, s, 0.0) for s in (None, hang) for h in heights for w in WAYS.values()]
    with Pool(6) as p:
        out = iter(p.map(limit, pts, chunksize=1))
    for s in (None, hang):
        tag = "arm out and still" if s is None else "arm swinging out during the stop"
        print(tag)
        for h in heights:
            res[f"{tag}|{h}"] = row = [next(out) for _ in WAYS]
            print(f"  {h:5.1f}  ", "  ".join(f"{q[0]:.2f}/{q[1]:.2f}" for q in row), f"   allowed {np.interp(h, LIMITS['Pz'], LIMITS['drive_g']):.2f}")
    (ROOT / "output/2025/tip.json").write_text(json.dumps(res, indent=1))
    if "--publish" in sys.argv:
        q = json.loads((ROOT / "tools/2025/design.json").read_text())
        q["limits"] = {**LIMITS, "note": "by elevator height Pz: arm deg/s and deg/s2, drive g. From physics/tip.py: every side of the robot keeps weight on it"}
        (ROOT / "tools/2025/design.json").write_text(json.dumps(q, indent=2) + "\n")
