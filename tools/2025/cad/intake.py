"""02 floor intake, 03 indexer and dock.

A powered wall hangs in front of the bumper. A coral is pulled against it, climbs it, crosses the
bumper and is pinched between belts and top rollers all the way to the dock. Nothing relies on the
bumper cloth. Roller, wheel, belt and wall positions come from design.json, which physics/layouts.py writes.
"""

from base import *
from lift import RAILS

J = D["joints"]["intake"]
PX, PZI = J["pivot"]
R = {k: tuple(v) for k, v in J["rollers"].items()}  # (x, z) in the floor pose
A, B, C_, K1, K2, K3 = (R[k] for k in ("A", "B", "C", "K1", "K2", "K3"))
I1, I3, TT, UU = (R[k] for k in ("I1", "I3", "T", "U"))
WHEELS, WALLS = J["wheels"], J["walls"]
GY, HALF_DOCK = J["dock_y"], J["walls"][-1][1]
CW = 11.0  # outer face of the cheeks
SW = 11.29  # outer face of the swing arms
L1, L2 = 11.33, 11.79  # inner faces of the two belt lanes outboard of the swing arms
TY, GI, GO = 13.2, 12.7, 13.7  # tower tube centre, inner and outer tube faces
JX, JZ = 6.7, 6.65  # jackshaft, between the cross tube and the belts, clear of the drive motors
KX, KZ = 9.2, 5.05  # pivot motor
CTZ = 5.35  # portal cross tube
RM = (6.1, PZI + 2.9)  # front roller motor
WM = (12.45, 5.35)  # wall and indexer motor, under the belts
RUN0 = unit(V(C_) - V((PX, PZI)))
T1 = (PX + 2.6, PZI - 1.5)  # ladder cross tubes in the floor pose, both above the coral path
T2 = tuple((V(B) + V(C_)) / 2 + V((-0.1, 1.95)))
RUN = unit(V(T2) - V(T1))
Y = (0, 1, 0)
FOLD = turn((PX, 0, PZI), (0, -1, 0), J["home"])  # floor pose to stowed
RIBS = (-6.75, -4.75, 2.95, 5.35)  # dock ribs clear the end effector, which comes down between y -4.5 and 2.7
WIDE = tuple(tuple(q) for q in J["lanes"])  # belts that run all the way to the dock
LINK = J["centre_y"]  # plate that ties the three wall rollers together mid-span, in the gap between two wheels
RB = 0.69  # belt surface radius on an 18T pulley
C0 = V((ARM_X, 10.5))  # coral centre in the dock
RC = CORAL_D / 2 + 0.03
PAD = 0.5

htd = lambda n: n * 5 / 25.4 / 2 / math.pi


@lru_cache(None)
def pulley(n, w=0.42, bore="hex"):
    b = ngon(0.501) if bore == "hex" else Point(0, 0).buffer(0.75, quad_segs=QUAD)
    p = Point(0, 0).buffer(htd(n) - 0.03, quad_segs=QUAD).difference(b)
    f = Point(0, 0).buffer(htd(n) + 0.06, quad_segs=QUAD).difference(b)
    s = compound([extrude(p, w), extrude(f, 0.04), moved(extrude(f, 0.04), shift(z=w - 0.04))])
    return Part(f"HTD5 {n}T {w:g} {bore}", f"{n}T HTD5 pulley, {'1/2 hex' if bore == 'hex' else 'bearing'} bore", s, BK, source="WCP" if bore == "bearing" else "printed", mass=0.015 + 0.0011 * n * w / 0.42)


@lru_cache(None)
def big_bearing():
    return Part("1 in ID bearing", "1 in ID x 1.5 in OD sealed bearing", pipe((0, 0, 0), (0, 0, 0.25), 1.5, 1.0), "steel", source="WCP", mass=0.05)


def belt(name, centres, w=0.35, mass=None):
    s = loop(centres, 0.13, w)
    span = sum(math.dist(a[:2], b[:2]) for a, b in zip(centres, centres[1:] + centres[:1])) + 2 * math.pi * centres[0][2]
    return Part(f"HTD5 belt {name}", f"HTD 5 mm belt, {'9' if w < 0.5 else '15'} mm wide", s, "belt", source="WCP", mass=mass or 0.0021 * span * w / 0.35)


def lane(s, k, w=0.35):
    """Transform for a belt drawn in x-z that sits in lane k on side s."""
    y = (L1 if k == 1 else L2) + 0.21
    return on_y(s * y + w / 2)


def pull(asm, n, p, s, k):
    asm.add(pulley(n), frame((p[0], s * (L1 if k == 1 else L2), p[1]), (0, s, 0)))


def live_roller(name, body, p, reach, sense=1):
    """Hex shaft with the 2 in wheels design.json lists for it. reach: shaft ends (right, left)."""
    g = Asm(f"02 Roller {name}", body)
    x, z = p
    r0, l0 = reach
    g.add(hexbar(round(l0 - r0, 3)), frame((x, r0, z), Y))
    for kind, y, wide in WHEELS[name]:
        w = flexwheel(2.0, wide) if kind == "flex" else vectorwheel(sense if y > J["centre_y"] else -sense)
        g.add(w, frame((x, y - wide / 2, z), Y))
    ys = sorted((y - wide / 2, y + wide / 2) for _, y, wide in WHEELS[name])
    for (_, a), (b, _) in zip(ys, ys[1:]):  # spacers hold the wheels apart
        for lo, hi in ((a, LINK - 0.17), (LINK + 0.17, b)) if name[0] == "K" and a < LINK < b else ((a, b),):
            g.add(spacer(round(hi - lo - 0.01, 2), 0.52, 0.64), frame((x, lo + 0.005, z), Y))
    for y, d in ((r0, -1), (l0, 1)):
        g.add(bhcs(0.75), frame((x, y, z), (0, d, 0)))
    return g


def build(asm):
    towers(asm)
    dock(asm)
    cassette(asm)


# ---------------------------------------------------------------- towers
def towers(asm):
    a = asm.sub("02 Intake towers", "chassis")
    rail_h = [(x, z, 0.201) for x in (4.9, 6.9) for z in (2.5, 3.25)]
    top, low = PZI + 0.62, PZI - 0.62
    knee = unary_union([hull(disc((5.35, top), 0.9), disc((PX + 0.55, top), 0.9), disc((PX + 0.55, low), 0.9), disc((9.2, low - 1.6), 0.9), disc((5.4, 8.6), 0.9)),
                        hull(disc((5.35, 13.0), 0.9), disc((5.4, 6.2), 0.9), disc((JX, JZ), 1.5), disc((7.0, 10.0), 1.4)),
                        hull(disc((4.9, 2.6), 0.9), disc((6.9, 2.6), 0.9), disc((JX, JZ), 1.5), disc((5.4, 6.6), 0.9)),  # down to the side rail: the plate is the tower's web
                        hull(disc(I1, 1.55), disc((7.7, 9.7), 2.4)),  # horn that carries the front indexer shaft, outboard of its belt and over the swerve module
                        hull(disc(TT, 1.7), disc(UU, 1.5), disc((6.0, low), 1.2), disc((PX - 1.5, low), 1.0))]).difference(rect(0, 4.93, 4.2, 8.6, 0.02))
    knee = soften(knee, 0.25)
    post_h = [(x, z, 0.201) for z in (8.6, PZI - 1.8) for x in (5.4, 6.4)]
    beam_h = [(5.4, PZI + 0.5, 0.201), (7.4, PZI - 0.5, 0.201), (9.4, PZI + 0.5, 0.201), (11.4, PZI - 0.5, 0.201)]
    core = [(PX, PZI, 1.0, 0.42), (JX, JZ, 1.125, 0.15), (*TT, 1.125, 0.2), (*UU, 1.125, 0.2), (*I1, 1.125, 0.2), (8.3, 15.35, 0.201), (6.75, 15.35, 0.201)] + post_h + beam_h + rail_h
    inner = flat("0210", "Tower gusset, inner", knee, 0.25, AL, core, span=2.8)
    mast_p = [(RM[0] - 1.3, RM[1] - 1.2, 0.201), (RM[0] - 1.3, RM[1] + 1.2, 0.201), (RM[0] + 1.35, RM[1] + 1.2, 0.201)]
    tall = soften(unary_union([knee, hull(*[disc(q, 0.9) for q in mast_p], disc((5.35, top), 0.9), disc((9.4, top), 0.9))]), 0.3)
    innerR = flat("0211", "Tower gusset, inner, motor side", tall, 0.25, AL, core + mast_p + [(*RM, 1.125, 0.2)], span=2.8)
    foot = part("0213", "Tower foot, billet", foot_shape(2.6, 1.74), AL, "mill")
    block_ = part("0215", "Pivot axle block, billet (fills the beam)", cut(box(-1.0, 1.0, -0.37, 0.37, -0.87, 0.87), cyl((0, -1, 0), (0, 1, 0), 1.0), *[box(*sorted((s_ * 0.62, s_ * 1.1)), -0.22, 0.22, -0.45, 0.45) for s_ in (1, -1)], *[box(-0.5, 0.5, -0.22, 0.22, *sorted((s_ * 0.66, s_ * 1.0))) for s_ in (1, -1)],
                  *[cyl((x, -1, z), (x, 1, z), 0.201) for x in (-0.8, 0.8) for z in (-0.65, 0.65)]), AL, "mill")
    axle = part("0216", "Cassette pivot axle, 1 in OD x 1/8 wall 6061-T6", pipe((0, 0, 0), (0, 0, 4.0), 1.0, 0.75), "6061 tube", "lathe")
    for s in (1, -1):
        y = s * TY
        beam(a, "0217", "Intake tower post", (5.9, y, 4.25), (5.9, y, PZI - 1), (1, 0, 0), plugs=(0, 1), wall=0.0625)
        beam(a, "0218", "Intake tower beam", (4.9, y, PZI), (PX + 1.05, y, PZI), (0, 0, 1), holes=(("a", PX - 4.9, 0, 1.0),), plugs=(1, 0), wall=0.0625)
        a.add(foot, frame((5.9, y, 3.75), (0, 0, 1), (s, 0, 0)))
        for x in (4.85, 6.95):
            a.add(shcs(0.75), frame((x, s * 13.2, 4.25), (0, 0, 1)))
        a.add(inner if s > 0 else innerR, on_y(GI if s > 0 else -GI + 0.25))
        for x, z, _ in rail_h:  # through the plate and a spacer into nut inserts in the side rail
            a.add(shcs(0.75), frame((x, s * (GI - 0.25), z), (0, -s, 0)))
            a.add(spacer(0.28, 0.2, 0.5), frame((x, s * (GI + 0.01), z), (0, s, 0)))
        for x, z, _ in post_h + beam_h:
            a.add(shcs(1.5), frame((x, s * GO, z), (0, s, 0)))
            a.add(locknut(), frame((x, s * (GI - 0.25 - 0.23), z), (0, s, 0)))
        a.add(block_, shift(PX, y, PZI))
        a.add(axle, frame((PX, 9.87 if s > 0 else -13.87, PZI), Y))
        a.add(bearing("1/2"), frame((JX, s * (GI - 0.25), JZ), (0, -s, 0)))
        for q in (TT, UU, I1):
            a.add(bearing("1/2"), frame((q[0], s * (GI - 0.25), q[1]), (0, -s, 0)))
    # portal cross tube: post to post, with corner gussets behind
    beam(a, "0221", "Tower cross tube", (5.9, -GI + 0.25, CTZ), (5.9, GI - 0.25, CTZ), (1, 0, 0), plugs=(1, 1), wall=0.0625)
    for s in (1, -1):
        n = "0222" if s > 0 else "0223"
        h = [(s * 13.2, 4.9, 0.201), (s * 13.2, 6.0, 0.201), (s * 13.2, 7.6, 0.201), (s * 11.5, CTZ, 0.201), (s * 10.2, CTZ, 0.201)]
        g = flat(n, "Portal corner gusset", poly([(s * 13.65, 4.4), (s * 13.65, 8.1), (s * 12.8, 8.1), (s * 9.75, 5.86), (s * 9.75, 4.94), (s * 12.7, 4.4)], 0.12), 0.25, AL, h, rim=0.2, wall=0.13)
        a.add(g, on_x(4.65))
        for y, z, _ in h:
            a.add(shcs(0.625), frame((4.65, y, z), (-1, 0, 0)))
    pivot_drive(a)
    front_drive(asm, a, mast_p)


def foot_shape(length, plug_w):
    """Pad on top of the side rail, spigot up into the post."""
    pad = box(-length / 2, length / 2, -0.5, 0.5, 0, 0.5)
    spig = box(-plug_w / 2, plug_w / 2, -0.37, 0.37, 0.4, 1.9)
    core = [box(-plug_w / 2 + 0.2, -0.12, -0.2, 0.2, 0.6, 3), box(0.12, plug_w / 2 - 0.2, -0.2, 0.2, 0.6, 3)]
    return cut(fuse(pad, spig), *core, *[cyl((x, 0.0, -1), (x, 0.0, 1), 0.201) for x in (-1.05, 1.05)], *[cyl((x, -1, 1.5), (x, 1, 1.5), 0.159) for x in (-0.75, 0, 0.75)])


r25 = lambda n: 0.25 / 2 / math.sin(math.pi / n)


def pivot_drive(a):
    """X44, 12:60 and 14:60 spur gears, 16:16 then 16:32 #25 on both sides = 43:1."""
    N = (KX + 1.86 * math.cos(math.radians(12)), KZ + 1.86 * math.sin(math.radians(12)))
    M = (N[0] + 1.8 * math.cos(math.radians(-40.5)), N[1] + 1.8 * math.sin(math.radians(-40.5)))
    y0, y1 = 0.75, 2.2  # inner faces of the two plates
    keep = Polygon([(4.9, 3.12), (15, 3.12), (15, 7.6), (4.9, 7.6)]).difference(rect(4.0, 6.95, 0, 5.92, 0.02))
    body = [disc((JX, JZ), 1.8), disc((KX, KZ), 1.7), disc(N, 1.8), disc((7.5, 4.3), 0.9)]
    posts = [(7.45, 3.85), (12.6, 6.2), (10.35, 3.52)]
    tabs = [disc(p, 0.8) for p in posts]
    h = [(JX, JZ, 1.125, 0.18), (KX, KZ, 1.125, 0.18), (*N, 1.125, 0.18), (7.4, 4.6, 0.201), (7.4, 5.15, 0.201)] + [(*p, 0.201) for p in posts]
    ring = [(M[0] + 0.625 * math.cos(t), M[1] + 0.625 * math.sin(t), 0.201, 0.08) for t in (0.3, 1.87, 3.44, 5.01)]
    near = flat("0224", "Pivot gearbox plate, motor side", soften(hull(*body, disc(M, 2.4), *tabs).intersection(keep), 0.12, 0), 0.25, AL, h + [(*M, 0.76, 0.3)] + ring, span=2.4)
    far = flat("0225", "Pivot gearbox plate, outboard", soften(hull(*body, *tabs).intersection(keep), 0.12, 0), 0.25, AL, h, span=2.4)
    a.add(near, on_y(y0))
    a.add(far, on_y(y1 + 0.25))
    lug = part("0226", "Gearbox lug, billet", box(6.9, 7.85, 0, 0.5, 4.4, 5.4), AL, "mill")
    a.add(lug, shift(0, y0 - 0.75, 0))
    a.add(lug, shift(0, y1 + 0.25, 0))
    for x, z in posts:
        post(a, (x, y0, z), (x, y1, z))
    a.add(x44(), frame((M[0], y0 - 0.25, M[1]), Y, (0, 0, 1)))
    a.add(gear(12, bore="spline", mat="steel"), frame((M[0], y0 + 0.05, M[1]), Y))
    a.add(gear(60), frame((N[0], y0 + 0.05, N[1]), Y))
    a.add(gear(14, mat="steel"), frame((N[0], y0 + 0.6, N[1]), Y))
    a.add(gear(60), frame((KX, y0 + 0.6, KZ), Y))
    ym = y0 + 1.2
    for q in ((KX, KZ), (JX, JZ)):
        a.add(sprocket(16), frame((q[0], ym, q[1]), Y))
    for q in ((KX, KZ), N, (JX, JZ)):
        a.add(bearing("1/2"), frame((q[0], y1 + 0.25, q[1]), Y))
        a.add(bearing("1/2"), frame((q[0], y0 - 0.25, q[1]), (0, -1, 0)))
    for q in ((KX, KZ), N):
        a.add(hexbar(2.05), frame((q[0], y0 - 0.3, q[1]), Y))
    a.add(Part("chain #25 intake 1", "#25 chain loop, intake transfer", loop([(KX, KZ, r25(16)), (JX, JZ, r25(16))], 0.23, 0.13), "black steel", source="WCP", mass=0.06), on_y(ym + 0.12))
    a.add(hexbar(25.3), frame((JX, -12.65, JZ), Y))
    c = Part("chain #25 intake 2", "#25 chain loop, intake final stage", loop([(JX, JZ, r25(16)), (PX, PZI, r25(32))], 0.23, 0.13), "black steel", source="WCP", mass=0.21)
    for s in (1, -1):
        a.add(sprocket(16), frame((JX, s * 10.42, JZ), (0, s, 0)))
        a.add(c, on_y(s * 10.475 + 0.065))


def front_drive(asm, a, posts):
    """X44 for A, B, C and the two top rollers. It sits on the right tower."""
    y = -10.95
    mount = hull(*[disc(q, 0.9) for q in posts])
    a.add(flat("0232", "Front roller motor plate", mount, 0.25, AL, [(*RM, 0.76, 0.75)] + posts + [(RM[0] + 0.625 * math.cos(t), RM[1] + 0.625 * math.sin(t), 0.201, 0.08) for t in (0.3, 1.87, 3.44, 5.01)]), on_y(y))
    for x, z, _ in posts:
        post(a, (x, y - 0.25, z), (x, -GI + 0.25, z))
    a.add(x44(), frame((RM[0], y, RM[1]), (0, -1, 0), (1, 0, 0)))
    a.add(bearing("1/2"), frame((RM[0], -GI + 0.25, RM[1]), (0, 1, 0)))
    a.add(part("0233", "Motor hex adapter, spline bore", cut(extrude(roundhex(0.5), 1.45), cyl((0, 0, -1), (0, 0, 0.6), 0.314)), "steel", "lathe"), frame((RM[0], -11.25, RM[1]), (0, -1, 0)))
    pull(a, 15, RM, -1, 2)
    pull(a, 15, RM, -1, 1)
    # 15:36 and 30:36 turn B and C at 1/2.9 of motor speed, 36:20 speeds A back up, 15:48 turns T and U at 1/3.2
    a.add(belt("front 1", [(*RM, htd(15)), (PX, PZI, htd(36))]), lane(-1, 2))
    a.add(belt("top 1", [(*RM, htd(15)), (*TT, htd(48))]), lane(-1, 1))
    a.add(pulley(36, 0.42, "bearing"), frame((PX, -L2, PZI), (0, -1, 0)))
    a.add(pulley(30, 0.44, "bearing"), frame((PX, -L1, PZI), (0, -1, 0)))
    for y_ in (0.02, 0.59):
        a.add(big_bearing(), frame((PX, -L1 - y_, PZI), (0, -1, 0)))
    # top roller T across the indexer, and U: two short rollers over the ends of a docked coral
    t = live_roller("T", "roller_T", TT, (-12.74, 12.74))
    asm.add(t)
    pull(t, 48, TT, -1, 1)
    for s, k in ((-1, 2), (1, 2)):
        pull(t, 24, TT, s, k)
        a.add(belt("top 2", [(*TT, htd(24)), (*UU, htd(24))]), lane(s, k))
    ties = [(8.3, 15.35), (6.75, 15.35)]
    hang = soften(unary_union([hull(disc(TT, 1.6), disc(ties[0], 0.8)), hull(disc(UU, 1.5), *[disc(q, 0.75) for q in ties])]), 0.25, 0)
    hanger = flat("0234", "Top roller hanger", hang, 0.25, PC, [(*TT, 1.125, 0.15), (*UU, 1.125, 0.15)] + [(*q, 0.201) for q in ties], rib=0.22, rim=0.22)
    for s in (-1, 1):
        ys = sorted(abs(w) * s for _, w, _ in WHEELS["U"] if w * s > 0)
        mid, end = sum(ys) / 2, (ys[-1] + 0.3 if s < 0 else ys[0] - 0.3)
        a.add(hanger, on_y(mid + 0.125))
        for q in (TT, UU):
            a.add(bearing("1/2"), frame((q[0], mid + s * 0.125, q[1]), (0, s, 0)))
        for q in ties:
            lo, hi = sorted((mid + s * 0.125, s * (GI - 0.25)))
            a.add(standoff(round(hi - lo, 3)), frame((q[0], lo, q[1]), Y))
            a.add(shcs(0.5), frame((q[0], mid - s * 0.125, q[1]), (0, -s, 0)))
            a.add(shcs(0.5), frame((q[0], s * GI, q[1]), (0, s, 0)))
        u = Asm(f"02 Roller U {'left' if s > 0 else 'right'}", "roller_U")
        asm.add(u)
        u.add(hexbar(round(12.74 - abs(end), 3)), frame((UU[0], end if s > 0 else -12.74, UU[1]), Y))
        for _, w, wide in WHEELS["U"]:
            if w * s > 0:
                u.add(flexwheel(2.0, wide), frame((UU[0], w - wide / 2, UU[1]), Y))
        pull(u, 24, UU, s, 2)
        u.add(bhcs(0.75), frame((UU[0], end, UU[1]), (0, -s, 0)))


# ---------------------------------------------------------------- moving intake, drawn in the floor pose
def cassette(asm):
    a = Asm("02 Intake", "intake")
    asm.add(a, FOLD)
    leg = [hull(disc(K1, 1.95), disc(K2, 2.4)), hull(disc(K2, 2.4), disc(K3, 2.4))]
    neck = V(K3) + V((-0.15, 2.4))
    cheek = unary_union([hull(disc((PX, PZI), 2.7), disc(T1, 2.3), disc(C_, 2.4)), hull(disc(C_, 2.4), disc(T2, 2.3), disc(B, 2.0)), hull(disc(C_, 2.4), disc(neck, 1.6), disc(B, 2.0)),
                         hull(disc(neck, 2.6), disc(K3, 2.4)), hull(disc(C_, 2.0), disc(neck, 2.2)), *leg])
    cheek = soften(cheek.intersection(Polygon([(0, -5), (0, 40), (60, 40), (60, -5)])), 0.35)
    _, hook, pin = swing_points()
    cheek = unary_union([cheek, hull(disc(hook, 0.8), disc(C_, 2.2))])
    ring = [(PX + 1.0 * math.cos(t), PZI + 1.0 * math.sin(t), 0.201, 0.1) for t in np.arange(6) * math.pi / 3 + 0.3]
    ends = [(*(V(T1) + RUN * o), 0.201) for o in (-0.5, 0.5)] + [(*T2, 0.201)]
    tab = [(float(PX + 2.6), PZI + 0.35, 0.201)]
    bores = [(*q, 1.125, 0.22) for q in (B, C_, K1, K2, K3)]
    side = flat("0201", "Intake cheek", cheek, 0.25, AL, [(PX, PZI, 1.5, 0.12)] + ring + ends + bores + [(*hook, 0.201), (*pin, 0.201)], span=2.9)
    for s in (1, -1):
        a.add(side, on_y(CW if s > 0 else -CW + 0.25))
        for x, z, _ in ends:
            a.add(shcs(0.625), frame((x, s * CW, z), (0, s, 0)))
        for q in (B, C_, K1, K2, K3):
            a.add(bearing("1/2"), frame((q[0], s * (CW - 0.25), q[1]), (0, -s, 0)))
    for n, t, w in (("0203", T1, 2), ("0204", T2, 1)):
        beam(a, n, "Intake ladder cross tube", (t[0], -CW + 0.25, t[1]), (t[0], CW - 0.25, t[1]), (RUN[0], 0, RUN[1]), w=w, pitch=1 if w == 1 else 0.5, wall=0.0625, plugs=(1, 1))
    link = soften(unary_union([hull(disc(p, 1.5), disc(q, 1.5)) for p, q in ((K1, K2), (K2, K3))]), 0.3, 0)
    a.add(flat("0205", "Wall roller link", link, 0.25, PC, [(*q, 1.125, 0.12) for q in (K1, K2, K3)], pocket=False), on_y(LINK + 0.125))
    for q in (K1, K2, K3):
        a.add(bearing("1/2"), frame((q[0], LINK - 0.125, q[1]), (0, -1, 0)))
    for s in (1, -1):  # spring hooks and the travel pins that ride in the arm slots
        a.add(standoff(round(SPRING_Y[s] - CW + 0.15, 3)), frame((hook[0], s * CW, hook[1]), (0, s, 0)))
        a.add(standoff(0.42), frame((pin[0], s * CW, pin[1]), (0, s, 0)))
        for q in (hook, pin):
            a.add(shcs(0.5), frame((q[0], s * (CW - 0.25), q[1]), (0, -s, 0)))
    six = [(math.cos(t), math.sin(t)) for t in np.arange(6) * math.pi / 3 + 0.3]
    # looks down the wall: tells the code a coral is climbing, so it can hold the turn rate down
    a.add(ranger(), frame((T2[0], 4.0, T2[1] - 0.52), (0, 0, -1), (0, 1, 0)))
    hub = part("0206", "Intake pivot hub, billet", cut(fuse(cyl((0, 0, 0), (0, 0, 0.75), 1.7), cyl((0, 0, 0.55), (0, 0, 0.75), 2.6)), cyl((0, 0, 0), (0, 0, 0.25), 1.5), cyl((0, 0, -1), (0, 0, 2), 1.1), *[cyl((x, z, -1), (x, z, 2), 0.159) for x, z in six]), AL, "mill")
    from cots import _teeth

    sp = _teeth(32, r25(32) + 0.075, r25(32) - 0.065, (0.09, 0.27)).difference(disc((0, 0), 1.72))
    for q in six:
        sp = sp.difference(disc(q, 0.201))
    s32 = Part("32T #25 plate", "32T #25 plate sprocket, bolted", extrude(sp, 0.11), AL, source="WCP")
    rot = lambda y, d_: frame((PX, y, PZI), (0, d_, 0), (1, 0, 0))
    for s in (1, -1):
        a.add(hub, rot(s * (CW - 1.0), s))
        a.add(big_bearing(), rot(s * (CW - 1.0), s))
        a.add(big_bearing(), rot(s * (CW - 0.25), s))
        a.add(s32, rot(s * (CW - 0.58), s))
        for x, z, *_ in ring:
            a.add(shcs(0.5), frame((x, s * CW, z), (0, s, 0)))

    # rollers: front ones are driven on the right, wall ones on the left
    f = lambda g: asm.add(g, FOLD)
    b = f(live_roller("B", "roller_B", B, (-L1 - 0.44, CW + 0.02)))
    pull(b, 36, B, -1, 1)
    c = f(live_roller("C", "roller_C", C_, (-L2 - 0.44, SW + 0.04), 1))
    pull(c, 36, C_, -1, 1)
    pull(c, 36, C_, -1, 2)
    a.add(belt("front 2", [(PX, PZI, htd(30)), (*C_, htd(36)), (*B, htd(36))]), lane(-1, 1))  # one belt, three pulleys
    for q, end in ((K3, L2 + 0.44), (K2, L2 + 0.44), (K1, L1 + 0.44)):
        n = {K3: "K3", K2: "K2", K1: "K1"}[q]
        g = f(live_roller(n, f"roller_{n}", q, (-CW - 0.02, end), -1))
        for k in {"K3": (1, 2), "K2": (2, 1), "K1": (1,)}[n]:
            pull(g, 24, q, 1, k)
    a.add(belt("wall 1", [(PX, PZI, htd(36)), (*K3, htd(24))]), lane(1, 1))
    a.add(belt("wall 2", [(*K3, htd(24)), (*K2, htd(24))]), lane(1, 2))
    a.add(belt("wall 3", [(*K2, htd(24)), (*K1, htd(24))]), lane(1, 1))
    swing(asm)


SPRING_Y = {1: 11.98, -1: 11.54}  # left spring in the outer belt lane, which is empty there; right one in the inner lane


def turn2(p, c, deg):
    a = math.radians(deg)
    d_ = V(p) - V(c)
    return V(c) + V((d_[0] * math.cos(a) - d_[1] * math.sin(a), d_[0] * math.sin(a) + d_[1] * math.cos(a)))


def swing_points():
    """Spring lug on the arm, spring hook and travel pin on the cheek. The pull line passes below C, so it presses roller A down."""
    c, u = V(C_), unit(V(A) - V(C_))
    n = V((-u[1], u[0]))
    return c + u * 3.0 - n * 1.05, c + u * 0.6 - n * 1.45, turn2(c + u * 2.2, c, 13)


def swing(asm):
    """Front roller A on two arms that pivot on roller C's shaft. Springs hold it down, a stop sets its height."""
    w = Asm("02 Front roller arms", "intake_swing")
    asm.add(w, FOLD)
    c, p = V(C_), V(A)
    u = unit(p - c)
    n = V((-u[1], u[0]))
    lug, hook, pin = swing_points()
    prof = unary_union([hull(disc(C_, 1.75), disc(A, 1.7)), hull(disc(C_, 1.5), disc(c + u * 2.2, 1.9), disc(lug, 0.6), disc(c + u * 4.4, 1.2))])
    arc = [turn2(pin, c, -a) for a in np.linspace(0, J["swing_deg"], 14)]  # the cheek pin rides here: it is both travel stops
    slot = unary_union([hull(disc(p_, 0.4), disc(q_, 0.4)) for p_, q_ in zip(arc, arc[1:])])
    arm_ = flat("0202", "Front roller arm", soften(prof, 0.3), 0.25, AL, [(*C_, 1.125, 0.2), (*A, 1.125, 0.2), (*lug, 0.201)], rib=0.24, rim=0.26, span=2.4, slots=[slot], keep=slot.buffer(0.2))
    long = float(np.linalg.norm(lug - hook))
    spring = Part("9654K extension spring", "Extension spring, 7/16 in OD x 2.5 in, 8 lb/in", pipe((0, 0, 0), (0, 0, long), 0.44, 0.28), "steel", source="McMaster-Carr", mass=0.05)
    d_ = (hook - lug) / long
    for s in (1, -1):
        w.add(arm_, on_y(SW if s > 0 else -SW + 0.25))
        w.add(bearing("1/2"), frame((*C_[:1], s * (SW - 0.25), C_[1]), (0, -s, 0)))
        w.add(bearing("1/2"), frame((A[0], s * (SW - 0.25), A[1]), (0, -s, 0)))
        y = SPRING_Y[s]
        w.add(spring, frame((lug[0], s * y, lug[1]), (d_[0], 0, d_[1])))
        w.add(standoff(round(y - SW + 0.15, 3)), frame((lug[0], s * SW, lug[1]), (0, s, 0)))
    w.add(belt("front 4", [(*C_, htd(36)), (*A, htd(20))]), lane(-1, 2))
    g = live_roller("A", "roller_A", A, (-L2 - 0.44, SW + 0.04), 1)
    asm.add(g, FOLD)
    pull(g, 20, A, -1, 2)


# ---------------------------------------------------------------- indexer and dock
def dock(asm):
    a = asm.sub("03 Indexer", "chassis")
    back = RAILS[1] + 0.5
    top = 13.4  # the arm sprocket comes down to 13.56 in the starting pose
    # ribs carry the padded back stop and the belt pulleys
    arc = [tuple(C0 + (RC + PAD) * V((math.cos(t), math.sin(t)))) for t in np.linspace(-math.pi, math.radians(-100), 16)]
    end = C0 + (RC + PAD) * V((math.cos(math.radians(-80)), math.sin(math.radians(-80))))
    line = lambda x: I3[1] + (I1[1] - I3[1]) * (x - I3[0]) / (I1[0] - I3[0])  # belt centre line
    pts = [(C0[0] - RC - PAD, top)] + arc + [tuple(end), (I3[0] - 0.2, I3[1] + 0.35), (9.0, line(9.0) + 0.35), (13.6, line(13.6) + 0.35), (14.6, I1[1] + 0.2), (14.75, 6.2), (14.75, 3.8), (13.75, 3.8), (13.5, 5.9), (11.6, 6.35), (8.6, 6.55), (7.9, 5.3), (6.95, 5.3),
           (6.95, 6.02), (4.85, 6.02), (4.85, 4.8), (2.6, 3.25), (back + 0.98, 3.25), (back + 0.98, 2.1), (back + 0.05, 2.1), (back + 0.05, top - 0.6), (back + 0.65, top)]
    prof = soften(Polygon(pts).buffer(0), 0.12, 0)
    holes = [(back + 0.55, 2.7, 0.201), (back + 0.55, 3.4, 0.201), (back + 0.75, 8.6, 0.201), (3.3, 6.6, 0.201), (JX, JZ, 0.7, 0.1), (*I1, 1.125, 0.1), (*I3, 1.125, 0.1), (14.4, 4.3, 0.201), (back + 0.75, 12.8, 0.201)]
    rib = flat("0301", "Dock rib, 1/4 in polycarbonate", prof, 0.25, PC, holes, rib=0.3, rim=0.3, span=2.6)
    short = flat("0305", "Dock rib, inner, 1/4 in polycarbonate", prof.intersection(rect(-20, 5.2, 0, 20, 0)), 0.25, PC, [h for h in holes if h[0] < 4.5], rib=0.3, rim=0.3, span=2.6)
    for y in RIBS:  # the inner pair only backs the pads
        a.add(rib if y in (RIBS[0], RIBS[3]) else short, on_y(y + 0.125))
        for q in (I1, I3) if y in (RIBS[0], RIBS[3]) else ():  # the inner ribs only carry the coral
            a.add(bearing("1/2"), frame((q[0], y + (0.125 if y > 0 else -0.125), q[1]), (0, 1 if y > 0 else -1, 0)))
    # padded back stop, one block each side of the end effector
    ring = [C0 + (RC + PAD) * V((math.cos(t), math.sin(t))) for t in np.linspace(-math.pi, math.radians(-100), 16)]
    inner = [C0 + RC * V((math.cos(t), math.sin(t))) for t in np.linspace(math.radians(-100), -math.pi, 16)]
    shell = Polygon([(C0[0] - RC - PAD, top)] + [tuple(q) for q in ring + inner] + [(C0[0] - RC, top)])
    for n, (y0, y1), nm in (("0307", (-6.88, -4.63), "right"), ("0308", (2.83, 5.48), "left")):
        a.add(part(n, f"Back stop pad, {nm}, 1/2 in dense foam", extrude(shell, y1 - y0), "silicone", "fab", mass=0.05), on_y(y1))
    pairs = ((RIBS[0], RIBS[1]), (RIBS[2], RIBS[3]))
    for p, q in pairs + ((RIBS[1], RIBS[2]),):
        for h in (holes[2:4] + holes[9:] if p != RIBS[1] else holes[3:4]):
            post(a, (h[0], p + 0.125, h[1]), (h[0], q - 0.125, h[1]))
    # belts: 18T pulleys on live shafts at both ends
    i1 = Asm("03 Roller I1", "roller_I1")
    i3 = Asm("03 Roller I3", "roller_I3")
    asm.add(i1)
    asm.add(i3)
    i1.add(hexbar(25.48), frame((I1[0], -12.74, I1[1]), Y))
    i3.add(hexbar(12.7), frame((I3[0], RIBS[0] - 0.3, I3[1]), Y))
    for y0, y1 in WIDE:
        w = y1 - y0
        for g, q in ((i1, I1), (i3, I3)):
            g.add(pulley(18, round(w, 2)), frame((q[0], y0, q[1]), Y))
        a.add(belt("indexer wide", [(*I1, htd(18)), (*I3, htd(18))], w - 0.12, mass=0.09), on_y(y1 - 0.06))
    for y0, y1 in ((-8.85, -7.0), (-4.95, -2.8), (-2.25, 3.15), (5.55, 8.85)):  # grippy sleeves fill every gap: a bare patch here cost 2 to 12% of pickups in the physics
        i1.add(roller(round(y1 - y0, 3)), frame((I1[0], y0, I1[1]), Y))
        i1.add(sleeve(round(y1 - y0, 3)), frame((I1[0], y0, I1[1]), Y))
    clip = part("0302", "Dock foot, billet", cut(box(back, back + 0.95, 0, 0.5, 0, 1.5), box(back + 0.15, back + 0.8, 0.13, 0.6, 0.72, 1.35)), AL, "mill")
    clip2 = part("0306", "Indexer foot, billet", box(14.05, 14.85, 0, 0.5, 0, 0.9), AL, "mill")
    for y in RIBS:
        a.add(clip, shift(0, y + 0.125, 2.1))
        if y in (RIBS[0], RIBS[3]):
            a.add(clip2, shift(0, y + 0.125, 3.75))
        a.add(shcs(1.0), frame((back + 0.95, y + 0.37, 2.6), (1, 0, 0)))
    wall_drive(asm, a, i1)
    # side walls funnel a coral to within an inch of centre
    e, (z0, z1) = HALF_DOCK, J["wall_z"]
    for s in (1, -1):
        q = [(x, GY + s * w) for x, w in WALLS]
        outer = LineString(q).buffer(0.25, single_sided=True, join_style=2) if s < 0 else LineString(q).buffer(-0.25, single_sided=True, join_style=2)
        slab = extrude(outer, z1 - z0)
        cutter = [cyl((h[0], -20, h[1] - z0), (h[0], 20, h[1] - z0), d) for h, d in ((TT, 0.7), (UU, 0.7), (I1, 1.6))]
        a.add(part("0303" if s > 0 else "0304", "Side wall, 1/4 in polycarbonate, strip bent", cut(slab, *cutter), PC, "fab"), shift(z=z0))
        for x, z in ((5.4, 12.0), (6.4, 9.6)):
            w = GY + s * (e + 0.25 + (x - 4.5) * (8.0 - e) / 5.5)
            g = s * (GI - 0.25)
            lo, hi = sorted((w, g))
            a.add(standoff(round(hi - lo - 0.04, 3)), frame((x, lo + 0.02, z), Y))
    a.add(ranger(), frame((ARM_X - 0.6, 4.0, 6.9), (0, 0, 1), (0, 1, 0)))
    cameras(asm)


def wall_drive(asm, a, i1):
    """X44 under the belts, 12:24 spur, turns roller I1. I1 turns the belts and, from its left end, the wall."""
    y = -3.35  # inner face of the motor plate; the gear sits between it and a second plate
    G_ = (WM[0] + 0.35, WM[1] + 0.2)
    M = (G_[0] - 0.9 * math.cos(math.radians(50)), G_[1] - 0.9 * math.sin(math.radians(50)))
    ties = [(13.7, 4.45), (11.75, 6.0)]
    foot = disc((14.35, 4.4), 1.0)
    room = rect(9.8, 14.98, 3.12, 6.25, 0.05)
    holes = [(*G_, 1.125, 0.12), (14.5, 4.3, 0.201)] + [(*q, 0.201) for q in ties]
    plate_ = hull(disc(G_, 1.7), disc(M, 2.4), foot).intersection(room)
    a.add(flat("0311", "Wall motor plate", plate_, 0.25, AL, holes + [(*M, 0.76, 0.2)] + [(M[0] + 0.625 * math.cos(t), M[1] + 0.625 * math.sin(t), 0.201, 0.08) for t in (0.3, 1.87, 3.44, 5.01)]), on_y(y))
    a.add(flat("0312", "Wall gear plate", hull(disc(G_, 1.6), foot, disc(ties[1], 0.7)).intersection(room), 0.25, AL, holes, pocket=False), on_y(y + 1.35))
    for q in ties:
        post(a, (q[0], y, q[1]), (q[0], y + 1.1, q[1]))
    a.add(x44(), frame((M[0], y - 0.25, M[1]), Y, (0, 0, 1)))
    a.add(gear(12, bore="spline", mat="steel"), frame((M[0], y + 0.05, M[1]), Y))
    a.add(gear(24), frame((G_[0], y + 0.05, G_[1]), Y))
    a.add(hexbar(1.66), frame((G_[0], y - 0.28, G_[1]), Y))
    a.add(bearing("1/2"), frame((G_[0], y, G_[1]), Y))
    a.add(bearing("1/2"), frame((G_[0], y + 1.1, G_[1]), (0, -1, 0)))
    yb = y + 0.62
    a.add(pulley(18), frame((G_[0], yb, G_[1]), Y))
    i1.add(pulley(18), frame((I1[0], yb, I1[1]), Y))
    a.add(belt("wall motor", [(*G_, htd(18)), (*I1, htd(18))]), on_y(yb + 0.385))
    pull(i1, 24, I1, 1, 2)
    a.add(belt("wall 0", [(*I1, htd(24)), (PX, PZI, htd(36))]), lane(1, 2))
    a.add(pulley(36, 0.86, "bearing"), frame((PX, L1, PZI), Y))
    for y_ in (0.02, 0.59):
        a.add(big_bearing(), frame((PX, L1 + y_, PZI), Y))


def cameras(asm):
    m = asm.sub("08 Cameras", "chassis")
    aims = [((-11.6, 12.0, 8.1), (0.45, 1, 0.2)), ((-5.6, 12.0, 8.1), (0.1, 1, 0.2))]
    bracket = part("0810", "Camera bracket, billet", fuse(box(-0.9, 0.9, -0.15, 0.15, -0.9, 0.9), box(-0.9, 0.9, -0.15, 1.1, -0.9, -0.65)), "black plastic", "print")
    for (x, y, z), d_ in aims:
        q = unit(d_)
        side = unit(np.cross((0, 0, 1), q))
        m.add(camera(), frame(V((x, y, z)) - q * 1.1, q, side))
        flatq = unit((q[0], q[1], 0))
        m.add(bracket, frame(V((x, y, z)) - q * 1.45, (0, 0, 1), np.cross(-flatq, (0, 0, 1))))
        m.add(standoff(round(z - 1.19 - 6.17, 2)), frame((*(V((x, y, z)) - q * 1.45 - flatq * 0.55)[:2], 6.17), (0, 0, 1)))
