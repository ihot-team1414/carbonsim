"""Bought and lathe-cut parts. Each function returns one shared Part per size.

Local frames: shafts, tubes and rollers run along +Z from 0. Screws have the
bearing face of the head at z=0, head toward +Z. Plates of a stack sit below.
"""

from functools import lru_cache
from pathlib import Path

from kit import *
from kit import _polywire
from OCP.BRep import BRep_Builder as _BB
from OCP.BRepTools import BRepTools
from OCP.STEPControl import STEPControl_Reader
from OCP.TopAbs import TopAbs_SOLID
from OCP.TopExp import TopExp_Explorer
from OCP.TopoDS import TopoDS_Shape

LIB = Path(__file__).resolve().parents[3] / "output/2025/cots"
Z = (0, 0, 1)


def ngon(af, n=6, turn_=0.0):
    r = af / 2 / math.cos(math.pi / n)
    return Polygon(
        [(r * math.cos(turn_ + 2 * math.pi * i / n), r * math.sin(turn_ + 2 * math.pi * i / n)) for i in range(n)]
    )


# ---------------------------------------------------------------- fasteners
@lru_cache(None)
def shcs(length):
    s = fuse(cyl((0, 0, 0), (0, 0, 0.19), 0.312), cyl((0, 0, 0.001), (0, 0, -length), 0.19))
    s = cut(s, moved(extrude(ngon(5 / 32), 0.12), shift(z=0.08)))
    return Part(f"10-32 x {length:g} SHCS", f"10-32 x {length:g} in socket head cap screw", s, "black steel",
                source="McMaster-Carr", detail="fastener")


@lru_cache(None)
def bhcs(length):
    s = fuse(revolve([(0, 0), (0.2185, 0), (0.2185, 0.03), (0.15, 0.132), (0, 0.132)]),
             cyl((0, 0, 0.001), (0, 0, -length), 0.25))
    s = cut(s, moved(extrude(ngon(5 / 32), 0.1), shift(z=0.05)))
    return Part(f"1/4-20 x {length:g} BHCS", f"1/4-20 x {length:g} in button head screw, shaft retention", s,
                "black steel", source="McMaster-Carr", detail="fastener")


@lru_cache(None)
def locknut():
    s = cut(extrude(ngon(0.375), 0.23), cyl((0, 0, -1), (0, 0, 1), 0.19))
    return Part("10-32 locknut", "10-32 nylon-insert locknut, 3/8 in hex", s, "steel", source="McMaster-Carr",
                detail="fastener")


@lru_cache(None)
def standoff(length):
    s = cut(cyl((0, 0, 0), (0, 0, length), 0.375), cyl((0, 0, -1), (0, 0, 0.6), 0.159),
            cyl((0, 0, length - 0.6), (0, 0, length + 1), 0.159))
    return Part(f"standoff {length:.3f}", f"3/8 in standoff x {length:.3f}, 10-32 both ends", s, "black aluminium",
                "lathe", source="3/8 in aluminium round")


# ---------------------------------------------------------------- shafts, bearings, spacers
def roundhex(af):
    return ngon(af).intersection(Point(0, 0).buffer({0.5: 0.2705, 0.375: 0.2015}[af], quad_segs=QUAD))


@lru_cache(None)
def shaft(length, af=0.5):
    tap = 0.201 if af == 0.5 else 0.159
    s = cut(extrude(roundhex(af), length), cyl((0, 0, -1), (0, 0, 0.75), tap),
            cyl((0, 0, length - 0.75), (0, 0, length + 1), tap))
    n = "1/2" if af == 0.5 else "3/8"
    return Part(f"{n} rounded hex x {length:.3f}", f"{n} in rounded hex shaft x {length:.3f}, tapped ends", s,
                "aluminium", "lathe", source="WCP rounded hex stock")


@lru_cache(None)
def hexbar(length):
    """1/2 in hex with a 0.2 in bore: a third lighter, same hex drive."""
    s = cut(extrude(roundhex(0.5), length), cyl((0, 0, -1), (0, 0, length + 1), 0.201))
    return Part(f"1/2 in rounded hex x {length:.3f}", f"1/2 in rounded hex shaft x {length:.3f}, 7075, tapped ends", s, "6061 tube", "lathe", source="WCP", mass=0.0186 * length)


@lru_cache(None)
def bearing(kind="1/2"):
    """Flange sits on z=0 and projects +Z, body goes -Z through a 1/4 in plate."""
    bore, od, fl = {"1/2": (0.5413, 1.125, 1.225), "3/8": (0.4035, 0.875, 0.965)}[kind]
    s = revolve([(bore / 2, -0.25), (od / 2, -0.25), (od / 2, 0), (fl / 2, 0), (fl / 2, 0.06), (bore / 2, 0.06)])
    s = cut(s, revolve([(bore / 2 + 0.09, 0.035), (od / 2 - 0.09, 0.035), (od / 2 - 0.09, 0.2), (bore / 2 + 0.09, 0.2)]))
    pn = {"1/2": "217-4006", "3/8": "217-5829"}[kind]
    return Part(pn, f"{kind} in rounded hex flanged bearing, {od:g} in OD", s, "steel", source="WCP / VEXpro",
                mass={"1/2": 0.05, "3/8": 0.029}[kind])


@lru_cache(None)
def spacer(length, bore=0.55, od=0.75):
    return Part(f"spacer {bore:g}x{od:g}x{length:.3f}", f"shaft spacer {length:.3f} long", pipe((0, 0, 0), (0, 0, length), od, bore),
                "black plastic", "lathe", source="WCP")


# ---------------------------------------------------------------- power transmission
def _teeth(n, ro, rr, frac=(0.17, 0.33)):
    pts = []
    for i in range(n):
        for f, r in ((-frac[1], rr), (-frac[0], ro), (frac[0], ro), (frac[1], rr)):
            a = 2 * math.pi * (i + f) / n
            pts.append((r * math.cos(a), r * math.sin(a)))
    return Polygon(pts)


def _wheel(profile, width, rim_r, bore, pockets):
    p = profile.difference(bore)
    if pockets:
        hub, rim = 0.52, rim_r - 0.17
        if rim - hub > 0.3:
            k = 5 if rim < 1.6 else 6
            ring = Point(0, 0).buffer(rim, quad_segs=QUAD).difference(Point(0, 0).buffer(hub, quad_segs=QUAD))
            spokes = unary_union([LineString([(0, 0), (9 * math.cos(2 * math.pi * i / k), 9 * math.sin(2 * math.pi * i / k))]).buffer(0.1)
                                  for i in range(k)])
            w = ring.difference(spokes).buffer(-0.08, quad_segs=QUAD).buffer(0.08, quad_segs=QUAD)
            p = p.difference(w)
    return extrude(p, width)


@lru_cache(None)
def gear(n, dp=20, width=0.5, bore="hex", mat="aluminium"):
    r = n / dp / 2
    b = {"hex": ngon(0.501), "3/8": ngon(0.376), "spline": Point(0, 0).buffer(0.157, quad_segs=QUAD),
         "bearing": Point(0, 0).buffer(0.5625, quad_segs=QUAD)}[bore]
    s = _wheel(_teeth(n, r + 0.9 / dp, r - 1.15 / dp), width, r - 1.15 / dp, b, n / dp > 1.7 and bore != "bearing")
    kind = {"hex": "1/2 hex", "3/8": "3/8 hex", "spline": "SplineXS", "bearing": "1.125 bearing"}[bore]
    return Part(f"{n}T {dp}DP {kind}", f"{n}T {dp}DP spur gear, {kind} bore, {width:g} wide", s, mat, source="WCP")


@lru_cache(None)
def sprocket(n, pitch=0.25, bore="hex", mat="aluminium", bolts=0.0):
    rp = pitch / 2 / math.sin(math.pi / n)
    d = {0.25: 0.13, 0.375: 0.2}[pitch]
    w = {0.25: 0.11, 0.375: 0.168}[pitch]
    p = _teeth(n, rp + 0.3 * pitch, rp - d / 2, (0.09, 0.27))
    b = ngon(0.501) if bore == "hex" else Point(0, 0).buffer(0.5625, quad_segs=QUAD)
    s = _wheel(p, w, rp - d, b, rp > 1.0)
    if bore == "hex" and rp > 0.6:
        s = fuse(s, moved(extrude(Point(0, 0).buffer(0.48, quad_segs=QUAD).difference(ngon(0.501)), 0.5), shift()))
    return Part(f"{n}T #{25 if pitch == .25 else 35} {bore}", f"{n}T #{25 if pitch == .25 else 35} sprocket", s, mat, source="WCP")


def loop(centres, thickness, width):
    """Closed belt or chain around (y, z, radius) pulleys. Local XY profile, +Z width."""
    outer = unary_union([Point(c[:2]).buffer(c[2] + thickness / 2, quad_segs=QUAD) for c in centres]).convex_hull
    inner = unary_union([Point(c[:2]).buffer(c[2] - thickness / 2, quad_segs=QUAD) for c in centres]).convex_hull
    return extrude(outer.difference(inner), width)


# ---------------------------------------------------------------- rollers and wheels
@lru_cache(None)
def roller(length, od=1.25):
    """Dead-axle roller tube. 1414 used 1.25 in tube with 1/16 in silicone in 2024."""
    s = pipe((0, 0, 0), (0, 0, length), od, od - 0.125)
    return Part(f"roller tube {od:g} x {length:.3f}", f"{od:g} in OD x 1/16 wall roller tube x {length:.3f}", s,
                "black aluminium", "lathe", source="aluminium tube")


@lru_cache(None)
def sleeve(length, od=1.25, t=0.0625):
    return Part(f"silicone sleeve {od:g} x {length:.3f}", f"1/16 in silicone sleeve on {od:g} in roller x {length:.3f}",
                pipe((0, 0, 0), (0, 0, length), od + 2 * t, od), "silicone", "fab", source="McMaster-Carr")


@lru_cache(None)
def flexwheel(od=2.0, width=1.0, bore="hex"):
    b = 0.501 if bore == "hex" else 0.376
    p = Point(0, 0).buffer(od / 2, quad_segs=QUAD).difference(ngon(b))
    k = 8
    rm = (od / 2 + 0.42) / 2
    for i in range(k):
        a = 2 * math.pi * i / k
        slot = LineString([((0.44) * math.cos(a), 0.44 * math.sin(a)),
                           ((od / 2 - 0.22) * math.cos(a + 0.45), (od / 2 - 0.22) * math.sin(a + 0.45))]).buffer(0.06, quad_segs=8)
        if od >= 1.9:
            p = p.difference(slot)
    return Part(f"flex wheel {od:g} x {width:g}", f"{od:g} in flex wheel, {width:g} wide, 45A, {bore} bore",
                extrude(p, width), "flex", source="WCP", mass={(2.0, 0.5): 0.044, (2.0, 0.98): 0.09, (4.0, 0.98): 0.24, (2.25, 0.98): 0.11}.get((od, width)))


@lru_cache(None)
def vectorwheel(hand=1):
    """2 in vectored intake wheel: angled rollers push a crosswise tube to the centre."""
    s = pipe((0, 0, 0), (0, 0, 0.98), 1.2, 0.505)
    rolls = []
    for i in range(8):
        a = 2 * math.pi * i / 8
        c = V((0.74 * math.cos(a), 0.74 * math.sin(a), 0.49))
        t = V((-math.sin(a), math.cos(a), 0))
        d = unit(V((0, 0, 1)) + hand * t * 0.95)
        rolls.append(cyl(c - d * 0.42, c + d * 0.42, 0.42))
    return Part(f"vectored wheel {'L' if hand > 0 else 'R'}", "2 in vectored intake wheel", compound([s] + rolls),
                "black plastic", source="WCP / AndyMark", mass=0.09)


# ---------------------------------------------------------------- motors and gearboxes
@lru_cache(None)
def x60():
    """1414's own WCP-0940 model, re-framed: mounting face at z=0, shaft +Z, body -Z."""
    s = TopoDS_Shape()
    BRepTools.Read_s(s, str(LIB / "x60.brep"), _BB())
    return Part("WCP-0940", "Kraken X60 powered by Talon FX", moved(s, X60_FRAME), "black plastic",
                source="WCP", mass=1.2)


X60_FRAME = gp_Trsf()  # set by calibrate() in layout


@lru_cache(None)
def x44():
    s = cyl((0, 0, 0), (0, 0, -2.70), 1.73)
    s = fuse(s, cyl((0, 0, -0.01), (0, 0, 0.1), 0.75), cyl((0, 0, -0.01), (0, 0, 0.78), 0.314))
    s = fuse(s, box(-0.45, 0.45, 0.5, 1.02, -2.70, -1.75))
    grooves = [cyl((0.90 * math.cos(a), 0.90 * math.sin(a), -2.4), (0.90 * math.cos(a), 0.90 * math.sin(a), -0.5), 0.12)
               for a in [i * math.pi / 12 for i in range(24)] if not 0.9 < a < 2.3]
    s = cut(s, *grooves, *[cyl((0.625 * math.cos(a), 0.625 * math.sin(a), -0.3), (0.625 * math.cos(a), 0.625 * math.sin(a), 1), 0.159)
                           for a in (0.3, 1.87, 3.44, 5.01)])
    return Part("Kraken X44", "Kraken X44 powered by Talon FX (envelope model)", s, "black plastic", source="WCP", mass=0.75)


@lru_cache(None)
def planetary(stages):
    """REV MAXPlanetary envelope. Input face at z=0, output shaft +Z."""
    n = len(stages)
    length = 1.05 + 0.62 * n
    p = soften(ngon(1.75, 4, math.pi / 4), 0.2, 0)
    s = extrude(p, length)
    s = cut(s, *[box(-2, 2, -2, 2, 0.5 + 0.62 * i - 0.012, 0.5 + 0.62 * i + 0.012) for i in range(n + 1)])
    s = compound([s, extrude(Point(0, 0).buffer(0.8, quad_segs=QUAD), length),
                  moved(extrude(roundhex(0.5), 1.6), shift(z=length))])
    r = math.prod(stages)
    return Part(f"MAXPlanetary {r}:1", f"MAXPlanetary {'x'.join(map(str, stages))} = {r}:1, 1/2 hex out", s, "black aluminium",
                source="REV Robotics", mass=0.636 + sum({3: 0.342, 4: 0.294, 5: 0.303}[k] for k in stages))  # REV-25-2109 base, cartridges and shaft as listed


def planetary_length(stages):
    return 1.05 + 0.62 * len(stages)


# ---------------------------------------------------------------- swerve
def _solids(shape):
    e = TopExp_Explorer(shape, TopAbs_SOLID)
    while e.More():
        yield e.Current()
        e.Next()


MODULE_NAMES = ["housing", "corner spacer", *[f"frame bolt {i}" for i in range(1, 6)], "clamp plate", "wheel", "fork and gears"]


@lru_cache(None)
def mk5n(layout):
    """SDS vendor solids re-framed: outer frame corner at x=0, y=0, floor at z=0, body toward -x."""
    r = STEPControl_Reader()
    r.ReadFile(str(LIB / f"{layout}.step"))
    r.TransferRoots()
    t = gp_Trsf()
    t.SetTransformation(gp_Ax3(gp_Pnt(0, 0, 0), gp_Dir(0, -1, 0), gp_Dir(1, 0, 0)), gp_Ax3())
    # source x -> x, source y (up) -> z, source z -> -y
    t = gp_Trsf()
    t.SetValues(1, 0, 0, 0, 0, 0, -1, 0, 0, 1, 0, 0)
    solids = list(_solids(r.OneShape()))
    parts = []
    look = {"housing": ("black plastic", 1.955), "wheel": ("tread", 0.785), "fork and gears": ("aluminium", 1.0),
            "clamp plate": ("aluminium", 0.16), "corner spacer": ("aluminium", 0.02)}
    for n, s in zip(MODULE_NAMES, solids):
        mat, m = look.get(n, ("black steel", 0.02))
        parts.append(Part(f"MK5n-{layout} {n}", f"SDS MK5n layout {layout} {n}", moved(s, t), mat, source="Swerve Drive Specialties", mass=m,
                          detail="fastener" if "bolt" in n else "full"))
    return parts


# ---------------------------------------------------------------- electronics
def _pack(pn, name, size, mat="electronics", mass=0.3, extras=(), source="", r=0.08):
    a, b, c = size
    from shapely.geometry import box as sbox

    s = extrude(soften(sbox(-a / 2, -b / 2, a / 2, b / 2), r, 0), c)
    return Part(pn, name, compound([s, *extras]) if extras else s, mat, source=source, mass=mass)


@lru_cache(None)
def battery():
    s = extrude(soften(Polygon([(-3.565, -1.5), (3.565, -1.5), (3.565, 1.5), (-3.565, 1.5)]), 0.1, 0), 6.1)
    t = [box(x - 0.35, x + 0.35, -1.0, -0.3, 6.1, 6.6) for x in (-2.9, 2.9)]
    return Part("ES17-12", "12 V 18 Ah battery", compound([s, *t]), "battery", source="MK / AndyMark", mass=13.0)


@lru_cache(None)
def pdh():
    fins = [box(-4.1 + 0.62 * i, -4.1 + 0.62 * i + 0.45, y, y + 0.65, 1.02, 1.32) for i in range(12) for y in (-2.1, 1.45)]
    return _pack("REV-11-1850", "Power Distribution Hub", (9.25, 4.6, 1.02), mass=1.27, extras=fins, source="REV Robotics")


@lru_cache(None)
def roborio():
    return _pack("roboRIO 2", "NI roboRIO 2.0", (5.75, 5.6, 1.05), mass=0.73, source="AndyMark",
                 extras=[box(-1.6, 1.6, -0.35, 0.35, 1.05, 1.32)])


@lru_cache(None)
def radio():
    return _pack("VH-109", "Vivid-Hosting radio", (3.9, 2.6, 0.95), mass=0.35, source="WCP")


@lru_cache(None)
def canivore():
    return _pack("CANivore", "CTR CANivore", (2.3, 1.5, 0.5), mass=0.1, source="CTR Electronics")


@lru_cache(None)
def pigeon():
    return _pack("Pigeon 2.0", "CTR Pigeon 2.0 IMU", (1.75, 1.75, 0.45), mass=0.05, source="CTR Electronics")


@lru_cache(None)
def breaker():
    s = [box(-0.95, 0.95, -0.75, 0.75, 0, 1.3), box(-0.25, 0.25, -0.35, 0.35, 1.3, 1.62)]
    return Part("120A breaker", "120 A main breaker", compound(s), "red", source="AndyMark", mass=0.3)


@lru_cache(None)
def rsl():
    s = [cyl((0, 0, 0), (0, 0, 0.6), 1.5), revolve([(0, 0.6), (0.68, 0.6), (0.66, 1.4), (0.4, 1.95), (0, 2.05)])]
    return Part("RSL", "Robot signal light", compound(s), "amber", source="AndyMark", mass=0.11)


@lru_cache(None)
def camera():
    """Limelight 4 class AprilTag camera, lens toward +Z."""
    s = fuse(extrude(soften(Polygon([(-1.9, -1.25), (1.9, -1.25), (1.9, 1.25), (-1.9, 1.25)]), 0.25, 0), 1.1),
             cyl((0, 0, 1.0), (0, 0, 1.45), 0.72))
    s = cut(s, cyl((0, 0, 1.38), (0, 0, 2), 0.5), *[cyl((x, y, 1.02), (x, y, 2), 0.36) for x in (-1.2, 1.2) for y in (-0.6, 0.6)])
    return Part("Limelight 4", "Limelight 4 AprilTag camera", s, "electronics", source="WCP", mass=0.3)


@lru_cache(None)
def ranger():
    s = fuse(box(-0.6, 0.6, -0.5, 0.5, 0, 0.45), cyl((0, 0, 0.44), (0, 0, 0.5), 0.3))
    return Part("CANrange", "CTR CANrange distance sensor", s, "electronics", source="CTR Electronics", mass=0.04)


@lru_cache(None)
def cancoder():
    return _pack("CANcoder", "CTR CANcoder", (1.6, 1.0, 0.45), mass=0.05, source="CTR Electronics")
