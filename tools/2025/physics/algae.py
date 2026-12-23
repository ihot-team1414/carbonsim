"""Can the end effector pull an algae ball off the reef, keep hold of it and throw it out?

python algae.py [tries per friction]     new jaws, and the four fixed wheels they replaced
Frame: x robot forward, y along the coral axis (mouth +), z away from the arm pivot. At the reef pose the
mouth points about 45 deg down. The bumper is already on the reef, so the hand stops short of the ball and a
little off its middle, and the wheels have to pull it in. Both distances come from the pose in design.json.
"""

import json
import math
import sys
from multiprocessing import Pool

import mujoco
import numpy as np
from friction import Friction
from layout import EE
from model import FREE, IN, KT, LB, ROOT, STALL, D, Xml, f, soft

DT = 0.00025
RB, MB = 8.125, 1.5  # algae radius in, lb
POSE = D["poses"]["algae_low"]
PHI = math.radians(POSE["arm"] + D["arm"]["coral_axis_offset"])  # direction of the mouth in the y-z plane
UP = np.array((0, math.sin(PHI), math.cos(PHI)))  # straight up, in the hand's frame
IN_ = np.array((0, math.cos(PHI), -math.sin(PHI)))  # level, toward the reef
REST = D["arm"]["jaw"]["rest"]
JAW = dict(EE, stop=-1.2, open=1.25, gear=4.0, rest=REST, fixed=False)
def reach():
    """Ball on the reef as the docked hand sees it: along the mouth and away from the pivot, inches."""
    a, r = math.radians(POSE["arm"]), D["reef"]
    y = D["chassis"]["width_y"] / 2 + D["chassis"]["bumper"] + r["face_from_centre"] - r["algae_centre"]["low"][0] - D["arm"]["pivot_y"] - D["arm"]["length"] * math.cos(a)
    z = r["algae_centre"]["low"][1] - POSE["Pz"] - D["arm"]["length"] * math.sin(a)
    return y * math.cos(PHI) + z * math.sin(PHI), -y * math.sin(PHI) + z * math.cos(PHI)


ALONG, ACROSS = reach()
OLD = dict(xr=3.15, rr=1.125, rf=1.125, xf=3.15, cr=-2.0, cf=3.0, lo=-1.02, hi=1.06, stop=3.0, jaw=0.0, jrate=0.0, open=1.0, gear=2.0, rest=None, fixed=True)


def build(g, mu, kb):
    x = Xml()
    x('<mujoco model="algae"><compiler angle="radian" autolimits="true" boundmass="1e-7" boundinertia="1e-9"/>')
    x(f'<option timestep="{DT}" integrator="implicitfast" cone="elliptic" solver="Newton" iterations="30"/><visual><global offwidth="1280" offheight="720"/><map znear="0.02"/></visual><worldbody>')
    # the ball lies on two branches that slope 35 deg up and outward, and leans on two posts
    out = IN_ * -math.cos(math.radians(35)) + UP * math.sin(math.radians(35))
    under = IN_ * -math.sin(math.radians(35)) - UP * math.cos(math.radians(35))
    pipe = dict(mu=0.35, surf=soft(400, 0.4), rgba="0.55 0.3 0.6 1")
    for s in (1, -1):
        a = under * 6.19 + np.array((s * 6.47, 0, 0))
        x.geom(f"reef_b{s}", "capsule", (0.6575,), fromto=(*(a + out * 0.7), *(a - out * 16)), **pipe)
        b = IN_ * 5.93 + np.array((s * 6.47, 0, 0))
        x.geom(f"reef_p{s}", "capsule", (0.6575,), fromto=(*(b - UP * 8), *(b + UP * 12)), **pipe)
    m, r = MB * 0.45359, RB * IN
    x(f'<body name="coral0"><freejoint name="ball"/><inertial pos="0 0 0" mass="{m:.5g}" diaginertia="{f(*[0.6 * m * r * r] * 3)}"/><geom name="coral0" type="sphere" size="{f(r)}" friction="0.3 0 0" {soft(kb, 0.4)} contype="1" conaffinity="1" condim="1" rgba="0.1 0.75 0.6 0.6"/></body>')
    x('<body name="hand"><inertial pos="0 0 0" mass="8" diaginertia="0.1 0.1 0.1"/>')
    for n, a in (("hx", "1 0 0"), ("hy", "0 1 0"), ("hz", "0 0 1")):
        x(f'<joint name="{n}" type="slide" axis="{a}" armature="30"/>')
    ball, J, lo, hi = soft(1.0 / (1 / kb + 1 / 30), 0.4), g["cf"] - g["cr"], g["lo"], g["hi"]

    def wheel(j, sx, pos, r):
        x(f'<body name="wheel{j}" pos="{f(*[v * IN for v in pos])}"><joint name="wheel{j}" type="hinge" axis="0 0 {-sx}" armature="6e-5" damping="1e-5"/><inertial pos="0 0 0" mass="0.09" diaginertia="3e-5 3e-5 3e-5"/>')
        x.geom(f"wheel{j}_0", "cylinder", (r, (hi - lo) / 2), (0, 0, (hi + lo) / 2), mu=mu, surf=ball, rgba="0.95 0.45 0.1 1")
        x("</body>")

    for n, sx in enumerate((1, -1)):
        wheel(2 * n, sx, (sx * g["xr"], g["cr"], 0), g["rr"])
        if g["fixed"]:
            wheel(2 * n + 1, sx, (sx * g["xf"], g["cf"], 0), g["rf"])
            continue
        fx = sx * (g["xf"] - g["xr"])
        x(f'<body name="jaw{n}" pos="{f(sx * g["xr"] * IN, g["cr"] * IN, 0)}"><joint name="jaw{n}" type="hinge" axis="0 0 {-sx}" armature="2e-4" damping="0.005" range="0 {g["open"]}" solreflimit="0.004 0.7"/><inertial pos="0 0.08 0" mass="0.4" diaginertia="8e-4 8e-4 8e-4"/>')
        wheel(2 * n + 1, sx, (fx, J, 0), g["rf"])
        x("</body>")
    x.geom("housing", "box", (4.0, (g["stop"] + 4.0) / 2, 0.6), (0, (g["stop"] - 4.0) / 2, -3.4), mu=0.3, surf=ball, rgba="0.5 0.52 0.55 0.7")
    x.geom("pad", "box", (2.2, 0.25, 0.8), (0, g["stop"] - 0.25, -1.7), mu=0.4, surf=ball, rgba="0.1 0.1 0.1 1")
    if g["rest"]:
        x.geom("rest", "capsule", (0.375,), mu=0.35, surf=ball, fromto=(-2.8, *g["rest"], 2.8, *g["rest"]), rgba="0.95 0.95 0.95 1")
    x("</body></worldbody><equality>")
    for j in (1, 2, 3) if g["fixed"] else (2,):
        x(f'<joint joint1="wheel{j}" joint2="wheel0" polycoef="0 1 0 0 0" solref="0.002 1" solimp="0.95 0.99 0.001"/>')
    x("</equality></mujoco>")
    return "\n".join(x.out)


class Algae:
    def __init__(self, g=None, mu=0.9, kb=35.0, side=0.0, high=0.0, seed=0, amp=1.0, press=45.0, log=240):
        self.g = g or JAW
        self.m = mujoco.MjModel.from_xml_string(build(self.g, mu, kb))
        self.d = mujoco.MjData(self.m)
        m, d = self.m, self.d
        self.j = {m.joint(i).name: (m.jnt_qposadr[i], m.jnt_dofadr[i]) for i in range(m.njnt)}
        self.mid = (self.g["lo"] + self.g["hi"]) / 2
        aside = 0.0 if self.g["fixed"] else ACROSS - self.mid
        home = np.array((side, -RB - self.g["cf"] - 4.0, -self.mid - aside + high)) * IN
        for k, n in enumerate(("hx", "hy", "hz")):
            d.qpos[self.j[n][0]] = home[k]
        self.gravity(UP)
        mujoco.mj_forward(m, d)
        names = [m.geom(i).name for i in range(m.ngeom)]
        self.fr = Friction(m, d, np.array([3 if n.startswith("wheel") else 7 for n in names]), MB * 0.4536)
        self.rng, self.amp, self.press, self.ref = np.random.default_rng(seed), amp, press, home.copy()
        self.n, self.pushing, self.at, self.log, self.tilt = 0, True, 0.0, {}, 0.0
        self.frames, self.every = [], round(1 / log / DT)

    def gravity(self, up, acc=(0, 0, 0)):
        self.m.opt.gravity[:] = -9.81 * up - 9.81 * np.array(acc)

    def rel(self):
        a = self.j["ball"][0]
        return (self.d.qpos[a : a + 3] - np.array([self.d.qpos[self.j[n][0]] for n in ("hx", "hy", "hz")])) / IN

    def jaws(self):
        return [0.0, 0.0] if self.g["fixed"] else [math.degrees(self.d.qpos[self.j[f"jaw{n}"][0]]) for n in (0, 1)]

    def step(self, vel, surface, view=None):
        """vel: hand speed in/s. surface: wheel speed in/s, positive throws the ball out, None holds the ball."""
        d, g = self.d, self.g
        F = d.qfrc_applied
        F[:] = 0
        self.ref = self.ref + np.array(vel) * IN * DT
        for k, n in enumerate(("hx", "hy", "hz")):
            q, v = d.qpos[self.j[n][0]], d.qvel[self.j[n][1]]
            e = float(np.clip(self.ref[k] - q, -0.01, 0.01))
            self.ref[k] = q + e
            top = self.press * LB if k == 1 and self.pushing else 3e3
            F[self.j[n][1]] = np.clip(2.5e4 * e + 1400 * (vel[k] * IN - v), -top, top) + d.qfrc_bias[self.j[n][1]]
        q0, w0, amps = d.qpos[self.j["wheel0"][0]], d.qvel[self.j["wheel0"][1]], 70 if not g["fixed"] else 40
        if surface is None:
            i = 400 * (self.at - 0.25 - q0) - 6 * w0  # Talon position hold, wound a little inward
        else:
            self.at, i = q0, (surface / g["rr"] - w0) * 8.0
        i = np.clip(i, -amps, amps)
        F[self.j["wheel0"][1]] += np.clip(i, -STALL * (1 + w0 * g["gear"] / FREE), STALL * (1 - w0 * g["gear"] / FREE)) * KT * g["gear"] * 0.9
        if not g["fixed"]:
            k, lim = g["rr"] / g["rf"], amps * KT * g["gear"] * 0.9 * 0.45
            for n in (0, 1):  # belt over the hinge pulley: its pull turns the wheel and also shuts the jaw
                w1, jw = self.j[f"wheel{2 * n + 1}"], self.j[f"jaw{n}"]
                t = float(np.clip(6.0 * (k * q0 - d.qpos[w1[0]] - d.qpos[jw[0]]) + 0.05 * (k * w0 - d.qvel[w1[1]] - d.qvel[jw[1]]), -lim / k, lim / k))
                F[w1[1]] += t
                F[self.j["wheel0"][1]] -= k * t
                F[jw[1]] = k * t - (g["jaw"] * LB * 5 * IN + g["jrate"] * d.qpos[jw[0]])
        mujoco.mj_step(self.m, d)
        self.fr()
        self.n += 1
        if self.n % self.every == 0:
            a = self.j["ball"][0]
            self.frames.append(dict(t=round(d.time, 5), hand=[round(float(d.qpos[self.j[n][0]]) / IN, 4) for n in ("hx", "hy", "hz")], ball=[round(float(v) / IN, 4) for v in d.qpos[a : a + 3]], jaw=[round(q, 2) for q in self.jaws()], wheel=round(math.degrees(q0), 1), tilt=round(math.degrees(self.tilt), 2)))
        if view:
            view(self)

    def run(self, view=None):
        T, g = lambda s: int(s / DT), self.g
        seat = g["stop"] + RB
        limit = -(seat if g["fixed"] else ALONG) * IN  # bumper on the reef
        for _ in range(T(0.15)):
            self.step((0, 0, 0), -160, view)
        for k in range(T(1.6)):
            self.step((0, 30 if self.d.qpos[self.j["hy"][0]] < limit else 0, 0), -160, view)
            if self.rel()[1] < seat + 0.1 and k > T(0.35):
                break
        self.log["seat_s"], self.log["jaw"] = round(self.d.time, 2), [round(q) for q in self.jaws()]
        self.pushing = False
        for k in range(T(0.55)):  # back out, up along the branches
            v = min(40, k * DT * 200)
            back = IN_ * -math.cos(math.radians(35)) + UP * math.sin(math.radians(35))
            self.step(tuple(back * v), -12, view)
        off = abs(self.rel()[1] - seat) < 1.6 and np.linalg.norm(self.rel()[[0, 2]] - (0, self.mid)) < 3
        self.log["off"] = bool(off)
        for i in range(self.m.ngeom):  # clear of the reef
            if self.m.geom(i).name.startswith("reef"):
                self.m.geom_conaffinity[i] = 0
        start, carry, net = POSE["arm"], D["poses"]["carry_algae"]["arm"], D["poses"]["net"]["arm"]
        up = lambda: np.array((0, math.sin(PHI + self.tilt), math.cos(PHI + self.tilt)))
        for _ in range(12):  # 1.8 s of full-effort driving, a new direction every 0.15 s, while the arm swings up
            a = self.rng.normal(size=3)
            a *= self.amp / np.linalg.norm(a)
            for _ in range(T(0.15)):
                self.tilt = min(math.radians(carry - start), self.tilt + 3.0 * DT)
                self.gravity(up(), a)
                self.step((0, 0, 0), None, view)
        for _ in range(T(0.35)):
            self.tilt = min(math.radians(net - start), self.tilt + 4.0 * DT)
            self.gravity(up())
            self.step((0, 0, 0), None, view)
        self.log["kept"] = bool(off and np.linalg.norm(self.rel() - (0, seat, self.mid)) < 3.0)
        fast = 0.0
        for _ in range(T(0.35)):
            self.step((0, 0, 0), 330, view)
            fast = max(fast, float(self.d.qvel[self.j["ball"][1] + 1]) / IN / 12)
        self.log["speed_fps"] = round(fast, 1)  # as it leaves the wheels
        self.log["out"] = bool(self.log["kept"] and self.rel()[1] > RB + 6)
        return self.log


def one(a):
    kind, k = a
    return kind, k["mu"], Algae(OLD if kind == "old" else JAW, log=30, **k).run()


if __name__ == "__main__":
    n = int(sys.argv[1]) if len(sys.argv) > 1 else 20
    r, jobs = np.random.default_rng(9), []
    for kind in ("new", "old"):
        for mu in (0.6, 0.7, 0.8, 0.9, 1.0):
            jobs += [(kind, dict(mu=mu, kb=float(r.uniform(25, 50)), side=float(r.uniform(-1, 1)), high=float(r.uniform(-0.8, 0.8)), seed=i)) for i in range(n)]
    with Pool(8) as p:
        R = p.map(one, jobs, chunksize=2)
    out = {}
    for kind in ("new", "old"):
        for mu in (0.6, 0.7, 0.8, 0.9, 1.0):
            q = [r for k, m, r in R if k == kind and m == mu]
            out[f"{kind}|{mu}"] = dict(n=len(q), **{k: sum(r[k] for r in q) for k in ("off", "kept", "out")}, speed=float(np.median([r["speed_fps"] for r in q if r["out"]] or [0])))
            print(kind, "friction", mu, out[f"{kind}|{mu}"], flush=True)
    (ROOT / "output/2025/algae.json").write_text(json.dumps(out))
