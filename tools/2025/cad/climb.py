"""06 climber: two arms, one rigid head with a slot for each near cage pipe, one jackshaft.

The arms start pointing up inside the frame. They swing down behind the robot, the cage pipes push two
thick ears aside and the ears close behind them. The arms keep turning the same way and pull the cage
over a saddle. Under load each pipe pulls on an ear, and the ear bears on a solid block in the head.
"""

from base import *
from chassis import LT
from intake import big_bearing
from lift import BACK, CHAIN_X, GEARBOX_POSTS, RAILS, SHAFT_Z, TIE_X, TIE_Z, UPX

J = D["joints"]["climber"]
QX, QZ = J["pivot"]
REACH, REST, OUT_DEG, START = J["arm"], math.radians(J["home_from_vertical"]), J["out"], J["start"]
SADDLE = tuple(J["saddle"])
YT = LT + 0.75  # outer face of the inner tower plates
YO = YT + 1.25  # outer face of the outer plates; tubes fill the 1 in gap
YS = YT + 0.72  # sprocket plane
YA = J["y"]  # outer face of the arms
M = (-5.2, 9.4)  # jackshaft
LEG = -11.45  # tube leg of each tower
HEAD = J["latch"]


def build(asm):
    towers(asm)
    arms(asm)
    head(asm)


def towers(asm):
    a = asm.sub("06 Climber towers", "chassis")
    x0, x1 = -HX + 1, RAILS[0] - 0.5
    base = [(x, z, 0.201) for x in (-13.0, -10.2, -7.4, -4.6) for z in (2.25, 3.25)]
    leg = [(LEG, z, 0.201) for z in (4.6, 8.6, 12.6, 16.6, 20.6)]
    tie = [(TIE_X, TIE_Z + o, 0.201) for o in (-0.5, 0.5)]
    ears = [(-6.35, 15.9, 0.201), (-5.72, 12.45, 0.201), (M[0] - 1.95, M[1] + 0.9, 0.201), (M[0] + 0.5, M[1] - 1.75, 0.201)]  # clear of the chain, or inside its loop
    core = [(QX, QZ, 1.5, 0.25), (*SADDLE, 1.0, 0.3), (*M, 1.125, 0.3)] + base + leg + ears
    foot = hull(disc((-13.2, 2.75), 1.7), disc((x1 - 0.8, 2.75), 1.7))
    body = unary_union([hull(disc((-13.2, 2.75), 1.7), disc(SADDLE, 1.75), disc((LEG, 12.6), 1.6)), hull(disc((LEG, 3.0), 1.7), disc((LEG, 21.4), 1.4), disc((QX, QZ), 2.6)),
                        hull(disc((QX, QZ), 2.6), disc(M, 2.3), disc(ears[0], 0.9)), hull(disc(M, 2.3), disc((-4.6, 3.0), 1.7), disc((-7.4, 3.0), 1.7)), hull(disc((LEG, 9.0), 1.4), disc(ears[2], 0.9), disc((-7.4, 3.0), 1.4))])
    shaft_ear = hull(disc((CHAIN_X, SHAFT_Z), 1.85), disc((x1 - 0.8, 2.75), 1.7), disc((-4.6, 3.0), 1.7), disc(GEARBOX_POSTS[0], 0.85))
    bound = Polygon([(x0 + 0.03, 1.8), (x1 - 0.03, 1.8), (x1 - 0.03, 3.85), (CHAIN_X + 0.95, 3.85), (CHAIN_X + 0.95, 7.12), (-4.18, 7.12), (-4.18, 30), (-14.98, 30), (-14.98, 3.85), (x0 + 0.03, 3.85)])
    pawl = [(QX + 1.5, QZ - 3.5, 0.25)]
    left = flat("0601", "Climber tower inner plate, ratchet side", soften(unary_union([foot, body, shaft_ear]).intersection(bound), 0.3, 0.3), 0.25, AL, core + [(CHAIN_X, SHAFT_Z, 1.125, 0.25)] + [(x, z, 0.201) for x, z in GEARBOX_POSTS] + pawl, span=3.7)
    right = flat("0602", "Climber tower inner plate, motor side", soften(unary_union([foot, body]).intersection(bound), 0.3, 0.3), 0.25, AL, core, span=3.9)
    outp = soften(unary_union([hull(disc((QX, QZ), 2.5), disc((TIE_X, TIE_Z - 0.5), 1.0), disc((TIE_X, TIE_Z + 0.5), 1.0)), hull(disc((QX, QZ), 2.5), disc(M, 2.3), *[disc(e, 0.8) for e in ears]), hull(disc((QX, QZ), 2.5), disc((LEG, 20.6), 0.9), disc((LEG, 16.6), 0.9), disc(ears[0], 0.8)), hull(disc((LEG, 16.6), 0.9), disc((LEG, 12.6), 0.9), disc(ears[2], 0.8), disc(ears[0], 0.8))]).intersection(bound), 0.25)
    inside = [q for q in core + tie if outp.buffer(-0.2).contains(Point(q[:2]))]
    out = flat("0605", "Climber tower outer plate", outp, 0.25, AL, inside + [(M[0] + dx, M[1] + dz, 0.201, 0.1) for dx in (-0.7, 0.7) for dz in (-0.7, 0.7)], span=3.4)
    a.add(left, on_y(YT))
    a.add(right, on_y(-YT + 0.25))
    a.add(out, on_y(YO))
    a.add(out, on_y(-YO + 0.25))
    yc = YT + 0.5
    both = {(round(q[0], 3), round(q[1], 3)) for q in inside}
    for s in (1, -1):
        beam(a, "0610", "Climber tower leg", (LEG, s * yc, 3.85), (LEG, s * yc, 21.3), UPX, w=1, wall=0.0625, plugs=(0, 0), pitch=0, holes=[("a", z - 3.85, 0, 0.201) for _, z, _ in leg])
        a.add(CUSTOM.get("1414-25-P-0612") or part("0612", "Climber to mast tie block, billet", cut(box(-0.45, 0.45, 0, 8.0 - YO, -0.95, 0.95), *[cyl((0, -1, z), (0, 3, z), 0.159) for z in (-0.5, 0.5)], box(-0.6, 0.6, 0.12, 8.0 - YO - 0.12, -0.25, 0.25)), AL, "mill"), shift(TIE_X, YO if s > 0 else -8.0, TIE_Z))
        for x, z, _ in base:
            a.add(shcs(1.5), frame((x, s * YT, z), (0, s, 0)))
            a.add(locknut(), frame((x, s * (LT - 0.5 - 0.23), z), (0, s, 0)))
        for x, z, _ in tie:
            a.add(shcs(0.625), frame((x, s * (YO - 0.25), z), (0, -s, 0)))
        for x, z, _ in leg:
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
    plugc = part("0604", "Saddle end plug, tapped 1/4-20", cut(fuse(cyl((0, 0, 0), (0, 0, 0.7), 0.745), cyl((0, 0, 0.7), (0, 0, 0.8), 1.06)), cyl((0, 0, -1), (0, 0, 2), 0.201)), AL, "lathe")
    for s in (1, -1):
        a.add(plugc, frame((SADDLE[0], s * (YT - 0.7), SADDLE[1]), (0, s, 0)))
        a.add(bhcs(0.75), frame((SADDLE[0], s * (YT + 0.1), SADDLE[1]), (0, s, 0)))
    beam(a, "0613", "Tower cross tie", (-12.35, -YT + 0.25, 9.6), (-12.35, YT - 0.25, 9.6), (0, 0, 1), w=1, wall=0.0625, plugs=(1, 1), pitch=1)
    for s in (1, -1):
        a.add(shcs(0.625), frame((-12.35, s * YT, 9.6), (0, s, 0)))
    # drive: X44, 75:1 planetary on the right outboard plate, jackshaft to both sides, 12:48 #35
    st, g = (5, 5, 3), -YO
    a.add(planetary(st), frame((M[0], g - planetary_length(st) - 0.07, M[1]), (0, 1, 0), (1, 0, 0)))
    a.add(x44(), frame((M[0], g - planetary_length(st) - 0.07, M[1]), (0, 1, 0), (0, 0, 1)))
    # the gearbox shaft runs through both tower bearings and drives the right sprocket. A steel sleeve joins it to the jackshaft
    y0 = g - 0.07 + 1.6
    a.add(part("0616", "Climber jackshaft, 1/2 in rounded hex steel, 0.2 bore", cut(shaft(round(YO + 0.2 - y0 - 0.02, 2)).shape, cyl((0, 0, -1), (0, 0, 20), 0.201)), "steel", "lathe"), frame((M[0], y0 + 0.02, M[1]), (0, 1, 0)))
    a.add(part("0626", "Jackshaft sleeve, 4140, 1/2 in hex bore, two cross bolts", cut(cyl((0, 0, 0), (0, 0, 1.6), 0.95), moved(extrude(roundhex(0.5), 4), shift(z=-1)), *[cyl((-1, 0, z), (1, 0, z), 0.159) for z in (0.4, 1.2)]), "steel", "lathe"), frame((M[0], y0 - 0.02, M[1]), (0, 1, 0)))
    a.add(bhcs(0.75), frame((M[0], YO + 0.2, M[1]), (0, 1, 0)))
    a.add(ratchet_pawl(), frame((QX + 1.5, YT + 0.02, QZ - 3.5), (0, 1, 0), (0, 0, 1)))
    a.add(bhcs(0.75), frame((QX + 1.5, YT + 0.28, QZ - 3.5), (0, 1, 0)))


STAY = (M[0] - 1.95, M[1] + 0.9)  # the sponsor panel's stay lands on this ear


def direction(deg):
    """Unit vector (x, z) from the pivot to the pin with the arms at `deg`."""
    r = REST + math.radians(deg)
    return V((-math.sin(r), -math.cos(r)))


def arms(asm):
    c = asm.sub("06 Climber arms", "climber")
    d_ = direction(START)
    prof = hull(disc((0, 0), 2.9), disc((4.0, 0), 2.3), disc((REACH, 0), 1.9))
    ring = [(0.95 * math.cos(t), 0.95 * math.sin(t), 0.201, 0.12) for t in np.arange(6) * math.pi / 3]
    tip = [(REACH + 0.68 * math.cos(t), 0.68 * math.sin(t), 0.201, 0.08) for t in np.arange(4) * math.pi / 2 + math.pi / 4]
    arm = flat("0607", "Climber arm", prof, 0.25, AL, [(0, 0, 1.0, 0.7), (REACH, 0, 0.5, 0.3)] + ring + tip, rib=0.24, rim=0.26, span=2.6)
    x = (d_[0], 0, d_[1])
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
    pin = V((QX, 0, QZ)) + REACH * V(x)
    end = part("0619", "Cross tube flange, billet", cut(fuse(cyl((0, 0, 0), (0, 0, 0.25), 1.85), cyl((0, 0, 0.2), (0, 0, 1.0), 0.745)), cyl((0, 0, -1), (0, 0, 2), 0.159), *[cyl((0.68 * math.cos(t), 0.68 * math.sin(t), -1), (0.68 * math.cos(t), 0.68 * math.sin(t), 1), 0.159) for t in np.arange(4) * math.pi / 2 + math.pi / 4]), AL, "mill")
    ya = YA - 0.25
    c.add(part("0614", "Cross tube, 1 in OD x 1/8 wall 4130", pipe((0, 0, 0), (0, 0, 2 * ya - 0.5), 1.0, 0.75), "steel", "lathe"), frame((pin[0], -ya + 0.25, pin[2]), (0, 1, 0)))
    for s in (1, -1):
        c.add(arm, frame((QX, YA if s > 0 else -YA + 0.25, QZ), (0, -1, 0), x))
        c.add(end, frame((pin[0], s * ya, pin[2]), (0, -s, 0), x))
        for t in np.arange(4) * math.pi / 2 + math.pi / 4:
            q = pin + 0.68 * (math.cos(t) * V(x) + math.sin(t) * np.cross((0, -1, 0), x))
            c.add(shcs(0.5), frame((q[0], s * YA, q[2]), (0, s, 0)))
        c.add(stub, frame((QX, min(s * (YT - 0.9), s * (YO + 0.05)), QZ), (0, 1, 0)))
        c.add(hub, frame((QX, s * ya, QZ), (0, -s, 0), x))
        c.add(s48, frame((QX, s * YS - 0.084, QZ), (0, 1, 0)))
        c.add(hub, frame((QX, s * (YS - 0.084), QZ), (0, -s, 0)))
        for t in np.arange(6) * math.pi / 3:
            q = V((QX, 0, QZ)) + 0.95 * (math.cos(t) * V(x) + math.sin(t) * np.cross((0, -1, 0), x))
            c.add(shcs(0.5), frame((q[0], s * YA, q[2]), (0, s, 0)))
    c.add(ratchet, frame((QX, YT + 0.02, QZ), (0, 1, 0)))


def head_frame():
    """Drawn with its mouth toward -x at the latching angle, then carried up to the start pose by the arms."""
    d_ = direction(OUT_DEG)
    pin = V((QX, QZ)) + REACH * d_
    return turn((QX, 0, QZ), (0, 1, 0), START - OUT_DEG).Multiplied(shift(pin[0], 0, pin[1]))


def head(asm):
    h = asm.sub("06 Climber head", "climber_head")
    F = head_frame()
    (s0, s1), lip, ni, no = HEAD["slot"], HEAD["lip"], HEAD["nose_in"], HEAD["nose_out"]
    ex, ey, el, et, half = HEAD["ear_x"], HEAD["ear_y"], HEAD["ear_len"], HEAD["ear_t"], HEAD["half"]
    S = (1, -1)
    tongue = Polygon([(-0.45, -s0), (lip, -s0), (ni[0], -ni[1]), (ni[0], ni[1]), (lip, s0), (-0.45, s0)])
    wings = [Polygon([(-0.45, s * s1), (lip, s * s1), (no[0], s * no[1]), (no[0] - 0.05, s * (no[1] + 0.4)), (lip - 0.2, s * (s1 + 0.66)), (-0.45, s * (s1 + 0.62))]) for s in S]
    back = box2(-0.5, 0.8, -4.42, 4.42)
    pads = [disc((-0.45 - 0.02, s * 3.0), 1.6) for s in S]  # rounded slot bottoms
    prof = soften(unary_union([tongue, *wings, back]).buffer(0), 0.08, 0.12)
    stop = [(-4.42, s * y, 0.201, 0.1) for s in S for y in (0.75, 1.85)]
    pin_ = [(ex, s * ey, 0.375, 0.18) for s in S]
    bush = [(x, s * y, 0.201, 0.1) for s in S for y in (0.75, 1.75) for x in (-0.78, 0.52)]
    plate_ = flat("0620", "Latch head plate", prof, 0.25, AL, stop + pin_ + bush, rib=0.22, rim=0.24, span=2.3, least=0.12)
    for z in (half, -half - 0.25):
        h.add(plate_, F.Multiplied(shift(z=z)))
    # the ears bear on this block, so the pipes pull on solid metal and not on a pin
    face = ex - et / 2 - 0.02
    blk = cut(extrude(Polygon([(lip + 0.05, -s0 + 0.04), (face, -s0 + 0.04), (face, s0 - 0.04), (lip + 0.05, s0 - 0.04), (-5.4, 1.3), (-5.4, -1.3)]), 2 * half), *[cyl((x, y, -1), (x, y, 5), 0.159) for x, y, *_ in stop], box(-4.95, -4.2, -0.45, 0.45, -1, 5), *[box(-4.75, -4.1, *sorted((s * 1.02, s * 1.62)), 0.2, 2 * half - 0.2) for s in S], *[cyl((ex, s * ey, -1), (ex, s * ey, 5), 0.78) for s in S])
    h.add(part("0621", "Latch head load block, billet", blk, AL, "mill"), F.Multiplied(shift(z=-half)))
    hub = cut(box(-1.05, 0.79, 0.45, 2.05, -half, half), cyl((0, -1, 0), (0, 9, 0), 1.13), *[cyl((x, y, -1), (x, y, 1), 0.159) for x in (-0.78, 0.52) for y in (0.75, 1.75)])
    bushing = part("0623", "Swivel bushing, acetal", pipe((0, 0, 0), (0, 0, 1.6), 1.12, 1.005), "delrin", "lathe")
    for s, n in ((1, "0622"), (-1, "0624")):
        h.add(part(n, f"Swivel block, {'left' if s > 0 else 'right'}, billet, split clamp", hub if s > 0 else mirrored(hub, (0, 0, 0), (0, 1, 0)), AL, "mill"), F)
        h.add(bushing, F.Multiplied(frame((0, s * 0.45, 0), (0, s, 0))))
    for x, y, *_ in stop + bush:
        for z in (1, -1):
            h.add(shcs(0.5), F.Multiplied(frame((x, y, z * (half + 0.25)), (0, 0, z))))
    sh = Part("91259A628", "3/8 x 2 in shoulder bolt, latch ear pivot", fuse(cyl((0, 0, 0), (0, 0, -2.0), 0.374), cyl((0, 0, 0), (0, 0, 0.2), 0.5625)), "steel", source="McMaster-Carr", mass=0.07)
    ear = cut(fuse(extrude(hull(disc((0, 0), 0.7), disc((0.4, 0), et)), 1.4), extrude(hull(disc((0.3, 0), et), disc((el - et / 2, 0), et)), 1.4)), cyl((0, 0, -1), (0, 0, 2), 0.377))
    e = part("0625", "Latch ear, 1/2 in thick, 7075", ear, AL, "mill")
    for s, tag in ((1, "l"), (-1, "r")):
        h.add(sh, F.Multiplied(frame((ex, s * ey, half + 0.25), (0, 0, 1))))
        asm.add(Asm(f"06 Latch ear {'left' if s > 0 else 'right'}", f"latch_{tag}", [(e, F.Multiplied(frame((ex, s * ey, -0.7), (0, 0, 1), (0, s, 0))))]))


def box2(x0, x1, y0, y1):
    from shapely.geometry import box as sbox

    return sbox(x0, y0, x1, y1)


@lru_cache(None)
def ratchet_pawl():
    s = cut(extrude(hull(disc((0, 0), 0.7), disc((-0.95, 0.35), 0.3)), 0.25), cyl((0, 0, -1), (0, 0, 1), 0.25))
    return Part("1414-25-P-0615", "Ratchet pawl", s, "steel", "laser")


@lru_cache(None)
def sprocket12():
    return sprocket(12, 0.375, mat="steel")
