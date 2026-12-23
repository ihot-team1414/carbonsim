"""One pickup: drive at a coral, take it, dock it, close the end effector on it and lift it away.

python run.py [layout] [speed ft/s] [offset in] [yaw deg] [--video out.mp4]
"""

import math
import sys

import mujoco
import numpy as np
from friction import Friction
from model import *

DT = 0.00025
L_SLOW = (3.0, 45.0)  # the end effector covers its last 3 in at 45 in/s
PIVOT_GEAR = 42.9  # 12:60, 14:60, 16:16, 16:32
NOSE = 23.6  # where roller A first meets a coral, for timing only


class Pickup:
    """Everything that varies between trials lives in `p`; the layout says what the robot is."""

    def __init__(self, layout, speed=8.0, offset=0.0, yaw=0.0, mu=None, mass=1.45, roll=(0.0, 0.0), after=None, surface=None, seed=0, patience=1.6, log=240, ee=True, k_wheel=1.0, gap=6.0, corals=1, others=(), until="done", early=None):
        self.L, self.speed, self.seed = layout, speed * 12 * IN, seed
        mid = {k: v[1] for k, v in MU.items()}
        self.mu = {**mid, **(mu or {})}
        self.m = mujoco.MjModel.from_xml_string(build(layout, self.mu, mass, corals, ee, k_wheel))
        self.d = mujoco.MjData(self.m)
        self.ee, self.after, self.until, self.patience = ee, after, until, patience
        self.rates = {k: v * (surface or 1.0) for k, v in spin_rates(layout).items()}
        self.lead = next(iter(self.rates))
        # each motor's belt ratio puts it at 80% of free speed
        # `ratios`, if given, is motor turns per turn of the first roller in each group
        ratio = layout.get("ratios")
        self.motors = [(g[0], self.rates[g[0]], 1 / ratio[k] if ratio else self.rates[g[0]] / (0.8 * FREE)) for k, g in enumerate(layout.get("motors", [tuple(self.rates)]))]
        m, d = self.m, self.d
        self.j = {m.joint(i).name: (m.jnt_qposadr[i], m.jnt_dofadr[i]) for i in range(m.njnt) if m.joint(i).name}
        self.gname = [m.geom(i).name for i in range(m.ngeom)]
        self.coral_geom = m.geom("coral0").id
        self.kind = np.array([self.classify(n) for n in self.gname])
        # stiff coral, robot moving at speed, coral `gap` in ahead of the roller
        front = max(p[0][0] for p in layout["outer"].values()) + 1.5
        x = (front + R_CORAL + gap) * IN
        yw = math.radians(yaw)
        for i, (cx, cy, cyaw, vx, vy) in enumerate([(x, offset * IN, yw, *roll), *others]):
            a = self.j[f"coral{i}"]
            q = np.zeros(4)
            r = np.array((math.sin(-cyaw), math.cos(cyaw), 0.0))  # axis, crosswise at yaw 0
            mujoco.mju_quatZ2Vec(q, r)
            d.qpos[a[0] : a[0] + 7] = (cx, cy, R_CORAL * IN, *q)
            d.qvel[a[1] : a[1] + 3] = (vx, vy, 0)
        self.set("intake", math.radians(layout["rest"]))
        for n, w in self.rates.items():
            d.qvel[self.j[n][1]] = w * 0.98
        d.qvel[self.j["bx"][1]] = self.speed
        if ee:
            self.goal = [layout["hover"][0] * IN, math.radians(layout["hover"][1])]
            self.set("lift", self.goal[0])
            self.set("arm", self.goal[1])
        self.early, self.inside, self.popped = early, False, None  # early: start the driver move this long after first touch
        self.pz_ref, self.pz_v, self.arm_ref, self.arm_v = (self.goal[0], 0.0, self.goal[1], 0.0) if ee else (0, 0, 0, 0)
        mujoco.mj_forward(m, d)
        self.friction = Friction(m, d, self.kind, mass * 0.45359)
        self.belts = [(m.geom(f"roll_belt_{j}").id, b[4] * IN) for j, b in enumerate(layout.get("belts", []))]
        self.fold = False
        self.stage, self.t_stage, self.marks = "approach", 0.0, {}
        self.vx, self.vy, self.om, self.world = self.speed, 0.0, 0.0, [self.speed, 0.0]
        self.frames, self.every, self.n = [], round(1 / log / DT), 0
        self.peak = {"cap": 0.0, "plate": 0.0, "bumper": 0.0, "roller": 0.0, "wheel": 0.0}
        self.amps = []
        self.still = self.caught = 0.0
        self.wheel_cmd, self.wheel_at = 0.0, 0.0

    @staticmethod
    def classify(n):
        for k, v in (("cap", 1), ("lead", 1), ("rub", 2), ("wheelplate", 1), ("wheel", 3), ("bumper", 4), ("dock", 5), ("guide", 5), ("cheek", 5), ("nose", 5), ("carpet", 6), ("tower", 5), ("rail", 5), ("coral", 0)):
            if n.startswith(k):
                return v
        return 7

    def set(self, n, v):
        self.d.qpos[self.j[n][0]] = v

    def q(self, n):
        return self.d.qpos[self.j[n][0]]

    def v(self, n):
        return self.d.qvel[self.j[n][1]]

    def local(self, i=0):
        """Coral centre and axis in the robot frame, inches; velocity relative to the robot."""
        a = self.j[f"coral{i}"]
        p, qv = self.d.qpos[a[0] : a[0] + 3], self.d.qpos[a[0] + 3 : a[0] + 7]
        c, s = math.cos(self.q("yaw")), math.sin(self.q("yaw"))
        dx, dy = p[0] - self.q("bx"), p[1] - self.q("by")
        ax = np.zeros(3)
        mujoco.mju_rotVecQuat(ax, np.array((0, 0, 1.0)), qv)
        vx, vy = self.d.qvel[a[1]] - self.v("bx") + self.v("yaw") * dy, self.d.qvel[a[1] + 1] - self.v("by") - self.v("yaw") * dx
        return (np.array((dx * c + dy * s, -dx * s + dy * c, p[2])) / IN, np.array((ax[0] * c + ax[1] * s, -ax[0] * s + ax[1] * c, ax[2])),
                np.array((vx * c + vy * s, -vx * s + vy * c, self.d.qvel[a[1] + 2])) / IN)

    def base(self, t):
        """Chassis acceleration in its own frame, limited to what the carpet gives."""
        ax = ay = al = 0.0
        if self.after:
            t0 = self.marks.get("aboard") if self.early is None else self.marks["touch"] + self.early if "touch" in self.marks else None
            if t0 is not None:
                ax, ay, al = self.after(t - t0, self)
                cap = self.L.get("spin_cap")  # the code holds the turn rate down while a coral is in the mouth
                if cap and "aboard" not in self.marks and "touch" in self.marks:
                    al = max(-60.0, min(60.0, (max(-cap, min(cap, self.om + al * 0.01)) - self.om) / 0.01))
        return ax, ay, al

    def step(self):
        m, d, L = self.m, self.d, self.L
        t = d.time
        F = d.qfrc_applied
        F[:] = 0
        ax, ay, al = self.base(t)
        yaw = self.q("yaw")
        c, s = math.cos(yaw), math.sin(yaw)
        self.world[0] += (ax * c - ay * s) * DT
        self.world[1] += (ax * s + ay * c) * DT
        self.om += al * DT
        self.vx, self.vy = self.world[0] * c + self.world[1] * s, -self.world[0] * s + self.world[1] * c
        for n, w in zip(("bx", "by", "yaw"), (*self.world, self.om)):
            F[self.j[n][1]] = 1.0e5 * (w - self.v(n)) / DT
        # intake pivot
        goal = math.radians(118 if self.fold else L["rest"])
        lim = L["amps"] * KT * PIVOT_GEAR * 0.85 if not self.fold else 40 * KT * PIVOT_GEAR * 0.85
        e = goal - self.q("intake") - (0.12 if L["stop"] > -5 and not self.fold else 0)  # lean on the hard stop
        grav = d.qfrc_bias[self.j["intake"][1]]
        F[self.j["intake"][1]] += max(-lim, min(lim, 260 * e - 9 * self.v("intake"))) + grav
        for n_, sw in L.get("swing", {}).items():
            k = f"swing{n_}"
            F[self.j[k][1]] += d.qfrc_bias[self.j[k][1]] - sw["torque"] - sw["rate"] * self.q(k)
        # Kraken X44s turn the rollers. The code slows them once the coral is over the bumper.
        pace = 0.0 if self.stage in ("lift", "carry") else L.get("slow", 1.0) if self.stage != "approach" else 1.0
        for g, v in self.belts:
            self.friction.belt[g] = v * pace
        self.i_roll = 0.0
        late = t - self.marks.get("index", t)
        wait = L.get("wait", 0.38)
        stall = self.stage == "index" and L.get("unjam") and late > wait and (late - wait) % 0.30 < 0.12
        if self.stage == "approach" and L.get("mouth"):  # a second beam, across the mouth: the coral is up but going nowhere
            p_, _, _ = self.local()
            self.caught = self.caught + DT if p_[2] > 4.5 and p_[0] < NOSE else 0.0
            stall = self.caught > L["mouth"] and (self.caught - L["mouth"]) % 0.30 < 0.12
        for j, (lead, target, gear) in enumerate(self.motors):
            w = self.v(lead)
            if stall and j == 0:  # the top rollers pause, so a coral spinning in place is rolled back by the belts
                target = L["unjam"] * target
            i = max(-L["roller_amps"], min(L["roller_amps"], (target * pace - w) / gear * 2.0))
            i = min(i, STALL * (1 - w / gear / FREE))
            F[self.j[lead][1]] += i * KT / gear * 0.9
            self.i_roll = max(self.i_roll, abs(i))
        if self.ee:
            self.move(DT)
            F[self.j["lift"][1]] += max(-900, min(900, 6.5e4 * (self.pz_ref - self.q("lift")) + 8000 * (self.pz_v - self.v("lift")))) + 7.0 * 9.81 + 0.7 * 9.81
            arm_g = 2.7 * 9.81 * 0.2 * math.cos(self.q("arm"))
            F[self.j["arm"][1]] += max(-110, min(110, 2600 * (self.arm_ref - self.q("arm")) + 60 * (self.arm_v - self.v("arm")))) + arm_g
            ww = self.v("wheel0")
            tw = self.wheel_cmd / (L["wheel"]["r"] * IN)
            if self.wheel_cmd:
                self.wheel_at = self.q("wheel0")
                iw = max(-60, min(60, (tw - ww) * 1.5))
            else:  # Talon FX position hold
                iw = max(-60, min(60, 60 * (self.wheel_at - self.q("wheel0")) - 2.0 * ww))
            iw = max(-STALL * (1 + ww * 2 / FREE), min(STALL * (1 - ww * 2 / FREE), iw))
            F[self.j["wheel0"][1]] += iw * KT * 2 * 0.9
        mujoco.mj_step(m, d)
        self.friction()
        self.n += 1
        for k, i in self.watch:
            if self.friction.load[i] > self.peak[k]:
                self.peak[k] = self.friction.load[i]
        if self.n % 8 == 0:
            self.logic(8 * DT)
        if self.n % self.every == 0:
            self.record()

    def move(self, dt):
        """Trapezoid references for the elevator and the arm."""
        for ref, vel, goal, v, a in (("pz_ref", "pz_v", self.goal[0], self.vmax[0], self.vmax[1]), ("arm_ref", "arm_v", self.goal[1], self.vmax[2], self.vmax[3])):
            x, u = getattr(self, ref), getattr(self, vel)
            e = goal - x
            cap = min(v, math.sqrt(2 * a * abs(e)))
            if ref == "pz_ref" and self.stage == "grab" and L_SLOW:
                far = max(0.0, abs(e) - L_SLOW[0] * IN)
                cap = min(cap, math.sqrt((L_SLOW[1] * IN) ** 2 + 2 * a * far))
            want = math.copysign(cap, e) if abs(e) > 1e-7 else 0.0
            u += max(-a * dt, min(a * dt, want - u))
            if abs(e) < 2e-5 and abs(u) < a * dt * 2:
                x, u = goal, 0.0
            setattr(self, ref, x + u * dt)
            setattr(self, vel, u)

    vmax = (122 * IN, 550 * IN, math.radians(450), math.radians(2800))
    drop_speed = None

    watch = (("cap", 1), ("wheel", 3), ("bumper", 4), ("plate", 5), ("roller", 7))

    def enter(self, stage):
        self.stage, self.t_stage = stage, self.d.time
        self.marks[stage] = self.d.time

    def logic(self, dt):
        """What the robot code would do from its own sensors: an indexer beam and a dock range sensor."""
        L, t = self.L, self.d.time
        p, ax, v = self.local()
        self.amps.append(self.i_roll)
        since = t - self.t_stage
        self.mouth(p, t)
        if self.stage == "approach" and p[2] > 7.4 and p[0] < 17.5:
            self.marks["aboard"] = t
            self.enter("index")
        elif self.stage == "index":
            if p[0] < 13.0 and L.get("fold_at", "index") == "index":
                self.fold = True
            near = abs(p[0] - ARM["plane_x"]) < 0.45 and abs(p[2] - 10.5) < 0.45 and abs(ax[1]) > 0.985
            self.still = self.still + dt if near and np.linalg.norm(v) < 12 else 0.0
            if self.still > 0.04:
                self.marks["docked"] = t
                if self.ee:
                    self.goal[0] = L["load"][0] * IN
                    self.enter("grab")
                else:
                    self.enter("done")
        elif self.stage == "grab" and abs(self.pz_ref - self.goal[0]) < 1e-4 and since > 0.02:
            self.enter("grip")
        elif self.stage == "grip" and since > 0.06:
            self.goal[0] = 34.0 * IN
            self.enter("lift")
            self.fold = True
        elif self.stage == "lift" and self.pz_ref > 28.5 * IN:
            # the wheels roll the coral lengthwise until a beam sensor sees its end: this is the final centring
            self.wheel_at = self.q("wheel0") - self.held()[0][1] / L["wheel"]["r"]
            self.enter("carry")
            self.goal[0] = 43.84 * IN
        elif self.stage == "carry" and since > 0.10:
            self.goal[1] = math.radians(34)
            if since > 0.75:
                self.enter("done")

    def mouth(self, p, t):
        """First touch, and whether the coral ever leaves again between the front roller and the one above it."""
        o = self.L["outer"]
        if "A" not in o or "B" not in o or "A" not in self.L.get("swing", {}):
            return
        (ax, az), (hx, hz), (bx, bz) = o["A"][0], self.L["swing"]["A"]["hinge"], o["B"][0]
        q = self.q("swingA")
        dx, dz = ax - hx, az - hz
        ax, az = hx + dx * math.cos(q) - dz * math.sin(q), hz + dx * math.sin(q) + dz * math.cos(q)
        if "touch" not in self.marks and p[0] < 26.0:
            self.marks["touch"] = t
        n = np.array((bz - az, ax - bx)) / math.hypot(bx - ax, bz - az)  # points out of the mouth
        out = float((p[0] - ax) * n[0] + (p[2] - az) * n[1])
        if out < -0.5 and p[2] > 3.2:
            self.inside = True
        if self.inside and out > 0.75 and p[0] > 19 and self.popped is None and "aboard" not in self.marks:
            self.popped = t

    def held(self):
        """Coral position in the end effector: across, along the coral, away from the pivot (inches), and tilt (deg)."""
        a, k = self.q("arm"), math.radians(ARM["coral_axis_offset"])
        p, ax, _ = self.local()
        ca, sa = math.cos(a), math.sin(a)
        o = np.array((ARM["plane_x"], ARM["pivot_y"] + ARM["length"] * ca, self.q("lift") / IN + ARM["length"] * sa))
        cd, wd = np.array((0, math.cos(a + k), math.sin(a + k))), np.array((0, -math.sin(a + k), math.cos(a + k)))
        r = p - o
        return np.array((r[0], r @ cd, r @ wd)), math.degrees(math.acos(min(1.0, abs(ax @ cd))))

    def touching(self):
        """What presses on the coral right now, lb, by roller name."""
        out, c, d = {}, self.coral_geom, self.d
        for i in range(d.ncon):
            g = [int(v) for v in d.contact[i].geom]
            j = d.contact[i].efc_address
            if c in g and j >= 0:
                k = self.gname[g[0] if g[1] == c else g[1]].split("_")[0]
                out[k] = out.get(k, 0.0) + float(d.efc_force[j]) / LB
        return out

    def spin(self):
        """Coral turning about its own axis, rpm. Positive rolls it inward along the belts."""
        a, q = self.j["coral0"][1], self.j["coral0"][0]
        r = np.zeros(9)
        mujoco.mju_quat2Mat(r, self.d.qpos[q + 3 : q + 7])
        ax = self.local()[1]
        w = r.reshape(3, 3)[:, 2] @ (r.reshape(3, 3) @ self.d.qvel[a + 3 : a + 6])
        return float(w * np.sign(ax[1])) * 30 / math.pi

    def record(self):
        d = self.d
        q = [d.qpos[self.j[f"coral{i}"][0] : self.j[f"coral{i}"][0] + 7].copy() for i in range(sum(1 for k in self.j if k.startswith("coral")))]
        self.frames.append({"t": d.time, "base": (self.q("bx"), self.q("by"), self.q("yaw")), "intake": math.degrees(self.q("intake")), "pz": (self.q("lift") / IN if self.ee else 0), "arm": (math.degrees(self.q("arm")) if self.ee else 0),
                            "roll": {n: self.q(n) for n in self.rates}, "swing": {n: math.degrees(self.q(f"swing{n}")) for n in self.L.get("swing", {})}, "wheel": self.q("wheel0") if self.ee else 0, "coral": q, "stage": self.stage, "touch": self.touching(), "spin": self.spin()})

    def run(self, limit=3.0, view=None):
        while self.d.time < limit and self.stage != "done" and self.until not in self.marks:
            self.step()
            if view:
                view(self)
            if self.stage == "approach" and self.d.time > self.patience:
                break
        return self.result()

    def result(self):
        p, ax, _ = self.local()
        ok_in = "aboard" in self.marks
        r = {"t": round(self.d.time, 3), "pickup": ok_in, "docked": "docked" in self.marks, "held": False, "stage": self.stage}
        if self.ee and self.stage == "done":
            h, tilt = self.held()
            r["offset"] = [round(float(q), 3) for q in h]
            r["tilt"] = round(tilt, 2)
            r["held"] = bool(abs(h[0]) < 0.35 and abs(h[2]) < 0.6 and abs(h[1]) < 0.5 and tilt < 6)
        r["popped"] = self.popped is not None
        r["pos"] = [round(float(q), 2) for q in p]
        r["axis"] = [round(float(q), 2) for q in ax]
        r["marks"] = {k: round(v, 3) for k, v in self.marks.items()}
        r["peak_lb"] = {k: round(v / LB, 1) for k, v in self.peak.items()}
        w = self.friction.scrub[self.kind == 3]
        if len(w):  # per wheel: inches rubbed along the axle, inches in all, joules, peak lb
            r["scrub"] = [round(float(v), 2) for v in (w[:, 0].max() / IN, w[:, 1].max() / IN, w[:, 2].max(), w[:, 3].max() / LB)]
        r["amps"] = round(float(np.percentile(self.amps, 95)), 1) if self.amps else 0
        return r


class Movie:
    def __init__(self, sim, path, fps=60, slow=5, eye=(200, -12, 1.1), w=960, h=540):
        import subprocess

        self.r = mujoco.Renderer(sim.m, h, w)
        self.cam = mujoco.MjvCamera()
        self.az, self.el, self.dist = eye
        self.every = max(1, round(1 / fps / slow / DT))
        self.p = subprocess.Popen(["ffmpeg", "-y", "-loglevel", "error", "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-r", str(fps), "-i", "-", "-pix_fmt", "yuv420p", "-crf", "20", str(path)], stdin=subprocess.PIPE)

    def __call__(self, s):
        if s.n % self.every:
            return
        self.cam.lookat[:] = (s.q("bx") + 14 * IN, s.q("by"), 8 * IN)
        self.cam.azimuth, self.cam.elevation, self.cam.distance = self.az, self.el, self.dist
        self.r.update_scene(s.d, self.cam)
        self.p.stdin.write(self.r.render().tobytes())

    def close(self):
        self.p.stdin.close()
        self.p.wait()


if __name__ == "__main__":
    import layouts

    a = [q for q in sys.argv[1:] if not q.startswith("--")]
    video = a.pop() if "--video" in sys.argv else None
    s = Pickup(layouts.get(a[0] if a else "baseline"), *[float(q) for q in a[1:4]])
    mv = Movie(s, video) if video else None
    print(s.run(view=mv))
    if mv:
        mv.close()
