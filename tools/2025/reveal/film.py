"""The reveal film. Shots are cut to a 120 bpm grid: 15 frames a beat, 60 a bar.

blender -b -P film.py -- still OUT f [f ...]       single frames
blender -b -P film.py -- range OUT f0 f1 [step]    a run of frames
blender -b -P film.py -- list                      shot table
options: --res=1920x1080 --samples=64 --blur=1

The robot never moves by hand. It is driven by match logs (tools/2025/match.ts) and by the
recorded contact physics runs (tools/2025/physics/record.py). Only the straight run-up before
a recorded pickup, and the intake dropping before it, are added here.
"""

import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from look import *
from mathutils import Quaternion, noise as mnoise

args = sys.argv[sys.argv.index("--") + 1 :]
OPT = {k[2:].split("=")[0]: k.split("=")[1] for k in args if k.startswith("--") and "=" in k}
args = [a for a in args if not a.startswith("--")]
MODE = args[0]
FPS, BEAT, BAR = 30, 15, 60
T0 = time.time()
V = Vector
rad, deg = math.radians, math.degrees


def ease(k):
    k = min(1.0, max(0.0, k))
    return k * k * (3 - 2 * k)


def ramp(x, a, b):
    return min(1.0, max(0.0, (x - a) / (b - a)))


def out_(k, p=3):
    return 1 - (1 - min(1.0, max(0.0, k))) ** p


# ------------------------------------------------------------------- logs
class Log:
    def __init__(self, name):
        d = json.loads((HERE / f"{name}.json").read_text())
        self.F, self.rate = d["frames"], d["rate"]
        self.L, self.W = d["field"]["length"] / 2, d["field"]["width"] / 2
        self.spin, self.wheel, r, w = [], [], 0.0, 0.0
        for f in self.F:
            r += f["atoll"]["rollers"] * 5200 / self.rate
            w += f["atoll"]["tool"] * 4100 / self.rate
            self.spin.append(r)
            self.wheel.append(w)
        self.pos = [self.at(*f["robots"][0][:3]) for f in self.F]
        self.yaw = [-f["robots"][0][3] for f in self.F]
        self.acts = [a["time"] for a in d["actions"]]

    def at(self, x, y, z):
        return V((x - self.L, self.W - z, y))

    def smooth(self, t, sigma=0.25):
        """Robot position with quick jerks taken out, for cameras."""
        s, n = V((0, 0, 0)), 0
        for j in range(-12, 13):
            i = min(len(self.F) - 1, max(0, int((t + j / 6 * sigma) * self.rate)))
            w = math.exp(-0.5 * (j / 6) ** 2)
            s += self.pos[i] * w
            n += w
        return s / n

    def head(self, t, sigma=0.2):
        a = b = 0
        for j in range(-6, 7):
            y = self.yaw[min(len(self.F) - 1, max(0, int((t + j / 3 * sigma) * self.rate)))]
            w = math.exp(-0.5 * (j / 3) ** 2)
            a, b = a + math.cos(y) * w, b + math.sin(y) * w
        return math.atan2(b, a)


def cub(p, k):
    """Catmull-Rom through four samples, so slow motion has no corners."""
    a, b, c, d = p
    return b + 0.5 * k * (c - a + k * (2 * a - 5 * b + 4 * c - d + k * (3 * (b - c) + d - a)))


def cubt(p, k):
    q = [p[1] + math.remainder(x - p[1], math.tau) for x in p]
    return cub(q, k)


if MODE != "list":
    SOLO, TRAF = Log("solo"), Log("traffic")
    RUNS = {n: json.loads((HERE / "runs" / f"{n}.json").read_text()) for n in ("speeds", "crooked", "driving", "handover", "slow", "algae", "latch")}
    bpy.ops.wm.open_mainfile(filepath=str(HERE / "reveal.blend"))
    s = bpy.context.scene
    N_ = json.loads(s["names"])
    ob = bpy.data.objects
    robot = Robot.__new__(Robot)
    robot.root, robot.body = ob[N_["root"]], {k: ob[n] for k, n in N_["body"].items()}
    peers = [(ob[a], ob[b]) for a, b in N_["peers"]]
    corals, balls = [ob[n] for n in N_["corals"]], [ob[n] for n in N_["balls"]]
    cages = {float(k): [ob[n] for n in v] for k, v in N_["cages"].items()}
    held, chain, marks = ob[N_["held"]], ob[N_["chain"]], [ob[n] for n in N_["letters"]]
    HERO = corals[-1]
    signs = {k: ob[n] for k, n in N_["signs"].items()}
    BARGE = [o for o in ob if o.name.startswith("static barge")] + [o for v in cages.values() for o in v] + [ob["rigging"]]
    GRIP = [o for k in ("ee_front", "ee_rear", "jaw_front", "jaw_rear") for o in robot.body[k].children]
AWAY = Matrix.Translation((0, 0, -60))


# ------------------------------------------------------------------- posing
def pieces(log, t, drop=None, only=None, skip_hero=True):
    i = min(len(log.F) - 2, max(0, int(t * log.rate)))
    k = min(1.0, max(0.0, t * log.rate - i))
    F = log.F
    q = [F[max(0, i - 1)], F[i], F[i + 1], F[min(len(F) - 1, i + 2)]]
    ids = [{c[0]: c for c in f["coral"]} for f in q]
    pool = corals[:-1]
    used = 0
    for c in q[1]["coral"]:
        if (drop and drop(c)) or (only and not only(c)):
            continue
        w = [d.get(c[0], c) for d in ids]
        p = log.at(*[cub([x[n] for x in w], k) for n in (2, 3, 4)])
        a = [cub([x[n] for x in w], k) for n in (5, 6, 7)]
        ax = V((a[0], -a[2], a[1]))
        if ax.length < 1e-6:
            ax = V((0, 0, 1))
        pool[used].matrix_world = Matrix.Translation(p) @ ax.to_track_quat("Z", "X").to_matrix().to_4x4()
        used += 1
    for o in pool[used:]:
        o.matrix_world = AWAY
    ids = [{c[0]: c for c in f["algae"]} for f in q]
    used = 0
    for c in q[1]["algae"]:
        if c[1] == 6 or (drop and drop(c)):
            continue
        w = [d.get(c[0], c) for d in ids]
        balls[used].matrix_world = Matrix.Translation(log.at(*[cub([x[n] for x in w], k) for n in (2, 3, 4)]))
        used += 1
    for o in balls[used:]:
        o.matrix_world = AWAY
    HERO.matrix_world = AWAY


def cage_at(log, t, base=None, m=None, idx=-1):
    f = log.F[min(len(log.F) - 1, max(0, int(t * log.rate)))]
    for y, group in cages.items():
        mine = idx >= 0 and abs(f["cages"][idx][1] - log.W + y) < 0.6
        for o in group:
            h = o["home"]
            home = Matrix([h[n : n + 4] for n in (0, 4, 8, 12)])
            o.matrix_world = AWAY @ home if mine else home
    if idx >= 0:
        held.matrix_world = base @ m
        link(held.matrix_world @ V((0, 0, 24.2 * IN)))
    else:
        held.matrix_world = chain.matrix_world = AWAY


def link(eye, top=None):
    hang = top or V((eye.x, eye.y, 62 * IN))
    v = hang - eye
    chain.matrix_world = Matrix.Translation((eye + hang) / 2) @ v.to_track_quat("Z", "X").to_matrix().to_4x4() @ Matrix.Diagonal((1, 1, v.length, 1))


def show(log, t, **kw):
    """Everything on the field at match time t. Returns the robot matrix, elevator height (in) and arm angle (deg)."""
    F = log.F
    t = max(0.0, t)
    i = min(len(F) - 2, max(0, int(t * log.rate)))
    k = min(1.0, max(0.0, t * log.rate - i))
    q = [F[max(0, i - 1)], F[i], F[i + 1], F[min(len(F) - 1, i + 2)]]
    r = [f["robots"][0] for f in q]
    a = [f["atoll"] for f in q]
    base = Matrix.Translation(log.at(*[cub([x[n] for x in r], k) for n in range(3)])) @ Matrix.Rotation(-cubt([x[3] for x in r], k), 4, "Z") @ Matrix.Rotation(cub([x[4] for x in r], k), 4, "Y")
    robot.root.matrix_world = base
    g = lambda n: cub([x[n] for x in a], k)
    pz, arm, hook = g("elevator") / IN, deg(g("arm")), deg(g("climber"))
    on = a[1]["cage"] >= 0 and a[1]["climb"] > 0
    m, lean = cage_pose(hook, on)
    robot.pose(pz, arm, deg(g("intake")), hook, steer=[-cubt([x["modules"][n][0] for x in a], k) for n in range(4)], roll=[cub([x["modules"][n][1] for x in a], k) for n in range(4)],
               head=deg(lean) + C["out"] - hook if on else None, front=deg(g("front")), jaw=deg(g("jaw")), spin=lerp(log.wheel[i], log.wheel[i + 1], k), turn=dict(A=lerp(log.spin[i], log.spin[i + 1], k), K=-lerp(log.spin[i], log.spin[i + 1], k)))
    cage_at(log, t, base, m, a[1]["cage"] if on else -1)
    ps = list(zip(*[f["robots"][1:] for f in q]))
    for n, (e, top) in enumerate(peers):
        if n < len(ps):
            w = ps[n]
            e.matrix_world = Matrix.Translation(log.at(*[cub([x[j] for x in w], k) for j in range(3)])) @ Matrix.Rotation(-cubt([x[3] for x in w], k), 4, "Z")
            top.location.z = max(0.0, cub([x[5] for x in w], k))
        else:
            e.matrix_world = AWAY
    pieces(log, t, **kw)
    return base, pz, arm


def clear(t=0.0, lane=None, reach=0.95, coral=True):
    """The field at match start, with nothing standing in the lane a recorded run will drive: (x, y, heading deg)."""
    def drop(c):
        p = SOLO.at(*c[2:5])
        if len(c) > 5 and c[1] in (0, 1, 3) or not coral and c[1] in (2, 6):
            return True
        if lane is None or c[1] not in (1, 2, 5):
            return False
        d = p.xy - V(lane[:2])
        u = V((math.cos(rad(lane[2])), math.sin(rad(lane[2]))))
        return abs(d.x * u.y - d.y * u.x) < reach and -4.2 < d.dot(u) < 5.5
    cage_at(SOLO, t)
    for e, _ in peers:
        e.matrix_world = AWAY
    pieces(SOLO, t, drop=drop)


KEYS = ("intake", "front", "jaw", "pz", "arm", "wheel")


def run_at(run, t):
    F = run["frames"]
    dt = F[1]["t"] - F[0]["t"]
    u = (t - F[0]["t"]) / dt
    i = min(len(F) - 2, max(0, int(u)))
    a, b, k = F[i], F[i + 1], min(1.0, max(0.0, u - i))
    f = {n: lerp(a[n], b[n], k) for n in KEYS}
    f["base"] = [lerp(p, q, k) for p, q in zip(a["base"], b["base"])]
    f["roll"] = {n: lerp(a["roll"][n], b["roll"][n], k) for n in a["roll"]}
    f["pos"] = V([lerp(p, q, k) for p, q in zip(a["coral"][:3], b["coral"][:3])])
    f["rot"] = Quaternion(a["coral"][3:]).slerp(Quaternion(b["coral"][3:]), k)
    return f


def play(run, t, place, runup=None):
    """A recorded pickup, set down on the field at place = (x, y, heading deg). Before t = 0 the robot runs up in a straight line."""
    F = run["frames"]
    f = run_at(run, max(0.0, t))
    world_ = Matrix.Translation((place[0], place[1], 0)) @ Matrix.Rotation(rad(place[2]), 4, "Z")
    x, y, yaw = f["base"]
    v = run["setup"]["speed"] * 0.3048
    if t < 0:
        x += runup(t) if runup else v * t
        for n in ("A", "K"):
            f["roll"][n] += (F[8]["roll"][n] - F[0]["roll"][n]) / (F[8]["t"] - F[0]["t"]) * max(t, -0.9)
        f["wheel"] += (F[8]["wheel"] - F[0]["wheel"]) / (F[8]["t"] - F[0]["t"]) * max(t, -0.9)
    here = world_ @ Matrix.Translation((x, y, 0)) @ Matrix.Rotation(yaw, 4, "Z")
    robot.root.matrix_world = here
    # swerve wheels point where the frame is really going
    p, q = run_at(run, max(0.0, t) - 0.01)["base"], run_at(run, max(0.0, t) + 0.01)["base"]
    vx, vy = (q[0] - p[0]) / 0.02, (q[1] - p[1]) / 0.02
    if t < 0.012:
        vx, vy = v, 0.0
    st = math.atan2(vy, vx) - yaw if math.hypot(vx, vy) > 0.4 else 0.0
    robot.pose(f["pz"], f["arm"], f["intake"], front=f["front"], jaw=f["jaw"], spin=f["wheel"], turn=dict(A=f["roll"]["A"], K=-f["roll"]["K"]), steer=[st] * 4, roll=[(x * math.cos(st) + y * math.sin(st)) / (2 * IN)] * 4)
    HERO.matrix_world = world_ @ Matrix.Translation(f["pos"]) @ f["rot"].to_matrix().to_4x4()
    return here, world_


# ------------------------------------------------------------------- camera and light
if MODE != "list":
    cam = camera((0, -6, 3), (0, 0, 0.5), 35)
    cam.data.dof.use_dof = True
    cam.data.sensor_width = 36
    cam.data.dof.aperture_blades = 7
    LAMP = {o.name: o for o in ob if o.type == "LIGHT"}
    WORLD = s.world.node_tree.nodes
    HAZE = bpy.data.materials["haze"].node_tree.nodes["Volume Scatter"]


def look_at(eye, tgt, lens=35, f=4.0, focus=None, roll=0.0, shake=0.0, t=0.0, clip=0.02, up=None):
    eye, tgt = V(eye), V(tgt)
    if shake:
        w = lambda q: mnoise.noise((t * 1.7 + q, q * 3.1, 0.5)) * 0.7 + mnoise.noise((t * 5.3 + q, q * 7.7, 1.5)) * 0.3
        d = (tgt - eye).length
        tgt = tgt + V((w(1), w(5), w(9))) * shake * d * 0.03
        eye = eye + V((w(13), w(17), w(21))) * shake * 0.02
    d = tgt - eye
    if up is None:
        m = d.to_track_quat("-Z", "Y").to_matrix() @ Matrix.Rotation(rad(roll), 3, "Z")
    else:
        z = -d.normalized()
        x = V(up).cross(z).normalized()
        m = Matrix((x, z.cross(x), z)).transposed()
    cam.matrix_world = Matrix.Translation(eye) @ m.to_4x4()
    cam.data.lens, cam.data.dof.aperture_fstop, cam.data.clip_start = lens, f, clip
    cam.data.dof.focus_distance = max(0.03, (V(focus) - eye).length if focus is not None else d.length)
    s["eye"], s["tgt"] = eye, tgt


def light(key=0.0, back=0.0, ends=0.0, room=0.0, haze=0.0, exposure=0.0, rig=None, **more):
    """Levels for one frame. more: name = (watts, from, to, size[, colour]) for the free lamps."""
    for n, o in LAMP.items():
        if n.startswith("key"):
            e = 330 * (key[int(n[3])] if isinstance(key, (tuple, list)) else key)
        elif n.startswith("back"):
            e = 300 * (back[int(n[4])] if isinstance(back, (tuple, list)) else back)
        elif n.startswith("end"):
            e = 170 * ends
        elif n in more:
            w, a, b, *rest = more[n]
            e = w
            aim(o, V(a), V(b))
            if rest and o.data.type == "AREA":
                o.data.size = rest[0]
            if len(rest) > 1:
                o.data.color = rest[1]
        else:
            e = 0.0
        o.data.energy = e
        o.hide_render = e <= 0
    WORLD["room"].inputs[1].default_value = room
    ob["haze"].hide_render = haze <= 0
    HAZE.inputs["Density"].default_value = max(1e-5, haze)
    s.view_settings.exposure = exposure
    bpy.data.materials["lamp"].node_tree.nodes["Principled BSDF"].inputs["Emission Strength"].default_value = 14 * (rig if rig is not None else min(1.0, (sum(key) / 4 if isinstance(key, (tuple, list)) else key) * 1.2))


def caustic(watts, loc, tgt, t, speed=0.55, colour=(0.55, 0.92, 1.0)):
    o = LAMP["caustic"]
    o.data.node_tree.nodes["clock"].outputs[0].default_value = t * speed
    return (watts, loc, tgt, 0, colour)


def rimmed(p, eye, w=160, kick=60, side=1):
    """A back light and a softer side light that ride with the subject, set from where the camera stands."""
    p, eye = V(p), V(eye)
    d = V((p.x - eye.x, p.y - eye.y, 0)).normalized()
    l = V((-d.y, d.x, 0)) * side
    return dict(rim=(w, p + d * 2.2 + l * 0.9 + V((0, 0, 2.7)), p + V((0, 0, 0.5)), 0.9), kick=(kick, p - d * 0.6 - l * 2.4 + V((0, 0, 1.7)), p + V((0, 0, 0.5)), 1.1))


ARENA = dict(key=0.42, back=1.35, ends=0.9, room=0.055, haze=0.0028, exposure=0.25)


def sign(text, loc, size, level):
    """A level name standing in the reef at its real height, turned to the camera. Pipes and coral pass in front of it."""
    o = signs[text]
    o.hide_render = level <= 0
    d = s["eye"]
    a = math.atan2(d[1] - loc[1], d[0] - loc[0]) + math.pi / 2
    o.matrix_world = Matrix.Translation(V(loc)) @ Matrix.Rotation(a, 4, "Z") @ Matrix.Rotation(math.pi / 2, 4, "X") @ Matrix.Scale(size, 4)
    o.data.materials[0].node_tree.nodes["Principled BSDF"].inputs["Emission Strength"].default_value = level


def word(levels):
    for o, e in zip(marks, levels):
        o.hide_render = e <= 0
        o.data.materials[0].node_tree.nodes["Principled BSDF"].inputs["Emission Strength"].default_value = e


# ------------------------------------------------------------------- shots
SHOTS = []


def shot(name, frames):
    def add(fn):
        SHOTS.append((name, frames, fn))
        return fn
    return add


SPOT = (-4.90, -2.05, 0.0)  # where the first pickup happens: open carpet beside the reef, robot coming out from the wall
DIRN = V((math.cos(rad(SPOT[2])), math.sin(rad(SPOT[2])), 0))
SIDEV = V((-DIRN.y, DIRN.x, 0))


def first():
    """Centre of the waiting coral on the carpet, in the world."""
    p = RUNS["speeds"][2]["frames"][0]["coral"][:3]
    w = Matrix.Translation((SPOT[0], SPOT[1], 0)) @ Matrix.Rotation(rad(SPOT[2]), 4, "Z")
    return w @ V(p)


def sunk(p, t, w=420):
    """Night on the sea floor: one moving light from above, nothing else."""
    return dict(caustic=caustic(w, V(p) + V((0.5, 0.3, 3.6)), V(p), t))


GAP = -3.00  # how far back the robot waits, metres


def charge(t):
    """Run-up before a recorded pickup at 15 ft/s: full push from rest, then flat out. t is seconds before the recording starts."""
    v, a = 15 * 0.3048, 7.2
    flat = (-GAP - v * v / (2 * a)) / v
    if t > -flat:
        return v * t
    u = min(v / a, -t - flat)
    return -v * flat - (v * u - a * u * u / 2)


LEAD = (-GAP - (15 * 0.3048) ** 2 / 14.4) / (15 * 0.3048) + 15 * 0.3048 / 7.2


def waiting(intake=None, spin=0.0):
    """Robot at its start mark for the first pickup."""
    here, w = play(RUNS["speeds"][2], -9.0, SPOT, charge)
    f = RUNS["speeds"][2]["frames"][0]
    if intake is not None:
        robot.pose(f["pz"], f["arm"], intake, spin=0, turn=dict(A=spin, K=-spin))
    return here


@shot("one coral", 2 * BAR)
def s01(x):
    t, p = x / FPS, first()
    clear(lane=SPOT)
    waiting(J["intake"]["home"])
    k = x / (2 * BAR)
    a = rad(lerp(-52, -30, k))
    d = -DIRN * math.cos(a) + SIDEV * math.sin(a)
    e = p - d * lerp(0.92, 0.62, ease(k)) + V((0, 0, lerp(0.20, 0.10, ease(k))))
    look_at(e, p + V((0, 0, 0.02)), 52, 2.8, focus=p, t=t)
    up = ease(x / 40)
    light(exposure=0.35, back=0.0, room=0.004, haze=0.006, **{**sunk(p, t, 520 * up), "rim": (26 * ease((x - 60) / 50), robot.root.matrix_world.translation - DIRN * 2.0 + V((0, 0, 2.6)), robot.root.matrix_world.translation + V((0, 0, 0.6)), 0.6)})


def detail(x, n, a, b, ta, tb, lens, f=2.2, sweep=(0, 1), side=1, w=60, **pose):
    """Slow pass over one part of the parked robot in the dark: robot frame points, one hard strip light crossing it."""
    t = x / FPS + 4
    clear()
    m = Matrix.Translation((-1.6, -1.4, 0)) @ Matrix.Rotation(rad(-90), 4, "Z")
    robot.root.matrix_world = m
    robot.pose(**pose)
    k = x / n
    e, g = m @ V(a).lerp(V(b), k), m @ V(ta).lerp(V(tb), k)
    look_at(e, g, lens, f, t=t)
    q = lerp(sweep[0], sweep[1], ease(k))
    d = (g - e).normalized()
    l = d.cross(V((0, 0, 1))).normalized() * side
    light(exposure=0.35, room=0.012, **{"strip": (w, g + l * lerp(-1.5, 1.5, q) + V((0, 0, 0.9)) - d * 0.35, g, 1.3), "rim": (34, g + d * 1.4 + V((0, 0, 1.1)), g, 0.5), "caustic": caustic(170, g + V((0.4, 0.2, 2.8)), g, t)})


@shot("number", BAR)
def s02(x):
    detail(x, BAR, (-0.02, -1.16, 0.20), (0.33, -1.04, 0.15), (0.06, -0.42, 0.10), (0.24, -0.42, 0.095), 58, 2.4, w=30, Pz=36.2, arm=-106.9)


@shot("rollers", BAR)
def s03(x):
    v = 2600 * ramp(x, 0, BAR) ** 2
    m = 2600 / 3 * ramp(x, 0, BAR) ** 3 * BAR / FPS
    detail(x, BAR, (1.12, -0.42, 0.30), (1.02, -0.20, 0.20), (0.56, -0.05, 0.10), (0.57, 0.0, 0.09), 60, 4.0, w=95, side=-1, Pz=36.2, arm=-106.9, intake=0, turn=dict(A=m, K=-m))


@shot("mast", BAR // 2)
def s04(x):
    k = ease(x / (BAR // 2))
    detail(x, BAR // 2, (0.62, 0.58, 0.55), (0.55, 0.62, 0.80), (0.05, 0.02, 0.80), (0.05, 0.02, 1.25), 40, 2.6, w=60, side=-1, Pz=lerp(36.2, 52, k), arm=lerp(-106.9, -60, k))


@shot("jaws", BAR // 2)
def s05(x):
    k = x / (BAR // 2)
    detail(x, BAR // 2, (0.72, 0.95, 0.95), (0.60, 1.00, 0.90), (0.18, 0.36, 0.86), (0.18, 0.36, 0.86), 66, 2.0, w=55, side=-1, Pz=26.72, arm=38.1, spin=-900 * k * k, jaw=lerp(0, 6, math.sin(k * math.pi)))


@shot("face off", BAR // 2)
def s06(x):
    t, p = x / FPS + 8, first()
    clear(lane=SPOT)
    here = waiting(J["intake"]["home"]).translation
    k = x / (BAR // 2)
    e = p + DIRN * lerp(1.62, 1.50, k) + SIDEV * -0.30 + V((0, 0, 0.17))
    look_at(e, here.lerp(p, 0.40) + SIDEV * 0.02 + V((0, 0, 0.36)), 58, 3.4, focus=p.lerp(here, ease(ramp(x, 6, 20))), t=t)
    light(exposure=0.35, room=0.006, haze=0.006, **{**sunk(p, t, 420), "rim": (330, here - DIRN * 1.4 + V((0, 0, 2.6)), here + V((0, 0, 0.5)), 0.6), "kick": (26, here + SIDEV * 2.4 + DIRN * 0.4 + V((0, 0, 1.5)), here + V((0, 0, 0.5)), 0.7)})


SLAM = 9  # frame the intake meets the carpet


@shot("drop", BAR // 2)
def s06b(x):
    t = x / FPS + 9
    clear(lane=SPOT)
    a = lerp(J["intake"]["home"], 0, ramp(x, 1, SLAM) ** 1.7) + 10 * math.sin(max(0, x - SLAM) * 0.8) * math.exp(-max(0, x - SLAM) / 4) * (x > SLAM)
    m = 5200 / FPS * max(0, x - SLAM - 1) ** 2 / 40
    m_ = waiting(max(0.0, a), m)
    k = x / (BAR // 2)
    e = m_ @ V((lerp(1.22, 1.12, k), lerp(-0.40, -0.34, k), 0.13))
    look_at(e, m_ @ V((0.50, 0.02, lerp(0.30, 0.17, ease(k)))), 34, 2.8, focus=m_ @ V((0.58, 0, 0.12)), t=t, shake=1.8 * (x > SLAM) * math.exp(-(x - SLAM) / 9 if x > SLAM else 0))
    b = out_(ramp(x, SLAM, SLAM + 4), 2)
    here = m_.translation
    light(exposure=0.35, room=0.010 + 0.03 * b, haze=0.004, **{"rim": (190 + 190 * b, here - DIRN * 1.2 + V((0, 0, 2.6)), here + DIRN * 0.4 + V((0, 0, 0.3)), 0.6), "kick": (30 + 60 * b, here + DIRN * 1.1 + SIDEV * 1.5 + V((0, 0, 1.1)), here + DIRN * 0.5 + V((0, 0, 0.15)), 0.6), "caustic": caustic(260, here + DIRN * 0.7 + V((0.3, 0.2, 3.2)), here + DIRN * 0.6, t)})


HIT = 30  # frame of first touch in the charge shot


@shot("charge", BAR)
def s07(x):
    run, p = RUNS["speeds"][2], first()
    touch = run["result"]["marks"]["touch"]
    t = (x - HIT) / FPS + touch
    clear(lane=SPOT)
    here, _ = play(run, t, SPOT, charge)
    c = here.translation
    e = p + DIRN * 1.25 + SIDEV * -1.05 + V((0, 0, 0.22))
    g = c + DIRN * 0.35 + V((0, 0, 0.30))
    look_at(e, g, lerp(30, 26, ease(ramp(x, 18, 40))), 4.0, focus=c + DIRN * 0.5 + V((0, 0, 0.2)), t=x / FPS, shake=1.6 * ramp(x, 6, 26))
    up = out_(ramp(x, 0, 8), 2)
    light(**{**ARENA, "key": 0.45 * up, "back": 1.3 * up, "room": 0.09 * up, "ends": up}, **rimmed(c, e, 190, 80))


def ride(run, t, place, eye, tgt, lens, f=3.2, shake=0.0, clip=0.02, turn_=True, lit=None, focus=None):
    """Camera that travels with the robot: eye and tgt are points in the robot frame."""
    clear(lane=place)
    here, w = play(run, t, place)
    m = here if turn_ else Matrix.Translation(here.translation) @ Matrix.Rotation(rad(place[2]), 4, "Z")
    e, g = m @ V(eye), m @ V(tgt)
    look_at(e, g, lens, f, focus=HERO.matrix_world.translation if focus is None else m @ V(focus), t=t * 4, shake=shake, clip=clip)
    light(**{**ARENA, **(lit or {}), **rimmed(here.translation, e, 120, 90)})


@shot("caged", BAR)
def s08(x):
    k = x / BAR
    ride(RUNS["speeds"][2], lerp(0.055, 0.300, k), SPOT, V((1.16, -0.52, 0.20)).lerp(V((1.06, -0.62, 0.30)), k), V((0.56, -0.02, 0.11)).lerp(V((0.50, 0, 0.18)), k), 50, 2.8, lit=dict(haze=0))


@shot("folded", BAR)
def s09(x):
    k = x / BAR
    ride(RUNS["speeds"][2], lerp(0.300, 0.930, k), (-6.3, -2.05, 0.0), V((1.10, -1.15, 0.62)).lerp(V((0.86, -1.22, 0.74)), k), V((0.36, -0.02, 0.36)).lerp(V((0.22, 0.06, 0.56)), k), 44, 3.2, lit=dict(haze=0))


def odd(name, run, t0, t1, place, eye, tgt, lens, n=BAR // 2):
    @shot(name, n)
    def f(x):
        r = RUNS[run[0]][run[1]]
        ride(r, lerp(t0, t1, x / n), place, eye, tgt, lens, 3.6, shake=0.9, turn_=False, lit=dict(haze=0))


odd("45 deg", ("crooked", 0), 0.06, 0.50, (-1.3, 1.6, -118), (1.38, 0.78, 0.40), (0.48, 0.02, 0.15), 40)
odd("end on", ("crooked", 2), 0.06, 0.66, (-6.1, -1.2, -28), (1.50, -0.50, 0.72), (0.50, 0, 0.12), 40)
odd("6 in off", ("crooked", 4), 0.06, 0.50, (-2.3, -2.4, 172), (1.25, 0.95, 0.38), (0.50, 0, 0.14), 40)
odd("spin", ("driving", 2), 0.08, 0.72, (-1.95, 2.15, 180), (1.75, -0.95, 0.95), (0.20, 0, 0.28), 32)


def reef_out(p):
    return V((p.x + REEF_X, p.y, 0)).normalized()


def scored(log, t0, n, rate, eye, tgt, lens, f=4.0, shake=0.4, lit=None, hold=None, label=None, drop=None):
    """Watch a placement from beside the reef. eye is (out from the reef, along the face, up) from the robot's parked spot."""
    def fn(x):
        t = t0 + (x / FPS) * (rate(x / n) if callable(rate) else rate)
        show(log, t, drop=drop)
        c = log.smooth(hold if hold is not None else t0 + n / FPS * (rate if not callable(rate) else 1), 0.05)
        o = reef_out(c)
        l = V((-o.y, o.x, 0))
        k = x / n
        put = lambda q: V((c.x, c.y, 0)) + o * q[0] + l * q[1] + V((0, 0, q[2]))
        e = put(eye[0]).lerp(put(eye[1]), ease(k)) if isinstance(eye[0], tuple) else put(eye)
        g = put(tgt[0]).lerp(put(tgt[1]), ease(k)) if isinstance(tgt[0], tuple) else put(tgt)
        look_at(e, g, lens, f, t=t, shake=shake)
        light(**{**ARENA, **(lit or {}), **rimmed(V((c.x, c.y, 0.5)), e, 150, 70)})
        if label:
            text, out_by, along, z, size = label
            sign(text, put((out_by, along, z)), size, 2.6 * out_(ramp(x, 14, 19), 2) * (0.55 + 0.45 * (x > 16 or x < 15)))

    def spot(x):
        c = log.smooth(hold, 0.05)
        o = reef_out(c)
        return lambda q: V((c.x, c.y, 0)) + o * q[0] + V((-o.y, o.x, 0)) * q[1] + V((0, 0, q[2]))
    fn.spot = spot
    return fn


shot("rise", BAR)(scored(SOLO if MODE != "list" else None, 11.55, BAR, 0.80, ((1.55, 1.25, 0.22), (1.35, 1.35, 0.20)), ((-0.2, 0.0, 0.7), (-0.5, 0.0, 1.45)), 24, 5.6, hold=12.9, drop=lambda c: len(c) == 5 and c[0] == 0))


@shot("through the coral", 2 * BAR)
def s15(x):
    k = x / (2 * BAR)
    t = lerp(12.02, 13.0, 1 - (1 - k) ** 1.35)
    base, pz, arm = show(SOLO, t)
    i = int(t * SOLO.rate)
    q = SOLO.F[max(0, i - 1) : i + 3]
    w = [next(c for c in f["coral"] if c[0] == 10) for f in q]
    kk = t * SOLO.rate - i
    p = SOLO.at(*[cub([c[n] for c in w], kk) for n in (2, 3, 4)])
    a = [cub([c[n] for c in w], kk) for n in (5, 6, 7)]
    ax = V((a[0], -a[2], a[1])).normalized()
    fwd = base.to_3x3() @ V((1, 0, 0))
    look_at(p - ax * 0.06, p + ax * 0.6, 32, 16.0, focus=p + ax * lerp(0.7, 0.2, ease(k)), clip=0.004, up=fwd.cross(ax) * -1)
    for o in GRIP:  # squeezed rubber is drawn round, so it would show through the coral wall
        o.hide_render = True
    light(**{**ARENA, "haze": 0, "room": 0.12, "exposure": 0.55}, **rimmed(V((p.x, p.y, 0.8)), p - ax, 160, 120))


def level(name, log, t, eye, tgt, lens, along, z, deep=-1.35, n=BAR // 2):
    shot(name, n)(scored(log, t - 0.52, n, 1.0, eye, tgt, lens, hold=t, label=(name, deep, along, z, 0.62)))


if MODE == "list":
    SOLO = TRAF = None
level("L4", SOLO, 46.80, (0.85, -1.35, 2.35), (-0.55, 0.0, 1.80), 38, 0.20, 1.85, -1.20)
level("L3", SOLO, 76.55, (0.95, 1.30, 1.45), (-0.45, 0.0, 1.12), 40, 0.0, 1.15, -1.60)
level("L2", SOLO, 131.32, (1.05, -1.25, 0.95), (-0.45, 0.0, 0.80), 40, 0.0, 1.05, -1.35)
level("L1", TRAF, 76.82, (0.95, 1.30, 1.05), (-0.52, 0.0, 0.76), 36, -0.2, 1.05, -1.45)


@shot("algae", 3 * BAR // 2)
def s20(x):
    r, pose0 = RUNS["algae"][0], P["algae_low"]
    F = r["frames"]
    top = max(f["hand"][1] for f in F)
    near = next(f for f in F if f["hand"][1] >= top - 0.02)["hand"]
    phi = rad(pose0["arm"] + D["arm"]["coral_axis_offset"])
    t = 0.10 + x / FPS * 0.50
    i = min(len(F) - 2, int(t * 240))
    k = t * 240 - i
    f = {n: ([lerp(a, b, k) for a, b in zip(F[i][n], F[i + 1][n])] if isinstance(F[i][n], list) else lerp(F[i][n], F[i + 1][n], k)) for n in ("hand", "ball", "jaw", "tilt", "wheel")}
    face = 5
    spot = V((-REEF_X, 0, 0)) + V((math.cos(face * math.pi / 3), math.sin(face * math.pi / 3), 0)) * 26.53 * IN + V((0, 0, 35.85 * IN))
    cage_at(SOLO, 0)
    for e, _ in peers:
        e.matrix_world = AWAY
    pieces(SOLO, 0.0, drop=lambda c: (SOLO.at(*c[2:5]) - spot).length < 0.3 or c[1] == 3)
    p0, yaw = at_face(robot, face, 0)
    out = V((math.cos(yaw + math.pi / 2), math.sin(yaw + math.pi / 2), 0))
    d = [a - b for a, b in zip(f["hand"], near)]
    flat, rise = max(-14.0, d[1] * math.cos(phi) - d[2] * math.sin(phi)), d[1] * math.sin(phi) + d[2] * math.cos(phi)
    at_ = p0 + out * (flat * IN)
    robot.place(at_.x, at_.y, yaw)
    arm, pz = pose0["arm"] + f["tilt"], pose0["Pz"] + rise
    robot.pose(pz, arm, J["intake"]["home"], jaw=sum(f["jaw"]) / 2, spin=f["wheel"])
    q = rad(arm)
    s0 = V((D["arm"]["plane_x"], D["arm"]["pivot_y"] + D["arm"]["length"] * math.cos(q), pz + D["arm"]["length"] * math.sin(q)))
    g = q + rad(D["arm"]["coral_axis_offset"])
    rel = [a - b for a, b in zip(f["ball"], f["hand"])]
    w = s0 + V((rel[0], rel[1] * math.cos(g) - rel[2] * math.sin(g), rel[1] * math.sin(g) + rel[2] * math.cos(g)))
    balls[-1].matrix_world = robot.root.matrix_world @ Matrix.Translation(w * IN)
    side = V((-out.y, out.x, 0))
    kk = ease(x / (3 * BAR // 2))
    mid = p0 + out * lerp(0.40, 0.18, kk) + V((0, 0, lerp(0.86, 1.12, kk)))
    e = mid + side * lerp(-1.75, -2.15, kk) - out * lerp(0.35, 0.80, kk) + V((0, 0, lerp(0.12, 0.28, kk)))
    look_at(e, mid.lerp(balls[-1].matrix_world.translation, 0.35), 38, 3.2, focus=balls[-1].matrix_world.translation, t=t, shake=0.3)
    light(**{**ARENA}, **rimmed(mid - V((0, 0, 0.5)), e, 170, 80, -1))


@shot("processor", 3 * BAR // 2)
def s21(x):
    t = 31.18 + x / FPS * 0.42
    show(SOLO, t)
    c = SOLO.smooth(32.0, 0.05)
    k = x / (3 * BAR // 2)
    e = V((c.x - 1.9, c.y + 1.5, lerp(0.75, 0.62, k)))
    look_at(e, SOLO.smooth(t, 0.12).lerp(V((c.x, c.y - 0.5, 0)), 0.45) + V((0, 0, 0.62)), 32, 4.0, t=t, shake=0.6)
    light(**ARENA, **rimmed(c, e, 150, 80))


@shot("net", 2 * BAR)
def s22(x):
    k = x / (2 * BAR)
    t = 34.15 + (x / FPS) * 0.56
    show(TRAF, t)
    c = TRAF.smooth(35.3, 0.05)
    e = V((c.x - 1.55, c.y - 2.35, 0.42))
    look_at(e, V((lerp(c.x, -0.55, ease(k)), c.y + 0.1, lerp(0.95, 1.95, ease(ramp(k, 0.15, 0.65))))), 24, 5.6, t=t, shake=0.5)
    light(**ARENA, **rimmed(c, e, 220, 90))


def crowd_eye(t, x, n, az, el, dist):
    u = t + x / FPS
    a = rad(az) + rad(6) * (x / n - 0.5)
    return TRAF.smooth(u, 0.30) + V((math.cos(a) * dist, math.sin(a) * dist, el)), TRAF.smooth(u, 0.12)


def crowd(name, t, az, el, dist, lens=30, n=BAR // 2, z=0.62, side=1):
    """Six-robot match. The camera holds one compass angle and is dragged along loosely."""
    @shot(name, n)
    def f(x):
        u = t + x / FPS
        show(TRAF, u)
        c = TRAF.smooth(u, 0.30)
        e, g = crowd_eye(t, x, n, az, el, dist)
        look_at(e, g + V((0, 0, z)), lens, 4.5, t=u, shake=1.0)
        light(**ARENA, **rimmed(c, e, 130, 60, side))


crowd("match 1", 0.4, 140, 1.5, 3.2, 28, BAR)
crowd("match 2", 13.0, 40, 0.5, 2.5, 28)
crowd("match 3", 39.5, 200, 1.5, 3.1, 28)
crowd("match 4", 61.0, 220, 0.5, 2.5, 26)
crowd("match 5", 69.0, 120, 1.5, 3.1, 28)
crowd("match 6", 98.5, 180, 0.5, 2.5, 26)
crowd("match 7", 108.0, 340, 0.8, 2.8, 28)
crowd("match 8", 132.8, 340, 0.8, 2.8, 28, BAR)

LAPSE = (15.0, 145.4)


@shot("whole match", 3 * BAR)
def s31(x):
    x = round(x) + (x - round(x)) * 0.22
    t = lerp(*LAPSE, x / (3 * BAR))
    show(SOLO, t)
    k = ease(x / (3 * BAR))
    a = rad(lerp(-112, -62, k))
    g = V((-REEF_X + lerp(0.1, 0.0, k), 0, 0.55))
    e = g + V((math.cos(a) * 5.0, math.sin(a) * 5.0, 4.6)) * lerp(1.02, 0.90, k)
    look_at(e, g + V((-0.35, 0, 0)), lerp(21, 25, k), 8.0, t=x / FPS)
    light(**{**ARENA, "key": 0.55, "haze": 0})


@shot("ears", BAR)
def s32(x):
    """Recorded cage contact: two pipes push two ears aside and the ears snap shut behind them."""
    t = 0.10 + x / FPS * 0.26
    r, K = RUNS["latch"][0], C
    H, F = K["latch"], r["frames"]
    psi = rad(K["home_from_vertical"] + K["out"])
    px, pz = K["pivot"][0] - K["arm"] * math.sin(psi), K["pivot"][1] - K["arm"] * math.cos(psi)
    clear()
    i = min(len(F) - 2, max(0, int((t - F[0]["t"]) * 480)))
    k = min(1, max(0, (t - F[i]["t"]) * 480))
    mix_ = lambda n: [lerp(p, q, k) for p, q in zip(F[i][n], F[i + 1][n])] if isinstance(F[i][n], list) else lerp(F[i][n], F[i + 1][n], k)
    w = Matrix.Translation((-2.4, -1.2, 0)) @ Matrix.Rotation(rad(35), 4, "Z")
    bx, by, yaw = mix_("base")
    robot.root.matrix_world = w @ Matrix.Translation((bx, by, 0)) @ Matrix.Rotation(yaw, 4, "Z")
    about = lambda ax, az, d: Matrix.Translation((ax * IN, 0, az * IN)) @ Matrix.Rotation(rad(d), 4, "Y") @ Matrix.Translation((-ax * IN, 0, -az * IN))
    robot.pose(P["load"]["Pz"] + 8, J["arm"]["home"], J["intake"]["home"], K["out"])
    hook, tip = about(*K["pivot"], K["out"] - K["home"]), about(px, pz, mix_("head"))
    robot.body["climber_head"].matrix_local = tip @ hook
    for g, sd, which in zip(mix_("gate"), (1, -1), "lr"):
        q = Matrix.Translation(((px + H["ear_x"]) * IN, sd * H["ear_y"] * IN, 0))
        robot.body[f"latch_{which}"].matrix_local = tip @ q @ Matrix.Rotation(rad(-sd * g), 4, "Z") @ q.inverted() @ hook
    c = mix_("cage")
    m = w @ Matrix.Translation(c[:3]) @ Quaternion(c[3:]).normalized().to_matrix().to_4x4()
    held.matrix_world = m @ Matrix.Translation((0, 0, -25.6 * IN))
    c0 = F[0]["cage"]
    link(m @ V((0, 0, -1.4 * IN)), w @ V((c0[0], c0[1], 61.6 * IN)))
    z = pz * IN
    r0 = w @ Matrix.Translation((lerp(F[0]["base"][0], bx, 0.5), 0, 0))
    e, g = r0 @ V((-0.60, lerp(-0.62, -0.54, x / BAR), z + 0.62)), r0 @ V((px * IN - 0.05, 0.0, z))
    look_at(e, g, 54, 4.0, t=t)
    light(exposure=0.35, back=0.25, room=0.03, **{"rim": (120, g + V((0.4, 1.2, 1.6)), g, 0.6), "kick": (40, e + V((0.3, -0.5, 0.8)), g, 0.6), "caustic": caustic(160, g + V((0.4, 0.3, 2.6)), g, x / FPS)})


@shot("lift", 2 * BAR)
def s33(x):
    k = x / (2 * BAR)
    t = 147.62 + x / FPS * 0.36
    show(SOLO, t, drop=lambda c: c[1] in (1, 2) and SOLO.at(*c[2:5]).x > -2.6)
    c = V((-0.30, 1.07, 0))
    e = c + V((-1.75, -2.35, lerp(0.16, 0.34, ease(k))))
    look_at(e, c + V((0.05, 0, lerp(0.42, 0.66, ease(k)))), 32, 4.5, t=t, shake=0.25)
    light(exposure=0.35, key=0.22, back=0.55, ends=0.5, room=0.03, haze=0.005, **{**rimmed(c, e, 210, 60), "caustic": caustic(260 * ease(k), c + V((-0.6, -0.4, 3.0)), c, x / FPS)})


@shot("off the floor", BAR)
def s34(x):
    k = x / BAR
    t = 149.2 + x / FPS * 0.3
    show(SOLO, t, drop=lambda c: c[1] in (1, 2) and SOLO.at(*c[2:5]).x > -2.6)
    c = V((-0.05, 1.07, 0))
    e = c + V((lerp(-1.35, -1.20, k), lerp(-0.95, -1.20, k), 0.07))
    look_at(e, c + V((0.05, 0, 0.23)), 30, 3.5, t=t)
    light(exposure=0.35, key=0.05, back=0.30, room=0.015, haze=0.005, **{**rimmed(c, e, 150, 24), "caustic": caustic(520, c + V((-0.5, -0.6, 1.85)), c + V((-0.2, -0.2, 0)), x / FPS)})


@shot("atoll", 4 * BAR)
def s35(x):
    """Up out of the reef until it is seen from above. The ring of coral is the O."""
    n = 4 * BAR
    t = x / FPS
    show(SOLO, 151.0, drop=lambda c: c[1] in (1, 2))
    robot.root.matrix_world = held.matrix_world = chain.matrix_world = AWAY
    for o in BARGE:
        o.hide_render = True
    k = ease(ramp(x, 0, 2.6 * BAR))
    c = V((-REEF_X, 0, 0))
    el = rad(lerp(14, 90, k))
    az = rad(lerp(-140, -90, k))
    d = lerp(1.9, 9.0, k ** 1.25)
    e = c + V((math.cos(el) * math.cos(az) * d, math.cos(el) * math.sin(az) * d, lerp(1.35, 0.0, k) + math.sin(el) * d))
    up = V((0, 0, 1)).lerp(V((0, 1, 0)), ease(ramp(k, 0.55, 1.0)))
    look_at(e + V((-0.13 * k, 0, 0)), c + V((-0.13 * k, 0, lerp(1.45, 0.0, k))), 36, lerp(4, 11, k), up=up if k > 0.55 else None)
    on = ease(ramp(x, 1.2 * BAR, 2.4 * BAR))
    word([2.2 * out_(ramp(x, b, b + 6), 2) for b in (2.75 * BAR, 2.75 * BAR + 8, 2.75 * BAR + 23, 2.75 * BAR + 30)])
    light(exposure=0.35, key=lerp(0.25, 0.05, on), back=lerp(0.9, 0.05, on), room=lerp(0.06, 0.02, on), haze=0.0, rig=0.0,
          **{"lagoon": (260 * on, c + V((0, 0, 5.2)), c, 0.5), "deep": (900 * on, c + V((0, 0, 8.0)), c, 5.0), "caustic": caustic(900 * lerp(0.35, 1.0, on), c + V((0.4, 0.3, 6.4)), c, t, 0.5, (0.35, 0.95, 1.0)), "rim": (170 * (1 - 0.4 * on), c + V((1.2, 1.6, 5.0)), c + V((0, 0, 1.2)), 0.5)})


@shot("portrait", 3 * BAR)
def s36(x):
    n = 3 * BAR
    t = x / FPS
    clear(coral=False)
    for o in BARGE:
        o.hide_render = True
    k = out_(x / n, 2)
    m = Matrix.Translation((-2.35, 1.05, 0)) @ Matrix.Rotation(rad(-62), 4, "Z")
    robot.root.matrix_world = m
    u = ease(ramp(x, 6, 40))
    robot.pose(lerp(26.72, 77.6, u), lerp(38.1, 1.0, u), J["intake"]["home"])
    q, w, _ = slot(lerp(26.72, 77.6, u), lerp(38.1, 1.0, u))
    HERO.matrix_world = m @ Matrix.Translation(q) @ w.to_track_quat("Z", "X").to_matrix().to_4x4()
    c = m.translation
    e = c + V((lerp(1.35, 1.0, k), -4.05, lerp(0.40, 0.55, k)))
    look_at(e, c + V((lerp(0.72, 0.78, k), 0, lerp(0.92, 1.06, k))), 34, 4.0, focus=c + V((0, -0.3, 0.8)), t=t)
    off = 1 - ease(ramp(x, n - 26, n - 4))
    light(exposure=0.35, back=0.55 * off, room=0.03 * off, ends=0.5 * off, haze=0.0016, **{"rim": (330 * off, c + V((-0.9, 2.3, 2.9)), c + V((0, 0, 0.9)), 0.8), "kick": (85 * off, c + V((2.6, -1.6, 2.2)), c + V((0, 0, 0.8)), 1.2), "caustic": caustic(200 * off, c + V((0.4, -0.6, 3.6)), c, t)})


STARTS, TOTAL = [], 0
for _, n, _ in SHOTS:
    STARTS.append(TOTAL)
    TOTAL += n
if MODE == "list":
    for (name, n, _), a in zip(SHOTS, STARTS):
        print(f"SHOT {a:5d} {a + n - 1:5d} {n:4d} {a / BAR:6.2f} {name}")
    print("TOTAL", TOTAL, TOTAL / FPS)
    (HERE / "shots.json").write_text(json.dumps([dict(name=name, start=a, frames=n) for (name, n, _), a in zip(SHOTS, STARTS)]))
    sys.exit(0)


def pick():
    """Search the six-robot match for lively seconds with a clear line of sight. Prints the best camera for each."""
    from mathutils.bvhtree import BVHTree
    vs, ps = [], []
    for o in ob:
        if o.type == "MESH" and o.name.startswith("static") and not any(k in o.name for k in ("carpet", "tape", "net")):
            n0 = len(vs)
            vs += [o.matrix_world @ v.co for v in o.data.vertices]
            ps += [[n0 + i for i in q.vertices] for q in o.data.polygons]
    tree = BVHTree.FromPolygons(vs, ps)
    F, out = TRAF.F, []
    for t10 in range(5, 1455, 5):
        t = t10 / 10
        i = int((t + 0.5) * 60)
        me, foes = TRAF.pos[i], [TRAF.at(*r[:3]) for r in F[i]["robots"][1:]]
        close = sorted((q - me).length for q in foes)
        speed = sum((TRAF.pos[j + 6] - TRAF.pos[j]).length for j in range(i - 30, i + 30, 6))
        acts = [a for a in TRAF.acts if t + 0.1 < a < t + 0.8]
        base_ = 2.0 * sum(q < 1.7 for q in close) + sum(q < 3 for q in close) * 0.5 + min(speed, 2.5) * 0.8 + 1.5 * len(acts)
        if base_ < 3:
            continue
        best = (-9,)
        for az in range(0, 360, 20):
            for el, dist in ((0.5, 2.5), (0.9, 2.8), (1.6, 3.2)):
                v = 0.0
                for x in (0, 7, 15, 22, 29):
                    e, g = crowd_eye(t, x, 30, az, el, dist)
                    if abs(e.x) > 8.1 or abs(e.y) > 3.75 or tree.find_nearest(e, 0.40)[0] is not None:
                        v -= 3
                        continue
                    d = (g + V((0, 0, 0.6)) - e).normalized()
                    r = d.cross(V((0, 0, 1))).normalized()
                    for q in (V((0, 0, 0.2)), V((0, 0, 0.7)), V((0, 0, 1.2)), r * 0.35 + V((0, 0, 0.4)), r * -0.35 + V((0, 0, 0.4))):
                        w = g + q - e
                        v += 0.2 if tree.ray_cast(e, w.normalized(), w.length - 0.5)[0] is None else -0.35
                    for a in (-0.42, -0.2, 0, 0.2, 0.42):  # nothing in the lens
                        for b in (-0.2, 0.0):
                            v -= 0.12 * (tree.ray_cast(e, (d + r * a + V((0, 0, b))).normalized(), 1.3)[0] is not None)
                    j = int((t + x / FPS) * 60)
                    for p in (TRAF.at(*z[:3]) for z in F[j]["robots"][1:]):
                        w = p - e
                        ahead = w.dot(d)
                        if (V((w.x, w.y)).length) < 1.0:
                            v -= 1.5
                        elif ahead > 0 and abs(w.dot(r)) < ahead * 0.5:
                            v += 0.12
                            if ahead < (g - e).length and abs(w.dot(r)) < 0.5:
                                v -= 0.8
                best = max(best, (v, az, el, dist))
        out.append((base_ + best[0] * 1.2, t, *best, round(speed, 1), [round(q, 1) for q in close[:2]], acts))
    out.sort(reverse=True)
    kept = []
    for o in out:
        if all(abs(o[1] - k[1]) > 4 for k in kept):
            kept.append(o)
    for o in kept[:22]:
        print("PICK", f"{o[0]:.1f} t={o[1]} vis={o[2]:.1f} az={o[3]} el={o[4]} d={o[5]} path={o[6]}m near={o[7]} acts={o[8]}", flush=True)


def tick(scene, *_):
    f = scene.frame_current + scene.frame_subframe
    n = min(TOTAL - 1, max(0, math.floor(f + 0.5)))  # blur samples stay inside the shot being exposed
    i = max(j for j, a in enumerate(STARTS) if a <= n)
    word([0, 0, 0, 0])
    for o in signs.values():
        o.hide_render = True
    for o in GRIP + BARGE:
        o.hide_render = False
    SHOTS[i][2](f - STARTS[i])


if MODE == "pick":
    pick()
    sys.exit(0)
if MODE == "signs":
    """Where can each level name stand and still be read? Counts clear rays to a grid over the letters."""
    names = [q[0] for q in SHOTS]
    for text in ("L4", "L3", "L2", "L1"):
        i = names.index(text)
        hits = {}
        for x in (18, 23, 28):
            tick_ = SHOTS[i][2]
            tick_(x)
            for o in signs.values():
                o.location.z = -50
            bpy.context.view_layer.update()
            dg = bpy.context.evaluated_depsgraph_get()
            e, look = V(s["eye"]), V(s["tgt"])
            c = SHOTS[i][2].spot(x)
            for deep in [q / 20 for q in range(-40, -23, 1)]:
                for along in (-0.8, -0.6, -0.4, -0.2, 0.0, 0.2, 0.4, 0.6, 0.8):
                    for z in [q / 20 for q in range(15, 41, 2)]:
                        g = c((deep, along, z))
                        d = V((e.x - g.x, e.y - g.y, 0)).normalized()
                        r = V((-d.y, d.x, 0))
                        ok, n = 0, 0
                        for u in (-0.27, -0.16, -0.05, 0.07, 0.17, 0.27):
                            for v in (-0.2, -0.07, 0.07, 0.2):
                                w = g + r * u + V((0, 0, v)) - e
                                f_ = (look - e).normalized()
                                rt = f_.cross(V((0, 0, 1))).normalized()
                                up_ = rt.cross(f_)
                                k = w.dot(f_)
                                sx, sy = w.dot(rt) / k * cam.data.lens / 18, w.dot(up_) / k * cam.data.lens / 10.125
                                n += 1
                                if abs(sx) < 0.88 and abs(sy) < 0.86:
                                    ok += not s.ray_cast(dg, e, w.normalized(), distance=w.length - 0.02)[0]
                        hits.setdefault((deep, along, z), []).append(ok / n)
        best = sorted(((min(v) + sum(v) / 3, k, [round(q, 2) for q in v]) for k, v in hits.items()), reverse=True)[:4]
        for b in best:
            print("SIGN", text, round(b[0], 2), b[1], b[2], flush=True)
    sys.exit(0)

bpy.app.handlers.frame_change_pre.clear()
bpy.app.handlers.frame_change_pre.append(tick)
s.render.resolution_x, s.render.resolution_y = [int(v) for v in OPT.get("res", "1920x1080").split("x")]
s.render.engine = "CYCLES"
pr = bpy.context.preferences.addons["cycles"].preferences
for kind_ in ("OPTIX", "CUDA", "METAL"):
    try:
        pr.compute_device_type = kind_
        pr.get_devices()
        if any(d.type == kind_ for d in pr.devices):
            break
    except TypeError:
        continue
for d in pr.devices:
    d.use = d.type != "CPU"
print("DEVICE", pr.compute_device_type, [d.name for d in pr.devices if d.use], flush=True)
c_ = s.cycles
c_.device, c_.samples = "GPU", int(OPT.get("samples", 64))
c_.use_adaptive_sampling, c_.adaptive_threshold = True, float(OPT.get("thr", 0.015))
c_.use_denoising, c_.denoiser, c_.denoising_input_passes, c_.denoising_prefilter = True, "OPENIMAGEDENOISE", "RGB_ALBEDO_NORMAL", "ACCURATE"
c_.denoising_use_gpu = True
c_.max_bounces, c_.diffuse_bounces, c_.glossy_bounces, c_.transmission_bounces, c_.transparent_max_bounces, c_.volume_bounces = 7, 3, 4, 2, 16, 0
c_.caustics_reflective = c_.caustics_refractive = False
c_.sample_clamp_indirect, c_.sample_clamp_direct = 4.0, 30.0
c_.use_light_tree = True
s.render.use_persistent_data = True
s.render.use_motion_blur, s.render.motion_blur_shutter = OPT.get("blur", "1") == "1", 0.5
s.render.film_transparent = False
OUT = Path(args[1])
OUT.mkdir(parents=True, exist_ok=True)
s.render.image_settings.file_format = "JPEG" if OPT.get("fmt", "jpg") == "jpg" else "PNG"
s.render.image_settings.quality = 97
print(f"BUILT {time.time() - T0:.1f} s", flush=True)
if MODE == "still":
    for f in args[2:]:
        s.frame_start = s.frame_end = int(f)
        s.render.filepath = str(OUT / "#####")
        t = time.time()
        bpy.ops.render.render(animation=True)
        print(f"FRAME {f} {time.time() - t:.2f} s", flush=True)
else:
    s.frame_start, s.frame_end = int(args[2]), int(args[3])
    s.frame_step = int(args[4]) if len(args) > 4 else 1
    s.render.filepath = str(OUT / "#####")
    t = time.time()
    bpy.ops.render.render(animation=True)
    n = (s.frame_end - s.frame_start) // s.frame_step + 1
    print(f"DONE {n} frames {time.time() - t:.1f} s, {(time.time() - t) / n:.2f} s each", flush=True)
