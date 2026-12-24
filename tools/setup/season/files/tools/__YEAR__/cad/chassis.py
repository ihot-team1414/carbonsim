"""A driving base: four swerve corners, 2x1 frame, bellypan, electronics and bumpers. Sizes come from design.json."""

from base import *

RAIL_Z = 2.75  # centre of every 2 in tall frame tube
CORNER = 4.26  # MK5n: tubes start this far from the frame corner
RAILS = D["chassis"]["cross_rails"]


def modules(asm):
    corners = {"fl": ("A", 1, 1), "fr": ("B", 1, -1), "rl": ("B", -1, 1), "rr": ("A", -1, -1)}
    for k, (layout, sx, sy) in corners.items():
        t = frame((sx * HX, sy * HY, 0), (0, 0, 1), (sx, 0, 0))
        m = asm.sub(f"MK5n module {k.upper()}", "chassis")
        for p in mk5n(layout):
            body = {"wheel": f"wheel_{k}", "fork and gears": f"module_{k}"}.get(p.name.split(f"layout {layout} ")[1])
            if body:
                m.add(Asm(body, body, [(p, t)]))
            else:
                m.add(p, t)
        side = 1 if layout == "A" else -1
        for motor, x, y in ((x60(), -160.4518, 55.4482), (x44(), -144.5259, 105.0)):
            m.add(motor, t.Multiplied(frame((x / 25.4, -side * y / 25.4, 4.55), (0, 0, 1), (-0.5, -side * 0.866, 0))))


def build(asm):
    from shapely.geometry import box as sbox

    a = asm.sub("01 Drivetrain", "chassis")
    modules(a)
    X, Y, up = HX - CORNER, HY - CORNER, (0, 0, 1)
    f = a.sub("Frame")
    p, t = tube("0101", "Side rail, 2x1x1/16", (-X, HY - 0.5, RAIL_Z), (X, HY - 0.5, RAIL_Z), up, wall=0.0625)
    f.add(p, t)
    f.add(p, frame((-X, -HY + 0.5, RAIL_Z), (1, 0, 0), up))
    p, t = tube("0102", "End rail, 2x1x1/8", (HX - 0.5, -Y, RAIL_Z), (HX - 0.5, Y, RAIL_Z), up)
    f.add(p, t)
    f.add(p, frame((-HX + 0.5, -Y, RAIL_Z), (0, 1, 0), up))
    p, _ = tube("0103", "Cross rail, 2x1x1/16", (0, -HY + 1, 0), (0, HY - 1, 0), up, wall=0.0625)
    for x in RAILS:
        f.add(p, frame((x, -HY + 1, RAIL_Z), (0, 1, 0), up))

    pan = sbox(-HX + 0.06, -HY + 0.06, HX - 0.06, HY - 0.06)
    for sx in (1, -1):
        for sy in (1, -1):
            pan = pan.difference(Polygon([(sx * HX, sy * HY), (sx * (HX - 8), sy * HY), (sx * (HX - 8), sy * (HY - 6.6)), (sx * HX, sy * (HY - 6.6))]))
    pan = soften(pan, 0.25)
    keep = unary_union([sbox(x - 0.45, -HY, x + 0.45, HY) for x in RAILS] + [sbox(-HX, s * (HY - 0.5) - 0.45, HX, s * (HY - 0.5) + 0.45) for s in (1, -1)] + [sbox(s * (HX - 0.5) - 0.45, -HY, s * (HX - 0.5) + 0.45, HY) for s in (1, -1)])
    holes = [(x, y, 0.201) for x in RAILS for y in np.arange(-12, 12.1, 3)]
    holes += [(x, s * (HY - 0.5), 0.201) for x in np.arange(-6, 6.1, 3) for s in (1, -1)]
    holes += [(s * (HX - 0.5), y, 0.201) for y in np.arange(-6, 6.1, 3) for s in (1, -1)]
    nodes = [(x, y) for x in np.arange(-HX + 2.4, HX - 2, 3.6) for y in np.arange(-HY + 1.6, HY - 1.4, 3.1)]
    f.add(flat("0106", "Bellypan, 1/16 in", pan, 0.0625, AL, holes, rib=0.17, rim=0.22, wall=0.12, extra=nodes, keep=keep, least=0.7), on_z(1.6875))
    for x, y, _ in holes:
        f.add(shcs(0.375), frame((x, y, 1.6875), (0, 0, -1)))

    e, z = asm.sub("08 Electronics", "chassis"), 1.75
    e.add(battery(), frame((-9.45, 0, z), up, (1, 0, 0)))
    e.add(pdh(), frame((5.0, 0, z), up, (0, 1, 0)))
    e.add(roborio(), frame((10.9, -3.6, z), up, (0, 1, 0)))
    e.add(radio(), frame((10.6, 2.6, z), up, (0, 1, 0)))
    e.add(canivore(), frame((4.6, 8.0, z), up, (0, 1, 0)))
    e.add(pigeon(), frame((4.6, -8.0, z), up))
    e.add(breaker(), frame((-5.0, 9.6, z), up, (1, 0, 0)))
    e.add(rsl(), frame((-5.0, -9.6, z), up))


def bumpers(asm):
    from shapely.affinity import translate
    from shapely.geometry import box as sbox

    a = asm.sub("07 Bumpers", "bumpers")
    (z0, z1), b = D["chassis"]["bumper_z"], D["chassis"]["bumper"]
    back = sbox(-HX - 0.75, -HY - 0.75, HX + 0.75, HY + 0.75)
    a.add(part("0701", "Bumper backing, 3/4 in plywood", extrude(back.difference(sbox(-HX, -HY, HX, HY)), z1 - z0), "plywood", "fab"), on_z(z0))
    a.add(part("0702", "Bumper foam and cover", extrude(soften(sbox(-HX - b, -HY - b, HX + b, HY + b), 1.6, 0).difference(back), z1 - z0), "bumper", "fab"), on_z(z0))
    digits = {"1": [[(0.2, 2.75), (1.0, 3.5), (1.0, 0)]], "4": [[(1.75, 0), (1.75, 3.5), (0, 1.0), (2.45, 1.0)]]}  # add shapes for other digits
    lines, x = [], 0
    for c in str(D["team"]):
        lines += [LineString([(px + x, py) for px, py in path]).buffer(0.27, cap_style=2, join_style=2) for path in digits.get(c, [])]
        x += 1.75 if c == "1" else 2.75
    if lines:
        text = unary_union(lines)
        text = translate(text, -text.bounds[2] / 2, (z0 + z1) / 2 - 1.75)
        n = part("0703", "Team number, 3.5 in", extrude(text, 0.03), "bumper mark", "fab")
        for at, x_ in (((HX + b, 0, 0), (0, 1, 0)), ((-HX - b, 0, 0), (0, -1, 0)), ((0, HY + b, 0), (-1, 0, 0)), ((0, -HY - b, 0), (1, 0, 0))):
            a.add(n, frame(at, unit(at), x_))
