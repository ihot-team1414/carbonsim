"""CAD kit for Atoll: exact line/arc plates, tubes, instanced parts, STEP assemblies.

Authoring units are inches in the robot frame (x forward, y left, z up).
Solids are stored in millimetres because that is what STEP consumers expect.
"""

from __future__ import annotations

import math
from dataclasses import dataclass, field

import numpy as np
from OCP.BRep import BRep_Builder
from OCP.BRepAlgoAPI import BRepAlgoAPI_Common, BRepAlgoAPI_Cut, BRepAlgoAPI_Fuse
from OCP.BRepBuilderAPI import (
    BRepBuilderAPI_MakeEdge,
    BRepBuilderAPI_MakeFace,
    BRepBuilderAPI_MakeWire,
    BRepBuilderAPI_Transform,
)
from OCP.BRepGProp import BRepGProp
from OCP.BRepPrimAPI import (
    BRepPrimAPI_MakeBox,
    BRepPrimAPI_MakeCylinder,
    BRepPrimAPI_MakePrism,
    BRepPrimAPI_MakeRevol,
    BRepPrimAPI_MakeTorus,
)
from OCP.GC import GC_MakeArcOfCircle
from OCP.gp import gp_Ax1, gp_Ax2, gp_Ax3, gp_Circ, gp_Dir, gp_Pnt, gp_Trsf, gp_Vec
from OCP.GProp import GProp_GProps
from OCP.ShapeUpgrade import ShapeUpgrade_UnifySameDomain
from OCP.TopoDS import TopoDS_Compound
from OCP.TopTools import TopTools_ListOfShape
from scipy.spatial import Delaunay
from shapely.geometry import LineString, MultiPolygon, Point, Polygon
from shapely.ops import unary_union

IN = 25.4
QUAD = 24  # circle segments per quadrant used while a profile is still 2D

# name: (density lb/in^3, RGBA)
MATERIALS = {
    "aluminium": (0.0975, (0.74, 0.76, 0.78, 1)),
    "black aluminium": (0.0975, (0.045, 0.048, 0.055, 1)),
    "steel": (0.284, (0.42, 0.44, 0.47, 1)),
    "6061 tube": (0.0975, (0.62, 0.64, 0.67, 1)),
    "black steel": (0.284, (0.05, 0.05, 0.055, 1)),
    "smoked polycarbonate": (0.0434, (0.09, 0.10, 0.115, 0.55)),
    "delrin": (0.051, (0.92, 0.92, 0.90, 1)),
    "black plastic": (0.045, (0.03, 0.03, 0.034, 1)),
    "carbon fibre": (0.058, (0.022, 0.024, 0.028, 1)),
    "silicone": (0.042, (0.06, 0.06, 0.065, 1)),
    "flex": (0.041, (0.93, 0.36, 0.08, 1)),
    "belt": (0.045, (0.02, 0.02, 0.022, 1)),
    "bumper": (0.003, (0.02, 0.10, 0.42, 1)),
    "bumper mark": (0.003, (0.96, 0.96, 0.96, 1)),
    "plywood": (0.022, (0.72, 0.56, 0.36, 1)),
    "dyneema": (0.035, (0.85, 0.87, 0.90, 1)),
    "tread": (0.042, (0.05, 0.05, 0.055, 1)),
    "brass": (0.307, (0.78, 0.63, 0.30, 1)),
    "battery": (0.08, (0.07, 0.07, 0.075, 1)),
    "electronics": (0.05, (0.10, 0.11, 0.12, 1)),
    "red": (0.05, (0.70, 0.05, 0.05, 1)),
    "amber": (0.05, (0.95, 0.52, 0.05, 1)),
}

V = lambda p: np.asarray(p, float)


def mm(p):
    return gp_Pnt(*(float(c) * IN for c in p))


def unit(v):
    v = V(v)
    return v / np.linalg.norm(v)


def anyperp(d):
    d = unit(d)
    a = V((0, 0, 1)) if abs(d[2]) < 0.9 else V((1, 0, 0))
    return unit(np.cross(a, d))


# ---------------------------------------------------------------- locations
def frame(origin=(0, 0, 0), z=(0, 0, 1), x=None):
    """Transform taking local axes to a frame at origin with the given z and x."""
    z = unit(z)
    x = anyperp(z) if x is None else unit(V(x) - np.dot(V(x), z) * z)
    t = gp_Trsf()
    t.SetTransformation(gp_Ax3(mm(origin), gp_Dir(*z), gp_Dir(*x)), gp_Ax3())
    return t


def shift(x=0, y=0, z=0):
    t = gp_Trsf()
    t.SetTranslation(gp_Vec(x * IN, y * IN, z * IN))
    return t


def turn(point, axis, degrees):
    t = gp_Trsf()
    t.SetRotation(gp_Ax1(mm(point), gp_Dir(*unit(axis))), math.radians(degrees))
    return t


def moved(shape, trsf):
    return BRepBuilderAPI_Transform(shape, trsf, True).Shape()


def mirrored(shape, point, normal):
    t = gp_Trsf()
    t.SetMirror(gp_Ax2(mm(point), gp_Dir(*unit(normal))))
    return BRepBuilderAPI_Transform(shape, t, True).Shape()


# ---------------------------------------------------------------- booleans
def _list(shapes):
    out = TopTools_ListOfShape()
    for s in shapes:
        out.Append(s)
    return out


def _bool(op, a, b):
    op.SetArguments(_list([a]))
    op.SetTools(_list(b))
    op.SetRunParallel(True)
    op.Build()
    if not op.IsDone():
        raise RuntimeError("boolean failed")
    return op.Shape()


def cut(a, *b):
    b = [s for s in b if s is not None]
    return _bool(BRepAlgoAPI_Cut(), a, b) if b else a


def fuse(a, *b):
    s = _bool(BRepAlgoAPI_Fuse(), a, list(b))
    u = ShapeUpgrade_UnifySameDomain(s, True, True, True)
    u.Build()
    return u.Shape()


def common(a, *b):
    return _bool(BRepAlgoAPI_Common(), a, list(b))


def compound(shapes):
    c = TopoDS_Compound()
    b = BRep_Builder()
    b.MakeCompound(c)
    for s in shapes:
        b.Add(c, s)
    return c


# ---------------------------------------------------------------- solids
def box(x0, x1, y0, y1, z0, z1):
    return BRepPrimAPI_MakeBox(mm((x0, y0, z0)), mm((x1, y1, z1))).Shape()


def cyl(a, b, d):
    a, b = V(a), V(b)
    ax = gp_Ax2(mm(a), gp_Dir(*unit(b - a)))
    return BRepPrimAPI_MakeCylinder(ax, d / 2 * IN, np.linalg.norm(b - a) * IN).Shape()


def pipe(a, b, od, id_):
    u = unit(V(b) - V(a)) * 0.01
    return cut(cyl(a, b, od), cyl(V(a) - u, V(b) + u, id_))


def revolve(profile, origin=(0, 0, 0), axis=(0, 0, 1)):
    """Revolve (radius, height) points around an axis."""
    pts = [(r, 0, h) for r, h in profile]
    face = BRepBuilderAPI_MakeFace(_polywire(pts)).Face()
    s = BRepPrimAPI_MakeRevol(face, gp_Ax1(gp_Pnt(0, 0, 0), gp_Dir(0, 0, 1))).Shape()
    return moved(s, frame(origin, axis))


def torus(origin, axis, major, minor):
    return BRepPrimAPI_MakeTorus(
        gp_Ax2(mm(origin), gp_Dir(*unit(axis))), major * IN, minor * IN
    ).Shape()


def _polywire(pts):
    w = BRepBuilderAPI_MakeWire()
    for a, b in zip(pts, pts[1:] + pts[:1]):
        w.Add(BRepBuilderAPI_MakeEdge(mm(a), mm(b)).Edge())
    return w.Wire()


# ---------------------------------------------------------------- 2D profiles
def disc(p, d):
    return Point(*p[:2]).buffer(d / 2, quad_segs=QUAD)


def hull(*discs):
    return unary_union(discs).convex_hull


def poly(pts, r=0.0):
    """Polygon with every corner rounded to r where it fits."""
    p = Polygon(pts)
    return soften(p, r) if r else p


def soften(p, r, inner=None):
    inner = r if inner is None else inner
    p = p.buffer(-r, quad_segs=QUAD).buffer(r, quad_segs=QUAD)
    if inner:
        p = p.buffer(inner, quad_segs=QUAD).buffer(-inner, quad_segs=QUAD)
    return p


def strip(pts, w):
    """Constant-width round-ended bar through points."""
    return LineString([p[:2] for p in pts]).buffer(w / 2, quad_segs=QUAD)


def _cross(u, v):
    return float(u[0] * v[1] - u[1] * v[0])


def _circle(a, b, c):
    """Centre and radius through three 2D points, or None when collinear."""
    u, v = b - a, c - a
    d = 2 * _cross(u, v)
    if abs(d) < 1e-9:
        return None
    uu, vv = u @ u, v @ v
    o = a + np.array([v[1] * uu - u[1] * vv, u[0] * vv - v[0] * uu]) / d
    return o, float(np.linalg.norm(a - o))


def _segments(ring, tol=3e-4):
    """Recover lines and arcs from a polyline made of buffered geometry.

    Greedy: from each vertex take the longest run of short chords that stays
    within tol of one circle. Anything else is a line.
    """
    p = np.asarray(ring.coords)[:-1]
    p = p[np.linalg.norm(p - np.roll(p, 1, 0), axis=1) > 1e-5]
    n = len(p)
    if n > 12:
        c = _circle(p[0], p[n // 3], p[2 * n // 3])
        if c and np.abs(np.linalg.norm(p - c[0], axis=1) - c[1]).max() < tol:
            return [("circle", c[0], c[1])]
    chord = np.linalg.norm(np.roll(p, -1, 0) - p, axis=1)
    p = np.roll(p, -(int(chord.argmax()) + 1), 0)  # begin after the longest line
    p = np.vstack([p, p[:1]])
    chord = np.linalg.norm(np.diff(p, axis=0), axis=1)

    def fits(i, j):
        c = _circle(p[i], p[(i + j) // 2], p[j])
        if c is None or c[1] > 80:
            return None
        run = p[i : j + 1]
        step = chord[i:j]
        if step.max() > 0.1 * c[1] or step.max() > 2.5 * np.median(step):
            return None
        return c if np.abs(np.linalg.norm(run - c[0], axis=1) - c[1]).max() < tol else None

    segs, i = [], 0
    while i < n:
        j, best = i + 3, None
        while j <= n and (c := fits(i, j)):
            best, j = (j, c), j + 1
        if best is None:
            segs.append(("line", p[i], p[i + 1]))
            i += 1
        else:
            k, c = best
            segs.append(("arc", p[i], p[(i + k) // 2], p[k], c[1]))
            i = k
    return _merge(segs)


def _merge(segs):
    """Join collinear lines left over from buffering."""
    out = []
    for s in segs:
        if out and s[0] == "line" and out[-1][0] == "line":
            u, v = out[-1][2] - out[-1][1], s[2] - s[1]
            if abs(_cross(u, v)) < 1e-6 * np.linalg.norm(u) * np.linalg.norm(v) + 1e-10:
                out[-1] = ("line", out[-1][1], s[2])
                continue
        out.append(s)
    return out


def polygons(shape):
    if shape.is_empty:
        return []
    return [g for g in getattr(shape, "geoms", [shape]) if g.geom_type == "Polygon"]


def _wire(ring):
    w = BRepBuilderAPI_MakeWire()
    q = lambda p: gp_Pnt(p[0] * IN, p[1] * IN, 0)
    for s in _segments(ring):
        if s[0] == "circle":
            up = 1 if ring.is_ccw else -1
            c = gp_Circ(gp_Ax2(q(s[1]), gp_Dir(0, 0, up)), s[2] * IN)
            w.Add(BRepBuilderAPI_MakeEdge(c).Edge())
        elif s[0] == "line":
            w.Add(BRepBuilderAPI_MakeEdge(q(s[1]), q(s[2])).Edge())
        else:
            arc = GC_MakeArcOfCircle(q(s[1]), q(s[2]), q(s[3])).Value()
            w.Add(BRepBuilderAPI_MakeEdge(arc).Edge())
    if not w.IsDone():
        raise RuntimeError("open profile")
    return w.Wire()


def extrude(profile, t):
    """Extrude a 2D profile (local XY) by t along +Z. Returns a solid or compound."""
    solids = []
    for g in polygons(profile):
        g = Polygon(g.exterior, [h for h in g.interiors if Polygon(h).area > 1e-4])
        from shapely.geometry.polygon import orient

        g = orient(g)
        f = BRepBuilderAPI_MakeFace(_wire(g.exterior), True)
        for h in g.interiors:
            f.Add(_wire(h))
        solids.append(BRepPrimAPI_MakePrism(f.Face(), gp_Vec(0, 0, t * IN)).Shape())
    return solids[0] if len(solids) == 1 else compound(solids)


def truss(outline, holes, rib=0.17, rim=0.2, wall=0.13, r=0.1, extra=(), keep=None, least=0.14, span=3.4):
    """Triangular lightening pockets between bosses, in 1414's 2023/2024 plate style.

    holes: (x, y, d[, wall]). extra: truss nodes without a hole. keep: solid region.
    """
    inner = outline.buffer(-rim - r, quad_segs=QUAD)
    if inner.is_empty:
        return []
    nodes = [V(h[:2]) for h in holes if h[2] >= 0.15] + [V(e) for e in extra]
    ring = outline.buffer(-rim / 2).exterior if outline.buffer(-rim / 2).geom_type == "Polygon" else None
    if ring is not None:
        n = max(6, int(ring.length / span))
        simple = ring.simplify(0.12)
        for q in list(simple.coords)[:-1]:
            nodes.append(V(q))
        for i in range(n):
            q = ring.interpolate(i / n, normalized=True)
            nodes.append(V((q.x, q.y)))
    pts = []
    for q in nodes:
        if all(np.linalg.norm(q - o) > 0.8 for o in pts):
            pts.append(q)
    if len(pts) < 3:
        return []
    solid = [disc(h, h[2] + 2 * (h[3] if len(h) > 3 else wall) + 2 * r) for h in holes]
    if keep is not None:
        solid.append(keep.buffer(r, quad_segs=QUAD))
    solid = unary_union(solid)
    out = []
    for tri in Delaunay(np.array(pts)).simplices:
        t = Polygon([pts[i] for i in tri]).buffer(-rib / 2 - r, join_style=2)
        t = t.intersection(inner).difference(solid).buffer(r, quad_segs=QUAD)
        out += [g for g in polygons(t) if g.area > least]
    return out


def plate(outline, t, holes=(), pocket=True, slots=(), **kw):
    """Laser-cut plate in local XY. Returns (solid, 2D profile)."""
    p = outline
    if pocket:
        for g in truss(outline, list(holes), **kw):
            p = p.difference(g)
    for h in holes:
        if h[2] > 0:
            p = p.difference(disc(h, h[2]))
    for s in slots:
        p = p.difference(s)
    if isinstance(p, MultiPolygon):
        p = max(p.geoms, key=lambda g: g.area)
    return extrude(p, t), p


# ---------------------------------------------------------------- tubes
def boxtube(length, a, b, wall, holes=(), pitch=0.5, edge=0.5, faces="ab", lighten=None):
    """Tube along +Z, a along X, b along Y, centred. holes: extra (face, z, offset, d)."""
    from shapely.geometry import box as sbox

    outer = sbox(-a / 2, -b / 2, a / 2, b / 2)
    outer = soften(outer, 0.03, 0)
    inner = soften(sbox(-a / 2 + wall, -b / 2 + wall, a / 2 - wall, b / 2 - wall), 0.02, 0)
    s = extrude(outer.difference(inner), length)
    tools = []
    if pitch:
        n = int(round((length - 2 * edge) / pitch))
        zs = [length / 2 + (i - n / 2) * pitch for i in range(n + 1)]
        for z in zs:
            if "a" in faces:  # through the faces normal to Y, rows across a
                rows = (-a / 2 + 0.5, a / 2 - 0.5) if a >= 2 else (0,)
                tools += [cyl((o, -b, z), (o, b, z), 0.196) for o in rows]
            if "b" in faces:
                rows = (-b / 2 + 0.5, b / 2 - 0.5) if b >= 2 else (0,)
                tools += [cyl((-a, o, z), (a, o, z), 0.196) for o in rows]
    for f, z, o, d in holes:
        tools.append(cyl((o, -b, z), (o, b, z), d) if f == "a" else cyl((-a, o, z), (a, o, z), d))
    return cut(s, *tools) if tools else s


# ---------------------------------------------------------------- parts and assemblies
@dataclass
class Part:
    pn: str
    name: str
    shape: object
    material: str
    process: str = "COTS"  # laser, mill, tube, lathe, print, COTS, fab
    mass: float | None = None  # lb, overrides density for bought parts
    profile: object = None  # 2D shapely profile for DXF
    thickness: float | None = None
    source: str = ""
    detail: str = "full"  # "fastener" parts are dropped from the web mesh
    colour: tuple | None = None
    _mp: tuple | None = None

    def massprops(self):
        """(lb, cg inches local)"""
        if self._mp is None:
            g = GProp_GProps()
            BRepGProp.VolumeProperties_s(self.shape, g)
            c = g.CentreOfMass()
            v = abs(g.Mass()) / IN**3
            m = self.mass if self.mass is not None else v * MATERIALS[self.material][0]
            self._mp = (m, np.array([c.X(), c.Y(), c.Z()]) / IN)
        return self._mp


@dataclass
class Asm:
    name: str
    body: str | None = None
    items: list = field(default_factory=list)

    def add(self, item, trsf=None):
        self.items.append((item, trsf or gp_Trsf()))
        return item

    def sub(self, name, body=None):
        return self.add(Asm(name, body or self.body))

    def walk(self, trsf=None, body=None, path=()):
        t = trsf or gp_Trsf()
        body = self.body or body
        for item, loc in self.items:
            u = t.Multiplied(loc)
            if isinstance(item, Asm):
                yield from item.walk(u, body, path + (self.name,))
            else:
                yield item, u, body, path + (self.name,)


def apply(trsf, p):
    q = mm(p).Transformed(trsf)
    return np.array([q.X(), q.Y(), q.Z()]) / IN
