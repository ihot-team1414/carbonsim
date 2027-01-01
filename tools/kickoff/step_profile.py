"""Collision prisms for constant-section STEP solids. Open Cascade works in mm."""

import math
from itertools import pairwise

from OCP.BRep import BRep_Tool
from OCP.BRepAdaptor import BRepAdaptor_Curve
from OCP.BRepCheck import BRepCheck_Analyzer
from OCP.BRepGProp import BRepGProp
from OCP.BRepTools import BRepTools, BRepTools_WireExplorer
from OCP.GeomAbs import (
    GeomAbs_Circle,
    GeomAbs_Cone,
    GeomAbs_Cylinder,
    GeomAbs_Line,
    GeomAbs_Plane,
)
from OCP.GProp import GProp_GProps
from OCP.gp import gp_Ax3, gp_Pnt, gp_Trsf, gp_Vec
from OCP.TopAbs import TopAbs_EDGE, TopAbs_REVERSED, TopAbs_SHELL, TopAbs_WIRE
from OCP.TopExp import TopExp_Explorer
from OCP.TopoDS import TopoDS

ERROR_MM = 0.2
LIMIT = 512


def children(shape, kind):
    exp = TopExp_Explorer(shape, kind)
    while exp.More():
        yield exp.Current()
        exp.Next()


def normal(face):
    axis = face.Plane().Axis().Direction()
    return axis.Reversed() if face.Face().Orientation() == TopAbs_REVERSED else axis


def caps(solid):
    """All walls must run parallel to the extrusion, except checked countersinks."""
    planes, axes, cones = [], [], []
    for f in solid.surfaces():
        if f.GetType() == GeomAbs_Plane:
            planes.append(f)
        elif f.GetType() == GeomAbs_Cylinder:
            axes.append(f.Cylinder().Axis().Direction())
        elif f.GetType() == GeomAbs_Cone:
            axes.append(f.Cone().Axis().Direction())
            cones.append(f)
        else:
            raise ValueError("profile needs planar or cylindrical walls")
        if len(planes) + len(axes) > LIMIT:
            raise ValueError(f"profile exceeds {LIMIT} faces")
    # Circular edges fix the direction. For polygonal stock try each face
    # normal. Reject any extra cap, including a blind pocket or shoulder.
    candidates = axes[:1] if axes else map(normal, planes)
    for axis in candidates:
        if not all(axis.IsParallel(n, 1e-8) for n in axes):
            break
        ends = [f for f in planes if axis.IsParallel(normal(f), 1e-8)]
        if len(ends) == 2 and all(
            f in ends or axis.IsNormal(normal(f), 1e-8) for f in planes
        ):
            if normal(ends[0]).Dot(normal(ends[1])) < 0:
                return ends[0], ends[1], cones
    raise ValueError("profile needs opposite flat ends and straight parallel walls")


def curves(wire, face):
    walk = BRepTools_WireExplorer(TopoDS.Wire_s(wire), face)
    edges = []
    while walk.More():
        edge = walk.Current()
        c = BRepAdaptor_Curve(edge)
        a, b = c.FirstParameter(), c.LastParameter()
        if edge.Orientation() == TopAbs_REVERSED:
            a, b = b, a
        edges.append((c, a, b))
        walk.Next()
    if not edges or len(edges) != sum(1 for _ in children(wire, TopAbs_EDGE)):
        raise ValueError("incomplete profile loop")
    for (c, _, b), (other, a, _) in zip(edges, edges[1:] + edges[:1]):
        if c.Value(b).Distance(other.Value(a)) > 1e-4:
            raise ValueError("profile edges do not meet")
    return edges


def trace(edges, outward, xy):
    """Traverse with material on the left. Never chord across an opening."""
    points = []
    for c, a, b in edges:
        points.append(xy(c.Value(a)))
        if c.GetType() == GeomAbs_Line:
            continue
        if c.GetType() != GeomAbs_Circle:
            raise ValueError("profile edges must be lines or circular arcs")
        circle = c.Circle()
        r = circle.Radius()
        # With half-angle h, the tangent error r*(sec(h)-1) also bounds
        # the inscribed chord's error r*(1-cos(h)). Keep at least six sides.
        step = min(math.pi / 3, 2 * math.acos(r / (r + ERROR_MM)))
        n = math.ceil(abs(b - a) / step) if step else 0
        if not 0 < n <= LIMIT:
            raise ValueError("profile arc exceeds subdivision limit")
        angle = (b - a) / n
        if angle * circle.Axis().Direction().Dot(outward) > 0:
            points.extend(xy(c.Value(a + i * angle)) for i in range(1, n))
        else:
            # Adjacent tangents meet on the bisector, outside the hole.
            centre = circle.Location()
            for i in range(n):
                p = c.Value(a + (i + 0.5) * angle)
                points.append(xy(p.Scaled(centre, 1 / math.cos(angle / 2))))
    return points


def round_hole(edges, diameter):
    """Many STEP writers split a complete circle into two semicircles."""
    if not all(c.GetType() == GeomAbs_Circle for c, _, _ in edges):
        return
    circle = edges[0][0].Circle()
    r, centre = circle.Radius(), circle.Location()
    if (
        2 * r <= diameter + 1e-6
        and all(
            c.Circle().Location().Distance(centre) < 1e-5
            and abs(c.Circle().Radius() - r) < 1e-5
            for c, _, _ in edges
        )
        and math.isclose(sum(abs(b - a) for _, a, b in edges), math.tau)
    ):
        return circle


def outline(cap, xy, drill):
    face = cap.Face()
    outer = BRepTools.OuterWire_s(face)
    props = GProp_GProps()
    BRepGProp.SurfaceProperties_s(face, props)
    area, loops, holes = props.Mass(), [], {}
    for wire in children(face, TopAbs_WIRE):
        edges = curves(wire, face)
        if drill and not wire.IsSame(outer):
            hole = round_hole(edges, drill)
            if hole:
                holes[xy(hole.Location())] = hole.Radius()
                area += math.pi * hole.Radius() ** 2
                continue
        loops.append(trace(edges, normal(cap), xy))
        if sum(map(len, loops)) > LIMIT:
            raise ValueError(f"profile exceeds {LIMIT} boundary points")
    return loops, holes, area


def segments(loops):
    # The two caps can have different start vertices and opposite traversal.
    return sorted(
        (min(a, b), max(a, b)) for loop in loops for a, b in zip(loop, loop[1:] + loop[:1])
    )


def turn(a, b, c):
    return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])


def simple(edges):
    # Tangents at two close holes may intersect, eliminating a thin web.
    if len({p for edge in edges for p in edge}) != len(edges):
        return False
    for i, (a, b) in enumerate(edges):
        for c, d in edges[i + 1 :]:
            if c[0] > b[0]:
                break
            if a in (c, d) or b in (c, d):
                continue
            if min(a[1], b[1]) > max(c[1], d[1]) or max(a[1], b[1]) < min(c[1], d[1]):
                continue
            if turn(a, b, c) * turn(a, b, d) <= 0 and turn(c, d, a) * turn(c, d, b) <= 0:
                return False
    return True


def strips(edges):
    """Within a vertical slab every boundary is linear. Pair crossings by parity."""
    xs = sorted({p[0] for edge in edges for p in edge})
    for a, b in pairwise(xs):
        hits = []
        for (x, y), (u, v) in edges:
            if x <= a and b <= u:
                slope = (v - y) / (u - x)
                hits.append(
                    (
                        y if a == x else y + (a - x) * slope,
                        v if b == u else y + (b - x) * slope,
                    )
                )
        hits.sort()
        if len(hits) % 2 or any(p[1] > q[1] for p, q in pairwise(hits)):
            raise ValueError("crossing or incomplete profile boundary")
        for (y0, y1), (z0, z1) in zip(hits[::2], hits[1::2]):
            yield list(dict.fromkeys(((a, y0), (b, y1), (b, z1), (a, z0))))


def sections(loops, edges, depth):
    if not simple(edges):
        raise ValueError("profile curves too close to preserve separate boundaries")
    # Keep a convex deck seamless. The field reader permits 64 hull vertices.
    if len(loops) == 1 and len(edges) <= 32:
        ring = loops[0]
        triples = zip(ring[-1:] + ring, ring, ring[1:] + ring[:1])
        if all(turn(a, b, c) > 0 for a, b, c in triples):
            return [ring]

    # Different cut directions can avoid thin slivers and reduce part count.
    best = None
    for swap in (False, True):
        lines = edges
        if swap:
            lines = segments([[(y, x) for x, y in loop] for loop in loops])
        cells = []
        for polygon in strips(lines):
            xs, ys = zip(*polygon)
            width, height = max(xs) - min(xs), max(ys) - min(ys)
            if min(width, height) < max(0.01, depth * 0.001) or len(cells) >= LIMIT:
                break
            cells.append([(y, x) for x, y in polygon] if swap else polygon)
        else:
            if best is None or len(cells) < len(best):
                best = cells
    if not best:
        raise ValueError("profile too fine for stable collision prisms")
    return best


def profile_parts(solid, at, drill):
    """Verify the whole extrusion before returning any collision stock."""
    first, last, cones = caps(solid)
    shells = list(children(solid.shape, TopAbs_SHELL))
    if (
        len(shells) != 1
        or not BRep_Tool.IsClosed_s(shells[0])
        or not BRepCheck_Analyzer(solid.shape).IsValid()
    ):
        raise ValueError("profile needs one valid closed shell")
    # Use the CAD plane origin, independent of the world-axis bounding box.
    plane = first.Plane()
    frame = gp_Ax3(plane.Location(), normal(first), plane.Position().XDirection())
    local = gp_Trsf()
    local.SetTransformation(frame)

    def xy(p):
        t = p.Transformed(local)
        return round(t.X(), 5), round(t.Y(), 5)

    high, low = (f.Plane().Location().Transformed(local).Z() for f in (first, last))
    loops, holes, area = outline(first, xy, drill)
    other, back, second_area = outline(last, xy, drill)
    edges = segments(loops)
    # A conical wall may only join two verified, omitted circular openings
    # on one axis. Check the largest cut, not just the narrower bore.
    for f in cones:
        cone = f.Cone()
        key = xy(cone.Location())
        radii = sorted(
            cone.RefRadius() + v * math.sin(cone.SemiAngle())
            for v in (f.FirstVParameter(), f.LastVParameter())
        )
        if (
            key not in holes
            or key not in back
            or f.Face().Orientation() != TopAbs_REVERSED
            or any(
                abs(a - b) > 1e-5
                for a, b in zip(radii, sorted((holes[key], back[key])))
            )
        ):
            raise ValueError("profile countersink is not a permitted through drill")

    depth = high - low
    if (
        depth < 0.01
        or holes.keys() != back.keys()
        or segments(other) != edges
        or not math.isclose(area, second_area, rel_tol=1e-7)
        or not solid.verified_volume(area * depth, drilled=bool(holes))
    ):
        raise ValueError("profile end loops or closed volume disagree")

    world = local.Inverted()
    origin = gp_Pnt(*(v * 1000 for v in at))
    q = world.GetRotation()
    rotation = tuple(round(v, 12) for v in (q.X(), q.Y(), q.Z(), q.W()))
    half = depth / 2

    def metres(values):
        if not all(math.isfinite(v) and abs(v) <= 100_000 for v in values):
            raise ValueError("profile part outside ±100 m")
        return tuple(round(v / 1000, 9) for v in values)

    parts = []
    covered = 0
    for polygon in sections(loops, edges, depth):
        xs, ys = zip(*polygon)
        a, b, c, d = min(xs), max(xs), min(ys), max(ys)
        x, y = (a + b) / 2, (c + d) / 2
        offset = gp_Vec(origin, gp_Pnt(x, y, (low + high) / 2).Transformed(world))
        area2 = abs(sum(turn(polygon[0], u, v) for u, v in pairwise(polygon[1:])))
        covered += area2 / 2
        if area2 < 0.01 * max(b - a, d - c):
            raise ValueError("profile cell too thin")
        if set(polygon) == {(a, c), (a, d), (b, c), (b, d)}:
            shape = {"type": "box", "half": metres(((b - a) / 2, (d - c) / 2, half))}
        else:
            points = [
                metres((u - x, v - y, w))
                for w in (-half, half)
                for u, v in polygon
            ]
            shape = {"type": "hull", "points": points}
        parts.append({"at": metres(offset.Coord()), "rotation": rotation, "shape": shape})
    if not 0.99 * area <= covered <= 1.000001 * area:
        raise ValueError("profile approximation exceeds 1% of the section")
    return parts, len(holes)
