"""Does the climber grab the cage? One rigid head with a slot for each near pipe backs into a hanging deep cage.

python latch.py [tries per cell]     capture rate against offset and yaw
The cage is free: a 21 lb body on a chain. The robot only drives; contact does the rest. A try counts when
the robot can then drive away and drag the cage past the point where it hangs by itself.
Head frame: cross tube at the origin, mouth toward -x, y outward from the middle, inches.
"""

import json
import math
import sys
from multiprocessing import Pool

import mujoco
import numpy as np
from model import IN, LB, ROOT, D, f

C = D["joints"]["climber"]
PSI = math.radians(C["home_from_vertical"] + C["out"])
PIN = (C["pivot"][0] - C["arm"] * math.sin(PSI), C["pivot"][1] - C["arm"] * math.cos(PSI))
R = 0.6575  # 1 in schedule 40 pipe
HEAD = {"seat": -1.16, **C["latch"]}
DT = 0.0001


def boxseg(name, a, b, t, half, side, rgba="0.6 0.62 0.66 1", cls="con"):
    """Upright plate whose working face runs a to b (x, y); thickness goes to the `side`."""
    a, b = np.array(a, float), np.array(b, float)
    d = b - a
    L = np.linalg.norm(d)
    d /= L
    n = np.array((-d[1], d[0])) * side
    c = (a + b) / 2 + n * t / 2
    return f'<geom name="{name}" class="{cls}" type="box" size="{f(L / 2 * IN, t / 2 * IN, half * IN)}" pos="{f(c[0] * IN, c[1] * IN, 0)}" euler="0 0 {math.atan2(d[1], d[0]):.6g}" rgba="{rgba}"/>'


def build(H, mu, cage=(0, 0, 0), swivel=0.12):
    x = [f'<mujoco><compiler angle="radian" autolimits="true"/><option timestep="{DT}" integrator="implicitfast" cone="elliptic" iterations="40"/>']
    x.append(f'<default><default class="con"><geom friction="{mu} 0.001 0" solref="0.002 0.9" solimp="0.9 0.98 0.0005" condim="3" contype="2" conaffinity="1" mass="0"/></default></default>')
    x.append('<visual><global offwidth="1280" offheight="720"/><headlight ambient="0.45 0.45 0.45" diffuse="0.6 0.6 0.6"/><map znear="0.01"/></visual><worldbody>')
    cx, cy, cyaw = cage
    # chain from the barge eye at 61.6 in to the cage eye at 28.6 in
    x.append(f'<body name="chain" pos="{f(cx * IN, cy * IN, 61.6 * IN)}"><joint name="chain" type="ball" damping="0.02"/><inertial pos="0 0 {-16.5 * IN}" mass="0.7" diaginertia="0.05 0.05 0.0002"/><geom type="capsule" fromto="0 0 0 0 0 {-33 * IN}" size="0.006" contype="0" conaffinity="0" mass="0" rgba="0.5 0.5 0.5 1"/>')
    m = 21 * 0.4536
    x.append(f'<body name="cage" pos="0 0 {-33 * IN}" euler="0 0 {cyaw}"><joint name="cage" type="ball" damping="0.02"/><inertial pos="0 0 {-13.5 * IN}" mass="{m}" diaginertia="{f(m * 0.036, m * 0.036, m * 0.0117)}"/>')
    for i, (px, py) in enumerate(((3, 3), (3, -3), (-3, 3), (-3, -3))):
        x.append(f'<geom name="pipe{i}" type="cylinder" size="{f(R * IN, 12 * IN)}" pos="{f(px * IN, py * IN, -13.5 * IN)}" contype="1" conaffinity="2" mass="0" rgba="0.75 0.1 0.1 0.35"/>')
    for z in (-1.1, -25.6):
        x.append(f'<geom type="box" size="{f(3.69 * IN, 3.69 * IN, 0.19 * IN)}" pos="0 0 {z * IN}" contype="1" conaffinity="2" mass="0" rgba="0.75 0.1 0.1 0.35"/>')
    x.append("</body></body>")
    x.append('<body name="robot"><inertial pos="0 0 0.3" mass="60" diaginertia="5 5 5"/><joint name="bx" type="slide" axis="1 0 0" armature="1e4"/><joint name="by" type="slide" axis="0 1 0" armature="1e4"/><joint name="yaw" type="hinge" axis="0 0 1" armature="1e4"/>')
    x.append(f'<body name="head" pos="{f(PIN[0] * IN, 0, PIN[1] * IN)}"><joint name="head" type="hinge" axis="0 1 0" stiffness="0.8" damping="0.05" frictionloss="{swivel}"/><inertial pos="{f(-2.0 * IN, 0, 0)}" mass="0.7" diaginertia="8e-4 8e-4 8e-4"/>')
    h = H["half"]
    (s0, s1), lip = H["slot"], H["lip"]
    ex, ey, el, et = H["ear_x"], H["ear_y"], H["ear_len"], H["ear_t"]
    for k, s in (("l", 1), ("r", -1)):
        for z in (1, -1):  # slot edges of the two 1/4 in plates
            for n, a, b, d in (("in", (lip, s0), (-0.4, s0), -1), ("out", (lip, s1), (-0.4, s1), 1), ("nin", H["nose_in"], (lip, s0), -1), ("nout", H["nose_out"], (lip, s1), 1)):
                g = boxseg(f"{n}_{k}{z}", (a[0], s * a[1]), (b[0], s * b[1]), 0.3, 0.125, s * d)
                p = g.split('pos="')[1].split('"')[0].split()
                x.append(g.replace(" ".join(p), f"{p[0]} {p[1]} {f(z * (h + 0.125) * IN)}"))
        x.append(boxseg(f"stop_{k}", (lip, s * s0), (ex - et / 2 - 0.02, s * s0), 0.7, h, -s))  # solid block behind the ear
        tq = H["spring_in_lb"] * LB * IN
        # closed: points outward across the slot, behind the pipe. Folds toward the robot (+x) as the pipe comes in
        x.append(f'<body name="ear_{k}" pos="{f(ex * IN, s * ey * IN, 0)}"><joint name="ear_{k}" type="hinge" axis="0 0 {-s}" range="0 1.65" stiffness="{tq * 0.3:.6g}" springref="{-1 / 0.3:.6g}" damping="1e-4" armature="4e-6" solreflimit="0.002 0.6"/>')
        x.append(f'<inertial pos="0 {f(s * el / 2 * IN)} 0" mass="0.07" diaginertia="1.2e-5 1.2e-5 1.2e-5"/>')
        x.append(f'<geom name="ear_{k}" class="con" type="box" size="{f(et / 2 * IN, (el - et / 2) / 2 * IN, 0.7 * IN)}" pos="0 {f(s * (el - et / 2) / 2 * IN)} 0" rgba="0.95 0.6 0.1 1"/>')
        x.append(f'<geom name="eart_{k}" class="con" type="cylinder" size="{f(et / 2 * IN, 0.7 * IN)}" pos="0 {f(s * (el - et / 2) * IN)} 0" rgba="0.95 0.6 0.1 1"/></body>')
    x.append(f'<geom name="pad" class="con" type="cylinder" size="{f(0.5 * IN, 5.3 * IN)}" zaxis="0 1 0" pos="0 0 0" rgba="0.6 0.62 0.65 1"/>')
    x.append(f'<geom name="plate_t" type="box" size="{f(2.0 * IN, 2.0 * IN, 0.12 * IN)}" pos="{f(-2.0 * IN, 0, (h + 0.12) * IN)}" contype="0" conaffinity="0" mass="0" rgba="0.6 0.62 0.66 0.5"/>')
    x.append("</body>")
    for s in (1, -1):
        x.append(f'<geom name="arm_{s}" class="con" type="box" size="{f(3.9 * IN, 0.125 * IN, 0.65 * IN)}" pos="{f((PIN[0] + 3.7) * IN, s * (C["y"] - 0.125) * IN, PIN[1] * IN)}" rgba="0.5 0.52 0.55 0.5"/>')
    x.append("</body></worldbody></mujoco>")
    return "\n".join(x)


class Grab:
    """Back into the cage at `v` ft/s and keep going for `push` inches, stop, then pull away and see if it follows."""

    def __init__(self, offset=0.0, yaw=0.0, v=1.5, mu=0.25, cage_yaw=0.0, swing=0.0, H=HEAD, log=240, push=20.0):
        self.H, self.v = H, v * 12 * IN
        self.near = PIN[0] - 7.4  # near pipes start 5 in behind the pins
        self.m = mujoco.MjModel.from_xml_string(build(H, mu, (self.near - 3, offset, math.radians(cage_yaw))))
        self.d = mujoco.MjData(self.m)
        self.j = {self.m.joint(i).name: (self.m.jnt_qposadr[i], self.m.jnt_dofadr[i]) for i in range(self.m.njnt)}
        # yaw about the middle of the two heads
        th = math.radians(yaw)
        px = PIN[0] * IN
        self.d.qpos[self.j["bx"][0]], self.d.qpos[self.j["by"][0]] = px - px * math.cos(th), -px * math.sin(th)
        self.d.qpos[self.j["yaw"][0]] = th
        self.d.qvel[self.j["chain"][1]] = swing
        self.th, self.n, self.frames, self.every = th, 0, [], round(1 / log / DT)
        self.push = push
        self.stop_at = None
        self.force = 0.0

    def rel(self):
        """Near pipes in the head's frame: x behind the pin, y from the centre line, at the pin's height."""
        h = self.d.body("head"); out = []
        for i in range(2):
            p, ax = self.d.geom(f"pipe{i}").xpos, self.d.geom(f"pipe{i}").xmat.reshape(3, 3)[:, 2]
            q = p + ax * (h.xpos[2] - p[2]) / ax[2]
            out.append((h.xmat.reshape(3, 3).T @ (q - h.xpos)) / IN * np.array((1, 1 if i == 0 else -1, 1)))
        return np.array(out)

    def gates(self):
        return [math.degrees(self.d.qpos[self.j[g][0]]) for g in ("ear_l", "ear_r")]

    def step(self, v):
        c, s = math.cos(self.th), math.sin(self.th)
        for n, w in (("bx", -v * c), ("by", -v * s), ("yaw", 0.0)):
            self.d.qfrc_applied[self.j[n][1]] = 1e4 * (w - self.d.qvel[self.j[n][1]]) / DT * 0.5
        mujoco.mj_step(self.m, self.d)
        self.n += 1
        if self.n % self.every == 0:
            g = self.d.qpos
            self.frames.append(dict(t=self.d.time, base=[float(g[self.j[n][0]]) for n in ("bx", "by", "yaw")], head=math.degrees(g[self.j["head"][0]]), gate=self.gates(),
                                    cage=[float(q) for q in (*self.d.body("cage").xpos, *self.d.body("cage").xquat)], chain=[float(q) for q in self.d.body("chain").xquat]))

    def held(self):
        r = self.rel()
        return bool(np.all((r[:, 0] > self.H["ear_x"] + 0.3) & (r[:, 0] < -0.5) & (np.abs(r[:, 1] - 3) < 0.6)) and max(self.gates()) < 14)

    def run(self, view=None):
        far, v = self.push * IN, self.v
        gone = 0.0
        while gone < far:  # approach, ending with a 0.15 s stop
            left = far - gone
            w = min(v, math.sqrt(2 * 6.0 * left) + 0.02)
            self.step(w)
            gone += w * DT
            view and view(self)
        for _ in range(int(0.6 / DT)):
            self.step(0.0)
            view and view(self)
        caught = self.held()
        for _ in range(int(1.2 / DT)):  # pull away 26 in, past where the cage hangs: the ears have to drag it along
            self.step(-0.55)
            view and view(self)
        return dict(caught=caught, kept=self.held(), rel=self.rel().round(2).tolist(), gates=[round(g) for g in self.gates()])


def one(a):
    return a, Grab(**a).run()


if __name__ == "__main__":
    rng = np.random.default_rng(5)
    OFF, YAW, n = (0, 0.5, 1.0, 1.5, 2.0), (0, 2, 4, 6, 8), int(sys.argv[1]) if len(sys.argv) > 1 else 50
    jobs = [dict(offset=o * float(rng.choice((-1, 1))), yaw=y * float(rng.choice((-1, 1))), v=float(rng.uniform(0.8, 3.0)), mu=float(rng.uniform(0.15, 0.4)), cage_yaw=float(rng.uniform(-6, 6)), swing=float(rng.uniform(-0.15, 0.15)), log=30) for o in OFF for y in YAW for _ in range(n)]
    with Pool(9) as p:
        res = p.map(one, jobs, chunksize=4)
    tab = [[sum(r["kept"] for a, r in res if abs(a["offset"]) == o and abs(a["yaw"]) == y) for y in YAW] for o in OFF]
    print(f"caught and kept, of {n}. yaw deg " + "".join(f"{y:5d}" for y in YAW))
    for o, row in zip(OFF, tab):
        print(f"{o:4.1f} in off centre           " + "".join(f"{v:5d}" for v in row))
    (ROOT / "output/2025/latch.json").write_text(json.dumps(dict(offset=OFF, yaw=YAW, n=n, held=tab)))
