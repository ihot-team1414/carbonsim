"""02 floor intake. Two rollers and a plate take a coral off the carpet, hold it, fold and hand it over.

The lower roller K is fixed to the intake. The front roller A hangs on two sprung arms. Once a coral is
past both it sits in a pocket: K below, the back plate behind, a hood above and A in front. The intake
then folds about the front rail and the same two rollers feed the coral up into the end effector.
Nothing on the chassis touches the coral. Positions come from design.json, which physics/layout.py writes.
"""

from base import *
from lift import RAILS

J = D["joints"]["intake"]
PX, PZI = J["pivot"]
K, A, H = tuple(J["K"]), tuple(J["A"]), tuple(J["hinge"])  # lower roller, front roller, its hinge: x, z in the floor pose
BK, (HOOD, SLOPE), (GX, GY) = J["plate_x"], J["hood"], J["guide"]
CK = J["cheek_y"]  # inner faces of the cheeks
SW = 10.2  # inner faces of the swing arms
POST_Y = 7.1  # the pivot stands on two posts just inside the swerve modules
Y = (0, 1, 0)
FOLD = turn((PX, 0, PZI), (0, -1, 0), J["home"])  # floor pose to the handover pose
T1 = (BK - 0.75, 7.33)  # 2x1 behind the back plate, over the bumper
J2 = (H[0] + 0.25, H[1] - math.sqrt(1.5**2 - 0.25**2))  # countershaft that turns K the other way
MR = (H[0] - 1.1, H[1] + math.sqrt(1.2**2 - 1.1**2))  # roller motor
M_ = (9.25, 5.15)  # pivot gearbox
LANE1, LANE2 = CK + 0.32, SW + 0.33  # belt lanes outboard of the right cheek

htd = lambda n: n * 5 / 25.4 / 2 / math.pi


@lru_cache(None)
def pulley(n, w=0.42):
    p = Point(0, 0).buffer(htd(n) - 0.03, quad_segs=QUAD).difference(ngon(0.501))
    f = Point(0, 0).buffer(htd(n) + 0.06, quad_segs=QUAD).difference(ngon(0.501))
    s = compound([extrude(p, w), extrude(f, 0.03), moved(extrude(f, 0.03), shift(z=w - 0.03))])
    return Part(f"HTD5 {n}T {w:g} hex", f"{n}T HTD5 pulley, 1/2 hex bore", s, BK_, source="WCP", mass=0.015 + 0.0011 * n * w / 0.42)


BK_ = "black aluminium"


@lru_cache(None)
def big_bearing():
    return Part("1 in ID bearing", "1 in ID x 1.5 in OD sealed bearing", pipe((0, 0, 0), (0, 0, 0.25), 1.5, 1.0), "steel", source="WCP", mass=0.05)


def belt(name, centres, w=0.35):
    span = sum(math.dist(a[:2], b[:2]) for a, b in zip(centres, centres[1:] + centres[:1])) + 2 * math.pi * centres[0][2]
    return Part(f"HTD5 belt {name}", "HTD 5 mm belt, 9 mm wide", loop(centres, 0.13, w), "belt", source="WCP", mass=0.0021 * span)


def wheel_rows(name):
    """(kind, y) for each wheel. f grips, < pushes right, > pushes left."""
    p, n = J["wheels"][name], len(J["wheels"][name])
    return [(c, (i - (n - 1) / 2) * J["pitch"]) for i, c in enumerate(p) if c != "."]


def live_roller(name, p, reach, sense):
    """1/2 in hex shaft with the 2 in wheels the physics settled on."""
    g = Asm(f"02 Roller {name}", f"roller_{name}")
    x, z = p
    r0, l0 = reach
    g.add(hexbar(round(l0 - r0, 3)), frame((x, r0, z), Y))
    edges = [-CK + 0.05]
    for c, y in wheel_rows(name):
        w = 0.5 if c == "f" else 0.98
        g.add(flexwheel(2.0, 0.5) if c == "f" else vectorwheel(sense if c == "<" else -sense), frame((x, y - w / 2, z), Y))
        edges += [y - w / 2, y + w / 2]
    edges.append(CK - 0.05)
    for a, b in zip(edges[::2], edges[1::2]):
        for lo, hi in ((a, -0.17), (0.17, b)) if name == "K" and a < 0 < b else ((a, b),):
            if hi - lo > 0.1:
                g.add(spacer(round(hi - lo - 0.02, 2), 0.52, 0.64), frame((x, lo + 0.01, z), Y))
    for y, d in ((r0, -1), (l0, 1)):
        g.add(bhcs(0.75), frame((x, y, z), (0, d, 0)))
    return g


def build(asm):
    pivots(asm)
    cassette(asm)
    cameras(asm)


# ---------------------------------------------------------------- pivot, on the front rail
def pivots(asm):
    a = asm.sub("02 Intake pivots", "chassis")
    x1 = HX - 1  # rear face of the front rail
    rail_h = [(x, 2.75, 0.201) for x in (8.6, 10.4, 12.4)]
    post_h = [(12.5, 5.0, 0.201), (13.5, 5.0, 0.201), (12.4, 6.15, 0.201), (13.6, 6.15, 0.201)]
    prof = soften(unary_union([hull(disc((PX, PZI), 2.1), disc((12.45, 4.4), 1.0), disc((13.55, 4.4), 0.86)), hull(disc((12.4, 5.6), 0.9), disc((8.5, 2.75), 0.9), disc((13.4, 2.75), 1.1), disc((13.5, 5.0), 0.9))]).intersection(rect(0, x1 - 0.02, 1.8, 20, 0)), 0.2)
    core = [(PX, PZI, 1.5, 0.28)] + rail_h + post_h
    M = M_
    drive_posts = [(M[0] - 1.3, M[1] - 0.55), (M[0] + 0.95, M[1] + 1.35), (M[0] + 1.4, M[1] - 0.9)]
    side = flat("0210", "Intake pivot gusset", prof, 0.25, AL, core, span=2.4)
    big = soften(unary_union([prof, hull(*[disc(q, 0.85) for q in drive_posts], disc(M, 1.7), disc((11.5, 4.0), 1.4))]), 0.2)
    host = flat("0211", "Intake pivot gusset, drive side", big, 0.25, AL, core + [(*M, 1.125, 0.2)] + [(*q, 0.201) for q in drive_posts], span=2.4)
    for s in (1, -1):
        beam(a, "0212", "Front longitudinal rail", (RAILS[1] + 0.5, s * POST_Y, 2.75), (x1, s * POST_Y, 2.75), (0, 0, 1), wall=0.0625)
        beam(a, "0213", "Intake pivot post", (13.0, s * POST_Y, 3.75), (13.0, s * POST_Y, PZI + 0.72), (1, 0, 0), plugs=(1, 0), holes=(("a", PZI - 3.75, PX - 13.0, 1.05),))
        for y, d in ((s * (POST_Y + 0.5), s), (s * (POST_Y - 0.5), -s)):
            p = host if s > 0 and d < 0 else side
            a.add(p, on_y(y + 0.25 if d > 0 else y))
            a.add(big_bearing(), frame((PX, y, PZI), (0, d, 0)))
        for x, z, _ in rail_h + post_h:
            a.add(shcs(1.75), frame((x, s * (POST_Y + 0.75), z), (0, s, 0)))
            a.add(locknut(), frame((x, s * (POST_Y - 0.75 - 0.23), z), (0, s, 0)))
    # X44, 20:1 planetary, 12:30 #35 on the torque tube = 50:1. One gearbox turns both cheeks through the tube
    st, yc = (5, 4), 5.0
    ring = [(M[0] + 0.7 * dx, M[1] + 0.7 * dz, 0.201, 0.08) for dx in (1, -1) for dz in (1, -1)]
    a.add(flat("0214", "Intake gearbox plate", hull(disc(M, 2.6), *[disc(q, 0.85) for q in drive_posts]), 0.25, AL, [(*M, 1.0, 0.3)] + [(*q, 0.201) for q in drive_posts] + ring, pocket=False), on_y(yc + 0.25))
    for q in drive_posts:
        post(a, (q[0], yc + 0.25, q[1]), (q[0], POST_Y - 0.75, q[1]))
    y0 = yc - planetary_length(st)
    a.add(planetary(st), frame((M[0], y0, M[1]), Y, (1, 0, 0)))
    a.add(x44(), frame((M[0], y0, M[1]), Y, (0, 0, 1)))
    a.add(bearing("1/2"), frame((M[0], POST_Y - 0.75, M[1]), (0, -1, 0)))
    ys = yc + 0.55
    a.add(sprocket(12, 0.375, mat="steel"), frame((M[0], ys, M[1]), Y))
    r12, r36 = [0.375 / 2 / math.sin(math.pi / n) for n in (12, 30)]
    a.add(Part("chain #35 intake", "#35 chain loop, intake final stage", loop([(*M, r12), (PX, PZI, r36)], 0.33, 0.19), "black steel", source="WCP", mass=0.3), on_y(ys + 0.18))


# ---------------------------------------------------------------- moving intake, drawn in the floor pose
def swing_points():
    """Spring lug on the arm, spring hook and travel pin on the cheek. The pull line passes below the hinge, so it presses A down."""
    h, u = V(H), unit(V(A) - V(H))
    n = V((-u[1], u[0]))  # up and forward
    return h + u * 3.3 - n * 1.45, h - u * 0.9 - n * 1.75, turn2(h + u * 2.3, h, 14)


def turn2(p, c, deg):
    a = math.radians(deg)
    d_ = V(p) - V(c)
    return V(c) + V((d_[0] * math.cos(a) - d_[1] * math.sin(a), d_[0] * math.sin(a) + d_[1] * math.cos(a)))


def cassette(asm):
    a = Asm("02 Intake", "intake")
    asm.add(a, FOLD)
    lug, hook, pin = swing_points()
    hood = lambda x: HOOD + SLOPE * (x - BK)
    tilt, reach = math.atan(SLOPE), 2.35
    T2 = (BK - 0.1 + reach * math.cos(tilt) - 0.755 * math.sin(tilt), HOOD + 0.02 + reach * math.sin(tilt) + 0.755 * math.cos(tilt))  # 1x1 on top of the hood
    body = unary_union([hull(disc((PX, PZI), 2.65), disc(T1, 2.2), disc(H, 1.9), disc(MR, 1.3)), hull(disc(T1, 2.2), disc(H, 1.9), disc(T2, 1.6), disc((BK + 2.3, 7.4), 1.2)),
                        hull(disc((BK + 1.0, 7.2), 1.9), disc(K, 1.75), disc((BK + 2.2, 6.9), 1.2)), hull(disc(H, 1.8), disc(pin, 0.8), disc(T2, 1.4)), hull(disc(hook, 0.8), disc(H, 1.6))])
    clear = Polygon([(0, 6.22), (BK - 0.27, 6.22), (BK - 0.27, -5), (60, -5), (60, 40), (0, 40)])
    ring = [(PX + 1.0 * math.cos(t), PZI + 1.0 * math.sin(t), 0.201, 0.1) for t in np.arange(6) * math.pi / 3 + 0.3]
    ends = [(T1[0], T1[1] + o, 0.201) for o in (-0.5, 0.5)] + [(*T2, 0.201)]
    guide_h = [(BK + 0.75, 5.0, 0.201), (GX - 0.9, 6.6, 0.201)]
    core = [(PX, PZI, 1.02, 0.4)] + ring + ends + [(*K, 1.125, 0.2), (*H, 1.125, 0.2)] + [(*hook, 0.201), (*pin, 0.201)] + guide_h
    cheek = soften(body.intersection(clear), 0.3)
    left = flat("0201", "Intake cheek", cheek, 0.25, AL, core, span=2.7)
    right = flat("0202", "Intake cheek, drive side", cheek, 0.25, AL, core + [(*J2, 1.125, 0.18)], span=2.7)
    for s in (1, -1):
        a.add(left if s > 0 else right, on_y(CK + 0.25 if s > 0 else -CK))
        for x, z, _ in ends:
            a.add(shcs(0.625), frame((x, s * (CK + 0.25), z), (0, s, 0)))
        for q in (K, H):
            a.add(bearing("1/2"), frame((q[0], s * CK, q[1]), (0, -s, 0)))
    beam(a, "0203", "Intake main cross tube", (T1[0], -CK, T1[1]), (T1[0], CK, T1[1]), (0, 0, 1), wall=0.0625, holes=())
    beam(a, "0204", "Intake hood cross tube", (T2[0], -CK, T2[1]), (T2[0], CK, T2[1]), (-math.sin(tilt), 0, math.cos(tilt)), w=1, wall=0.0625, pitch=1)
    # torque tube: one tube through both cheeks, so the two sides cannot fold unevenly
    a.add(part("0205", "Intake torque tube, 1 in OD x 1/8 wall 7075", pipe((0, 0, 0), (0, 0, 2 * CK + 0.5), 1.0, 0.75), "6061 tube", "lathe"), frame((PX, -CK - 0.25, PZI), Y))
    six = [(math.cos(t), math.sin(t)) for t in np.arange(6) * math.pi / 3 + 0.3]
    hub = part("0206", "Torque tube hub, billet, cross-bolted", cut(fuse(cyl((0, 0, 0), (0, 0, 0.35), 2.6), cyl((0, 0, 0), (0, 0, 1.1), 1.6)), cyl((0, 0, -1), (0, 0, 2), 1.0), cyl((-2, 0, 0.75), (2, 0, 0.75), 0.201), *[cyl((x, z, -1), (x, z, 2), 0.159) for x, z in six]), AL, "mill")
    from cots import _teeth

    r36 = 0.375 / 2 / math.sin(math.pi / 30)
    sp = _teeth(30, r36 + 0.11, r36 - 0.1, (0.09, 0.27)).difference(disc((0, 0), 1.02))
    for t in np.arange(6) * math.pi / 3:
        sp = sp.difference(disc((0.72 * math.cos(t), 0.72 * math.sin(t)), 0.201)).difference(disc((1.3 * math.cos(t + 0.52), 1.3 * math.sin(t + 0.52)), 0.42))
    drive = part("0207", "Torque tube sprocket hub, billet, cross-bolted", cut(cyl((0, 0, 0), (0, 0, 0.6), 1.75), cyl((0, 0, -1), (0, 0, 2), 1.0), cyl((-2, 0, 0.35), (2, 0, 0.35), 0.201)), AL, "mill")
    ys = 5.55
    a.add(Part("30T #35 plate", "30T #35 plate sprocket, bolted", extrude(sp, 0.168), AL, source="WCP"), frame((PX, ys, PZI), Y))
    a.add(drive, frame((PX, ys, PZI), (0, -1, 0)))
    for s in (1, -1):
        a.add(hub, frame((PX, s * CK, PZI), (0, -s, 0), (1, 0, 0)))
        for x, z, *_ in ring:
            a.add(shcs(0.5), frame((x, s * (CK + 0.25), z), (0, s, 0)))
    pocket(a, hood, tilt)
    rollers(asm, a)
    swing(asm, lug, hook, pin, a)


def pocket(a, hood, tilt):
    """Smoked polycarbonate: back plate, hood and two angled side guides that slide a coral to the middle."""
    wide = 2 * CK - 0.06
    slots = lambda y0, y1, xs: [rect(x - 0.9, x + 0.9, y0, y1, 0.3) for x in xs]
    xs = np.linspace(-6.6, 6.6, 6)
    z0 = K[1] + 1.45
    tongue = rect(-0.62, 0.62, 1.55, z0 + 0.5, 0.15)  # reaches down to the centre bearing of roller K
    back = unary_union([rect(-wide / 2, wide / 2, z0, HOOD - 0.02, 0.15), tongue])
    bolts = [(y, z, 0.201) for y in (-8.5, -5.3, 0, 5.3, 8.5) for z in (T1[1] - 0.5,)]
    khole = [(y, z, 0.201) for y in (-0.38, 0.38) for z in (2.0, 3.4)]
    a.add(flat("0230", "Pocket back plate", back, 0.25, PC, bolts + khole, pocket=False, slots=slots(z0 + 0.45, T1[1] - 1.35, xs)), on_x(BK - 0.25))
    for y, z, _ in bolts:
        a.add(shcs(0.5), frame((BK, y, z), (1, 0, 0)))
    # centre bearing: half the free span makes the lower roller eight times stiffer
    hang = part("0231", "Roller K centre bearing block, billet", cut(fuse(box(BK, BK + 0.22, -0.62, 0.62, 1.62, 3.75), extrude_y(hull(disc(K, 1.6), disc((BK + 0.47, 2.1), 0.9)), -0.16, 0.16)), cyl((K[0], -1, K[1]), (K[0], 1, K[1]), 1.125), *[cyl((0, y, z), (60, y, z), 0.159) for y, z, _ in khole]), AL, "mill")
    a.add(hang)
    a.add(bearing("1/2"), frame((K[0], -0.16, K[1]), Y))
    for y, z, _ in khole:
        a.add(shcs(0.375), frame((BK - 0.25, y, z), (-1, 0, 0)))
    u, n = V((math.cos(tilt), 0, math.sin(tilt))), V((-math.sin(tilt), 0, math.cos(tilt)))
    F = frame((BK - 0.1, 0, HOOD + 0.02), n, Y)  # local x is robot y, local y runs back along the hood
    top = rect(-wide / 2, wide / 2, -3.1, 0.0, 0.15)
    hb = [(y, -2.35, 0.201) for y in (-8.5, -5.3, 0, 5.3, 8.5)]
    eyes = [(y, -1.05, 0.9) for y in (-4.0, 4.0)]
    a.add(flat("0232", "Pocket hood", top, 0.25, PC, hb + eyes, pocket=False), F)
    for y, d, _ in hb:
        a.add(shcs(0.5), F.Multiplied(frame((y, d, 0), (0, 0, -1))))
    for y, d, _ in eyes:  # two range sensors: the coral is in, and it lies square
        a.add(ranger(), F.Multiplied(frame((y, d, 0.72), (0, 0, -1))))
        br = "0236"
        a.add(CUSTOM.get(f"1414-25-P-{br}") or part(br, "Sensor bracket", cut(box(-0.55, 0.55, -0.45, 0.45, 0, 0.12), cyl((0, 0, -1), (0, 0, 1), 0.5)), "black plastic", "print"), F.Multiplied(frame((y, d, 0.74), (0, 0, 1))))
    # side guides
    z1 = HOOD - 0.1
    lo = K[1] + 1.35
    for s in (1, -1):
        p, q = V((GX, s * (CK - 0.06), 0)), V((BK + 0.12, s * GY, 0))
        d = unit(q - p)
        out = V((-d[1], d[0], 0))
        out = out if out[1] * s > 0 else -out
        L_ = float(np.linalg.norm(q - p))
        n_ = "0233" if s > 0 else "0234"
        prof = poly([(0, 1.6), (0, z1 - lo - 0.2), (L_, z1 - lo - 0.2), (L_, 0), (L_ * 0.45, 0)], 0.25)
        f_ = frame(p + V((0, 0, lo)), out, d) if np.cross(out, d)[2] > 0 else frame(p + V((0, 0, lo)) + out * 0.25, -out, d)
        a.add(flat(n_, f"Side guide, {'left' if s > 0 else 'right'}", prof, 0.25, PC, [], pocket=False), f_)
        for (x, z), t in (((BK + 0.75, 5.0), None), ((GX - 0.9, 6.6), None)):
            y = p[1] + (q[1] - p[1]) * (x - p[0]) / (q[0] - p[0]) + s * 0.31
            lo_, hi_ = sorted((y, s * CK))
            if hi_ - lo_ > 0.12:
                a.add(standoff(round(hi_ - lo_, 3)), frame((x, lo_, z), Y))
            a.add(shcs(0.5), frame((x, s * (CK + 0.25), z), (0, s, 0)))


def extrude_y(profile, y0, y1):
    return moved(extrude(profile, y1 - y0), on_y(y1))


def rollers(asm, a):
    """X44 on the intake itself. 12:36 to the hinge shaft, a 1:1 gear pair turns the lower roller the other way, two belts."""
    f = lambda g: asm.add(g, FOLD)
    end = LANE2 + 0.5
    k = f(live_roller("K", K, (-LANE1 - 0.46, CK + 0.27), -1))
    k.add(pulley(20), frame((K[0], -LANE1, K[1]), (0, -1, 0)))
    ra = f(live_roller("A", A, (-end, SW + 0.27), 1))
    ra.add(pulley(20), frame((A[0], -LANE2, A[1]), (0, -1, 0)))
    y1 = -(CK - 1.45)  # inner face of the gear plate
    posts = [(H[0] - 2.1, H[1] - 0.55), (H[0] + 0.75, H[1] + 1.15), (H[0] + 1.05, H[1] - 0.9)]
    ring = [(MR[0] + 0.625 * math.cos(t), MR[1] + 0.625 * math.sin(t), 0.201, 0.08) for t in (0.3, 1.87, 3.44, 5.01)]
    a.add(flat("0240", "Roller gear plate", soften(hull(disc(H, 1.7), disc(J2, 1.7), disc(MR, 2.4), *[disc(q, 0.8) for q in posts]), 0.1), 0.25, AL, [(*H, 1.125, 0.2), (*J2, 1.125, 0.2), (*MR, 0.76, 0.3)] + [(*q, 0.201) for q in posts] + ring, span=2.2), on_y(y1))
    for q in posts:
        post(a, (q[0], y1 - 0.25, q[1]), (q[0], -CK, q[1]))
    a.add(x44(), frame((MR[0], y1, MR[1]), (0, -1, 0), (-1, 0, 0)))
    ym = y1 - 0.28
    a.add(gear(12, bore="spline", mat="steel"), frame((MR[0], ym, MR[1]), (0, -1, 0)))
    a.add(gear(36), frame((H[0], ym, H[1]), (0, -1, 0)))
    for q in (H, J2):
        a.add(gear(30), frame((q[0], ym - 0.54, q[1]), (0, -1, 0)))
        a.add(bearing("1/2"), frame((q[0], y1, q[1]), Y))
    a.add(bearing("1/2"), frame((J2[0], -CK, J2[1]), Y))
    a.add(hexbar(round(end + SW + 0.32, 3)), frame((H[0], -end, H[1]), Y))
    a.add(hexbar(round(LANE1 + 0.46 - (CK - 1.45) + 0.32, 3)), frame((J2[0], -LANE1 - 0.46, J2[1]), Y))
    a.add(pulley(18), frame((J2[0], -LANE1, J2[1]), (0, -1, 0)))
    a.add(pulley(18), frame((H[0], -LANE2, H[1]), (0, -1, 0)))
    a.add(belt("lower roller", [(*J2, htd(18)), (*K, htd(20))]), on_y(-LANE1 - 0.035))
    a.add(spacer(round(SW - CK - 0.33, 3)), frame((H[0], -SW + 0.02, H[1]), Y))
    a.add(CUSTOM.setdefault("hinge spacer", spacer(round(SW - CK - 0.33, 3))), frame((H[0], CK + 0.31, H[1]), Y))


def swing(asm, lug, hook, pin, a):
    """Front roller A on two arms that turn on the hinge shaft and are tied by a cross tube. Springs hold it down."""
    w = Asm("02 Front roller arms", "intake_swing")
    asm.add(w, FOLD)
    h, p = V(H), V(A)
    u = unit(p - h)
    n = V((-u[1], u[0]))
    tie = tuple(h + u * 3.4 + n * 2.05)
    prof = unary_union([hull(disc(H, 1.8), disc(A, 1.6)), hull(disc(H, 1.5), disc(h + u * 2.3, 2.0), disc(lug, 0.7), disc(h + u * 4.4, 1.3)), hull(disc(tie, 1.35), disc(h + u * 1.6, 1.2), disc(h + u * 5.0, 1.2))])
    arc = [turn2(pin, h, -t) for t in np.linspace(0, J["swing_deg"], 14)]  # the cheek pin rides here: it is both travel stops
    slot = unary_union([hull(disc(p_, 0.4), disc(q_, 0.4)) for p_, q_ in zip(arc, arc[1:])])
    arm_ = flat("0220", "Front roller arm", soften(prof, 0.3), 0.25, AL, [(*H, 1.125, 0.2), (*A, 1.125, 0.2), (*lug, 0.201), (*tie, 0.201)], rib=0.24, rim=0.26, span=2.4, slots=[slot], keep=slot.buffer(0.2))
    long = float(np.linalg.norm(lug - hook))
    spring = Part("9654K extension spring", "Extension spring, 7/16 in OD x 2.5 in, 8 lb/in", pipe((0, 0, 0), (0, 0, long), 0.44, 0.28), "steel", source="McMaster-Carr", mass=0.05)
    d_ = (hook - lug) / long
    for y in ((CK + 0.25 + SW) / 2, SW + 0.25 + 0.3):  # both springs on the left, where there are no belts. The cross tube carries their torque across
        w.add(spring, frame((lug[0], y, lug[1]), (d_[0], 0, d_[1])))
    w.add(standoff(0.5), frame((lug[0], SW, lug[1]), (0, -1, 0)))
    w.add(standoff(0.5), frame((lug[0], SW + 0.25, lug[1]), Y))
    a.add(standoff(1.35), frame((hook[0], CK + 0.25, hook[1]), Y))
    a.add(shcs(0.5), frame((hook[0], CK, hook[1]), (0, -1, 0)))
    for s in (1, -1):
        w.add(arm_, on_y(SW + 0.25 if s > 0 else -SW))
        w.add(bearing("1/2"), frame((H[0], s * SW, H[1]), (0, -s, 0)))
        w.add(bearing("1/2"), frame((A[0], s * SW, A[1]), (0, -s, 0)))
        a.add(standoff(round(SW + 0.2 - CK, 3)), frame((pin[0], s * (CK + 0.25), pin[1]), (0, s, 0)))
        a.add(shcs(0.5), frame((pin[0], s * CK, pin[1]), (0, -s, 0)))
        w.add(shcs(0.625), frame((tie[0], s * (SW + 0.25), tie[1]), (0, s, 0)))
    beam(w, "0221", "Front roller cross tube", (tie[0], -SW, tie[1]), (tie[0], SW, tie[1]), (n[0], 0, n[1]), w=1, wall=0.0625, pitch=1)
    w.add(belt("front roller", [(*H, htd(18)), (*A, htd(20))]), on_y(-LANE2 - 0.035))


def cameras(asm):
    m = asm.sub("08 Cameras", "chassis")
    aims = [((-10.6, 12.2, 8.1), (0.45, 1, 0.2)), ((4.2, 12.2, 8.1), (0.1, 1, 0.2))]
    bracket = part("0810", "Camera bracket, billet", fuse(box(-0.9, 0.9, -0.15, 0.15, -0.9, 0.9), box(-0.9, 0.9, -0.15, 1.1, -0.9, -0.65)), "black plastic", "print")
    # shelf on the side rail for the front camera. The rear one stands on the swerve module
    m.add(part("0811", "Camera shelf", cut(box(3.5, 4.7, 9.6, 14.0, 3.75, 4.0), *[cyl((x, 13.5, 0), (x, 13.5, 9), 0.201) for x in (3.8, 4.4)]), AL, "laser"))
    for x in (3.8, 4.4):
        m.add(shcs(0.5), frame((x, 13.5, 4.0), (0, 0, 1)))
    for (x, y, z), d_ in aims:
        q = unit(d_)
        side = unit(np.cross((0, 0, 1), q))
        m.add(camera(), frame(V((x, y, z)) - q * 1.1, q, side))
        flatq = unit((q[0], q[1], 0))
        m.add(bracket, frame(V((x, y, z)) - q * 1.41, (0, 0, 1), np.cross(-flatq, (0, 0, 1))))
        z0 = 5.93 if abs(x) > 7.5 else 4.0
        m.add(standoff(round(z - q[2] * 1.41 - 0.9 - z0, 2)), frame((*(V((x, y, z)) - q * 1.41 - flatq * 0.55)[:2], z0), (0, 0, 1)))
