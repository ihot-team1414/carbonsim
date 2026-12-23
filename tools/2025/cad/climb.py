"""06 climber: two arms, swivel latch heads, one jackshaft. The cage tips over a saddle."""

from base import *
from chassis import LT
from intake import big_bearing
from lift import BACK, BRACE_X, CHAIN_X, GEARBOX_POSTS, RAILS, SHAFT_Z, TIE_X, TIE_Z, UPX

J = D["joints"]["climber"]
QX, QZ = J["pivot"]
REACH, REST, OUT_DEG = J["arm"], math.radians(J["home_from_vertical"]), J["out"]
PIPE_Y, PIPE_D, GRIP = 3.0, 1.315, J["pin_to_pipe"]
SADDLE = tuple(J["saddle"])
YT = LT + 0.75  # outer face of the tower plates
YO = YT + 1.25  # outer face of the outer plates; 2x1 tube fills the 1 in gap
YS = YT + 0.72  # sprocket plane
M = (-7.8, 10.6)  # jackshaft
DOWN = V((math.sin(-REST), -math.cos(REST)))  # arm direction at rest, (x, z)
PIN = V((QX, QZ)) + REACH * DOWN


def build(asm):
    """Each tower is two 1/4 in plates bolted through 2x1 tube, not a lone plate."""
    a = asm.sub("06 Climber towers", "chassis")
    x0, x1 = -HX + 1, RAILS[0] - 0.5  # between the rear rail and the elevator cross rail
    base = [(x, z, 0.201) for x in (-10.9, -8.9, -6.9, -5.1) for z in (2.25, 3.25)]
    mast_x = -12.3
    mast = [(mast_x + o, z, 0.201) for z, o in ((2.75, 0), (6.0, 0), (10.5, 0), (14.0, 0), (17.0, 0))]
    tie = [(TIE_X, TIE_Z, 0.201)]
    foot = hull(disc((-13.45, 2.75), 1.75), disc((x1 - 0.8, 2.75), 1.75), disc((CHAIN_X, SHAFT_Z), 1.9), disc((-13.7, 5.0), 1.2))
    body = hull(disc((-13.45, 2.75), 1.75), disc(SADDLE, 1.75), disc((-13.2, 17.3), 1.0), disc((QX, QZ), 2.6), disc((TIE_X, TIE_Z), 0.95), disc((CHAIN_X - 0.3, SHAFT_Z + 0.5), 1.9))
    bound = Polygon([(x0 + 0.03, 1.8), (x1 - 0.03, 1.8), (x1 - 0.03, 3.85), (BACK - 0.8, 3.85), (BACK - 0.8, 8.2), (-5.72, 9.6), (-5.72, 30), (-14.98, 30), (-14.98, 3.85), (x0 + 0.03, 3.85)])
    prof = soften(unary_union([foot, body]).intersection(bound), 0.3, 0)
    ears = [(QX - 2.5, QZ - 2.7, 0.201), (QX + 2.35, QZ - 2.75, 0.201), (M[0] + 1.7, M[1] + 1.5, 0.201), (M[0] - 2.0, M[1] - 1.2, 0.201)]
    core = [(QX, QZ, 1.5, 0.25), (*SADDLE, 1.0, 0.3), (*M, 1.125, 0.3)] + base + mast + tie + ears
    drive_h = [(CHAIN_X, SHAFT_Z, 1.125, 0.25)]
    pawl = [(QX + 1.5, QZ - 3.5, 0.25)]
    left = flat("0601", "Climber tower inner plate, ratchet side", prof, 0.25, AL, core + drive_h + [(x, z, 0.201) for x, z in GEARBOX_POSTS] + pawl, span=3.9)
    slim = hull(disc((-13.45, 2.75), 1.75), disc((x1 - 0.8, 2.75), 1.75), disc((-13.7, 5.0), 1.2), disc((M[0], M[1] - 0.8), 1.5))
    lean = hull(disc((-13.45, 2.75), 1.75), disc(SADDLE, 1.75), disc((-13.2, 17.3), 1.0), disc((QX, QZ), 2.6), disc((TIE_X, TIE_Z), 0.95), disc((M[0] + 0.3, M[1] - 1), 1.9))
    right = flat("0602", "Climber tower inner plate, motor side", soften(unary_union([slim, lean]).intersection(bound), 0.3, 0), 0.25, AL, core, span=4.4)  # the elevator shaft needs no bearing on this side
    outp = hull(disc((QX, QZ), 2.5), disc(M, 2.3), disc(ears[2], 0.8), disc(ears[3], 0.8), disc(ears[1], 0.8), disc(ears[0], 0.8))
    outer_core = [q for q in core if outp.buffer(-0.2).contains(Point(q[:2]))]
    out = flat("0605", "Climber tower outer plate", outp, 0.25, PC, outer_core + [(M[0] + dx, M[1] + dz, 0.201, 0.1) for dx in (-0.7, 0.7) for dz in (-0.7, 0.7)], span=3.9)
    a.add(left, on_y(YT))
    a.add(right, on_y(-YT + 0.25))
    a.add(out, on_y(YO))
    a.add(out, on_y(-YO + 0.25))
    yc = YT + 0.5  # tubes fill the 1 in gap
    for s in (1, -1):
        beam(a, "0610", "Climber mast", (mast_x, s * yc, 1.95), (mast_x, s * yc, 18.2), UPX, w=1, wall=0.0625, plugs=(0, 0), pitch=0, holes=[("a", z - 1.95, 0, 0.201) for _, z, _ in mast])
        # stub ties the tower across to the elevator side plate
        beam(a, "0612", "Climber to mast tie", (TIE_X, s * YT, TIE_Z), (TIE_X, s * 8.0, TIE_Z), (0, 0, 1), w=1, pitch=1, wall=0.0625, plugs=(1, 1))
        both = {(round(q[0], 3), round(q[1], 3)) for q in outer_core}
        for x, z, _ in base:
            a.add(shcs(1.5), frame((x, s * YT, z), (0, s, 0)))
            a.add(locknut(), frame((x, s * (LT - 0.5 - 0.23), z), (0, s, 0)))
        for x, z, _ in tie:
            a.add(shcs(0.625), frame((x, s * (YT - 0.25), z), (0, -s, 0)))
        for x, z, _ in mast:
            deep = (round(x, 3), round(z, 3)) in both
            a.add(shcs(1.75 if deep else 1.5), frame((x, s * (YO if deep else YO - 0.25), z), (0, s, 0)))
            a.add(locknut(), frame((x, s * (YT - 0.25 - 0.23), z), (0, s, 0)))
        for x, z, _ in ears:
            post(a, (x, s * YT, z), (x, s * (YO - 0.25), z))
        if s > 0:
            a.add(bearing("1/2"), frame((CHAIN_X, s * YT, SHAFT_Z), (0, s, 0)))
        a.add(bearing("1/2"), frame((M[0], s * (YT - 0.25), M[1]), (0, -s, 0)))
        a.add(bearing("1/2"), frame((M[0], s * YO, M[1]), (0, s, 0)))
        for y in (YT, YO):
            a.add(big_bearing(), frame((QX, s * y, QZ), (0, -s, 0)))
        a.add(sprocket12(), frame((M[0], s * YS - 0.084, M[1]), (0, 1, 0)))
        r12, r48 = [0.375 / 2 / math.sin(math.pi / n) for n in (12, 48)]
        n = "chain #35 climber"
        a.add(CUSTOM.get(n) or CUSTOM.setdefault(n, Part(n, "#35 chain loop, climber last stage", loop([(*M, r12), (QX, QZ, r48)], 0.33, 0.19), "black steel", source="WCP", mass=round(0.0175 * (2 * math.dist(M, (QX, QZ)) + math.pi * (r12 + r48)), 2))),
              on_y(s * YS + 0.095))
    # hard saddle: the cage pipes roll over this instead of loading the bumper
    a.add(part("0603", "Saddle, 1 in OD x 1/8 wall 6061-T6", pipe((0, 0, 0), (0, 0, 2 * YT), 1.0, 0.75), "6061 tube", "lathe"), frame((SADDLE[0], -YT, SADDLE[1]), (0, 1, 0)))
    plugc = part("0604", "Saddle end plug, tapped 1/4-20", cut(fuse(cyl((0, 0, 0), (0, 0, 0.7), 0.745), cyl((0, 0, 0.7), (0, 0, 0.8), 1.4)), cyl((0, 0, -1), (0, 0, 2), 0.201)), AL, "lathe")
    for s in (1, -1):
        a.add(plugc, frame((SADDLE[0], s * (YT - 0.7), SADDLE[1]), (0, s, 0)))
        a.add(bhcs(0.75), frame((SADDLE[0], s * (YT + 0.1), SADDLE[1]), (0, s, 0)))

    # rear cross tie under the cage path squares the two towers
    beam(a, "0613", "Tower cross tie", (-12.6, -YT + 0.25, 9.3), (-12.6, YT - 0.25, 9.3), (0, 0, 1), w=1, wall=0.0625, plugs=(1, 1), pitch=1)

    # drive: X44, 75:1 planetary on the right outboard plate, jackshaft to both sides, 12:48 #35
    st = (5, 5, 3)
    g = -YO
    a.add(planetary(st), frame((M[0], g - planetary_length(st) - 0.07, M[1]), (0, 1, 0), (1, 0, 0)))
    a.add(x44(), frame((M[0], g - planetary_length(st) - 0.07, M[1]), (0, 1, 0), (0, 0, 1)))
    a.add(part("0616", "Climber jackshaft, 1/2 in rounded hex steel, 0.2 bore", cut(shaft(round(2 * YO - 0.9, 2)).shape, cyl((0, 0, -1), (0, 0, 20), 0.201)), "steel", "lathe"), frame((M[0], -YO + 1.1, M[1]), (0, 1, 0)))
    a.add(bhcs(0.75), frame((M[0], YO + 0.2, M[1]), (0, 1, 0)))
    a.add(ratchet_pawl(), frame((QX + 1.5, YT + 0.02, QZ - 3.5), (0, 1, 0), (0, 0, 1)))
    a.add(bhcs(0.75), frame((QX + 1.5, YT + 0.28, QZ - 3.5), (0, 1, 0)))

    c = asm.sub("06 Climber arms", "climber")
    prof = hull(disc((0, 0), 2.9), disc((3.6, 0), 2.5), disc((REACH, 0), 1.3))
    ring = [(0.95 * math.cos(t), 0.95 * math.sin(t), 0.201, 0.12) for t in np.arange(6) * math.pi / 3]
    ho = [(0, 0, 1.0, 0.7), (REACH, 0, 0.376, 0.25)] + ring
    arm = flat("0607", "Climber arm", prof, 0.25, AL, ho, rib=0.24, rim=0.26, span=2.6)
    x = (DOWN[0], 0, DOWN[1])
    ya = 4.33  # outer face of the arms, just inside the towers
    n = 24
    teeth = Polygon([(r * math.cos(t), r * math.sin(t)) for i in range(n) for r, t in ((1.5, 2 * math.pi * i / n), (1.25, 2 * math.pi * (i + 0.12) / n))])
    ratchet = part("0606", "Ratchet wheel, 24T", extrude(teeth.difference(Point(0, 0).buffer(0.51, quad_segs=QUAD)), 0.2), "steel", "laser")
    stub = part("0617", "Climber pivot, 1 in OD x 1/8 wall 4130", pipe((0, 0, 0), (0, 0, 2.2), 1.0, 0.75), "steel", "lathe")
    drv = cut(fuse(cyl((0, 0, 0), (0, 0, 0.2), 2.3), cyl((0, 0, 0), (0, 0, 0.42), 1.45)), cyl((0, 0, -1), (0, 0, 2), 1.0), *[cyl((0.95 * math.cos(t), 0.95 * math.sin(t), -1), (0.95 * math.cos(t), 0.95 * math.sin(t), 1), 0.159) for t in np.arange(6) * math.pi / 3])
    hub = part("0618", "Pivot drive flange, billet, cross-bolted", drv, AL, "mill")
    from cots import _teeth

    r48 = 0.375 / 2 / math.sin(math.pi / 48)
    tooth = _teeth(48, r48 + 0.11, r48 - 0.1, (0.09, 0.27)).difference(Point(0, 0).buffer(0.51, quad_segs=QUAD))
    for t in np.arange(6) * math.pi / 3:
        tooth = tooth.difference(disc((0.95 * math.cos(t), 0.95 * math.sin(t)), 0.201)).difference(hull(disc((1.65 * math.cos(t + 0.52), 1.65 * math.sin(t + 0.52)), 0.55), disc((2.2 * math.cos(t + 0.52), 2.2 * math.sin(t + 0.52)), 0.95)))
    s48 = Part("48T #35 plate", "48T #35 plate sprocket", extrude(tooth, 0.168), AL, source="WCP")
    for s in (1, -1):
        c.add(arm, frame((QX, ya if s > 0 else -ya + 0.25, QZ), (0, -1, 0), x))
        c.add(stub, frame((QX, min(s * 3.75, s * 5.95), QZ), (0, 1, 0)))
        c.add(hub, frame((QX, s * (ya - 0.25), QZ), (0, -s, 0), x))
        c.add(s48, frame((QX, s * YS - 0.084, QZ), (0, 1, 0)))
        c.add(hub, frame((QX, s * (YS - 0.084 if s > 0 else YS - 0.084), QZ), (0, -s, 0)))
        for t in np.arange(6) * math.pi / 3:
            q = V((QX, 0, QZ)) + 0.95 * (math.cos(t) * V(x) + math.sin(t) * np.cross((0, -1, 0), x))
            c.add(shcs(0.5), frame((q[0], s * ya, q[2]), (0, s, 0)))
    c.add(ratchet, frame((QX, YT + 0.02, QZ), (0, 1, 0)))

    # heads are drawn latched (mouth toward -x) at the swung-out pin, then folded home with the arm
    h = asm.sub("06 Climber heads", "climber_head")
    psi = REST + math.radians(OUT_DEG)
    pin = V((QX - REACH * math.sin(psi), QZ - REACH * math.cos(psi)))
    fold = turn((QX, 0, QZ), (0, 1, 0), -OUT_DEG)
    F = fold.Multiplied(shift(pin[0], 0, pin[1]))
    H = J["latch"]  # physics/latch.py writes these numbers
    s0, s1 = H["slot"]
    gx, (g0, g1), gl, gt, half = H["gate_x"], H["gate_y"], H["gate_len"], H["gate_t"], H["half"]
    face = H["seat"] + PIPE_D / 2  # front of the rubber pad
    ni, no = H["nose_in"], H["nose_out"]
    stop = [(gx + 0.25, g0 - 0.2, 0.1875, 0.05), (gx + 0.25, g1 + 0.2, 0.1875, 0.05)]
    hook = Polygon([(0.45, 2.45), (0.45, 4.03), (-0.78, 4.03), (-0.9, H["outer"]), tuple(no), (H["lip"], s1), (face + 0.06, s1), (face + 0.06, s0), (H["lip"], s0), tuple(ni), (ni[0] + 0.12, ni[1] - 0.2), (H["lip"] + 0.1, H["inner"]), (-0.2, H["inner"])])
    core = [(gx, g0, 0.1875, 0.05), (gx, g1, 0.1875, 0.05)] + stop + [(0.0, 2.75, 0.201), (0.0, 3.75, 0.201)]
    block = cut(box(face + 0.18, 0.4, 2.5, 4.03, -half + 0.25, half - 0.25), cyl((0, 2, 0), (0, 5, 0), 0.375), *[cyl((0, y, -1), (0, y, 1), 0.159) for y in (2.75, 3.75)], *[box(-0.28, 0.6, 2.95, 3.55, *sorted((z_ * 0.24, z_ * 0.6))) for z_ in (1, -1)])
    pad = box(face, face + 0.18, 2.45, 3.6, -half + 0.26, half - 0.26)
    gate = lambda: cut(fuse(extrude(hull(disc((0, 0), 0.3), disc((gl - gt / 2, 0), gt)), 0.9), extrude(hull(disc((0, 0), 0.26), disc((-0.27, 0), 0.14)), 0.9)), cyl((0, 0, -1), (0, 0, 2), 0.189))
    finger = part("0614", "Latch gate, billet", gate(), AL, "mill")
    dowel = Part("98381A502", "3/16 x 1.5 in dowel pin", cyl((0, 0, -half), (0, 0, half), 0.1875), "steel", source="McMaster-Carr", mass=0.0117)
    for s, tag in ((1, "left"), (-1, "right")):
        m = (lambda p: p) if s > 0 else mirror_y2
        n = "0608" if s > 0 else "0609"
        flat(n, f"Latch hook plate, {tag}", soften(m(hook), 0.06, 0.12), 0.25, AL, [(q[0], s * q[1], *q[2:]) for q in core], rib=0.16, rim=0.2, span=2.2, least=0.08)
        for z in (-half, half - 0.25):
            h.add(CUSTOM[f"1414-25-P-{n}"], F.Multiplied(shift(0, 0, z)))
        blk = part("0619" if s > 0 else "0620", f"Latch swivel block, {tag}, billet", block if s > 0 else mirrored(block, (0, 0, 0), (0, 1, 0)), AL, "mill")
        h.add(blk, F)
        h.add(part("0621" if s > 0 else "0622", f"Latch pad, {tag}, 40A", pad if s > 0 else mirrored(pad, (0, 0, 0), (0, 1, 0)), "silicone", "fab"), F)
        for y, d_, k in ((g0, 1, "i"), (g1, -1, "o")):  # closed gates point across the slot; springs are not drawn
            asm.add(Asm(f"06 Latch gate {tag} {'inner' if k == 'i' else 'outer'}", f"latch_{k}{tag[0]}", [(finger, F.Multiplied(frame((gx, s * y, -0.45), (0, 0, 1), (0, s * d_, 0))))]))
        for q in core[:4]:
            h.add(dowel, F.Multiplied(shift(q[0], s * q[1], 0)))
        for q in core[4:]:
            for z in (1, -1):
                h.add(shcs(0.5), F.Multiplied(frame((q[0], s * q[1], z * half), (0, 0, z))))
        h.add(Part("91259A624", "3/8 x 1.5 in shoulder bolt", fuse(cyl((0, 0, 0), (0, 0, -1.8), 0.374), cyl((0, 0, 0), (0, 0, 0.2), 0.5625)), "steel", source="McMaster-Carr", mass=0.055), F.Multiplied(frame((0, s * 2.49, 0), (0, -s, 0))))  # from the inside, threaded into the arm


def mirror_y2(p):
    from shapely.affinity import scale

    return scale(p, 1, -1, origin=(0, 0))


@lru_cache(None)
def collar():
    return Part("217-4106", "1/2 in hex clamping collar", extrude(Point(0, 0).buffer(0.5, quad_segs=QUAD).difference(ngon(0.501)), 0.375), BK, source="VEXpro", mass=0.05)


@lru_cache(None)
def ratchet_pawl():
    s = cut(extrude(hull(disc((0, 0), 0.7), disc((-0.95, 0.35), 0.3)), 0.25), cyl((0, 0, -1), (0, 0, 1), 0.25))
    return Part("1414-25-P-0615", "Ratchet pawl", s, "steel", "laser")


@lru_cache(None)
def sprocket12():
    return sprocket(12, 0.375, mat="steel")
