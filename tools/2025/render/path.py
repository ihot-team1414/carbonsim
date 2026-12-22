"""Follow one coral through the robot, carpet to L4.

blender -b -P path.py -- still          ghosted overview with every stage of the path
blender -b -P path.py -- film [step]    frames to output/2025/frames/path, slow motion through the intake
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
from scene import *

J, P, A = D["joints"], D["poses"], D["arm"]
I = J["intake"]
PATH = [Vector((x, 0, z)) for x, z in I["coral_path"]]
UP = I["home"]
R_CORAL, R_ROLL = 2.25, 0.6875


def rollers(angle):
    px, pz = I["pivot"]
    c, s = math.cos(math.radians(angle)), math.sin(math.radians(angle))
    return [(px + (x - px) * c - (z - pz) * s, pz + (x - px) * s + (z - pz) * c) for x, z in I["rollers_floor"]]


def float_angle(c):
    """Lowest intake angle that squeezes the coral no more than 0.2 in."""
    t = I["float"][0]
    while t < I["float"][1] + 4:
        if min(math.hypot(x - c.x, z - c.z) for x, z in rollers(t)) >= R_CORAL + R_ROLL - 0.2:
            return t
        t += 0.05
    return t


SEG = [(b - a).length for a, b in zip(PATH, PATH[1:])]
LEN = sum(SEG)


def along(s):
    for a, b, l in zip(PATH, PATH[1:], SEG):
        if s <= l:
            return a.lerp(b, s / l)
        s -= l
    return PATH[-1].copy()


def trap(a, b, v, acc, t):
    """Position on a trapezoidal move, and its duration."""
    d = abs(b - a)
    sgn = 1 if b >= a else -1
    ta = min(v / acc, math.sqrt(d / acc))
    vp = acc * ta
    T = d / vp + ta if vp else 0
    if t >= T:
        return b, T
    if t < ta:
        x = acc * t * t / 2
    elif t < T - ta:
        x = acc * ta * ta / 2 + vp * (t - ta)
    else:
        x = d - acc * (T - t) ** 2 / 2
    return a + sgn * x, T


E_, M_ = J["elevator"], J["arm"]


def state(t):
    """Everything at real time t: Pz, arm, intake, coral centre and axis in the robot frame (inches)."""
    roll_in, t1 = 0.22, 0.22 + LEN / I["coral_speed"]
    pz, arm, down = P["hover"]["Pz"], -111.0, True
    axis = Vector((0, 1, 0))
    if t < roll_in:
        c = PATH[0] + Vector(((roll_in - t) * 95, 0, 0))
        return pz, arm, I["floor"], c, axis, "rolling"
    if t < t1:
        c = along((t - roll_in) * I["coral_speed"])
        a = float_angle(c) if c.x > 15.5 else I["floor"]
        return pz, arm, a, c, axis, "intake"
    t -= t1
    fold = trap(I["floor"], UP, I["v"], I["a"], t)[0]
    pz, T = trap(P["hover"]["Pz"], P["load"]["Pz"], E_["v"], E_["a"], t)
    if t < T + 0.06:
        return pz, arm, fold, PATH[-1], axis, "dock"
    s = t - T - 0.06
    pz = trap(P["load"]["Pz"], P["L4"]["Pz"], E_["v"], E_["a"], s)[0]
    arm, _ = trap(-111, P["L4"]["arm"], M_["v"], M_["a"], max(0, s - 0.17))
    Tl = max(trap(P["load"]["Pz"], P["L4"]["Pz"], E_["v"], E_["a"], 0)[1], 0.17 + trap(-111, P["L4"]["arm"], M_["v"], M_["a"], 0)[1]) + 0.12
    c, m, _ = slot(pz, arm)
    if s < Tl:
        return pz, arm, fold, c / IN, m, "lift"
    e = s - Tl
    push = min(e * 12 * 12, 6.6)
    drop = max(0.0, e - 6.6 / 144)
    c, m, _ = slot(P["L4"]["Pz"], P["L4"]["arm"])
    c = c / IN + m * push
    seat = Vector((A["plane_x"], 14 + BUMP + 2.0, 66.4))
    if drop > 0:  # released: it falls and swings upright on the pipe
        k = min(1.0, (drop / 0.2) ** 2)
        c = c.lerp(seat, k)
        m = m.lerp(Vector((0, 0, -1)), min(1.0, drop / 0.17)).normalized()
    pz = trap(P["L4"]["Pz"], P["hover"]["Pz"], E_["v"], E_["a"], max(0, drop - 0.3))[0]
    arm = trap(P["L4"]["arm"], -111, M_["v"], M_["a"], max(0, drop - 0.3))[0]
    return pz, arm, UP, c, m, "score"


def put(o, c, axis):
    o.matrix_world = Matrix.Translation(Vector(c) * IN) @ Vector(axis).to_track_quat("Z", "X").to_matrix().to_4x4()


def reef():
    """One reef from the official CAD, a face turned to the scoring side of a robot at the origin."""
    keep = []
    for o in field(algae_=False):
        if o.type != "MESH":
            continue
        c = Vector(o["c"])
        if math.hypot(c.x + REEF_X, c.y) < 1.0 and not o.hide_render:
            keep.append(o)
        else:
            bpy.data.objects.remove(o)
    bpy.data.objects.remove(bpy.data.objects["floor"])
    plane(60, 0, carpet())
    bpy.context.view_layer.update()
    # the face that looks along +x turns to look along -y; the branch lands on the arm plane
    m = Matrix.Translation(((A["plane_x"] - 6.47) * IN, (14 + BUMP + 32.75) * IN, 0)) @ Matrix.Rotation(-math.pi / 2, 4, "Z") @ Matrix.Translation((REEF_X, 0, 0))
    for o in keep:
        o.matrix_world = m @ o.matrix_world


def trail(points, name="trail", radius=0.35, colour=(1.0, 0.33, 0.03)):
    cu = bpy.data.curves.new(name, "CURVE")
    cu.dimensions, cu.bevel_depth, cu.bevel_resolution = "3D", radius * IN, 4
    sp = cu.splines.new("POLY")
    sp.points.add(len(points) - 1)
    for p, q in zip(sp.points, points):
        p.co = (*(Vector(q) * IN), 1)
    o = bpy.data.objects.new(name, cu)
    bpy.context.scene.collection.objects.link(o)
    cu.materials.append(material(name, colour, 0.4, 0, 1, 1.2))
    return o


def lights():
    world(0.45)
    area((3.5, -2.0, 3.8), (0, 0, 0.6), 2.5, 300)
    area((2.5, 3.5, 3.5), (0, 0.4, 1.0), 2.0, 180, (1, 0.94, 0.86))
    area((-3.0, 0.5, 3.2), (0, 0, 0.8), 2.0, 160, (0.8, 0.88, 1))


def ghost(robot, alpha):
    """Fade everything but the parts that touch the coral."""
    for b, e in robot.body.items():
        if b.startswith(("intake_rollers", "ee_wheels")):
            continue
        for o in e.children:
            for s in o.material_slots:
                m = s.material.copy()
                p = m.node_tree.nodes["Principled BSDF"]
                p.inputs["Alpha"].default_value = min(alpha, p.inputs["Alpha"].default_value)
                s.material = m


def end_time():
    t = 0.0
    while state(t)[5] != "score":
        t += 1 / 240
    return t


def still():
    reset(samples=96, res=(2000, 1300))
    lights()
    reef()
    ts = end_time()
    r = Robot(ROOT / "output/2025/robot-bodies.glb")
    r.pose(P["L4"]["Pz"], P["L4"]["arm"], I["floor"])
    ghost(r, 0.30)
    pts, t = [], 0.0
    while t < ts + 0.32:
        pts.append(state(t)[3])
        t += 1 / 240
    trail(pts, radius=0.22)
    marks = [0.02, 0.25, 0.32, 0.375, 0.44, 0.5]
    t0 = 0.22 + LEN / I["coral_speed"]
    marks += [t0, t0 + 0.42, t0 + 0.55, t0 + 0.68, t0 + 0.85, ts - 0.02, ts + 0.3]
    for i, t in enumerate(marks):
        _, _, _, c, m, _ = state(t)
        o = coral(f"g{i}")
        k = i / (len(marks) - 1)
        o.data.materials.clear()
        o.data.materials.append(material(f"ghost{i}", (0.90 - 0.75 * k, 0.16 + 0.22 * k, 0.02 + 0.65 * k), 0.45, 0, 1))
        put(o, c, m)
    camera((4.1, -1.7, 1.75), (0.16, 0.27, 0.98), 42)
    out = ROOT / "output/2025/renders"
    out.mkdir(parents=True, exist_ok=True)
    shoot(out / "coral-path.png")


def film(step=1):
    s = reset("BLENDER_EEVEE_NEXT", 20)
    lights()
    reef()
    r = Robot(ROOT / "output/2025/robot-bodies.glb")
    o = coral()
    cam = camera((2, -2, 1), (0, 0, 0.5), 40)
    out = ROOT / "output/2025/frames/path"
    out.mkdir(parents=True, exist_ok=True)
    slow_end = 0.22 + LEN / I["coral_speed"] + 0.1
    t, frame_, pts, eye, tgt, line = 0.0, 0, [], None, None, None
    stop = end_time() + 0.95
    while t < stop:
        pz, arm, ang, c, m, phase = state(t)
        r.pose(pz, arm, ang)
        put(o, c, m)
        pts.append(Vector(c))
        k = min(1, max(0, (t - slow_end) / 0.75))
        k = k * k * (3 - 2 * k)
        e = Vector((1.75, -1.15, 0.62)).lerp(Vector((2.55, -1.9, 1.75)), k)
        g = Vector((0.36, 0, 0.24)).lerp(Vector((0.0, 0.25, 1.22)), k)
        aim(cam, e, g)
        cam.data.lens = 40 - 6 * k
        if frame_ % step == 0:
            if line:
                bpy.data.objects.remove(line)
            if len(pts) > 2:
                line = trail(pts[-260:], radius=0.16)
            s.render.filepath = str(out / f"{frame_ // step:04d}.png")
            bpy.ops.render.render(write_still=True)
        # 60 fps: one sixth speed through the intake, then half speed
        t += (1 / 60) * (1 / 6 if t < slow_end else 1 / 2)
        frame_ += 1
    print("frames", frame_)


args = sys.argv[sys.argv.index("--") + 1 :]
if args[0] == "still":
    still()
else:
    film(int(args[1]) if len(args) > 1 else 1)
