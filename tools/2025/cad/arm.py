"""05 arm and end effector: one joint, four flex-wheel shafts, one Kraken X44."""

from base import *
from lift import ARM_MOTOR

HALF = 2.05  # arm plate inner faces either side of the arm plane
SLOT = (ARM_R, 0.0)
_c = math.radians(SKEW)
C = V((math.cos(_c), math.sin(_c)))  # coral axis in the arm frame
W_ = V((-math.sin(_c), math.cos(_c)))  # away from the pivot, normal to the coral axis
WHEEL_X, FRONT, REAR = 3.15, 3.0, -2.0
WHEEL_D = 2.25
E1, E2 = -2.75, -4.25  # inner faces of the two housing plates along w
OUT = 1.6  # inner face of the outboard wheel plates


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
    a = asm.sub("05 Arm", "arm")
    foot = E2 - 0.625  # centre line of the billet feet that join arm plates to the housing
    cs = (-2.6, -0.4, 1.8, 3.7)
    feet = [(*at(c, foot), 0.201, 0.2) for c in cs]
    mid = [(4.2, 0.75, 0.201), (4.9, -2.35, 0.201)]
    bolts = [(2.05 * math.cos(t), 2.05 * math.sin(t), 0.201) for t in np.arange(6) * math.pi / 3 + 0.35]
    prof = hull(disc((0, 0), 4.9), *[disc(h, 0.7) for h in feet])
    prof = soften(prof, 0.3)
    holes = [(0, 0, 1.5, 0.28)] + feet + mid
    slim = soften(hull(disc((0, 0), 3.2), *[disc(h, 0.7) for h in feet]), 0.3)  # only the other plate carries the sprocket
    rear = flat("0501", "Arm plate, sprocket side", prof, 0.25, AL, holes + bolts, span=2.7)
    front = flat("0502", "Arm plate, outer", slim, 0.25, AL, holes, span=2.7)
    x0, x1 = ARM_X - HALF - 0.25, ARM_X + HALF
    a.add(rear, arm_frame(x0))
    a.add(front, arm_frame(x1))
    A = arm_frame()
    for h in mid:
        post(a, apply(arm_frame(x0 + 0.25), h[:2] + (0,)), apply(arm_frame(x1), h[:2] + (0,)))
    big = Part("1 in ID bearing", "1 in ID x 1.5 in OD sealed bearing", pipe((0, 0, 0), (0, 0, 0.25), 1.5, 1.0), "steel", source="WCP", mass=0.05)
    a.add(big, arm_frame(x0))
    a.add(big, arm_frame(x1))
    a.add(part("0503", "Pivot spacer", pipe((0, 0, 0), (0, 0, 2 * HALF - 0.02), 1.2, 1.02), "black plastic", "lathe"), arm_frame(x0 + 0.26))

    # 48T #35 sprocket bolted to the rear plate, 12:48 last stage
    s = sprocket(48, 0.375, bore="plate")
    a.add(s, arm_frame(1.216))
    for b in bolts:
        a.add(spacer(round(x0 - 1.384, 3), 0.2, 0.4), frame(apply(arm_frame(1.384), b[:2] + (0,)), (1, 0, 0)))
        a.add(shcs(0.875), frame(apply(arm_frame(1.216), b[:2] + (0,)), (-1, 0, 0)))
        a.add(locknut(), frame(apply(arm_frame(x0 + 0.25 + 0.23), b[:2] + (0,)), (-1, 0, 0)))
    r12, r48 = [0.375 / 2 / math.sin(math.pi / n) for n in (12, 48)]
    chain = loop([(PIVOT_Y, PZ, r48), (*ARM_MOTOR, r12)], 0.33, 0.19)
    asm.add(Asm("05 Arm chain", "carriage", [(Part("chain #35 arm", "#35 chain loop, arm final stage", chain, "black steel", source="WCP", mass=0.45),
                                              on_x(1.205))]))

    # housing
    h = asm.sub("05 End effector", "arm")
    T = ee_frame()
    shafts = [(sx * WHEEL_X, c) for sx in (1, -1) for c in (FRONT, REAR)]
    idle = [(1.2, REAR), (-1.2, REAR)]
    motor = (-0.9, REAR + math.sqrt(1.5**2 - 0.3**2))
    outline = soften(hull(*[disc(s, 1.95) for s in shafts], disc((0, -2.9), 1.0)), 0.3)
    ball = Point(0, D["arm"]["algae_centre_from_slot"]).buffer(8.05, quad_segs=96)  # algae clearance at the wheel plate
    ribs = [(0.0, 2.55, 0.201), (0.0, -3.0, 0.201), (1.9, 0.9, 0.201), (-3.0, 0.5, 0.201), (3.0, 0.5, 0.201)]
    foot_h = [(sx * (HALF - 0.38), c, 0.201) for sx in (1, -1) for c in (-1.5, 0.7, 2.75)]
    screws = [(motor[0] + 0.625 * math.cos(t), motor[1] + 0.625 * math.sin(t), 0.201, 0.08) for t in (0.3, 1.87, 3.44, 5.01)]
    b1 = [(*s, 0.875, 0.2) for s in shafts]
    b2 = [(*s, 0.875, 0.2) for s in idle]
    h.add(flat("0510", "End effector motor plate", outline, 0.25, AL, b1 + b2 + ribs + foot_h + [(*motor, 0.76, 0.3)] + screws, span=2.4),
          T.Multiplied(shift(z=E2 - 0.25)))
    h.add(flat("0511", "End effector wheel plate", soften(outline.difference(ball), 0.15), 0.25, AL, b1 + b2 + ribs, span=2.4), T.Multiplied(shift(z=E1)))
    for r in ribs[:3]:
        post(h, apply(T, (r[0], r[1], E2)), apply(T, (r[0], r[1], E1)))
    w = unit(apply(T, (0, 0, 1)) - apply(T, (0, 0, 0)))
    x = (1, 0, 0)
    L = lambda s, z: frame(apply(T, (*s, z)), w, x)
    U = lambda s, z: frame(apply(T, (*s, z)), -w, x)
    h.add(x44(), L(motor, E2 - 0.25))
    h.add(gear(12, bore="spline", mat="steel"), L(motor, E2 + 0.02))
    for s in screws:
        h.add(shcs(0.5), L(s[:2], E2))
    for s in shafts + idle:
        h.add(bearing("3/8"), L(s, E1 + 0.25))
        h.add(bearing("3/8"), U(s, E2 - 0.25))
    for s in idle:
        h.add(shaft(2.15, 0.375), L(s, E2 - 0.32))
        h.add(gear(48, bore="3/8"), L(s, E2 + 0.02))
    # 30-48-48-30 across the plate makes the two sides counter-rotate
    for sx in (1, -1):
        h.add(gear(30, bore="3/8"), L((sx * WHEEL_X, REAR), E2 + 0.02))
        belt = loop([(sx * WHEEL_X, REAR, 0.564), (sx * WHEEL_X, FRONT, 0.564)], 0.15, 0.37)
        n = "HTD5 belt 9 mm EE"
        h.add(Part(f"{n} {'front' if sx > 0 else 'rear'}", "HTD 5 mm belt, 9 mm wide", belt, "belt", source="WCP", mass=0.03), T.Multiplied(shift(z=E1 - 0.62)))
        pul = cots_pulley()
        for c in (FRONT, REAR):
            h.add(pul, L((sx * WHEEL_X, c), E1 - 0.65))
    # wheel shafts cantilever past the coral so the slot stays open underneath
    for sx, body in ((1, "ee_wheels_front"), (-1, "ee_wheels_rear")):
        g = asm.sub(f"05 {body}", body)
        for c in (FRONT, REAR):
            g.add(shaft(6.6, 0.375), L((sx * WHEEL_X, c), E2 - 0.32))
            for i in range(2):
                g.add(flexwheel(WHEEL_D, 0.98, "3/8"), L((sx * WHEEL_X, c), -1.02 + i * 1.04))
            g.add(shcs(0.5), L((sx * WHEEL_X, c), 2.03))
            h.add(bearing("3/8"), U((sx * WHEEL_X, c), OUT))
    # outboard plates carry the free ends of the wheel shafts; the slot between them stays open
    cage = hull(disc((WHEEL_X, FRONT), 1.3), disc((WHEEL_X, REAR), 1.3))  # 0.25 in clear of the coral
    cap = flat("0513", "Wheel shaft outboard plate", cage, 0.25, PC, [(WHEEL_X, FRONT, 0.875, 0.2), (WHEEL_X, REAR, 0.875, 0.2), (WHEEL_X, 0.5, 0.201), (WHEEL_X, 1.5, 0.201), (WHEEL_X, -0.8, 0.201)], pocket=False)
    strut = part("0514", "Wheel cage strut, 1/2 in hex", cut(extrude(ngon(0.5), OUT - E1 - 0.25), cyl((0, 0, -1), (0, 0, 0.6), 0.159), cyl((0, 0, OUT - E1 - 0.85), (0, 0, 9), 0.159)), BK, "lathe")
    for sx in (1, -1):
        h.add(cap, T.Multiplied(shift(0 if sx > 0 else -2 * WHEEL_X, 0, OUT)))
        h.add(strut, L((sx * WHEEL_X, 0.5), E1 + 0.25))
        h.add(shcs(0.625), L((sx * WHEEL_X, 0.5), OUT + 0.25))
        h.add(shcs(0.625), U((sx * WHEEL_X, 0.5), E1))
    # sloped delrin shoes under the plates steer the coral between the wheels if it sits off centre
    wedge = moved(extrude(Polygon([(-0.65, 0), (0.3, 0), (0.3, -0.18), (-0.33, -0.42), (-0.39, -0.42)]), 5.6), frame((0, -2.3, 0), (0, 1, 0), (1, 0, 0)))
    shoe = part("0515", "Coral lead-in shoe", cut(wedge, *[cyl((WHEEL_X - WHEEL_X, c, -1), (0, c, 1), 0.44) for c in (0.5, 1.5, -0.8)], *[cyl((0, c, -1), (0, c, 1), 0.9) for c in (FRONT, REAR)]), "delrin", "mill")
    for sx in (1, -1):
        x_ = (1, 0, 0) if sx > 0 else (-1, 0, 0)
        h.add(shoe if sx > 0 else part("0516", "Coral lead-in shoe, mirrored", mirrored(shoe.shape, (0, 0, 0), (1, 0, 0)), "delrin", "mill"), T.Multiplied(shift(sx * WHEEL_X, 0, OUT + 0.25)))
    # a second range sensor sees the end of the coral, so the wheels can centre it lengthwise
    br = part("0517", "End sensor bracket", cut(box(-0.7, 0.7, -5.9, -3.12, 0, 0.19), cyl((0, -5.35, -1), (0, -5.35, 1), 0.62)), "black plastic", "print")
    h.add(br, T.Multiplied(shift(z=E1 + 0.25)))
    h.add(ranger(), frame(apply(T, (0, -5.35, E1 + 0.25 - 0.45)), w, x))
    # delrin rails set coral depth against the wheel plate
    rail = part("0512", "Coral rub rail", box(-0.2, 0.2, -3.1, 3.9, 0, 0.23), "delrin", "mill")
    for sx in (1, -1):
        h.add(rail, T.Multiplied(shift(sx * 0.42, 0, E1 + 0.25)))
    h.add(ranger(), frame(apply(T, (0, 1.6, E2 - 0.25)), -w, x))

    # billet feet join arm plates to the motor plate
    for sx, n in ((1, "0504"), (-1, "0505")):
        lo, hi = sorted((sx * HALF, sx * (HALF - 0.75)))
        bar = box(lo, hi, -3.1, 4.2, 0, 0.75)
        tools = [cyl((sx * 1.2, REAR, 0.65), (sx * 1.2, REAR, 1), 1.0)]
        tools += [box(*sorted((sx * (HALF - 0.16), 0)), y0, y1, -1, 0.56) for y0, y1 in ((-2.75, -1.95), (-1.05, 0.25), (1.15, 2.3), (3.2, 3.95))]
        if sx < 0:
            tools.append(cyl((*motor, -1), (*motor, 1), 1.79))
        h.add(part(n, f"Arm foot, {'outer' if sx > 0 else 'sprocket side'}, billet", cut(bar, *tools), AL, "mill"), T.Multiplied(shift(z=E2 - 1.0)))
        for c in (-1.5, 0.7, 2.75):
            h.add(shcs(0.625), L((sx * (HALF - 0.38), c), E2))
        for c in cs:
            q = apply(A, at(c, foot) + (0,))
            h.add(shcs(0.625), frame((ARM_X + sx * (HALF + 0.25), q[1], q[2]), (sx, 0, 0)))


@lru_cache(None)
def cots_pulley():
    p = Point(0, 0).buffer(0.53, quad_segs=QUAD).difference(ngon(0.376))
    return Part("HTD5 18T pulley", "18T HTD5 pulley, 3/8 hex, 9 mm", extrude(p, 0.45), BK, source="WCP", mass=0.04)
