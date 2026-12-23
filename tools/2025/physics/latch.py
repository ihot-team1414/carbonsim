"""Does the climber grab the cage? Two swivel heads with sprung gates back into a hanging deep cage.

python latch.py            capture rate against offset, yaw and speed
The cage is free: a 21 lb body on a chain. The robot only drives; contact does the rest.
Head frame: pin at the origin, mouth toward -x, y outward from the robot's centre, inches.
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
HEAD = {  # python latch.py publishes these to design.json, where the CAD reads them
    "seat": -1.15, "slot": [2.20, 3.78], "inner": 1.75, "outer": 4.32, "lip": -2.42, "nose_in": [-4.0, 1.2], "nose_out": [-4.0, 4.32],
    "gate_x": -2.20, "gate_y": [2.00, 4.00], "gate_len": 0.62, "gate_t": 0.20, "half": 0.75, "spring_in_lb": 0.15,
}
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
        x.append(f'<geom name="pipe{i}" type="cylinder" size="{f(R * IN, 12 * IN)}" pos="{f(px * IN, py * IN, -13.5 * IN)}" contype="1" conaffinity="2" mass="0" rgba="0.75 0.1 0.1 1"/>')
    for z in (-1.1, -25.6):
        x.append(f'<geom type="box" size="{f(3.69 * IN, 3.69 * IN, 0.19 * IN)}" pos="0 0 {z * IN}" contype="1" conaffinity="2" mass="0" rgba="0.75 0.1 0.1 1"/>')
    x.append("</body></body>")
    x.append('<body name="robot"><inertial pos="0 0 0.3" mass="60" diaginertia="5 5 5"/><joint name="bx" type="slide" axis="1 0 0" armature="1e4"/><joint name="by" type="slide" axis="0 1 0" armature="1e4"/><joint name="yaw" type="hinge" axis="0 0 1" armature="1e4"/>')
    s0, s1 = H["slot"]
    for k, s in (("l", 1), ("r", -1)):
        x.append(f'<body name="head_{k}" pos="{f(PIN[0] * IN, 0, PIN[1] * IN)}"><joint name="head_{k}" type="hinge" axis="0 1 0" stiffness="0.4" damping="0.02" frictionloss="{swivel}"/><inertial pos="{f(-1.0 * IN, s * 3 * IN, 0)}" mass="0.18" diaginertia="2e-4 2e-4 2e-4"/>')
        Y = lambda p: (p[0], s * p[1])
        h = H["half"]
        x.append(boxseg(f"in_{k}", Y((H["lip"], s0)), Y((-0.45, s0)), s0 - H["inner"], h, -s))
        x.append(boxseg(f"out_{k}", Y((H["lip"], s1)), Y((-0.45, s1)), H["outer"] - s1, h, s))
        x.append(boxseg(f"nin_{k}", Y(H["nose_in"]), Y((H["lip"], s0)), 0.12, h, -s))
        x.append(boxseg(f"nout_{k}", Y(H["nose_out"]), Y((H["lip"], s1)), 0.10, h, s))
        x.append(f'<geom name="pad_{k}" class="con" type="box" size="{f(0.12 * IN, 0.7 * IN, h * IN)}" pos="{f((H["seat"] + R + 0.12) * IN, s * 3 * IN, 0)}" solref="0.006 0.8" rgba="0.1 0.1 0.1 1"/>')
        x.append(f'<geom name="arm_{k}" class="con" type="box" size="{f(3.9 * IN, 0.125 * IN, 0.65 * IN)}" pos="{f(3.7 * IN, s * 4.205 * IN, 0)}" rgba="0.5 0.52 0.55 0.5"/>')
        for g, gy, d in (("i", H["gate_y"][0], 1), ("o", H["gate_y"][1], -1)):
            # closed: points across the slot. Opens toward +x.
            sg = -s * d
            Lg, t = H["gate_len"], H["gate_t"]
            tq = H["spring_in_lb"] * LB * IN
            x.append(f'<body name="g{g}_{k}" pos="{f(H["gate_x"] * IN, s * gy * IN, 0)}"><joint name="g{g}_{k}" type="hinge" axis="0 0 {sg}" range="0 1.62" stiffness="{tq * 0.35:.6g}" springref="{-1 / 0.35:.6g}" damping="1.5e-5" armature="6e-7" solreflimit="0.002 0.5"/>')
            x.append(f'<inertial pos="0 {f(s * d * Lg / 2 * IN)} 0" mass="0.02" diaginertia="1.2e-6 1.2e-6 1.2e-6"/>')
            x.append(f'<geom name="g{g}_{k}" class="con" type="box" size="{f(t / 2 * IN, (Lg - t / 2) / 2 * IN, 0.45 * IN)}" pos="0 {f(s * d * (Lg - t / 2) / 2 * IN)} 0" rgba="0.95 0.6 0.1 1"/>')
            x.append(f'<geom name="t{g}_{k}" class="con" type="cylinder" size="{f(t / 2 * IN, 0.45 * IN)}" pos="0 {f(s * d * (Lg - t / 2) * IN)} 0" rgba="0.95 0.6 0.1 1"/></body>')
        x.append("</body>")
    x.append("</body></worldbody></mujoco>")
    return "\n".join(x)


class Grab:
    """Back into the cage at `v` ft/s and keep going for `push` inches, stop, then pull away and see if it follows."""

    def __init__(self, offset=0.0, yaw=0.0, v=1.5, mu=0.25, cage_yaw=0.0, swing=0.0, H=HEAD, log=240, push=18.0):
        self.H, self.v = H, v * 12 * IN
        self.near = PIN[0] - 5.2  # near pipes start 5 in behind the pins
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
        """Pipes in their head's frame: x behind the pin, y from the robot's centre line."""
        out = []
        b = self.d.body("robot")
        Rm = b.xmat.reshape(3, 3)
        for i, k in enumerate("lr"):
            p, ax = self.d.geom(f"pipe{i}").xpos, self.d.geom(f"pipe{i}").xmat.reshape(3, 3)[:, 2]
            h = self.d.body(f"head_{k}")
            q = p + ax * (h.xpos[2] - p[2]) / ax[2]  # where the pipe passes the pin's height
            out.append((h.xmat.reshape(3, 3).T @ (q - h.xpos)) / IN * np.array((1, 1 if k == "l" else -1, 1)))
        return np.array(out)

    def gates(self):
        return [math.degrees(self.d.qpos[self.j[g][0]]) for g in ("gi_l", "go_l", "gi_r", "go_r")]

    def step(self, v):
        c, s = math.cos(self.th), math.sin(self.th)
        for n, w in (("bx", -v * c), ("by", -v * s), ("yaw", 0.0)):
            self.d.qfrc_applied[self.j[n][1]] = 1e4 * (w - self.d.qvel[self.j[n][1]]) / DT * 0.5
        mujoco.mj_step(self.m, self.d)
        self.n += 1
        if self.n % self.every == 0:
            g = self.d.qpos
            self.frames.append(dict(t=self.d.time, base=[float(g[self.j[n][0]]) for n in ("bx", "by", "yaw")], head=[math.degrees(g[self.j[f"head_{k}"][0]]) for k in "lr"], gate=self.gates(),
                                    cage=[float(q) for q in (*self.d.body("cage").xpos, *self.d.body("cage").xquat)], chain=[float(q) for q in self.d.body("chain").xquat]))

    def held(self):
        r = self.rel()
        return bool(np.all((r[:, 0] > self.H["gate_x"] + 0.35) & (r[:, 0] < -0.8) & (np.abs(r[:, 1] - 3) < 0.35)) and max(self.gates()) < 12)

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
        for _ in range(int(0.7 / DT)):  # pull away 5 in: the gates must drag the cage along
            self.step(-0.18)
            view and view(self)
        return dict(caught=caught, kept=self.held(), rel=self.rel().round(2).tolist(), gates=[round(g) for g in self.gates()])


def one(a):
    return a, Grab(**a).run()


if __name__ == "__main__":
    C["latch"] = HEAD
    (ROOT / "tools/2025/design.json").write_text(json.dumps(D, indent=2) + "\n")
    rng = np.random.default_rng(5)
    OFF, YAW, n = (0, 0.5, 1.0, 1.5), (0, 2, 4, 6, 8), 50
    jobs = [dict(offset=o * float(rng.choice((-1, 1))), yaw=y * float(rng.choice((-1, 1))), v=float(rng.uniform(0.8, 3.0)), mu=float(rng.uniform(0.15, 0.4)), cage_yaw=float(rng.uniform(-6, 6)), swing=float(rng.uniform(-0.15, 0.15)), log=30) for o in OFF for y in YAW for _ in range(n)]
    with Pool(10) as p:
        res = p.map(one, jobs, chunksize=4)
    tab = [[sum(r["caught"] and r["kept"] for a, r in res if abs(a["offset"]) == o and abs(a["yaw"]) == y) for y in YAW] for o in OFF]
    print(f"caught and kept, of {n}. yaw deg " + "".join(f"{y:5d}" for y in YAW))
    for o, row in zip(OFF, tab):
        print(f"{o:4.1f} in off centre           " + "".join(f"{v:5d}" for v in row))
    (ROOT / "output/2025/latch.json").write_text(json.dumps(dict(offset=OFF, yaw=YAW, n=n, held=tab)))
