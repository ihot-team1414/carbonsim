"""04 elevator: WCP GreyT cascade hardware (KIT-0048 + KIT-0049) on 2x1 punched tube.

The kit drives one chain in the middle. Here a chain on each side lifts stage 1, so
an off-centre arm load cannot rack it. The centre stays open for the climb cage.
"""

from atoll import *

XC = -0.5  # elevator plane; tubes span x -1.5 to 0.5. Close behind the arm, so the arm overhangs as little as it can
Y0, Y1, Y2 = 7.5, 6.0, 4.5  # upright centres: mast, stage 1, carriage. Kit gap is 0.5 per side
FIXED = (1.75, 41.25)
STAGE = (2.0, 41.35)
CAR = (3.25, 11.9)  # travel of the bearing blocks; the uprights run on up to the arm pivot
RAILS = (XC - 1.5, XC + 1.5)  # cross rails clamp the mast front and back
CHAIN_X, CHAIN_Y, SHAFT_Z, TOP_Z = XC - 2.65, 7.5, 6.2, 40.6
BRACE_X, TIE_X, TIE_Z = XC - 4.3, XC - 4.2, 20.0
R22 = 0.25 / 2 / math.sin(math.pi / 22)
FRONT, BACK = XC + 1.0, XC - 1.0
UPX = (1, 0, 0)


@lru_cache(None)
def block():
    """WCP-0897 inline clamping block. Local X spans the tube faces, Z points at the still tube."""
    body = hull(disc((-1.38, 0), 0.62), disc((1.38, 0), 0.62), disc((-0.8, 0.12), 0.75), disc((0.8, 0.12), 0.75), disc((-0.8, -0.12), 0.75), disc((0.8, -0.12), 0.75))
    s = extrude(body, 0.44)
    s = cut(s, *[box(x - 0.22, x + 0.22, -0.39, 0.39, 0.02, 1) for x in (-0.62, 0.62)], cyl((-1.2, 0, 0.25), (1.2, 0, 0.25), 0.25),
            *[cyl((x, 0, -1), (x, 0, 1), 0.2) for x in (-0.25, 0.25)])
    return Part("WCP-0897", "Elevator inline clamping bearing block", s, AL, source="WCP", mass=0.09)


@lru_cache(None)
def roller34():
    return Part("WCP-0212", "1/4 in ID x 3/4 in OD radial bearing", pipe((0, 0, 0), (0, 0, 0.281), 0.75, 0.25), "steel", source="WCP", mass=0.018)


@lru_cache(None)
def roller12():
    return Part("WCP 1/2 OD bearing", "1/4 in ID x 1/2 in OD radial bearing", pipe((0, 0, 0), (0, 0, 0.196), 0.5, 0.25), "steel", source="WCP", mass=0.006)


def bearing_block(asm, y_in, sign, z):
    """Block on a tube face at y_in. sign is the direction (in y) toward the tube it rides on."""
    f = frame((XC, y_in, z), (0, sign, 0), (1, 0, 0))
    asm.add(block(), f)
    pin = Part("WCP dowel", "1/4 x 2 in dowel pin", cyl((-1.0, 0, 0), (1.0, 0, 0), 0.25), "steel", source="WCP", detail="fastener")
    asm.add(pin, f.Multiplied(shift(0, 0, 0.25)))
    for x in (-0.62, 0.62):  # pair on the dowel rolls on the side face
        asm.add(roller12(), f.Multiplied(frame((x - 0.1, 0, 0.25), (1, 0, 0))))
    for x in (-1.375, 1.375):  # shoulder-bolt pair rolls on the front and back faces
        asm.add(roller34(), f.Multiplied(shift(x, 0, 0.47)))
        asm.add(shoulder(), f.Multiplied(shift(x, 0, 0.755)))
    for x in (-0.25, 0.25):
        asm.add(shcs(0.5), f.Multiplied(shift(x, 0, 0.2)))


@lru_cache(None)
def shoulder():
    s = fuse(cyl((0, 0, 0), (0, 0, 0.12), 0.375), cyl((0, 0, 0.001), (0, 0, -0.375), 0.249), cyl((0, 0, -0.37), (0, 0, -0.7), 0.19))
    return Part("WCP-0473", "1/4 x 3/8 in shoulder bolt, 10-32", s, "black steel", source="WCP", detail="fastener", mass=0.012)


@lru_cache(None)
def rope_pulley():
    s = revolve([(0.125, -0.19), (0.8125, -0.19), (0.68, 0), (0.8125, 0.19), (0.125, 0.19)])
    return Part("WCP-0096", "1.625 in pulley, 1/4 in groove", s, AL, source="WCP", mass=0.05)


@lru_cache(None)
def ratchet_plate():
    s = cut(extrude(hull(disc((0, 0), 1.2), disc((0.85, 0), 0.5), disc((-0.85, 0), 0.5)), 0.125), moved(extrude(ngon(0.501), 1), shift(z=-0.5)))
    return Part("WCP-0585", "Ratchet plate, 1/2 in hex (rope tensioner)", s, "steel", source="WCP", mass=0.05)


def build(asm):
    e = asm.sub("04 Elevator mast", "chassis")
    for s in (1, -1):
        beam(e, "0401", "Mast upright", (XC, s * Y0, FIXED[0]), (XC, s * Y0, FIXED[1]), UPX, wall=0.0625, plugs=(1, 1))
        for x, d in ((RAILS[1] + 0.5, 1), (RAILS[0] - 0.5, -1)):
            for z in (2.25, 3.25):
                e.add(shcs(1.5), frame((x, s * Y0, z), (d, 0, 0)))
        if s > 0:  # two range sensors that see the post under the branch, whatever the level: both when the arm is in line with it, one when it is off to a side
            eyes = [V((0.72, 8.42, z)) for z in (23.4, 24.7)]  # on the outer face of the mast, clear of the stage 1 bearings
            aim = [V((D["arm"]["plane_x"] - 0.3 + d, 28.4, 22.5)) for d in (-0.5, 0.5)]
            holes = [(XC, z) for z in (22.9, 25.1)]
            e.add(part("0445", "Branch sensor bracket", cut(box(XC - 0.6, 1.3, 8.0, 8.25, 22.5, 25.5), *[cyl((x, 7, z), (x, 9, z), 0.201) for x, z in holes]), "black plastic", "print"))
            for x, z in holes:
                e.add(shcs(0.5), frame((x, 8.25, z), (0, 1, 0)))
            for o, q in zip(eyes, aim):
                e.add(ranger(), frame(o, unit(q - o), (0, 0, 1)))
        # sway brace: turns the mast base into a truss across the robot
        a, b = V((XC + 0.5, s * 8.5, 15.2)), V((XC + 0.5, s * 12.7, 4.35))  # front faces flush with the mast
        beam(e, "0402", "Mast sway brace", a, b, (1, 0, 0), wall=0.0625, w=1, pitch=1)
        up = unit(a - b)
        top_g = "0403" if s > 0 else "0404"
        prof = hull(disc((s * 7.86, 13.0), 0.84), disc((s * 7.86, 17.0), 0.84), disc((s * 9.75, 12.3), 0.9), disc((s * 8.5, 16.4), 0.9)).intersection(rect(*sorted((s * 7.45, s * 12)), 10, 20, 0))
        q = a - up * 1.6
        h = [(s * 7.75, 13.0, 0.201), (s * 7.75, 15.0, 0.201), (s * 7.75, 17.0, 0.201), (*(a - up * 0.9)[1:], 0.201), (*(a - up * 1.9)[1:], 0.201)]
        flat(top_g, "Sway brace gusset, upper", prof, 0.25, AL, h)
        e.add(CUSTOM[f"1414-25-P-{top_g}"], on_x(FRONT))
        for y, z, _ in h:
            e.add(shcs(0.625), frame((FRONT + 0.25, y, z), (1, 0, 0)))
        foot = "0405" if s > 0 else "0406"
        part(foot, "Sway brace foot, billet", cut(box(-1.0, 1.0, *sorted((s * 11.75, s * 12.98)), 2.2, 4.6), box(-0.01, 1.01, *sorted((s * 11.0, s * 13.2)), 4.0, 5.0),
             box(-0.84, 0.84, *sorted((s * 11.0, s * 13.2)), 2.32, 4.0)), AL, "mill")
        e.add(CUSTOM[f"1414-25-P-{foot}"], shift(XC, 0, 0))
        for x, d in ((RAILS[1] + 0.5, 1), (RAILS[0] - 0.5, -1)):
            for y in (11.8, 12.7):
                e.add(shcs(1.25), frame((x, s * y, 3.0), (d, 0, 0)))

    # top brace stands off behind the mast, as in the kit, so the stages pass in front
    beam(e, "0407", "Mast top cross tube", (BRACE_X, -8, 40.2), (BRACE_X, 8, 40.2), (0, 0, 1), w=1, pitch=1, wall=0.0625)
    prof = hull(disc((CHAIN_X, SHAFT_Z), 1.9), disc((XC + 0.5, 4.5), 1.0), disc((XC + 0.5, 9.5), 1.0), disc((XC - 0.5, 9.5), 1.0))
    hb = [(CHAIN_X, SHAFT_Z, 1.125)] + [(x, z, 0.201) for x, z in ((XC - 0.5, 4.5), (XC + 0.5, 4.5), (XC - 0.5, 9.5), (XC + 0.5, 9.5))]
    bottom = flat("0408", "Drive side plate", prof, 0.25, AL, hb)
    prof = hull(disc((CHAIN_X, TOP_Z), 1.5), disc((XC + 0.5, 37.0), 1.0), disc((XC + 0.5, 40.7), 1.0), disc((BRACE_X, 40.2), 1.0))
    ht = [(CHAIN_X, TOP_Z, 1.125)] + [(x, z, 0.201) for x, z in ((XC + 0.5, 37.0), (XC - 0.5, 38.0), (XC + 0.5, 40.7))] + [(BRACE_X, 40.2, 0.201)]
    top = flat("0409", "Idler side plate", prof, 0.25, AL, ht)
    prof = hull(disc((TIE_X, TIE_Z), 1.0), disc((XC + 0.5, 18.0), 0.9), disc((XC + 0.5, 22.0), 0.9))
    hm = [(TIE_X, TIE_Z + o, 0.201) for o in (-0.5, 0.5)] + [(x, z, 0.201) for x, z in ((XC + 0.5, 18.0), (XC - 0.5, 19.0), (XC - 0.5, 21.0), (XC + 0.5, 22.0))]
    mid = flat("0410", "Climber tie plate", prof, 0.25, AL, hm)
    for s in (1, -1):
        for q in (bottom, top, mid):
            e.add(q, on_y(8.25 if s > 0 else -8.0))
        for x, z, _ in hb[1:] + ht[1:] + hm:
            e.add(shcs(0.5), frame((x, s * 8.25, z), (0, s, 0)))
        # shaft and idler run in two bearings each: side plate outboard, inner plate or tower inboard
        for z in (SHAFT_Z, TOP_Z):
            e.add(bearing("1/2"), frame((CHAIN_X, s * 8.25, z), (0, s, 0)))
            e.add(sprocket(22), frame((CHAIN_X, s * CHAIN_Y - (0.055 if s > 0 else 0.055), z), (0, 1, 0)))
        e.add(pillow(), on_y(6.95 if s > 0 else -6.6))
        e.add(bearing("1/2"), frame((CHAIN_X, s * 6.6, TOP_Z), (0, -s, 0)))
        for z in (39.95, 40.45):
            e.add(shcs(1.5), frame((BRACE_X - 0.5, s * 6.78, z), (-1, 0, 0)))
        c = loop([(CHAIN_X, SHAFT_Z, R22), (CHAIN_X, TOP_Z, R22)], 0.23, 0.13)
        pn = "WCP-0767"
        e.add(CUSTOM.get(pn) or CUSTOM.setdefault(pn, Part(pn, "#25H chain loop with WCP-0247 turnbuckle", c, "black steel", source="WCP", mass=0.55)), on_y(s * CHAIN_Y + 0.065))
        y0 = min(s * 6.6, s * 8.45)
        e.add(shaft(1.85), frame((CHAIN_X, y0, TOP_Z), (0, 1, 0)))
        bearing_block(e, s * 7.0, -s, FIXED[1] - 0.6)
    drive(e.sub("Elevator gearbox"))
    stage(asm)
    carriage(asm)


@lru_cache(None)
def pillow():
    prof = hull(disc((CHAIN_X, TOP_Z), 1.56), rect(BRACE_X + 0.5, CHAIN_X, 39.5, 41.38, 0.05))
    return flat("0411", "Idler pillow block, billet", soften(prof, 0.05, 0), 0.35, AL, [(CHAIN_X, TOP_Z, 1.125)], pocket=False, process="mill")


def drive(g):
    """One Kraken X60, 11:60 = 5.45:1, the kit's standard Kraken ratio."""
    ya, yb = GEARBOX_Y
    c = (11 / 20 + 60 / 20) / 2
    motors = [(CHAIN_X + c * math.cos(math.radians(t)), SHAFT_Z + c * math.sin(math.radians(t))) for t in (150,)]
    faces = [disc((CHAIN_X, SHAFT_Z), 2.2)] + [disc(m, 2.75) for m in motors] + [disc((CHAIN_X - 2.15, 3.2), 0.9), disc((CHAIN_X + 0.05, 2.3), 0.9), disc((CHAIN_X - 1.42, 8.6), 0.8)]
    prof = hull(*faces).intersection(Polygon([(CHAIN_X - 5.05, 1.78), (RAILS[0] - 0.53, 1.78), (RAILS[0] - 0.53, 12), (CHAIN_X - 5.05, 12)]))
    prof = soften(prof, 0.2, 0)
    holes, sc = [(CHAIN_X, SHAFT_Z, 1.125)], []
    for i, m in enumerate(motors):
        holes.append((*m, 0.76, 0.75))
        sc += [(m[0] + math.cos(t + i), m[1] + math.sin(t + i), 0.201, 0.1) for t in np.arange(4) * math.pi / 2]
    rail = [(x, z, 0.201) for x in (CHAIN_X - 1.8, CHAIN_X) for z in (2.25, 3.25)]
    p = flat("0412", "Elevator gearbox motor plate", prof, 0.25, AL, holes + sc + rail + [(x, z, 0.201) for x, z in GEARBOX_POSTS])
    g.add(p, on_y(ya))
    for m in motors:
        g.add(x60(), frame((m[0], ya - 0.25, m[1]), (0, 1, 0)))
        g.add(gear(11, width=0.75, bore="spline", mat="steel"), frame((m[0], ya + 0.12, m[1]), (0, 1, 0)))
    for s in sc:
        g.add(shcs(0.5), frame((s[0], ya, s[1]), (0, 1, 0)))
    g.add(gear(60), frame((CHAIN_X, ya + 0.25, SHAFT_Z), (0, 1, 0)))
    g.add(bearing("1/2"), frame((CHAIN_X, ya - 0.25, SHAFT_Z), (0, -1, 0)))
    for x, z in GEARBOX_POSTS:
        post(g, (x, ya, z), (x, yb - 0.25, z))
    g.add(hexbar(16.7), frame((CHAIN_X, -8.35, SHAFT_Z), (0, 1, 0)))
    retain(g, (CHAIN_X, -8.35, SHAFT_Z), (CHAIN_X, 8.35, SHAFT_Z))


GEARBOX_POSTS = [(CHAIN_X - 1.42, 8.6), (CHAIN_X - 0.25, 4.35)]
GEARBOX_Y = (4.75, 6.0)  # motor plate on the inside of the rear rail, climber tower plate outside


def stage(asm):
    st = asm.sub("04 Elevator stage 1", "stage1")
    for s in (1, -1):
        beam(st, "0420", "Stage 1 upright", (XC, s * Y1, STAGE[0]), (XC, s * Y1, STAGE[1]), UPX, wall=0.0625, plugs=(0, 0))
        bearing_block(st, s * 6.5, s, STAGE[0] + 2.35)
        clamp = fuse(box(XC - 2.25, XC + 0.7, *sorted((s * 6.5, s * 6.75)), 0, 1.0), box(XC - 2.25, XC - 1.15, *sorted((s * 6.5, s * 7.9)), 0, 1.0))
        n = "0421" if s > 0 else "0422"
        part(n, "Stage chain clamp, billet", cut(clamp, box(XC - 1.84, XC - 1.70, *sorted((s * 7.42, s * 7.58)), -1, 2), box(XC - 1.1, XC - 0.75, *sorted((s * 6.4, s * 6.8)), 0.15, 0.85), box(XC - 0.25, XC + 0.25, *sorted((s * 6.4, s * 6.8)), 0.15, 0.85), box(XC - 2.1, XC - 1.3, *sorted((s * 6.9, s * 7.3)), 0.15, 0.85)), AL, "mill")
        st.add(CUSTOM[f"1414-25-P-{n}"], shift(z=8.3))
        for x in (XC - 0.5, XC + 0.5):
            for z in (8.55, 9.05):
                st.add(shcs(0.5), frame((x, s * 6.75, z), (0, s, 0)))
        # cascade rope: pulleys at the top lift the carriage, bottom pair pulls it back down
        for z in (STAGE[1] - 1.1, 7.75):  # behind the carriage blocks, clear of the drive shaft
            st.add(rope_pulley(), frame((CHAIN_X, s * 5.45, z), (0, 1, 0)))
            pn = f"WCP-0298 {'L' if s > 0 else 'R'}"
            if pn not in CUSTOM:
                b = cut(box(CHAIN_X - 0.35, CHAIN_X + 1.65, *sorted((s * 5.85, s * 6.2)), -0.5, 0.5), cyl((CHAIN_X, -9, 0), (CHAIN_X, 9, 0), 0.25), box(CHAIN_X + 0.35, CHAIN_X + 1.25, *sorted((s * 5.8, s * 6.02)), -0.3, 0.3))
                CUSTOM[pn] = Part(pn, "Cascade pulley block", b, AL, source="WCP", mass=0.08)
            st.add(CUSTOM[pn], shift(z=z))
            st.add(shcs(1.25), frame((CHAIN_X, s * 5.26, z), (0, -s, 0)))
    beam(st, "0423", "Stage 1 bottom crossbar", (XC, -5.5, STAGE[0] + 0.5), (XC, 5.5, STAGE[0] + 0.5), UPX, w=1, pitch=1, wall=0.0625)
    # the top crossbar sits behind the uprights, so the carriage uprights can run up past it to the arm pivot
    zb, xb = 37.9, XC - 1.0
    for s in (1, -1):
        blk = "0424"  # narrow enough to pass between the tracks of the two bearing sets
        if f"1414-25-P-{blk}" not in CUSTOM:
            part(blk, "Crossbar standoff, billet", cut(box(-0.88, 0.0, -0.21, 0.21, -1.0, 1.0), *[cyl((-1, 0, z), (1, 0, z), 0.201) for z in (-0.6, 0.6)], box(-0.72, -0.16, -0.4, 0.4, -0.32, 0.32)), AL, "mill")
        st.add(CUSTOM[f"1414-25-P-{blk}"], shift(xb, s * 6.0, zb))
        for z in (-0.6, 0.6):
            st.add(shcs(2.25), frame((xb - 1.88, s * 6.0, zb + z), (-1, 0, 0)))
    beam(st, "0425", "Stage 1 top crossbar", (xb - 1.38, -6.5, zb), (xb - 1.38, 6.5, zb), (0, 0, 1), pitch=1, wall=0.0625, plugs=(0, 0))


def carriage(asm):
    """A box-tube tower that carries the arm. The pivot axle is held at its rear end by the tower and at
    its front end by a yoke on two box tubes, so no single plate carries the arm."""
    c = asm.sub("04 Carriage", "carriage")
    top_l, top_r = PZ - 1.05, PZ + 2.0  # the left upright stops under the axle block
    for s, top in ((1, top_l), (-1, top_r)):
        beam(c, "0430" if s > 0 else "0429", f"Carriage upright, {'pivot side' if s > 0 else 'yoke side'}", (XC, s * Y2, CAR[0]), (XC, s * Y2, top), UPX, wall=0.0625, plugs=(0, 0))
        for z in (CAR[0] + 0.6, CAR[1] - 0.6):
            bearing_block(c, s * 5.0, s, z)
        c.add(ratchet_plate(), frame((XC - 0.4, s * 4.0, 6.75), (0, -s, 0), (0, 0, 1)))
    beam(c, "0431", "Carriage crossbar", (XC, -4.0, CAR[0] + 0.5), (XC, 4.0, CAR[0] + 0.5), UPX, w=1, pitch=1, wall=0.0625)
    beam(c, "0431", "Carriage crossbar", (XC, -4.0, CAR[1] - 0.5), (XC, 4.0, CAR[1] - 0.5), UPX, w=1, pitch=1, wall=0.0625)
    lo, hi = F2[1], F1[1]  # crossbars behind the two yoke tubes
    beam(c, "0432", "Carriage pivot crossbar", (XC, -4.0, lo), (XC, 4.0, lo), UPX, w=1, pitch=1, wall=0.0625)
    beam(c, "0433", "Carriage top crossbar", (XC, -4.0, hi), (XC, round(PIVOT_Y - 0.96, 2), hi), UPX, w=1, pitch=1, wall=0.0625)
    arm_mount(c)


P_ = (PIVOT_Y, PZ)
_at = lambda deg, r: (P_[0] + r * math.cos(math.radians(deg)), P_[1] + r * math.sin(math.radians(deg)))
F1, F2 = _at(175, 5.5), _at(209, 5.5)  # yoke tubes, in the wedge the arm never sweeps
ARM_MOTOR = _at(192, 4.9)
FACE = XC + 1.25  # front of the carriage plate
HUB = 1.0  # half width of the arm tube
YOKE_X = ARM_X + HUB + 0.25 + 0.3  # rear face of the front yoke plate
SPROCKET_X = ARM_X - HUB - 0.25 - 0.62


def arm_mount(c):
    """Rear: axle clamped in a billet block between two plates on the box-tube tower. Front: plate on two box tubes."""
    M = ARM_MOTOR
    side = [(s * 4.5, z, 0.201) for s in (1, -1) for z in (F2[1] - 0.9, PZ - 1.75)] + [(-4.5, F1[1] + 0.75, 0.201)]
    bars = [(y, z, 0.201) for z in (F2[1], F1[1]) for y in (-3.0, 2.6)]
    blk = [(P_[0] + dy, P_[1] + dz, 0.201) for dy in (-0.72, 0.72) for dz in (-0.72, 0.72)]
    ends = [(q[0] + d, q[1], 0.201) for q in (F1, F2) for d in (-0.5, 0.5)]  # screws into the plugs of the yoke tubes
    posts = [(M[0] + dy, M[1] + dz, 0.201) for dy in (-1.28, 1.28) for dz in (-0.5, 0.5)]
    prof = hull(disc((-4.5, F2[1] - 0.9), 0.9), disc((4.5, F2[1] - 0.9), 0.9), disc((-4.5, F1[1] + 0.75), 0.9), disc((F1[0], F1[1] + 0.45), 1.2), disc(P_, 2.5))
    c.add(flat("0434", "Arm tower plate, front", prof, 0.25, AL, [(*P_, 1.0, 0.45)] + side + bars + blk + ends + posts + [(*M, 2.1, 0.25)], span=2.7), on_x(FACE - 0.25))
    back = hull(disc((4.5, F2[1] - 0.9), 0.9), disc(P_, 2.5), disc((2.6, F1[1]), 0.8), disc((2.6, F2[1]), 0.8))
    c.add(flat("0435", "Arm tower plate, rear", back, 0.25, AL, [(*P_, 1.0, 0.45)] + [q for q in side if q[0] > 0] + [q for q in bars if q[0] > 0] + blk, span=2.4), on_x(XC - 1.25))
    c.add(part("0436", "Pivot axle block, billet", cut(box(-1.0, 1.0, -0.95, 0.95, -1.05, 1.05), cyl((-2, 0, 0), (2, 0, 0), 1.0), *[cyl((-2, y, z), (2, y, z), 0.201) for y in (-0.72, 0.72) for z in (-0.72, 0.72)], *[box(-0.7, 0.7, *sorted((s_ * 0.72, s_ * 1.0)), -0.45, 0.45) for s_ in (1, -1)], *[box(-0.7, 0.7, -0.45, 0.45, *sorted((s_ * 0.72, s_ * 1.2))) for s_ in (1, -1)]), AL, "mill"), shift(XC, *P_))
    for y, z, _ in side + bars:
        both = (y, z, 0.201) in [q for q in side + bars if q[0] > 0]
        c.add(shcs(2.5 if both else 0.625), frame((FACE, y, z), (1, 0, 0)))
        if both:
            c.add(locknut(), frame((XC - 1.25 - 0.23, y, z), (1, 0, 0)))
    for y, z, _ in blk:
        c.add(shcs(2.5), frame((FACE, y, z), (1, 0, 0)))
        c.add(locknut(), frame((XC - 1.25 - 0.23, y, z), (1, 0, 0)))
    # yoke
    for q in (F1, F2):
        beam(c, "0437", "Yoke tube", (FACE, *q), (YOKE_X, *q), (0, 1, 0), wall=0.0625, faces=(1, -1))
        for d in (-0.5, 0.5):
            c.add(shcs(0.75), frame((YOKE_X + 0.25, q[0] + d, q[1]), (1, 0, 0)))
            c.add(shcs(0.75), frame((FACE - 0.25, q[0] + d, q[1]), (-1, 0, 0)))
    yoke = soften(unary_union([hull(disc(P_, 2.3), disc(F1, 1.9)), hull(disc(P_, 2.3), disc(F2, 1.9)), hull(disc(F1, 1.9), disc(F2, 1.9))]), 0.3)
    c.add(flat("0438", "Yoke plate, front", yoke, 0.25, AL, [(*P_, 1.0, 0.45)] + ends, span=2.4), on_x(YOKE_X))
    hub = part("0439", "Axle clamp collar, billet, split", cut(cyl((0, 0, 0), (0, 0, 0.5), 1.75), cyl((0, 0, -1), (0, 0, 1), 1.0), box(0.4, 1.2, -0.03, 0.03, -1, 1), cyl((0.68, -2, 0.25), (0.68, 2, 0.25), 0.159)), AL, "mill")
    c.add(hub, frame((YOKE_X + 0.25, *P_), (1, 0, 0)))
    c.add(hub, frame((XC - 1.25, *P_), (-1, 0, 0)))
    long = YOKE_X + 0.25 + 0.5 - (XC - 1.75)
    c.add(part("0440", "Arm pivot axle, 1 in OD x 1/8 wall 6061-T6", pipe((0, 0, 0), (0, 0, long), 1.0, 0.75), "6061 tube", "lathe"), frame((XC - 1.75, *P_), (1, 0, 0)))
    # X44 and a 25:1 planetary lie between the yoke tubes, protected on every side
    st = (5, 5)
    gx = SPROCKET_X - 0.55
    ring = [(M[0] + 0.7 * dy, M[1] + 0.7 * dz, 0.201, 0.08) for dy in (1, -1) for dz in (1, -1)]
    c.add(flat("0441", "Arm gearbox plate", hull(disc(M, 2.1), *[disc(q, 0.8) for q in posts]), 0.25, AL, [(*M, 1.0, 0.3)] + posts + ring, pocket=False), on_x(gx - 0.25))
    for y, z, _ in posts:
        post(c, (FACE, y, z), (gx - 0.25, y, z))
    c.add(planetary(st), frame((gx - 0.25 - planetary_length(st), *M), (1, 0, 0), (0, 0, 1)))
    c.add(x44(), frame((gx - 0.25 - planetary_length(st), *M), (1, 0, 0), (0, 0, 1)))
    c.add(sprocket(12, 0.375, mat="steel"), frame((SPROCKET_X, *M), (1, 0, 0)))
    # the pinion shaft gets its own outboard bearing, so the gearbox does not carry the chain pull
    wing = [q for q in posts if q[0] < M[0]]
    ox = SPROCKET_X + 0.52
    c.add(flat("0442", "Arm pinion outboard plate", hull(disc(M, 1.6), *[disc(q, 0.8) for q in wing]), 0.25, AL, [(*M, 1.125, 0.18)] + wing, pocket=False), on_x(ox))
    c.add(bearing("1/2"), frame((ox + 0.25, *M), (1, 0, 0)))
    for y, z, _ in wing:
        c.add(standoff(round(ox - gx, 3)), frame((gx, y, z), (1, 0, 0)))
        c.add(shcs(0.625), frame((ox + 0.25, y, z), (1, 0, 0)))
    # absolute encoder on the pinion shaft, 4 turns to one of the arm. The pivot axle itself does not turn
    c.add(cancoder(), frame((ox + 0.25 + 0.06, *M), (1, 0, 0)))
