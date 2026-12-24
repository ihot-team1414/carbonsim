"""05 arm and end effector: a 2x2 spar on an axle held at both ends, four wheels, one Kraken X44.

The two front wheels ride on sprung jaws that turn about the rear wheel shafts. They close on a coral
and spread around an algae ball. The belt that drives them runs over the hinge, so pulling the ball in
also pulls the jaws shut.
"""

from atoll import *
from intake import big_bearing, htd, pulley
from lift import ARM_MOTOR, HUB, SPROCKET_X

SLOT = (ARM_R, 0.0)
_c = math.radians(SKEW)
C = V((math.cos(_c), math.sin(_c)))  # coral axis in the arm frame
W_ = V((-math.sin(_c), math.cos(_c)))  # away from the pivot, normal to the coral axis
JAW = D["arm"]["jaw"]
HX_, HC = JAW["hinge"]
FX, FC = JAW["front"]
LO, HI = JAW["wheel_w"]
RR, RF = JAW["rear_wheel"] / 2, JAW["front_wheel"] / 2
IX = 1.5  # 60T idler gears between the two rear shafts, 20 DP: they mesh with each other and with the 48T on each shaft
IC = HC - math.sqrt(((48 + 60) / 40) ** 2 - (HX_ - IX) ** 2)
MO = (HX_ - 1.5 * math.cos(math.radians(70)), HC + 1.5 * math.sin(math.radians(70)))  # motor, on the side away from the elevator
E2, E1 = -3.95, -3.05  # lower faces of the motor plate and the wheel plate, 1/4 in each
LINK, LOW, CAP = -2.15, HI + 0.07, HI + 0.37  # upper jaw link, lower jaw link, outboard plate
LANE = -2.68  # jaw belts
BALL = (D["arm"]["algae_centre_from_slot"], D["arm"]["algae_centre_outward"])
REST = JAW["rest"]


def arm_frame(x=0.0, a=HOME, pz=PZ):
    """Local X along the arm, local Y a quarter turn up, thickness +x."""
    r = math.radians(a)
    return frame((x, PIVOT_Y, pz), (1, 0, 0), (0, math.cos(r), math.sin(r)))


def ee_frame(a=HOME, pz=PZ):
    """Origin at the coral slot: X robot forward, Y coral axis (mouth +), Z away from the pivot."""
    r, f = math.radians(a), math.radians(a + SKEW)
    o = (ARM_X, PIVOT_Y + ARM_R * math.cos(r), pz + ARM_R * math.sin(r))
    return frame(o, (0, -math.sin(f), math.cos(f)), (1, 0, 0))


def at(c, w):
    p = V(SLOT) + C * c + W_ * w
    return (float(p[0]), float(p[1]))


def build(asm):
    spar(asm)
    hand(asm)


def spar(asm):
    a = asm.sub("05 Arm", "arm")
    cs = (-4.45, -3.35, -2.3, -1.35)
    foot = [(*at(c, E2 - 0.42), 0.201, 0.2) for c in cs]
    web = [(x, y, 0.201) for x in (3.1, 5.4) for y in (-0.5, 0.5)] + [(1.75, 0.0, 0.201)]
    bolts = [(2.05 * math.cos(t), 2.05 * math.sin(t), 0.201) for t in np.arange(6) * math.pi / 3 + 0.52]
    rest = at(*REST)
    core = hull(disc((0, 0), 3.0), *[disc(h, 0.72) for h in foot]).difference(Polygon([at(IC - 0.75, E2 + 0.1), at(IC + 0.75, E2 + 0.1), at(IC + 0.75, E2 - 0.16), at(IC - 0.75, E2 - 0.16)]))  # notch for the idler bearings
    horn = hull(disc(at(-1.35, E2 - 0.38), 0.9), disc(at(0.9, -5.4), 0.95)).union(hull(disc(at(0.9, -5.4), 0.95), disc(rest, 0.95)))
    outer = soften(unary_union([core, horn]), 0.35)
    wheel = soften(unary_union([core, horn, disc((0, 0), 4.75)]), 0.35)
    base = [(0, 0, 1.5, 0.28)] + foot + web + [(*rest, 0.375, 0.2)]
    rear = flat("0501", "Arm gusset, sprocket side", wheel, 0.25, AL, base + bolts, span=2.7)
    front = flat("0502", "Arm gusset, outer", outer, 0.25, AL, base, span=2.7)
    a.add(rear, arm_frame(ARM_X - HUB - 0.25))
    a.add(front, arm_frame(ARM_X + HUB))
    A = arm_frame()
    LS = round(ARM_R - 4.2, 2)
    tube = boxtube(LS, 2, 2, 0.0625, [("a", 1.2, 0, 1.2)] + [("a", 1.2 + x, y, 0.201) for x, y, _ in web], 0)
    a.add(part("0503", f"Arm spar, 2x2x1/16 x {LS}", tube, AL, "tube"), frame(apply(A, (-1.2, 0, ARM_X)), apply(A, (1, 0, 0)) - apply(A, (0, 0, 0)), apply(A, (0, 1, 0)) - apply(A, (0, 0, 0))))
    for x, y, _ in web:
        q = apply(A, (x, y, 0))
        a.add(shcs(2.75), frame((ARM_X + HUB + 0.25, q[1], q[2]), (1, 0, 0)))
        a.add(locknut(), frame((ARM_X - HUB - 0.25 - 0.23, q[1], q[2]), (1, 0, 0)))
    for x in (ARM_X - HUB - 0.25, ARM_X + HUB):
        a.add(big_bearing(), arm_frame(x))
    a.add(part("0504", "Pivot spacer", pipe((0, 0, 0), (0, 0, 2 * HUB - 0.02), 1.19, 1.02), "black plastic", "lathe"), arm_frame(ARM_X - HUB + 0.01))
    # 48T #35 sprocket bolted to the rear gusset, 12:48 last stage
    gap = round(ARM_X - HUB - 0.25 - SPROCKET_X - 0.168, 3)
    from cots import _teeth

    rs = 0.375 / 2 / math.sin(math.pi / 48)
    plate = _teeth(48, rs + 0.11, rs - 0.1, (0.09, 0.27)).difference(Point(0, 0).buffer(0.5625, quad_segs=QUAD))
    for t in np.arange(6) * math.pi / 3 + 0.52:  # a land under every bolt, lightened between them
        plate = plate.difference(disc((2.05 * math.cos(t), 2.05 * math.sin(t)), 0.201)).difference(hull(disc((1.2 * math.cos(t + math.pi / 6), 1.2 * math.sin(t + math.pi / 6)), 0.4), disc((2.05 * math.cos(t + math.pi / 6), 2.05 * math.sin(t + math.pi / 6)), 0.95)))
    a.add(Part("48T #35 plate, 6 bolt", "48T #35 plate sprocket, six 10-32 on 4.1 in", extrude(plate, 0.168), AL, source="WCP, redrilled"), arm_frame(SPROCKET_X))
    for b in bolts:
        a.add(spacer(gap, 0.2, 0.4), frame(apply(arm_frame(SPROCKET_X + 0.168), b[:2] + (0,)), (1, 0, 0)))
        a.add(shcs(1.25), frame(apply(arm_frame(SPROCKET_X), b[:2] + (0,)), (-1, 0, 0)))
        a.add(locknut(), frame(apply(arm_frame(ARM_X - HUB + 0.23), b[:2] + (0,)), (-1, 0, 0)))
    r12, r48 = [0.375 / 2 / math.sin(math.pi / n) for n in (12, 48)]
    chain = loop([(PIVOT_Y, PZ, r48), (*ARM_MOTOR, r12)], 0.33, 0.19)
    asm.add(Asm("05 Arm chain", "carriage", [(Part("chain #35 arm", "#35 chain loop, arm final stage", chain, "black steel", source="WCP", mass=0.45), on_x(SPROCKET_X - 0.011))]))
    # the ball's weight sits on this bar in every algae pose
    q = apply(A, (*rest, 0))
    a.add(part("0505", "Algae rest, 3/4 in delrin tube", pipe((0, 0, 0), (0, 0, 1.55), 0.75, 0.38), "delrin", "lathe"), frame((ARM_X + HUB + 0.27, q[1], q[2]), (1, 0, 0)))
    a.add(CUSTOM["1414-25-P-0505"], frame((ARM_X - HUB - 0.27, q[1], q[2]), (-1, 0, 0)))
    a.add(part("0506", "Algae rest rod, 3/8 in, tapped", cyl((0, 0, -2.82), (0, 0, 2.82), 0.374), "6061 tube", "lathe"), frame((ARM_X, q[1], q[2]), (1, 0, 0)))


def hand(asm):
    h = asm.sub("05 End effector", "arm")
    T = ee_frame()
    place = lambda z: T.Multiplied(shift(z=z))
    w = unit(apply(T, (0, 0, 1)) - apply(T, (0, 0, 0)))
    x = (1, 0, 0)
    L = lambda s, z: frame(apply(T, (*s, z)), w, x)
    U = lambda s, z: frame(apply(T, (*s, z)), -w, x)
    ball = lambda z: Point(0, BALL[0]).buffer(math.sqrt(8.35**2 - (z - BALL[1]) ** 2), quad_segs=96)
    S = (1, -1)
    rears, idle = [(s * HX_, HC) for s in S], [(s * IX, IC) for s in S]
    ribs = [(0.0, -1.62, 0.201)] + [(s * 2.95, -4.6, 0.201) for s in S] + [(s * 5.62, -2.95, 0.201) for s in S]
    struts = [(s * 3.3, -4.85, 0.201) for s in S] + [(s * 5.95, -4.2, 0.201) for s in S]
    stops = [(s * 6.05, -1.72, 0.201) for s in S]  # jaws open against these
    hooks = [(s * 0.62, -1.35, 0.201) for s in S]
    foot = [(s * (HUB + 0.62), c, 0.201) for s in S for c in (-4.55, -2.25, -1.25)]
    screws = [(MO[0] + 0.625 * math.cos(t), MO[1] + 0.625 * math.sin(t), 0.201, 0.08) for t in (0.3, 1.87, 3.44, 5.01)]
    big, mid = [(*q, 1.125, 0.2) for q in rears], [(*q, 1.125, 0.2) for q in idle]
    mp = hull(*[disc(q, 1.9) for q in rears + idle], disc(MO, 2.2), *[disc(q, 0.8) for q in ribs + foot]).difference(ball(E2 + 0.25))
    h.add(flat("0510", "End effector motor plate", soften(mp, 0.2), 0.25, AL, big + mid + ribs + foot + [(*MO, 0.76, 0.3)] + screws, span=2.6), place(E2))
    wp = hull(*[disc(q, 1.9) for q in rears], *[disc(q, 0.85) for q in ribs + struts + stops + hooks]).difference(ball(E1 + 0.25))
    h.add(flat("0511", "End effector wheel plate", soften(wp, 0.2), 0.25, AL, big + mid + ribs + struts + stops + hooks, span=2.6), place(E1))
    for r in ribs:
        post(h, apply(T, (*r[:2], E2 + 0.25)), apply(T, (*r[:2], E1)))
    # drive: 12:48 to the front shaft, two idlers carry it across so the sides counter-rotate
    h.add(x44(), L(MO, E2))
    h.add(gear(12, bore="spline", mat="steel"), L(MO, E2 + 0.31))
    for s in screws:
        h.add(shcs(0.5), L(s[:2], E2 + 0.25))
    for q in rears + idle:
        h.add(bearing("1/2"), L(q, E1 + 0.25))
        h.add(bearing("1/2"), U(q, E2))
        h.add(gear(48 if q in rears else 60), L(q, E2 + 0.31))
    for q in idle:
        h.add(hexbar(1.28), L(q, E2 - 0.07))
    # short rails set the depth of the coral
    rail = part("0512", "Coral rub rail", box(-0.15, 0.15, -4.65, -1.75, 0, -2.09 - E1 - 0.25), "delrin", "mill")
    for s in S:
        h.add(rail, T.Multiplied(shift(s * 0.9, 0, E1 + 0.25)))
    h.add(ranger(), frame(apply(T, (0, -3.0, E1 + 0.25)), w, x))
    br = part("0517", "End sensor bracket", cut(box(-0.7, 0.7, -6.4, -4.75, 0, 0.19), cyl((0, -5.95, -1), (0, -5.95, 1), 0.62)), "black plastic", "print")
    h.add(br, place(E1 + 0.25))
    h.add(ranger(), frame(apply(T, (0, -5.95, E1 + 0.25 - 0.45)), w, x))
    # outboard plates hold the free ends of the rear shafts
    cap = flat("0513", "Rear shaft outboard plate", hull(disc((HX_, HC), 1.75), disc(struts[0], 0.75), disc(struts[2], 0.75)), 0.25, AL, [(HX_, HC, 1.125, 0.2), struts[0], struts[2]], pocket=False)
    strut = standoff(round(CAP - E1 - 0.25, 3))
    capm = flat("0515", "Rear shaft outboard plate, mirrored", mirror_y(hull(disc((HX_, HC), 1.75), disc(struts[0], 0.75), disc(struts[2], 0.75))), 0.25, AL, [(-HX_, HC, 1.125, 0.2), struts[1], struts[3]], pocket=False)
    for s in S:
        h.add(cap if s > 0 else capm, place(CAP))
        h.add(bearing("1/2"), L((s * HX_, HC), CAP + 0.25))
    for q in struts:
        h.add(strut, L(q[:2], E1 + 0.25))
        h.add(shcs(0.625), L(q[:2], CAP + 0.25))
        h.add(shcs(0.625), U(q[:2], E1))
    for q in stops:
        h.add(standoff(1.15), L(q[:2], E1 + 0.25))
        h.add(shcs(0.5), U(q[:2], E1))
    for q in hooks:
        h.add(standoff(0.42), L(q[:2], E1 + 0.25))
        h.add(shcs(0.5), U(q[:2], E1))
    for s, name, side in ((1, "front", ""), (-1, "rear", ", mirrored")):
        jaw(asm, T, L, U, s, name, side)
    # billet feet join the arm gussets to the motor plate
    for s, n in ((1, "0508"), (-1, "0509")):
        lo, hi = sorted((s * (HUB + 0.25), s * (HUB + 1.0)))
        bar = box(lo, hi, -4.95, -0.95, 0, 0.75)
        tools = [cyl((s * IX, IC, 0.6), (s * IX, IC, 1), 1.35)] + [box(*sorted((s * (HUB + 0.42), s * 9)), a_, b_, -1, 0.55) for a_, b_ in ((-4.2, -2.6), (-1.95, -1.55))]
        if s > 0:
            tools.append(cyl((*MO, -1), (*MO, 1), 1.84))
        h.add(part(n, f"Arm foot, {'outer' if s > 0 else 'sprocket side'}, billet", cut(bar, *tools), AL, "mill"), place(E2 - 0.75))
        for c in (-4.55, -2.25, -1.25):
            h.add(shcs(0.625), L((s * (HUB + 0.62), c), E2 + 0.25))
        for c in (-4.45, -3.35, -2.3, -1.35):
            q = apply(arm_frame(), at(c, E2 - 0.42) + (0,))
            h.add(shcs(1.0), frame((ARM_X + s * (HUB - 0.02), q[1], q[2]), (-s, 0, 0)))


def jaw(asm, T, L, U, s, name, side):
    """Rear wheel on the hinge shaft, front wheel on the sprung jaw. s: +1 away from the elevator."""
    g = asm.sub(f"05 Rear wheel {name}", f"ee_{name}")
    hinge, tip = (s * HX_, HC), (s * FX, FC)
    g.add(hexbar(round(CAP + 0.25 - E2 + 0.14, 3)), L(hinge, E2 - 0.07))
    g.add(bhcs(0.75), L(hinge, CAP + 0.32))
    g.add(bhcs(0.75), U(hinge, E2 - 0.07))
    for i in range(2):
        g.add(flexwheel(4.0, 0.98), L(hinge, LO + 0.03 + i * 1.02))
    g.add(pulley(32, 0.42), L(hinge, LANE))
    j = asm.sub(f"05 Jaw {name}", f"jaw_{name}")
    tab, lug = (s * 2.45, -0.62), (s * 2.52, -0.62, 0.201)
    up = unary_union([hull(disc(hinge, 1.6), disc(tip, 1.25)), hull(disc(hinge, 1.5), disc(tab, 0.7))])
    k = "0520" if s > 0 else "0521"
    j.add(flat(k, f"Jaw link, upper{side}", soften(up, 0.25), 0.25, AL, [(*hinge, 1.125, 0.22), (*tip, 0.875, 0.18), lug], rib=0.2, rim=0.22, span=2.2), T.Multiplied(shift(z=LINK)))
    k = "0522" if s > 0 else "0523"
    j.add(flat(k, f"Jaw link, lower{side}", hull(disc(hinge, 1.6), disc(tip, 1.25)), 0.25, AL, [(*hinge, 1.125, 0.22), (*tip, 0.875, 0.18)], rib=0.2, rim=0.22, span=2.2), T.Multiplied(shift(z=LOW)))
    j.add(bearing("1/2"), U(hinge, LINK))
    j.add(bearing("1/2"), L(hinge, LOW + 0.25))
    j.add(bearing("3/8"), U(tip, LINK))
    j.add(bearing("3/8"), L(tip, LOW + 0.25))
    j.add(shaft(round(LOW + 0.3 - LANE, 3), 0.375), L(tip, LANE - 0.02))
    j.add(shcs(0.5), L(tip, LOW + 0.3))
    for i in range(2):
        j.add(flexwheel(2.25, 0.98, "3/8"), L(tip, LO + 0.03 + i * 1.02))
    p = Point(0, 0).buffer(htd(18) - 0.03, quad_segs=QUAD).difference(ngon(0.376))
    j.add(CUSTOM.get("HTD5 18T 3/8") or CUSTOM.setdefault("HTD5 18T 3/8", Part("HTD5 18T 3/8", "18T HTD5 pulley, 3/8 hex, 9 mm", extrude(p, 0.42), BK, source="WCP", mass=0.035)), L(tip, LANE))
    b = loop([(*hinge, htd(32)), (*tip, htd(18))], 0.13, 0.35)
    j.add(Part(f"HTD5 belt 9 mm jaw {name}", "HTD 5 mm belt, 9 mm wide", b, "belt", source="WCP", mass=0.035), T.Multiplied(shift(z=LANE + 0.035)))
    # shoe: steers the coral between the wheels if it sits off centre
    wedge = moved(extrude(Polygon([(0.3, 0), (-0.55, 0), (-0.35, 0.25), (0.3, 0.25)]) if s > 0 else Polygon([(-0.3, 0), (0.55, 0), (0.35, 0.25), (-0.3, 0.25)]), 2.0), frame((0, 1.0, 0), (0, -1, 0), (1, 0, 0)))
    j.add(part("0524" if s > 0 else "0525", f"Coral lead-in shoe{side}", cut(wedge, cyl((0, 0, -1), (0, 0, 1), 0.9)), "delrin", "mill"), T.Multiplied(shift(*tip, LOW + 0.25)))
    j.add(standoff(0.42), U(lug[:2], LINK))
    j.add(shcs(0.5), L(lug[:2], LINK + 0.25))
    a, e = V(apply(T, (s * 0.62, -1.35, LINK - 0.3))), V(apply(T, (*lug[:2], LINK - 0.3)))
    n = float(np.linalg.norm(e - a))
    pn = "9654K jaw spring"
    j.add(CUSTOM.get(pn) or CUSTOM.setdefault(pn, Part(pn, "Extension spring, 3/8 in OD x 1.75 in, 25 lb initial", pipe((0, 0, 0), (0, 0, n), 0.375, 0.25), "steel", source="McMaster-Carr", mass=0.03)), frame(a, e - a))
