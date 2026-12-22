"""02 floor intake, 03 indexer and dock.

The bumper is the lower half of the intake. A coral stops on the bumper face and three
driven rollers roll it up, over the top and onto a powered indexer. Nothing hard sits
lower than 4.2 in, and the moving frame is a short ladder of 2x1 tube.
"""

from base import *
from lift import RAILS

J = D["joints"]["intake"]
PX, PZI = J["pivot"]
A, B, C_ = [tuple(q) for q in J["rollers_floor"]]  # (x, z) in the floor pose
PATH = J["coral_path"]
CW = 11.25  # outer face of the cheeks
TY, GI, GO = 13.2, 12.7, 13.7  # tower tube centre, inner and outer tube faces
JX, JZ = 6.0, 6.95  # jackshaft
KX, KZ = 9.2, 5.05  # pivot motor
CTZ = 5.4  # portal cross tube
RM = (6.1, 15.9)  # roller motor
I1, I2 = (12.9, 6.86), (9.0, 7.2)  # indexer rollers
T1, T2 = (15.0, 14.15), (20.35, 10.75)  # ladder cross tubes in the floor pose
RUN = unit(V(T2) - V(T1))
Y = (0, 1, 0)
FOLD = turn((PX, 0, PZI), (0, -1, 0), J["home"])  # floor pose to stowed


htd = lambda n: n * 5 / 25.4 / 2 / math.pi


@lru_cache(None)
def pulley(n, w=0.45, bore="hex"):
    b = ngon(0.501) if bore == "hex" else Point(0, 0).buffer(0.75, quad_segs=QUAD)
    p = Point(0, 0).buffer(htd(n) - 0.03, quad_segs=QUAD).difference(b)
    f = Point(0, 0).buffer(htd(n) + 0.06, quad_segs=QUAD).difference(b)
    s = compound([extrude(p, w), extrude(f, 0.04), moved(extrude(f, 0.04), shift(z=w - 0.04))])
    return Part(f"HTD5 {n}T {w:g} {bore}", f"{n}T HTD5 pulley, {'1/2 hex' if bore == 'hex' else 'bearing'} bore", s, BK, source="WCP" if bore == "bearing" else "printed", mass=0.02 + 0.0012 * n)


@lru_cache(None)
def big_bearing():
    return Part("1 in ID bearing", "1 in ID x 1.5 in OD sealed bearing", pipe((0, 0, 0), (0, 0, 0.25), 1.5, 1.0), "steel", source="WCP", mass=0.05)


@lru_cache(None)
def roller_stub(reach):
    """Live 1/2 in hex stub, reach inches outside the tube, bonded and pinned hub inside it."""
    s = fuse(extrude(roundhex(0.5), reach + 1.0), cyl((0, 0, reach), (0, 0, reach + 0.6), 1.12))
    s = cut(s, cyl((0, 0, -1), (0, 0, 0.75), 0.201), cyl((0, 0, reach + 0.2), (0, 0, reach + 3), 0.85))
    n = {1.5: "0220", 2.7: "0227", 4.9: "0228", 5.15: "0229", 6.2: "0231"}[reach]
    return part(n, f"Roller end hub, 1/2 hex live stub {reach:g} long", s, AL, "lathe")


def build(asm):
    towers(asm)
    dock(asm)
    cassette(asm)


# ---------------------------------------------------------------- towers
def towers(asm):
    a = asm.sub("02 Intake towers", "chassis")
    diag = (V((4.35, 10.1)), V((0.55, 4.75)))  # (x, z) ends of the rear diagonal
    dd = unit(diag[0] - diag[1])
    knee = unary_union([hull(disc((5.35, 13.65), 0.9), disc((12.75, 13.65), 0.9), disc((12.75, 12.35), 0.9), disc((5.4, 6.2), 0.9), disc((JX, JZ), 1.9)),
                        hull(disc((5.35, 13.0), 0.9), disc((5.4, 8.6), 0.9), disc(diag[0], 1.1), disc(diag[0] - dd * 1.3, 1.0))]).difference(rect(0, 4.93, 0, 8.3, 0.02))
    knee = soften(knee, 0.25)
    post_h = [(5.4, 8.6, 0.201), (6.4, 8.6, 0.201), (5.4, 11.4, 0.201), (6.4, 11.4, 0.201)]
    beam_h = [(5.4, 13.5, 0.201), (7.4, 12.5, 0.201), (9.4, 13.5, 0.201), (9.4, 12.5, 0.201)]
    diag_h = [(*(diag[0] - dd * k), 0.201) for k in (0.4, 1.4)]
    core = [(PX, PZI, 1.0, 0.42), (JX, JZ, 1.125, 0.3)] + post_h + beam_h + diag_h
    inner = flat("0210", "Tower gusset, inner", knee, 0.25, AL, core, span=2.8)
    # the right inner gusset grows a mast for the roller motor
    mast_p = [(RM[0] - 1.35, RM[1] - 1.25, 0.201), (RM[0] + 1.4, RM[1] - 1.2, 0.201), (RM[0] - 1.35, RM[1] + 1.25, 0.201), (RM[0] + 1.35, RM[1] + 1.25, 0.201)]
    tall = soften(unary_union([knee, hull(*[disc(q, 0.9) for q in mast_p], disc((5.35, 13.65), 0.9), disc((9.4, 13.65), 0.9)), hull(disc((7.0, 7.0), 0.9), disc(I2, 1.7), disc(I1, 1.38), disc((12.75, 12.35), 0.9), disc((7.0, 10.0), 0.9))]), 0.3)
    innerR = flat("0211", "Tower gusset, inner, motor side", tall, 0.25, AL, core + mast_p + [(*I1, 1.125, 0.1), (*I2, 1.125, 0.2), (*RM, 1.125, 0.2)], span=2.8)
    foot = part("0213", "Tower foot, billet", foot_shape(2.6, 1.74), AL, "mill")
    dfoot = part("0214", "Tower diagonal foot, left, billet", diag_foot(dd), AL, "mill")
    dfootR = part("0212", "Tower diagonal foot, right, billet", mirrored(diag_foot(dd), (0, 0, 0), (0, 1, 0)), AL, "mill")
    block_ = part("0215", "Pivot axle block, billet (fills the beam)", cut(box(-1.0, 1.0, -0.37, 0.37, -0.87, 0.87), cyl((0, -1, 0), (0, 1, 0), 1.0),
                  *[cyl((x, -1, z), (x, 1, z), 0.201) for x in (-0.8, 0.8) for z in (-0.65, 0.65)]), AL, "mill")
    axle = part("0216", "Cassette pivot axle, 1 in OD x 1/8 wall 6061-T6", pipe((0, 0, 0), (0, 0, 3.75), 1.0, 0.75), "6061 tube", "lathe")
    for s in (1, -1):
        y = s * TY
        beam(a, "0217", "Intake tower post", (5.9, y, 4.25), (5.9, y, PZI - 1), (1, 0, 0), plugs=(0, 1), wall=0.0625)
        beam(a, "0218", "Intake tower beam", (4.9, y, PZI), (13.2, y, PZI), (0, 0, 1), holes=(("a", PX - 4.9, 0, 1.0),), plugs=(1, 0), wall=0.0625)
        beam(a, "0219", "Intake tower diagonal", (diag[1][0], y, diag[1][1]), (diag[0][0], y, diag[0][1]), (0, 1, 0), w=1, plugs=(0, 1), pitch=1, wall=0.0625)
        a.add(foot, frame((5.9, y, 3.75), (0, 0, 1), (s, 0, 0)))
        a.add(dfoot if s > 0 else dfootR, frame((diag[1][0], y, 3.75), (0, 0, 1), (1, 0, 0)))
        for x in (4.85, 6.95):
            a.add(shcs(0.75), frame((x, s * 13.5, 4.25), (0, 0, 1)))
        a.add(inner if s > 0 else innerR, on_y(GI if s > 0 else -GI + 0.25))
        for x, z, _ in post_h + beam_h + diag_h:
            a.add(shcs(1.5), frame((x, s * GO, z), (0, s, 0)))
            a.add(locknut(), frame((x, s * (GI - 0.25 - 0.23), z), (0, s, 0)))
        a.add(block_, shift(PX, y, PZI))
        a.add(axle, frame((PX, 10.12 if s > 0 else -13.87, PZI), Y))
        a.add(bearing("1/2"), frame((JX, s * (GI - 0.25), JZ), (0, -s, 0)))
    # portal cross tube: post to post, with corner gussets front and back
    beam(a, "0221", "Tower cross tube", (5.9, -GI + 0.25, CTZ), (5.9, GI - 0.25, CTZ), (1, 0, 0), plugs=(1, 1), wall=0.0625)
    for s in (1, -1):
        n = "0222" if s > 0 else "0223"
        h = [(s * 13.2, 4.9, 0.201), (s * 13.2, 6.0, 0.201), (s * 13.2, 7.6, 0.201), (s * 11.5, CTZ, 0.201), (s * 10.2, CTZ, 0.201)]
        g = flat(n, "Portal corner gusset", poly([(s * 13.65, 4.4), (s * 13.65, 8.1), (s * 12.8, 8.1), (s * 9.75, 5.86), (s * 9.75, 4.94), (s * 12.7, 4.4)], 0.12), 0.25, AL, h, rim=0.2, wall=0.13)
        a.add(g, on_x(4.65))  # one plate behind; the ramp side is braced by the dock ribs
        for y, z, _ in h:
            a.add(shcs(0.625), frame((4.65, y, z), (-1, 0, 0)))
    pivot_drive(a)
    roller_drive(a, mast_p)


def foot_shape(length, plug_w):
    """Pad on top of the side rail, lug down its inner face, spigot up into the post."""
    pad = box(-length / 2, length / 2, -0.5, 0.75, 0, 0.5)
    lug = box(-length / 2, length / 2, -0.5, -0.27, -1.7, 0.01)
    spig = box(-plug_w / 2, plug_w / 2, -0.37, 0.37, 0.4, 1.9)
    core = [box(-plug_w / 2 + 0.2, -0.12, -0.2, 0.2, 0.6, 3), box(0.12, plug_w / 2 - 0.2, -0.2, 0.2, 0.6, 3)]
    core += [box(-0.75, 0.75, -0.6, 0.0, -1.6, -0.35)]
    return cut(fuse(pad, lug, spig), *core, *[cyl((x, 0.3, -1), (x, 0.3, 1), 0.201) for x in (-1.05, 1.05)],
               *[cyl((x, -2, z), (x, 2, z), 0.159) for x in (-1.0, 1.0) for z in (-0.5, -1.25)], *[cyl((x, -1, 1.5), (x, 1, 1.5), 0.159) for x in (-0.75, 0, 0.75)])


def diag_foot(dd):
    pad = box(-1.2, 1.1, -0.5, 0.75, 0, 0.4)
    lug = box(-0.45, 1.1, -0.5, -0.27, -1.6, 0.01)
    spig = moved(cut(box(-0.37, 0.37, -0.37, 0.37, -0.9, 1.3), box(-0.22, 0.22, -0.22, 0.22, 0.0, 2)), frame((0, 0, 1.0), (dd[0], 0, dd[1]), (0, 1, 0)))
    return cut(fuse(pad, lug, common(spig, box(-3, 3, -1, 1, 0.1, 5))), box(-0.6, 0.5, -0.6, 0.0, -1.5, -0.3), *[cyl((x, 0.3, -1), (x, 0.3, 1), 0.201) for x in (-0.95, 0.85)],
               *[cyl((x, -2, z), (x, 2, z), 0.159) for x in (-1.0, 0.8) for z in (-0.5, -1.25)])


def pivot_drive(a):
    """X44, 15:1 planetary, 16:16 then 16:48 #25 on both sides = 45:1."""
    g = hull(disc((JX, JZ), 1.8), disc((KX, KZ), 2.7), disc((7.3, 4.6), 0.9)).difference(rect(4.0, 6.95, 0, 5.96, 0.02))
    g = soften(g.intersection(Polygon([(4.9, 3.35), (12, 3.35), (12, 11), (4.9, 11)])), 0.15, 0)
    h = [(JX, JZ, 1.125, 0.2), (7.4, 5.1, 0.201), (7.4, 5.65, 0.201)]
    posts = [(7.75, 6.75), (7.75, 4.1), (10.45, 5.05)]
    ring = [(KX + 0.98 * math.cos(t), KZ + 0.98 * math.sin(t), 0.201, 0.08) for t in np.arange(4) * math.pi / 2 + math.pi / 4]
    near = flat("0224", "Pivot gearbox plate, motor side", g, 0.25, AL, h + [(KX, KZ, 0.8, 0.3)] + ring + [(*p, 0.201) for p in posts], span=2.4)
    far = flat("0225", "Pivot gearbox plate, outboard", g, 0.25, AL, h + [(KX, KZ, 1.125, 0.25)] + [(*p, 0.201) for p in posts], span=2.4)
    y0, y1 = 2.75, 3.75
    a.add(near, on_y(y0))
    a.add(far, on_y(y1 + 0.25))
    lug = part("0226", "Gearbox lug, billet", box(6.9, 7.85, 0, 0.5, 4.95, 5.85), AL, "mill")
    a.add(lug, shift(0, y0 - 0.75, 0))
    a.add(lug, shift(0, y1 + 0.25, 0))
    for x, z in posts:
        post(a, (x, y0, z), (x, y1, z))
    st = (3, 5)
    L = planetary_length(st)
    a.add(planetary(st), frame((KX, y0 - 0.25 - L, KZ), Y, (1, 0, 0)))
    a.add(x44(), frame((KX, y0 - 0.25 - L, KZ), Y, (0, 0, 1)))
    ym = 3.2
    a.add(sprocket(16), frame((KX, ym, KZ), Y))
    a.add(sprocket(16), frame((JX, ym, JZ), Y))
    a.add(bearing("1/2"), frame((KX, y1 + 0.25, KZ), Y))
    a.add(bearing("1/2"), frame((JX, y1 + 0.25, JZ), Y))
    a.add(bearing("1/2"), frame((JX, y0 - 0.25, JZ), (0, -1, 0)))
    r = lambda n: 0.25 / 2 / math.sin(math.pi / n)
    a.add(Part("chain #25 intake 1", "#25 chain loop, intake transfer", loop([(KX, KZ, r(16)), (JX, JZ, r(16))], 0.23, 0.13), "black steel", source="WCP", mass=0.12), on_y(ym + 0.12))
    a.add(shaft(25.3), frame((JX, -12.65, JZ), Y))
    c = Part("chain #25 intake 2", "#25 chain loop, cassette final stage", loop([(JX, JZ, r(16)), (PX, PZI, r(48))], 0.23, 0.13), "black steel", source="WCP", mass=0.22)
    for s in (1, -1):
        a.add(sprocket(16), frame((JX, s * 10.70, JZ), (0, s, 0)))
        a.add(c, on_y(s * 10.755 + 0.065))


def roller_drive(a, posts):
    y = -10.95
    mount = hull(*[disc(q, 0.9) for q in posts])
    a.add(flat("0232", "Roller motor plate", mount, 0.25, AL, [(*RM, 0.76, 0.75)] + posts + [(RM[0] + 0.625 * math.cos(t), RM[1] + 0.625 * math.sin(t), 0.201, 0.08) for t in (0.3, 1.87, 3.44, 5.01)]), on_y(y))
    for x, z, _ in posts:
        post(a, (x, y - 0.25, z), (x, -GI + 0.25, z))
    a.add(x44(), frame((RM[0], y, RM[1]), (0, -1, 0), (1, 0, 0)))
    a.add(bearing("1/2"), frame((RM[0], -GI + 0.25, RM[1]), (0, 1, 0)))
    a.add(part("0233", "Roller motor hex adapter, spline bore", cut(extrude(roundhex(0.5), 1.45), cyl((0, 0, -1), (0, 0, 0.6), 0.314)), "steel", "lathe"), frame((RM[0], -11.25, RM[1]), (0, -1, 0)))
    a.add(pulley(24, 0.42), frame((RM[0], -11.98, RM[1]), (0, -1, 0)))
    a.add(Part("HTD5 belt roller drive", "HTD 5 mm belt, 9 mm wide", loop([(*RM, htd(24)), (PX, PZI, htd(36))], 0.13, 0.35), "belt", source="WCP", mass=0.06), on_y(-12.02))
    a.add(pulley(24, 0.42), frame((RM[0], -11.53, RM[1]), (0, -1, 0)))
    for i, (p, q, lane) in enumerate(((RM, I2, -11.57), (I2, I1, -12.02))):
        a.add(Part(f"HTD5 belt indexer {i}", "HTD 5 mm belt, 9 mm wide", loop([(*p, htd(24)), (*q, htd(24))], 0.13, 0.35), "belt", source="WCP", mass=0.05), on_y(lane))
    for q, lanes in ((I1, (-11.98,)), (I2, (-11.53, -11.98))):
        for l in lanes:
            a.add(pulley(24, 0.42), frame((q[0], l, q[1]), (0, -1, 0)))
        a.add(bearing("1/2"), frame((q[0], -GI + 0.25, q[1]), (0, 1, 0)))
    # double pulley idles on the pivot axle, so the drive ignores cassette angle
    a.add(pulley(36, 0.86, "bearing"), frame((PX, -11.54, PZI), (0, -1, 0)))
    a.add(big_bearing(), frame((PX, -11.56, PZI), (0, -1, 0)))
    a.add(big_bearing(), frame((PX, -12.13, PZI), (0, -1, 0)))


# ---------------------------------------------------------------- moving intake, drawn in the floor pose
def cassette(asm):
    a = Asm("02 Intake", "intake")
    asm.add(a, FOLD)
    up = (0, 0, 1)
    n = V((-RUN[1], RUN[0]))
    cheek = unary_union([hull(disc((PX, PZI), 3.2), disc(T1, 2.5), disc((15.2, 11.9), 1.2)), hull(disc(T1, 2.5), disc(T2, 2.6), disc(C_, 1.9), disc((15.2, 11.9), 1.2), disc((19.6, 9.55), 1.0)), hull(disc(T2, 2.6), disc((19.6, 9.55), 1.0), disc(B, 1.9), disc((23.05, 9.2), 0.9))])
    cheek = soften(cheek, 0.35)
    ring = [(PX + 1.4 * math.cos(t), PZI + 1.4 * math.sin(t), 0.201, 0.1) for t in np.arange(6) * math.pi / 3 + 0.3]
    ends = [(*(V(t) + RUN * o), 0.201) for t in (T1, T2) for o in (-0.5, 0.5)]
    mid = [(*(V(T1) + RUN * o), 0.201) for o in (2.4, 4.0)]
    joints = [(21.35, 10.75, 0.201), (21.15, 9.3, 0.201), (23.05, 9.2, 0.201)]
    side = flat("0201", "Intake cheek", cheek, 0.25, AL, [(PX, PZI, 1.5, 0.12)] + ring + ends + mid + joints + [(*C_, 1.125, 0.22), (*B, 1.125, 0.25)], span=3.0)
    nose = hull(*[disc(j, 0.95) for j in joints], disc(B, 2.1), disc(A, 1.9))
    snout = flat("0202", "Intake nose, sacrificial 1/4 in polycarbonate", soften(nose, 0.3), 0.25, PC, joints + [(*B, 1.32, 0.25), (*A, 1.125, 0.25)], rib=0.45, rim=0.42, wall=0.25, span=3.6)
    for s in (1, -1):
        a.add(side, on_y(CW if s > 0 else -CW + 0.25))
        a.add(snout, on_y(CW + 0.25 if s > 0 else -CW))
        for x, z, _ in joints:
            bolt(a, (x, s * (CW + 0.25), z), (0, s, 0), 0.5)
        for x, z, _ in ends + mid:
            a.add(shcs(0.625), frame((x, s * CW, z), (0, s, 0)))
        # 1x1 rail closes the ladder between the cross tubes on each side
        p0, p1 = V(T1) + RUN * 1.0, V(T2) - RUN * 1.0
        beam(a, "0230", "Intake ladder rail", (p0[0], s * (CW - 0.75), p0[1]), (p1[0], s * (CW - 0.75), p1[1]), (0, 1, 0), w=1, wall=0.125, plugs=(1, 1), pitch=1)
    for t in (T1, T2):
        beam(a, "0203", "Intake ladder cross tube", (t[0], -CW + 0.25, t[1]), (t[0], CW - 0.25, t[1]), (RUN[0], 0, RUN[1]), wall=0.0625, plugs=(1, 1))
    hub = part("0206", "Intake pivot hub, billet", cut(fuse(cyl((0, 0, 0), (0, 0, 0.75), 1.8), cyl((0, 0, 0.57), (0, 0, 0.75), 3.15)), cyl((0, 0, 0), (0, 0, 0.25), 1.5), cyl((0, 0, -1), (0, 0, 2), 1.1),
               *[cyl((1.4 * math.cos(t), 1.4 * math.sin(t), -1), (1.4 * math.cos(t), 1.4 * math.sin(t), 2), 0.159) for t in np.arange(6) * math.pi / 3 + 0.3]), AL, "mill")
    r48 = 0.25 / 2 / math.sin(math.pi / 48)
    from cots import _teeth

    sp = _teeth(48, r48 + 0.075, r48 - 0.065, (0.09, 0.27)).difference(Point(0, 0).buffer(1.02, quad_segs=QUAD))
    for t in np.arange(6) * math.pi / 3 + 0.3:
        sp = sp.difference(disc((1.4 * math.cos(t), 1.4 * math.sin(t)), 0.201))
    s48 = Part("48T #25 plate", "48T #25 plate sprocket, 2 in bore", extrude(sp, 0.11), AL, source="WCP")
    rot = lambda y, d_: frame((PX, y, PZI), (0, d_, 0), (1, 0, 0))
    for s in (1, -1):
        a.add(hub, rot(s * (CW - 1.0), s))
        a.add(big_bearing(), rot(s * (CW - 1.0), s))
        a.add(big_bearing(), rot(s * (CW - 0.25), s))
        a.add(s48, rot(s * 10.70, s))
        for x, z, *_ in ring:
            a.add(shcs(0.5), frame((x, s * CW, z), (0, s, 0)))
    for i, (x, z) in enumerate((A, B, C_)):
        g = Asm(f"02 Intake roller {'ABC'[i]}", "intake_rollers_upper")
        asm.add(g, FOLD)
        nosey = i < 2
        face = CW + 0.25 if i == 0 else CW  # only roller A hangs on the polycarbonate
        half, left, right = [(6.35, 5.15, 6.2), (6.35, 4.9, 6.2), (9.8, 1.5, 2.7)][i]
        g.add(roller(2 * half), frame((x, -half, z), Y))
        w = 2 * half - 0.4
        g.add(sleeve(round(w, 3)), frame((x, -w / 2, z), Y))
        for s in (1, -1):
            reach = left if s > 0 else right
            g.add(roller_stub(reach), frame((x, s * (half + reach), z), (0, -s, 0)))
            a.add(bearing("1/2"), frame((x, s * (face - 0.25), z), (0, -s, 0)))
            g.add(bhcs(0.5), frame((x, s * (half + reach), z), (0, s, 0)))
            if nosey:  # vectored wheels at the ends centre a crosswise coral
                for k in range(2):
                    y0 = 6.5 + 2.0 * k
                    g.add(vectorwheel(s), frame((x, y0 if s > 0 else -y0 - 0.98, z), Y))
        for lane in {0: (-11.56,), 1: (-11.56, -12.01), 2: (-11.56, -12.01)}[i]:
            g.add(pulley(20, 0.42), frame((x, lane, z), (0, -1, 0)))
    for i, (p, q, m, k, lane) in enumerate((((PX, PZI), C_, 36, 20, -11.60), (C_, B, 20, 20, -12.05), (B, A, 20, 20, -11.60))):
        a.add(Part(f"HTD5 belt intake {i}", "HTD 5 mm belt, 9 mm wide", loop([(*p, htd(m)), (*q, htd(k))], 0.13, 0.35), "belt", source="WCP", mass=0.03), on_y(lane))


# ---------------------------------------------------------------- indexer and dock
def dock(asm):
    a = asm.sub("03 Indexer", "chassis")
    dx, dz = ARM_X, 10.5
    r = CORAL_D / 2 + 0.03
    c = V((dx, dz))
    f1 = V(PATH[-2])
    d = unit(f1 - c)
    n = V((-d[1], d[0]))
    back = RAILS[1] + 0.5
    # side plates: cradle, flat run over the bumper line, bearings for both indexer rollers
    arc = [tuple(c + r * V((math.cos(t), math.sin(t)))) for t in np.linspace(-math.pi * 0.98, math.atan2(-n[1], -n[0]), 18)]
    e1 = f1 - n * r
    pts = arc + [tuple(e1), (14.75, 7.05), (14.75, 3.8), (14.05, 3.8), (13.9, 5.0), (12.9, 6.0), (9.0, 6.3), (6.95, 6.02), (4.85, 6.02), (4.85, 4.8), (back + 1.6, 2.1), (back + 0.05, 2.1), (back + 0.05, 5.0), (dx - r - 0.5, 10.4)]
    prof = soften(Polygon(pts), 0.12, 0)
    holes = [(back + 0.55, 2.7, 0.201), (back + 0.55, 3.4, 0.201), (1.7, 6.6, 0.201), (3.4, 6.9, 0.201), (JX, JZ, 0.8, 0.12), (*I1, 1.125, 0.12), (*I2, 1.125, 0.15), (14.4, 4.3, 0.201)]
    rib = flat("0301", "Indexer side plate, 1/4 in polycarbonate", prof, 0.25, PC, holes, rib=0.32, rim=0.3, span=2.6)
    ys = (-5.55, 4.55)
    for y in ys:
        a.add(rib, on_y(y + 0.125))
    for h in holes[2:4]:
        post(a, (h[0], ys[0] + 0.125, h[1]), (h[0], ys[1] - 0.125, h[1]))
    for x, z in (I1, I2):  # live rollers: bearings in both side plates and in the right tower
        a.add(roller(9.5), frame((x, ys[0] + 0.3, z), Y))
        a.add(sleeve(9.3), frame((x, ys[0] + 0.4, z), Y))
        a.add(shaft(17.6), frame((x, -12.7, z), Y))
        for y, s in ((ys[0] - 0.125, -1), (ys[1] + 0.125, 1)):
            a.add(bearing("1/2"), frame((x, y, z), (0, s, 0)))
    mid = Polygon([tuple(c + r * V((math.cos(t), math.sin(t)))) for t in np.linspace(-math.pi * 0.84, -math.pi * 0.2, 14)] + [(5.4, 7.7), (4.8, 7.4), (3.0, 6.4), (2.2, 7.7)])
    a.add(flat("0305", "Dock centre cradle", soften(mid, 0.08, 0), 0.25, PC, [(3.4, 6.9, 0.4)], pocket=False), on_y(-0.4))
    clip = part("0302", "Dock foot, billet", box(back, back + 0.95, 0, 0.6, 0, 1.5), AL, "mill")
    clip2 = part("0306", "Indexer foot, billet", box(14.05, 14.85, 0, 0.5, 0, 0.9), AL, "mill")
    for y in ys:
        a.add(clip, shift(0, y + 0.125, 2.1))
        a.add(clip2, shift(0, y + 0.125, 3.75))
        a.add(shcs(1.0), frame((back + 0.95, y + 0.42, 2.6), (1, 0, 0)))
    for s in (1, -1):
        p0, p1 = V((14.3, s * 10.1)), V((7.6, s * 6.3))
        u = p1 - p0
        L = float(np.linalg.norm(u))
        prof = poly([(0, 7.3), (0, 10.9), (L, 11.6), (L, 7.9)], 0.3)
        g = flat("0303" if s > 0 else "0304", "Centring guide, 1/4 in polycarbonate", prof, 0.25, PC, rib=0.4, rim=0.4, span=3.2)
        a.add(g, frame((*p0, 0), np.cross((*u / L, 0), (0, 0, 1)), (*u / L, 0)))
    a.add(ranger(), frame((dx - 1.15, 2.4, 7.3), (0, 0, 1), (0, 1, 0)))
    m = asm.sub("08 Cameras", "chassis")
    aims = [((-11.6, 12.0, 8.1), (0.45, 1, 0.2)), ((-5.6, 12.0, 8.1), (0.1, 1, 0.2))]
    bracket = part("0810", "Camera bracket, billet", fuse(box(-0.9, 0.9, -0.15, 0.15, -0.9, 0.9), box(-0.9, 0.9, -0.15, 1.1, -0.9, -0.65)), "black plastic", "print")
    for (x, y, z), d_ in aims:
        q = unit(d_)
        side = unit(np.cross((0, 0, 1), q))
        m.add(camera(), frame(V((x, y, z)) - q * 1.1, q, side))
        flatq = unit((q[0], q[1], 0))
        m.add(bracket, frame(V((x, y, z)) - q * 1.45, (0, 0, 1), np.cross(-flatq, (0, 0, 1))))
        m.add(standoff(round(z - 0.9 - 0.02 - 6.17, 2)), frame((*(V((x, y, z)) - q * 1.45 - flatq * 0.55)[:2], 6.17), (0, 0, 1)))
