"""04 elevator: WCP GreyT cascade hardware (KIT-0048 + KIT-0049) on 2x1 punched tube.

The kit drives one chain in the middle. Here a chain on each side lifts stage 1, so
an off-centre arm load cannot rack it. The centre stays open for the climb cage.
"""

from base import *

XC = -2.1  # elevator plane; tubes span x -3.1 to -1.1
Y0, Y1, Y2 = 7.5, 6.0, 4.5  # upright centres: mast, stage 1, carriage. Kit gap is 0.5 per side
FIXED = (1.75, 41.25)
STAGE = (2.0, 41.35)
CAR = (3.25, 10.25)
RAILS = (XC - 1.5, XC + 1.5)  # cross rails clamp the mast front and back
CHAIN_X, CHAIN_Y, SHAFT_Z, TOP_Z = -4.75, 7.5, 6.2, 40.6
BRACE_X, TIE_X, TIE_Z = -6.4, -6.3, 20.0
ARM_MOTOR = (-2.9, PZ - 0.9)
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
    prof = hull(disc((CHAIN_X, SHAFT_Z), 1.9), disc((-1.6, 4.5), 1.0), disc((-1.6, 9.5), 1.0), disc((-2.6, 9.5), 1.0))
    hb = [(CHAIN_X, SHAFT_Z, 1.125)] + [(x, z, 0.201) for x, z in ((-2.6, 4.5), (-1.6, 4.5), (-2.6, 9.5), (-1.6, 9.5))]
    bottom = flat("0408", "Drive side plate", prof, 0.25, AL, hb)
    prof = hull(disc((CHAIN_X, TOP_Z), 1.5), disc((-1.6, 37.0), 1.0), disc((-1.6, 40.7), 1.0), disc((BRACE_X, 40.2), 1.0))
    ht = [(CHAIN_X, TOP_Z, 1.125)] + [(x, z, 0.201) for x, z in ((-1.6, 37.0), (-2.6, 38.0), (-1.6, 40.7))] + [(BRACE_X, 40.2, 0.201)]
    top = flat("0409", "Idler side plate", prof, 0.25, AL, ht)
    prof = hull(disc((TIE_X, TIE_Z), 1.0), disc((-1.6, 18.0), 0.9), disc((-1.6, 22.0), 0.9))
    hm = [(TIE_X, TIE_Z, 0.201)] + [(x, z, 0.201) for x, z in ((-1.6, 18.0), (-2.6, 19.0), (-2.6, 21.0), (-1.6, 22.0))]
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
    ya, yb = 3.4, 4.65
    c = (11 / 20 + 60 / 20) / 2
    motors = [(CHAIN_X + c * math.cos(math.radians(t)), SHAFT_Z + c * math.sin(math.radians(t))) for t in (150,)]
    faces = [disc((CHAIN_X, SHAFT_Z), 2.2)] + [disc(m, 2.75) for m in motors] + [disc((-6.9, 3.2), 0.9), disc((-4.7, 2.3), 0.9), disc((-5.2, 8.1), 0.8)]
    prof = hull(*faces).intersection(Polygon([(-9.8, 1.78), (RAILS[0] - 0.53, 1.78), (RAILS[0] - 0.53, 12), (-9.8, 12)]))
    prof = soften(prof, 0.2, 0)
    holes, sc = [(CHAIN_X, SHAFT_Z, 1.125)], []
    for i, m in enumerate(motors):
        holes.append((*m, 0.76, 0.75))
        sc += [(m[0] + math.cos(t + i), m[1] + math.sin(t + i), 0.201, 0.1) for t in np.arange(4) * math.pi / 2]
    rail = [(x, z, 0.201) for x in (-6.55, -4.75) for z in (2.25, 3.25)]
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


GEARBOX_POSTS = [(-5.2, 8.1), (-5.0, 4.35)]


def stage(asm):
    st = asm.sub("04 Elevator stage 1", "stage1")
    for s in (1, -1):
        beam(st, "0420", "Stage 1 upright", (XC, s * Y1, STAGE[0]), (XC, s * Y1, STAGE[1]), UPX, wall=0.0625, plugs=(0, 0))
        bearing_block(st, s * 6.5, s, STAGE[0] + 2.35)
        clamp = fuse(box(-4.35, -1.4, *sorted((s * 6.5, s * 6.75)), 0, 1.0), box(-4.35, -3.25, *sorted((s * 6.5, s * 7.9)), 0, 1.0))
        n = "0421" if s > 0 else "0422"
        part(n, "Stage chain clamp, billet", cut(clamp, box(-3.94, -3.80, *sorted((s * 7.42, s * 7.58)), -1, 2), box(-3.2, -2.85, *sorted((s * 6.4, s * 6.8)), 0.15, 0.85), box(-2.35, -1.85, *sorted((s * 6.4, s * 6.8)), 0.15, 0.85), box(-4.2, -3.4, *sorted((s * 6.9, s * 7.3)), 0.15, 0.85)), AL, "mill")
        st.add(CUSTOM[f"1414-25-P-{n}"], shift(z=8.3))
        for x in (-2.6, -1.6):
            for z in (8.55, 9.05):
                st.add(shcs(0.5), frame((x, s * 6.75, z), (0, s, 0)))
        # cascade rope: pulleys at the top lift the carriage, bottom pair pulls it back down
        for z in (STAGE[1] - 1.1, 7.75):  # behind the carriage blocks, clear of the drive shaft
            st.add(rope_pulley(), frame((-4.75, s * 5.45, z), (0, 1, 0)))
            pn = f"WCP-0298 {'L' if s > 0 else 'R'}"
            if pn not in CUSTOM:
                b = cut(box(-5.1, -3.1, *sorted((s * 5.85, s * 6.2)), -0.5, 0.5), cyl((-4.75, -9, 0), (-4.75, 9, 0), 0.25), box(-4.4, -3.5, *sorted((s * 5.8, s * 6.02)), -0.3, 0.3))
                CUSTOM[pn] = Part(pn, "Cascade pulley block", b, AL, source="WCP", mass=0.08)
            st.add(CUSTOM[pn], shift(z=z))
            st.add(shcs(1.25), frame((-4.75, s * 5.26, z), (0, -s, 0)))
    for z in (STAGE[0] + 0.5, STAGE[1] - 0.5):
        beam(st, "0423", "Stage 1 crossbar", (XC, -5.5, z), (XC, 5.5, z), UPX, w=1, pitch=1, wall=0.0625, faces=(1,) if z > 20 else (1, -1))  # nothing proud of the mast top
        for s in (1, -1):  # side screws through the upright into the plug
            screws(st, [(XC, s * 6.5, z)] if abs(z - STAGE[0]) > 1 else [], (0, s, 0), 1.0, 0.4)


def carriage(asm):
    c = asm.sub("04 Carriage", "carriage")
    for s in (1, -1):
        beam(c, "0430", "Carriage side", (XC, s * Y2, CAR[0]), (XC, s * Y2, CAR[1]), UPX, wall=0.0625, plugs=(0, 0))
        for z in (CAR[0] + 0.6, CAR[1] - 0.6):
            bearing_block(c, s * 5.0, s, z)
        c.add(ratchet_plate(), frame((XC - 0.4, s * 4.0, 6.75), (0, -s, 0), (0, 0, 1)))
    for z in (CAR[0] + 0.5, CAR[1] - 0.5):
        beam(c, "0431", "Carriage crossbar", (XC, -4.0, z), (XC, 4.0, z), UPX, wall=0.0625)
    arm_mount(c)


def arm_mount(c):
    """Three plates make a box around the arm, so the dead axle is held at both ends."""
    P, M = (PIVOT_Y, PZ), ARM_MOTOR
    corners = [(y, z, 0.201) for y in (-4.5, -3.0, 3.0, 4.5) for z in (CAR[0] + 0.5, CAR[1] - 0.5)] + [(s * 4.5, 6.75, 0.201) for s in (1, -1)]
    posts = [(M[0] - 1.15, M[1] - 1.68, 0.201), (M[0] - 2.3, M[1] - 0.1, 0.201), (M[0] + 1.4, M[1] + 1.78, 0.201), (M[0] + 1.15, M[1] - 1.6, 0.201)]
    lower = hull(*[disc(k, 0.95) for k in corners])
    upper = hull(disc(P, 2.5), disc((4.5, CAR[1] - 0.5), 0.95), disc((-4.5, CAR[1] - 0.5), 0.95), *[disc(k, 0.85) for k in posts])
    back = soften(unary_union([lower.difference(rect(-3.75, 3.75, 4.5, 9.0, 0.5)), upper]), 0.3)
    c.add(flat("0432", "Arm mount, carriage plate", back, 0.25, AL, [(*P, 1.0, 0.45), (*M, 1.125, 0.3)] + corners + posts, span=2.6), on_x(-0.85))
    for y, z, _ in corners:
        c.add(shcs(0.75), frame((-0.6, y, z), (1, 0, 0)))
        c.add(spacer(0.25, 0.2, 0.5), frame((FRONT, y, z), (1, 0, 0)))
    b0, face, outer = -0.6, 1.72, 6.32
    # two spur stages, 12:60 and 14:70, run between the inner gear plate and the motor plate
    N = (M[0] - 0.365, M[1] + 2.068)
    K = (N[0] - 1.691, N[1] - 0.616)
    gx = face + 0.25 + 1.2  # inner face of the motor plate
    ring = [(K[0] + 0.625 * math.cos(t), K[1] + 0.625 * math.sin(t), 0.201, 0.08) for t in (0.3, 1.87, 3.44, 5.01)]
    c.add(flat("0433", "Arm gear plate", hull(disc(N, 1.7), *[disc(k, 0.85) for k in posts]), 0.25, AL, [(*M, 1.125, 0.2), (*N, 1.125, 0.2)] + posts), on_x(face))
    c.add(flat("0438", "Arm motor plate", hull(disc(N, 1.7), disc(K, 2.4), *[disc(k, 0.85) for k in posts]), 0.25, AL, [(*M, 1.125, 0.2), (*N, 1.125, 0.2), (*K, 0.76, 0.3)] + posts + ring), on_x(gx))
    nose = soften(unary_union([hull(disc(P, 2.0), disc(posts[2], 0.95), disc(posts[3], 0.95)), hull(*[disc(k, 0.95) for k in posts])]), 0.4)
    c.add(flat("0434", "Arm mount, outer plate", nose, 0.25, AL, [(*P, 1.0, 0.4)] + posts, span=2.6), on_x(outer))
    for y, z, _ in posts:
        post(c, (b0, y, z), (face, y, z))
        c.add(standoff(1.2), frame((face + 0.25, y, z), (1, 0, 0)))
        c.add(standoff(round(outer - gx - 0.25, 3)), frame((gx + 0.25, y, z), (1, 0, 0)))
        c.add(shcs(0.625), frame((outer + 0.25, y, z), (1, 0, 0)))
    c.add(x44(), frame((gx + 0.25, *K), (-1, 0, 0), (0, 0, 1)))
    c.add(gear(12, bore="spline", mat="steel"), frame((gx - 0.55, *K), (1, 0, 0)))
    c.add(gear(60), frame((gx - 0.55, *N), (1, 0, 0)))
    c.add(gear(14, mat="steel"), frame((face + 0.3, *N), (1, 0, 0)))
    c.add(gear(70), frame((face + 0.3, *M), (1, 0, 0)))
    for q in (M, N):
        c.add(bearing("1/2"), frame((face, *q), (-1, 0, 0)))
        c.add(bearing("1/2"), frame((gx + 0.25, *q), (1, 0, 0)))
    c.add(bearing("1/2"), frame((b0, *M), (1, 0, 0)))
    c.add(hexbar(4.35), frame((-0.88, *M), (1, 0, 0)))
    c.add(hexbar(1.8), frame((face - 0.05, *N), (1, 0, 0)))
    c.add(sprocket(12, 0.375, mat="steel"), frame((1.216, *M), (1, 0, 0)))
    hub = cut(fuse(cyl((0, 0, 0), (0, 0, 0.8), 1.5), cyl((0, 0, 0), (0, 0, 0.19), 2.2)), cyl((0, 0, -1), (0, 0, 2), 1.0))
    part("0435", "Pivot axle clamp hub, billet", hub, AL, "mill")
    c.add(CUSTOM["1414-25-P-0435"], frame((b0, *P), (1, 0, 0)))
    c.add(part("0436", "Pivot axle, 1 in OD x 1/8 wall 6061-T6", pipe((0, 0, 0), (0, 0, outer + 0.25 + 0.85), 1.0, 0.75), "6061 tube", "lathe"), frame((-0.85, *P), (1, 0, 0)))
    cap = part("0437", "Pivot retaining cap", cut(cyl((0, 0, 0), (0, 0, 0.12), 1.35), cyl((0, 0, -1), (0, 0, 1), 0.25)), AL, "lathe")
    c.add(cap, frame((outer + 0.25, *P), (1, 0, 0)))
    c.add(bhcs(0.75), frame((outer + 0.37, *P), (1, 0, 0)))
    c.add(cancoder(), frame((outer + 0.55, *P), (1, 0, 0)))
