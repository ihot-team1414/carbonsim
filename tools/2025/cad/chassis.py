"""01 drivetrain and 07 bumpers: MK5n corners, 2x1 frame, bellypan, electronics."""

from base import *
from lift import RAILS

RAIL_Z = 2.75  # centre of every 2 in tall frame tube (1.75 to 3.75)
CORNER = 4.26  # MK5n: tubes start this far from the frame corner
LT = 5.25  # rear longitudinal rails that carry the climber and elevator gearbox


def modules(asm):
    corners = {"fl": ("A", 1, 1), "fr": ("B", 1, -1), "rl": ("B", -1, 1), "rr": ("A", -1, -1)}
    for k, (layout, sx, sy) in corners.items():
        t = frame((sx * HX, sy * HY, 0), (0, 0, 1), (sx, 0, 0))
        m = asm.sub(f"MK5n module {k.upper()}", "chassis")
        for p in mk5n(layout):
            body = {"wheel": f"wheel_{k}", "fork and gears": f"module_{k}"}.get(p.name.split(f"layout {layout} ")[1])
            if body:
                m.add(Asm(f"{body}", body, [(p, t)]))
            else:
                m.add(p, t)
        side = 1 if layout == "A" else -1
        for motor, x, y in ((x60(), -160.4518, 55.4482), (x44(), -144.5259, 105.0)):
            m.add(motor, t.Multiplied(frame((x / 25.4, -side * y / 25.4, 4.55), (0, 0, 1), (-0.5, -side * 0.866, 0))))


def build(asm):
    a = asm.sub("01 Drivetrain", "chassis")
    modules(a)
    X, Y = HX - CORNER, HY - CORNER
    up = (0, 0, 1)
    f = a.sub("Frame")
    p, t = tube("0101", "Side rail, 2x1x1/16", (-X, HY - 0.5, RAIL_Z), (X, HY - 0.5, RAIL_Z), up, wall=0.0625)
    f.add(p, t)
    f.add(p, frame((-X, -HY + 0.5, RAIL_Z), (1, 0, 0), up))
    p, t = tube("0102", "Front rail, 2x1x1/8", (HX - 0.5, -Y, RAIL_Z), (HX - 0.5, Y, RAIL_Z), up)
    f.add(p, t)
    p, t = tube("0107", "Rear rail, 2x1x1/16", (HX - 0.5, -Y, RAIL_Z), (HX - 0.5, Y, RAIL_Z), up, wall=0.0625)
    f.add(p, frame((-HX + 0.5, -Y, RAIL_Z), (0, 1, 0), up))
    # the elevator uprights drop between these two full-width rails
    p, _ = tube("0103", "Elevator cross rail, 2x1x1/16", (0, -HY + 1, 0), (0, HY - 1, 0), up, wall=0.0625)
    for x in RAILS:
        f.add(p, frame((x, -HY + 1, RAIL_Z), (0, 1, 0), up))
    p, _ = tube("0104", "Rear longitudinal rail, 2x1x1/16", (-HX + 1, 0, 0), (RAILS[0] - 0.5, 0, 0), up, wall=0.0625)
    for y in (LT, -LT):
        f.add(p, frame((-HX + 1, y, RAIL_Z), (1, 0, 0), up))

    # 1/16 in bellypan
    from shapely.geometry import box as sbox

    pan = sbox(-HX + 0.06, -HY + 0.06, HX - 0.06, HY - 0.06)
    for sx in (1, -1):
        for sy in (1, -1):
            c = Polygon([(sx * HX, sy * HY), (sx * 7.0, sy * HY), (sx * 7.0, sy * 7.4), (sx * HX, sy * 7.4)])
            pan = pan.difference(c)
    pan = soften(pan, 0.25)
    keep = unary_union([sbox(-HX, y - 0.45, -3, y + 0.45) for y in (LT, -LT)] + [sbox(1, y - 0.45, HX, y + 0.45) for y in (7.1, -7.1)]
                       + [sbox(x - 0.45, -HY, x + 0.45, HY) for x in RAILS]
                       + [sbox(-HX, HY - 0.95, HX, HY), sbox(-HX, -HY, HX, -HY + 0.95), sbox(HX - 0.95, -HY, HX, HY),
                          sbox(-HX, -HY, -HX + 0.95, HY)])
    nodes = [(x, y) for x in np.arange(-12.6, 13, 3.6) for y in np.arange(-12.4, 12.5, 3.1)]
    holes = [(x, y, 0.201) for x in RAILS for y in np.arange(-12, 12.1, 3)]
    holes += [(x, s * (HY - 0.5), 0.201) for x in np.arange(-6, 6.1, 3) for s in (1, -1)]
    holes += [(s * (HX - 0.5), y, 0.201) for y in np.arange(-6, 6.1, 3) for s in (1, -1)]
    f.add(flat("0106", "Bellypan, 1/16 in", pan, 0.0625, AL, holes, rib=0.17, rim=0.22, wall=0.12, extra=nodes, keep=keep, least=0.7),
          on_z(1.6875))
    for x, y, _ in holes:
        f.add(shcs(0.375), frame((x, y, 1.6875), (0, 0, -1)))
    electronics(asm.sub("08 Electronics", "chassis"))


def electronics(e):
    z = 1.75
    e.add(battery(), frame((-9.45, -1.66, z), (0, 0, 1), (1, 0, 0)))
    strap = extrude(rect(-1.72, 1.72, 0, 6.35, 0.2).difference(rect(-1.6, 1.6, -0.1, 6.2, 0.1)), 1.0)
    e.add(part("0801", "Battery strap bracket", strap, PC, "laser"), frame((-9.95, -1.66, z), (1, 0, 0), (0, 1, 0)))
    e.add(pdh(), frame((4.4, 0, z), (0, 0, 1), (0, 1, 0)))
    e.add(roborio(), frame((10.3, -3.55, z), (0, 0, 1), (1, 0, 0)))
    e.add(canivore(), frame((4.0, 9.4, z), (0, 0, 1), (0, 1, 0)))
    e.add(pigeon(), frame((12.6, 2.6, z), (0, 0, 1)))
    e.add(breaker(), frame((-7.0, 9.2, z), (0, 0, 1), (1, 0, 0)))
    panel = poly([(-4.6, 1.95), (-7.2, 1.95), (-7.2, 6.45), (-13.6, 6.45), (-13.6, 11.6), (-12.6, 12.6), (-6.55, 12.6), (-6.55, 7.6), (-4.6, 7.6)], 0.35)
    from climb import STAY, YO

    ph = [(x, z, 0.201) for x in (-5.1, -6.7) for z in (2.25, 3.25)] + [(*STAY, 0.201)]
    e.add(flat("0803", "Sponsor panel, 1/16 in", panel, 0.0625, PC, ph, pocket=False), on_y(-HY + 1.0625))
    for x, z, _ in ph[:4]:
        e.add(shcs(0.375), frame((x, -HY + 1.0625, z), (0, 1, 0)))
    face = -HY + 1.0625
    e.add(radio(), frame((-9.4, face, 9.6), (0, 1, 0), (1, 0, 0)))
    e.add(rsl(), frame((-12.6, face, 9.6), (0, 1, 0)))
    # a stay from the panel to the climber tower keeps it from flapping
    e.add(standoff(round(-YO - face, 3)), frame((STAY[0], face, STAY[1]), (0, 1, 0)))
    e.add(shcs(0.375), frame((STAY[0], face - 0.0625, STAY[1]), (0, -1, 0)))


def bumpers(asm):
    a = asm.sub("07 Bumpers", "bumpers")
    from shapely.geometry import box as sbox

    z0, z1 = D["chassis"]["bumper_z"]
    b = D["chassis"]["bumper"]
    inner = sbox(-HX, -HY, HX, HY)
    ply = sbox(-HX - 0.75, -HY - 0.75, HX + 0.75, HY + 0.75).difference(inner)
    foam = inner.buffer(b, quad_segs=QUAD).intersection(sbox(-HX - b, -HY - b, HX + b, HY + b))
    foam = soften(sbox(-HX - b, -HY - b, HX + b, HY + b), 1.6, 0).difference(sbox(-HX - 0.75, -HY - 0.75, HX + 0.75, HY + 0.75))
    a.add(part("0701", "Bumper backing, 3/4 in plywood", extrude(ply, z1 - z0), "plywood", "fab"), on_z(z0))
    a.add(part("0702", "Bumper foam and cover", extrude(foam, z1 - z0), "bumper", "fab"), on_z(z0))
    digits = {"1": [[(0.2, 2.75), (1.0, 3.5), (1.0, 0)]], "4": [[(1.75, 0), (1.75, 3.5), (0, 1.0), (2.45, 1.0)]]}
    outline, x = [], 0
    for c in "1414":
        for path in digits[c]:
            outline.append(LineString([(px + x, py) for px, py in path]).buffer(0.27, cap_style=2, join_style=2))
        x += 1.75 if c == "1" else 2.75
    text = unary_union(outline)
    w = text.bounds[2]
    from shapely.affinity import translate

    text = translate(text, -w / 2, (z0 + z1) / 2 - 1.75)
    n = part("0703", "Team number, 3.5 in", extrude(text, 0.03), "bumper mark", "fab", detail="full")
    a.add(n, frame((HX + b, 0, 0), (1, 0, 0), (0, 1, 0)))
    a.add(n, frame((-HX - b, 0, 0), (-1, 0, 0), (0, -1, 0)))
    a.add(n, frame((0, HY + b, 0), (0, 1, 0), (-1, 0, 0)))
    a.add(n, frame((0, -HY - b, 0), (0, -1, 0), (1, 0, 0)))
