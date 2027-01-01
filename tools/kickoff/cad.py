"""Convert a local STEP assembly or STL into a version 1 bench field."""

import argparse
import json
import math
import re
import struct
import subprocess
import sys
from collections import Counter, defaultdict
from dataclasses import dataclass
from fnmatch import fnmatchcase
from itertools import product
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
UNITS = {"m": 1, "cm": 0.01, "mm": 0.001, "in": 0.0254, "ft": 0.3048}
SHAPES = ("auto", "box", "hull", "profile")
STEP_RUN = "uv run --no-project --python 3.12 --with cadquery-ocp==7.9.3.1.1 python"


def materials():
    """Use the simulator's own registry. No filenames or CAD data go to Bun."""
    code = 'import {materialIds} from "./shared/materials"; console.log(JSON.stringify(materialIds))'
    return json.loads(subprocess.check_output(["bun", "-e", code], cwd=ROOT))


def clean_name(label):
    # Some exporters write the author's full part filename as the product name.
    return " ".join(label.replace("\\", "/").split("/")[-1].split())


def coordinates(point):
    point = tuple(point)
    if not all(map(math.isfinite, point)):
        raise ValueError("Non-finite vertex or transform")
    return tuple(round(value, 9) for value in point)


def subtract(a, b):
    return tuple(x - y for x, y in zip(a, b))


def cross(u, v):
    x, y, z = u
    a, b, c = v
    return y * c - z * b, z * a - x * c, x * b - y * a


def rotation(up, yaw):
    """Right-handed CAD -> Y-up, then turn +X toward +Z on the carpet."""
    c, s = math.cos(math.radians(yaw)), math.sin(math.radians(yaw))
    return {
        "x": ((0, -c, -s), (1, 0, 0), (0, -s, c)),
        "y": ((c, 0, -s), (0, 1, 0), (s, 0, c)),
        "z": ((c, s, 0), (0, 0, 1), (s, -c, 0)),
    }[up]


@dataclass
class Mesh:
    points: list
    triangles: list

    def bounds(self):
        low = tuple(min(p[i] for p in self.points) for i in range(3))
        high = tuple(max(p[i] for p in self.points) for i in range(3))
        return low, high

    def corners(self):
        return self.points if len(self.points) <= 64 else ()

    def face_count(self):
        return len(self.triangles)

    def mesh(self, deflection):
        return self


def ascii_stl(stream):
    """Read named solids, rejecting incomplete facets and truncated exports."""
    name, triangles, facet = None, [], None
    for line, raw in enumerate(stream, 1):
        text = raw.decode("utf-8-sig").strip()
        if not text:
            continue
        word, *args = text.split()
        word = word.lower()
        if word == "solid" and name is None:
            name = clean_name(" ".join(args)) or "STL"
        elif word == "facet" and name is not None and facet is None:
            facet = []
        elif word == "vertex" and facet is not None and len(args) == 3:
            facet.append(tuple(map(float, args)))
        elif word in ("outer", "endloop") and facet is not None:
            continue
        elif word == "endfacet" and facet is not None and len(facet) == 3:
            triangles.append(facet)
            facet = None
        elif word == "endsolid" and name is not None and facet is None:
            if triangles:
                yield name, triangles
            name, triangles = None, []
        else:
            raise ValueError(f"Malformed ASCII STL on line {line}")
    if name is not None:
        raise ValueError("Truncated ASCII STL (missing endsolid)")


def binary_stl(stream, count):
    record = struct.Struct("<12x9f2x")  # normal, vertices, attribute bytes
    for _ in range(count):
        values = record.unpack(stream.read(record.size))
        yield values[:3], values[3:6], values[6:]


def stl_groups(path):
    with path.open("rb") as stream:
        header = stream.read(84)
        count = int.from_bytes(header[80:84], "little")
        # A binary STL is allowed to start with "solid".
        if path.stat().st_size == 84 + 50 * count:
            yield "STL", binary_stl(stream, count)
        elif b"\0" in header:
            raise ValueError("Binary STL length disagrees with its triangle count")
        else:
            stream.seek(0)
            yield from ascii_stl(stream)


def components(triangles, transform):
    """STL has no assembly tree. Separate shells sharing no complete edge."""
    vertices, edges, parents, faces = {}, {}, [], []

    def root(i):
        while i != parents[i]:
            parents[i] = parents[parents[i]]
            i = parents[i]
        return i

    for tri in triangles:
        # A degenerate facet can otherwise bridge two shells or become a
        # diagonal zero-area "solid" with a substantial collision box.
        a, b, c = tri
        if cross(subtract(b, a), subtract(c, a)) == (0, 0, 0):
            continue
        indices = tuple(vertices.setdefault(p, len(vertices)) for p in tri)
        index = len(faces)
        faces.append(indices)
        parents.append(index)
        for a, b in zip(indices, indices[1:] + indices[:1]):
            neighbor = edges.setdefault((min(a, b), max(a, b)), index)
            parents[root(index)] = root(neighbor)

    del edges
    shells = defaultdict(list)
    for i, face in enumerate(faces):
        shells[root(i)].append(face)
    points = list(vertices)
    parents.clear()
    del vertices, faces
    for shell in shells.values():
        local = {}
        triangles = [
            tuple(local.setdefault(i, len(local)) for i in face) for face in shell
        ]
        yield Mesh([transform(points[i]) for i in local], triangles)


def stl_solids(args, matrix):
    scale = UNITS[args.units]

    def transform(p):
        return coordinates(
            offset + scale * sum(a * b for a, b in zip(row, p))
            for row, offset in zip(matrix, args.offset)
        )

    for name, triangles in stl_groups(args.input):
        for mesh in components(triangles, transform):
            yield [name], mesh


def step_solids(args, matrix):
    """Traverse XCAF occurrences. Keep the B-rep until selection is complete."""
    try:
        from OCP.Bnd import Bnd_Box
        from OCP.BRep import BRep_Tool
        from OCP.BRepAdaptor import BRepAdaptor_Surface
        from OCP.BRepBndLib import BRepBndLib
        from OCP.BRepGProp import BRepGProp
        from OCP.BRepMesh import BRepMesh_IncrementalMesh
        from OCP.GeomAbs import GeomAbs_Cylinder, GeomAbs_Plane, GeomAbs_Sphere
        from OCP.gp import gp_Lin, gp_Pnt, gp_Quaternion, gp_Trsf, gp_Vec
        from OCP.GProp import GProp_GProps
        from OCP.IFSelect import IFSelect_RetDone
        from OCP.STEPCAFControl import STEPCAFControl_Reader
        from OCP.TCollection import TCollection_ExtendedString
        from OCP.TDataStd import TDataStd_Name
        from OCP.TDF import TDF_Label, TDF_LabelSequence
        from OCP.TDocStd import TDocStd_Document
        from OCP.TopAbs import TopAbs_FACE, TopAbs_REVERSED, TopAbs_SOLID, TopAbs_VERTEX
        from OCP.TopExp import TopExp_Explorer
        from OCP.TopLoc import TopLoc_Location
        from OCP.TopoDS import TopoDS
        from OCP.XCAFDoc import XCAFDoc_DocumentTool
        from OCP.XCAFDoc import XCAFDoc_ShapeTool as ST
    except ImportError as error:
        raise ValueError(
            f"STEP needs Open Cascade. Run {STEP_RUN} tools/kickoff/cad.py ..."
        ) from error

    def children(shape, kind):
        explorer = TopExp_Explorer(shape, kind)
        while explorer.More():
            yield explorer.Current()
            explorer.Next()

    def metres(point):
        return coordinates(value * 0.001 for value in point)

    def quaternion(q):
        return coordinates((q.X(), q.Y(), q.Z(), q.W()))

    def tube(outer, inner, half, turn):
        # Box panels stay valid even when a long thin wall defeats convex hull
        # construction. Meet at the outer corners and overlap inside the wall.
        sides = 24
        size = coordinates(
            ((outer - inner) / 2, half, outer * math.tan(math.pi / sides))
        )
        if min(size) < 1e-6:
            return []  # Below the field reader's minimum half extent.
        radial = gp_Vec((outer + inner) / 2, 0, 0)
        parts = []
        for i in range(sides):
            q = turn * gp_Quaternion(gp_Vec(0, 1, 0), math.tau * i / sides)
            parts.append(
                {
                    "shape": {"type": "box", "half": size},
                    "at": coordinates((q * radial).Coord()),
                    "rotation": quaternion(q),
                }
            )
        return parts

    # Repeated occurrences share the same underlying B-rep. Translation alone
    # cannot change the extrema relative to its origin. Use the full linear
    # transform as the key so an angled part still gets its own exact bounds.
    measured = {}

    class StepSolid:
        def __init__(self, shape):
            self.shape = shape

        def bounds(self):
            # Bounding just the tessellation would miss extrema on curved faces.
            transform = self.shape.Location().Transformation()
            linear = tuple(transform.Value(i, j) for i in (1, 2, 3) for j in (1, 2, 3))
            key = (self.shape.TShape(), linear)
            shift = transform.TranslationPart().Coord() * 2
            if key not in measured:
                box = Bnd_Box()
                BRepBndLib.AddOptimal_s(self.shape, box, False, False)
                measured[key] = subtract(box.Get(), shift)
            limits = tuple(x + dx for x, dx in zip(measured[key], shift))
            return metres(limits[:3]), metres(limits[3:])

        def face_count(self):
            return sum(1 for _ in children(self.shape, TopAbs_FACE))

        def surfaces(self):
            # The adaptor applies the complete occurrence and field transform.
            for face in children(self.shape, TopAbs_FACE):
                yield BRepAdaptor_Surface(TopoDS.Face_s(face))

        def corners(self):
            # None distinguishes a curved STEP face from a planar solid over
            # budget. Its topological vertices need not enclose the surface.
            if any(s.GetType() != GeomAbs_Plane for s in self.surfaces()):
                return None
            points = {}
            for vertex in children(self.shape, TopAbs_VERTEX):
                point = BRep_Tool.Pnt_s(TopoDS.Vertex_s(vertex))
                points[metres(point.Coord())] = None
                if len(points) > 64:
                    return ()
            return list(points)

        def verified_volume(self, expected, drilled=False):
            props = GProp_GProps()
            BRepGProp.VolumeProperties_s(self.shape, props, True)  # closed shells only
            actual = props.Mass()
            return math.isclose(actual, expected, rel_tol=1e-6) or (
                drilled and 0.99 * expected <= actual < expected
            )

        def overfills(self, shape, at):
            """A convex collider can close a real opening in flat-sided STEP stock."""
            if shape["type"] == "box":
                # All eight outside corners can exist even on a U-shaped frame.
                volume_mm3 = math.prod(2 * half * 1000 for half in shape["half"])
                return not self.verified_volume(volume_mm3)
            if shape["type"] != "hull":
                return False
            # Only planar STEP faces can reach the automatic hull path. Every
            # face of convex stock supports all its vertices on the same side.
            points = [
                tuple(1000 * (x + dx) for x, dx in zip(at, p)) for p in shape["points"]
            ]
            for face in self.surfaces():
                a, b, c, d = face.Plane().Coefficients()
                distances = [a * x + b * y + c * z + d for x, y, z in points]
                if min(distances) < -0.001 and max(distances) > 0.001:
                    return True
            return False

        def drilled_plate(self, planes, cylinders, centre, at):
            """Require three perpendicular pairs of faces around a rectangular blank."""
            pairs = []
            for plane in planes:
                axis = plane.Axis().Direction()
                for normal, ends in pairs:
                    if axis.IsParallel(normal, 1e-8):
                        break
                    if not axis.IsNormal(normal, 1e-8):
                        return []
                else:
                    normal, ends = axis, []
                    pairs.append((normal, ends))
                ends.append(gp_Vec(centre, plane.Location()).Dot(gp_Vec(normal)))
            if len(pairs) != 3 or any(
                len(ends) != 2 or abs(sum(ends)) > 1e-5 for _, ends in pairs
            ):
                return []
            if not all(
                any(c.Axis().Direction().IsParallel(n, 1e-8) for n, _ in pairs)
                for c in cylinders
            ):
                return []
            volume = math.prod(max(ends) - min(ends) for _, ends in pairs)
            if volume <= 0 or not self.verified_volume(volume, drilled=True):
                return []
            corners = []
            for ends in product(*(values for _, values in pairs)):
                point = gp_Pnt(*centre.Coord())
                for (normal, _), distance in zip(pairs, ends):
                    point.Translate(gp_Vec(normal) * distance)
                corners.append(metres(point.Coord()))
            blank = Mesh(corners, [])
            return collision_parts(blank, *blank.bounds(), at, "auto")

        def round_parts(self, at, drill_mm=0):
            """Require the closed solid to agree with the proposed stock."""
            spheres, cylinders, caps, drills = [], [], [], []
            for face in self.surfaces():
                if face.GetType() == GeomAbs_Sphere:
                    spheres.append(face.Sphere())
                elif face.GetType() == GeomAbs_Cylinder:
                    cylinder = face.Cylinder()
                    cylinders.append(cylinder)
                    if (
                        drill_mm
                        and face.Face().Orientation() == TopAbs_REVERSED
                        and 2 * cylinder.Radius() <= drill_mm + 1e-6
                    ):
                        drills.append(cylinder)
                elif face.GetType() == GeomAbs_Plane:
                    caps.append(face.Plane())
                else:
                    return []

            # Work in transferred millimetres. Repeated faces on one surface
            # are common when exporters split a seam or a full circle.
            centre = gp_Pnt(*(x * 1000 for x in at))
            tolerance = 1e-5
            if drill_mm:
                if not drills or spheres:
                    return []
                if len(caps) == 6 and len(drills) == len(cylinders):
                    return self.drilled_plate(caps, cylinders, centre, at)
                # Only transverse cuts may be omitted. Even a narrow coaxial
                # bore must remain in the tube, and a blind cap still disqualifies it.
                axis = max(cylinders, key=lambda c: c.Radius()).Axis().Direction()
                holes = {
                    c for c in drills if axis.IsNormal(c.Axis().Direction(), 1e-8)
                }
                if not holes:
                    return []
                cylinders = [c for c in cylinders if c not in holes]
            if spheres:
                radius = spheres[0].Radius()
                if (
                    radius < 0.001
                    or caps
                    or cylinders
                    or any(
                        s.Location().Distance(centre) > tolerance
                        or abs(s.Radius() - radius) > tolerance
                        for s in spheres
                    )
                ):
                    return []
                volume = 4 * math.pi * radius**3 / 3
                parts = [{"shape": {"type": "ball", "radius": round(radius / 1000, 9)}}]
            else:
                outer = max(cylinders, key=lambda c: c.Radius())
                axis = outer.Axis().Direction()
                if any(
                    not axis.IsParallel(c.Axis().Direction(), 1e-8)
                    or gp_Lin(c.Axis()).Distance(centre) > tolerance
                    for c in cylinders
                ) or any(not axis.IsParallel(p.Axis().Direction(), 1e-8) for p in caps):
                    return []
                along = gp_Vec(axis)
                ends = {round(gp_Vec(centre, p.Location()).Dot(along), 6) for p in caps}
                radii = {round(c.Radius(), 6) for c in cylinders}
                if len(ends) != 2 or abs(sum(ends)) > tolerance or len(radii) > 2:
                    return []
                length = max(ends) - min(ends)
                ro, ri = max(radii), min(radii) if len(radii) == 2 else 0
                volume = math.pi * (ro**2 - ri**2) * length
                radius, bore, half = metres((ro, ri, length / 2))
                if min(radius, half) < 1e-6 or half > 100:
                    return []
                q = gp_Quaternion(gp_Vec(0, 1, 0), along)
                if ri:
                    parts = tube(radius, bore, half, q)
                else:
                    shape = {"type": "cylinder", "radius": radius, "halfHeight": half}
                    parts = [{"shape": shape, "rotation": quaternion(q)}]

            return parts if self.verified_volume(volume, drilled=bool(drill_mm)) else []

        def profile(self, at, drill_mm):
            if __package__:
                from .step_profile import profile_parts
            else:
                from step_profile import profile_parts
            return profile_parts(self, at, drill_mm)

        def mesh(self, deflection):
            BRepMesh_IncrementalMesh(self.shape, deflection, False, 0.5, False)
            mesh = Mesh([], [])
            for raw in children(self.shape, TopAbs_FACE):
                face = TopoDS.Face_s(raw)
                location = TopLoc_Location()
                tri = BRep_Tool.Triangulation_s(face, location)
                if not tri or not tri.NbTriangles():
                    raise ValueError("Incomplete STEP tessellation. Try --no-mesh")
                transform = location.Transformation()
                reverse = (
                    face.Orientation() == TopAbs_REVERSED
                ) != transform.IsNegative()
                start = len(mesh.points) - 1  # Poly_Triangulation indices start at 1.
                for i in range(1, tri.NbNodes() + 1):
                    mesh.points.append(
                        metres(tri.Node(i).Transformed(transform).Coord())
                    )
                for i in range(1, tri.NbTriangles() + 1):
                    indices = tuple(start + j for j in tri.Triangle(i).Get())
                    mesh.triangles.append(indices[::-1] if reverse else indices)
            return mesh

    def label_name(label):
        name = TDataStd_Name()
        if label.FindAttribute(TDataStd_Name.GetID_s(), name):
            return clean_name(name.Get().ToExtString())
        return ""

    def walk(label, location, names):
        name = label_name(label)
        if name and name not in names and not re.fullmatch(r"NAUO\d+", name):
            names = [*names, name]
        if ST.IsReference_s(label):
            target = TDF_Label()
            if not ST.GetReferredShape_s(label, target):
                raise ValueError(f"Missing STEP reference for {name}")
            yield from walk(target, location.Multiplied(ST.GetLocation_s(label)), names)
        elif ST.IsAssembly_s(label):
            parts = TDF_LabelSequence()
            ST.GetComponents_s(label, parts)
            for i in range(1, parts.Length() + 1):
                yield from walk(parts.Value(i), location, names)
        else:
            shape = ST.GetShape_s(label)
            if shape.IsNull():
                raise ValueError(f"Missing STEP shape for {name}")
            found = False
            for solid in children(shape.Moved(location), TopAbs_SOLID):
                found = True
                yield names or ["STEP"], StepSolid(solid)
            if not found:
                print(f"Skipping STEP part without a solid: {name}", file=sys.stderr)

    document = TDocStd_Document(TCollection_ExtendedString("cad"))
    reader = STEPCAFControl_Reader()
    reader.SetNameMode(True)
    reader.SetColorMode(False)
    if reader.ReadFile(str(args.input)) != IFSelect_RetDone:
        raise ValueError("Could not read STEP file")
    # Open Cascade honours the STEP length units. Request mm as the transfer unit.
    reader.ChangeReader().SetSystemLengthUnit(1.0)
    if not reader.Transfer(document):
        raise ValueError("Could not transfer STEP assembly")
    roots = TDF_LabelSequence()
    XCAFDoc_DocumentTool.ShapeTool_s(document.Main()).GetFreeShapes(roots)
    frame = gp_Trsf()
    frame.SetValues(
        *(v for row, d in zip(matrix, args.offset) for v in (*row, d * 1000))
    )
    for i in range(1, roots.Length() + 1):
        yield from walk(roots.Value(i), TopLoc_Location(frame), [])


def has_volume(points):
    """Reject flat hulls at the same distance threshold as shared/robot/shape."""
    if len(points) < 4:
        return False
    offsets = [subtract(point, points[0]) for point in points[1:]]
    line = max(offsets, key=lambda v: math.hypot(*v))
    normals = [cross(line, v) for v in offsets]
    normal = max(normals, key=lambda v: math.hypot(*v))
    area = math.hypot(*normal)
    if area <= 1e-6 * math.hypot(*line):
        return False
    return any(
        abs(sum(a * b for a, b in zip(v, normal))) > 1e-6 * area for v in offsets
    )


def collision_parts(solid, low, high, at, mode):
    if mode != "box":
        points = solid.corners()
        if points is None and mode == "auto":
            return solid.round_parts(at)
        if mode == "hull" or not set(product(*zip(low, high))).issubset(points):
            if points and has_volume(points):
                local = [coordinates(subtract(p, at)) for p in points]
                return [{"shape": {"type": "hull", "points": local}}]
            if mode == "hull":
                raise ValueError(
                    "A hull needs 4–64 non-coplanar vertices and planar STEP faces. Try box"
                )
    # Keep flat STL sheets usable. Half extents are in metres.
    half = [max(0.0001, round(d / 2, 10)) for d in subtract(high, low)]
    return [{"shape": {"type": "box", "half": half}}]


class RenderMesh:
    def __init__(self):
        self.positions = []
        self.batches = defaultdict(list)
        self.triangles = 0

    def add(self, mesh, surface, fixture):
        offset = len(self.positions) // 3
        self.triangles += len(mesh.triangles)
        if not mesh.triangles:
            raise ValueError("Empty render mesh")
        if offset + len(mesh.points) > 1_000_000 or self.triangles > 1_000_000:
            raise ValueError(
                "Over 1M vertices or triangles. Use --exclude, --deflection or --no-mesh"
            )
        self.positions.extend(n for point in mesh.points for n in point)
        # Only static stock can share a draw across multiple fixtures.
        self.batches[surface, fixture].extend(
            offset + i for face in mesh.triangles for i in face
        )

    def export(self):
        groups, indices = [], []
        for (surface, fixture), batch in self.batches.items():
            group = {"start": len(indices), "count": len(batch), "surface": surface}
            if fixture is not None:
                group["fixture"] = fixture
            groups.append(group)
            indices.extend(batch)
        return {"positions": self.positions, "indices": indices, "groups": groups}


def field_bounds(lows, highs):
    bounds = []
    for i in [0, 2]:
        low = min(p[i] for p in lows)
        high = max(p[i] for p in highs)
        if high - low < 1:
            low = round((low + high - 1) / 2, 9)
            high = round(low + 1, 9)
            if high - low < 1:  # Preserve the minimum despite floating point rounding.
                high += 1e-9
        bounds.extend([low, high])
    return coordinates(bounds)


def check_profile_hulls(hulls):
    """Check all profile point clouds in one local solver process."""
    if not hulls:
        return
    run = subprocess.run(
        ["bun", "tools/kickoff/profile-hulls.ts"],
        cwd=ROOT,
        input=json.dumps(hulls),
        text=True,
        capture_output=True,
    )
    if run.returncode:
        raise ValueError(f"Profile check failed: {run.stderr.strip()}")
    for (_, points), order in zip(hulls, json.loads(run.stdout), strict=True):
        points[:] = [points[i] for i in order]


def convert(args):
    matrix = rotation(args.up, args.yaw)
    load = stl_solids if args.input.suffix.lower() == ".stl" else step_solids
    fixtures, lows, highs = [], [], []
    render = RenderMesh()
    counts = Counter()
    costs = Counter()
    profile_hulls = []
    total = part_count = 0
    unmatched = {pattern for pattern, _ in args.material + args.collider}
    missing_moving = set(args.moving)
    if args.list:
        print(
            "id\tcentre X Y Z (m)\tspan X Y Z (m)\tfaces\tsurface\tmotion\tCAD labels"
        )
    for total, (names, solid) in enumerate(load(args, matrix), 1):
        slug = re.sub(r"[^a-z0-9]+", "-", names[-1].lower()).strip("-")[:70] or "solid"
        key = f"cad-{total:04}-{slug}"
        labels = [key, *names, " / ".join(names)]

        def matches(pattern, labels=labels):
            return any(
                fnmatchcase(label.casefold(), pattern.casefold()) for label in labels
            )

        if args.include and not any(map(matches, args.include)):
            continue
        if any(map(matches, args.exclude)):
            continue
        if args.list or args.max_faces:
            count = solid.face_count()
            if args.max_faces and count > args.max_faces:
                continue
        low, high = solid.bounds()
        span = subtract(high, low)
        if max(span) < args.min_span:
            continue
        at = tuple((a + b) / 2 for a, b in zip(low, high))
        surface = args.surface
        for pattern, value in args.material:
            if matches(pattern):
                unmatched.discard(pattern)
                surface = value
        mode = args.shape
        for pattern, value in args.collider:
            if matches(pattern):
                unmatched.discard(pattern)
                mode = value
        moving = {pattern for pattern in args.moving if matches(pattern)}
        if not args.list:
            if max(map(abs, low + high)) > 100:
                raise ValueError(f"{key} lies outside ±100 m. Check units and --offset")
            try:
                if mode != "profile":
                    parts = collision_parts(solid, low, high, at, mode)
                    # A convex approximation can change whether a game piece fits
                    # through a frame. Verify the actual section before emitting it.
                    if (
                        mode == "auto"
                        and load is step_solids
                        and len(parts) == 1
                        and solid.overfills(parts[0]["shape"], at)
                    ):
                        mode = "profile"
                if mode == "profile":
                    try:
                        parts, drills = solid.profile(at, args.ignore_drills_mm)
                    except ValueError as error:
                        raise ValueError(
                            f"{error}. Split the stock in CAD or use --collider "
                            f"'{key}=box' only if filling the openings is safe"
                        ) from error
                    profile_hulls.extend(
                        (key, part["shape"]["points"])
                        for part in parts
                        if part["shape"]["type"] == "hull"
                    )
                    if drills:
                        print(
                            f"Approximating {key}: ignored {drills} through drills up to "
                            f"{args.ignore_drills_mm:g} mm in collision geometry",
                            file=sys.stderr,
                        )
                if mode == "auto" and not parts and args.ignore_drills_mm:
                    parts = solid.round_parts(at, args.ignore_drills_mm)
                    if parts:
                        print(
                            f"Approximating {key}: ignored drill holes up to "
                            f"{args.ignore_drills_mm:g} mm in collision geometry",
                            file=sys.stderr,
                        )
            except ValueError as error:
                raise ValueError(f"{key}: {error}") from error
            if not parts:
                print(
                    f"Skipping {key}: cannot verify a supported full sphere, cylinder "
                    f"or straight through tube. Try --collider '{key}=profile' "
                    "for a straight extrusion. Split it in CAD or use "
                    f"--collider '{key}=box' if filling openings is safe.",
                    file=sys.stderr,
                )
                continue
        lows.append(low)
        highs.append(high)
        missing_moving.difference_update(moving)
        if args.list:
            print(
                key,
                coordinates(at),
                coordinates(span),
                count,
                surface,
                "moving" if moving else "fixed",
                labels[-1],
                sep="\t",
            )
            continue
        if len(fixtures) >= 4096:
            raise ValueError(
                "Over 4096 fixtures. Filter with --include, --exclude or --min-span"
            )
        part_count += len(parts)
        costs[names[-1]] += len(parts)
        if part_count > 8192:
            largest = ", ".join(f"{name!r} ({n})" for name, n in costs.most_common(3))
            raise ValueError(
                f"Over 8192 collision parts at {key}. Most parts so far: {largest}. "
                "Filter with --include, --exclude or --min-span. "
                "--no-mesh does not reduce collision parts."
            )
        if not args.no_mesh:
            try:
                render.add(
                    solid.mesh(args.deflection), surface, key if moving else None
                )
            except ValueError as error:
                raise ValueError(f"{key}: {error}") from error
        for part in parts:
            part["surface"] = surface
        kind = "tube" if len(parts) > 1 else parts[0]["shape"]["type"]
        counts["profile" if mode == "profile" else kind] += 1
        fixture = {"id": key, "at": coordinates(at), "parts": parts}
        if moving:
            fixture["moving"] = True
        fixtures.append(fixture)

    if missing_moving:
        patterns = ", ".join(map(repr, sorted(missing_moving)))
        raise ValueError(
            f"No selected solid matches --moving {patterns}. Check --list and filters"
        )
    if not lows:
        raise ValueError("No solids selected. Check the export and selection filters")
    for pattern in sorted(unmatched):
        print(f"No selected solid matches override {pattern!r}", file=sys.stderr)
    print(f"{len(lows)} of {total} solids selected", file=sys.stderr)
    if args.list:
        return
    bounds = args.bounds or field_bounds(lows, highs)
    if (
        max(map(abs, bounds)) > 40
        or min(bounds[1] - bounds[0], bounds[3] - bounds[2]) < 1
    ):
        raise ValueError(
            "Bounds must span at least 1 m per axis within ±40 m. Check units, --offset and --bounds"
        )
    check_profile_hulls(profile_hulls)
    data = {"version": 1, "name": args.name, "bounds": bounds, "fixtures": fixtures}
    if not args.no_mesh:
        data["mesh"] = render.export()
    encoded = json.dumps(data, separators=(",", ":"), allow_nan=False).encode() + b"\n"
    if len(encoded) > 64 * 1024**2:
        raise ValueError(
            "Field exceeds 64 MiB. Use --exclude, --deflection or --no-mesh"
        )
    args.output.write_bytes(encoded)
    summary = ", ".join(f"{kind}={n}" for kind, n in counts.items())
    print(
        f"{summary}, {part_count} collision parts, {render.triangles} triangles. Bounds {bounds} m",
        file=sys.stderr,
    )


def rule(options):
    def parse(text):
        pattern, _, value = text.rpartition("=")
        if not pattern or value not in options:
            raise argparse.ArgumentTypeError(
                f"Expected PATTERN=VALUE, choose from {', '.join(options)}"
            )
        return pattern, value

    return parse


def number(text):
    value = float(text)
    if not math.isfinite(value):
        raise argparse.ArgumentTypeError("Expected a finite number")
    return value


def main():
    surfaces = materials()
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("input", type=Path, help=".step, .stp or .stl")
    output = parser.add_mutually_exclusive_group(required=True)
    output.add_argument("-o", "--output", type=Path, help="write field JSON")
    output.add_argument(
        "--list",
        action="store_true",
        help="inspect IDs, sizes and placement without meshing STEP",
    )
    parser.add_argument("--name", default="Kickoff field")
    parser.add_argument(
        "--units", choices=UNITS, help="required for STL. STEP has its own units"
    )
    parser.add_argument(
        "--up", choices=("x", "y", "z"), default="z", help="CAD up axis (default z)"
    )
    parser.add_argument(
        "--yaw", type=number, default=0, help="degrees from +X towards +Z"
    )
    parser.add_argument(
        "--offset",
        type=number,
        nargs=3,
        default=(0, 0, 0),
        metavar=("X", "Y", "Z"),
        help="world metres after rotation",
    )
    parser.add_argument(
        "--bounds",
        type=number,
        nargs=4,
        metavar=("MINX", "MAXX", "MINZ", "MAXZ"),
        help="carpet bounds in metres",
    )
    parser.add_argument("--include", action="append", default=[], metavar="GLOB")
    parser.add_argument("--exclude", action="append", default=[], metavar="GLOB")
    parser.add_argument(
        "--moving",
        action="append",
        default=[],
        metavar="GLOB",
        help="give each matching fixture independent motion and a separate mesh group",
    )
    parser.add_argument(
        "--min-span",
        type=number,
        default=0,
        help="drop solids shorter on all axes, in metres",
    )
    parser.add_argument(
        "--max-faces",
        type=int,
        help="drop solids over this STEP face or STL triangle count",
    )
    parser.add_argument("--surface", choices=surfaces, default="aluminum")
    parser.add_argument(
        "--material",
        action="append",
        type=rule(surfaces),
        default=[],
        metavar="GLOB=SURFACE",
    )
    parser.add_argument(
        "--shape",
        choices=SHAPES,
        default="auto",
        help="auto recognises round stock and verifies concave planar STEP profiles. "
        "profile requires a straight STEP "
        "extrusion and preserves its openings",
    )
    parser.add_argument(
        "--collider",
        action="append",
        type=rule(SHAPES),
        default=[],
        metavar="GLOB=SHAPE",
        help="override auto, box, hull or profile per solid. A box fills any openings",
    )
    parser.add_argument(
        "--ignore-drills-mm",
        type=number,
        metavar="DIAMETER",
        help="STEP auto or profile: ignore qualifying drills up to this diameter "
        "in mm and 1%% of stock volume. Include the countersink in profile mode",
    )
    parser.add_argument("--no-mesh", action="store_true", help="omit render geometry")
    parser.add_argument(
        "--deflection",
        type=number,
        default=1,
        help="STEP mesh linear deflection in mm (default 1)",
    )
    args = parser.parse_args()
    suffix = args.input.suffix.lower()
    if suffix not in (".stp", ".step", ".stl"):
        parser.error("Choose a STEP or STL file")
    if (suffix == ".stl") != bool(args.units):
        parser.error("--units is required for STL and must be omitted for STEP")
    if args.output and (
        args.output.suffix.lower() != ".json"
        or args.output.resolve() == args.input.resolve()
    ):
        parser.error("Output must be a separate .json file")
    if not args.name.strip() or len(args.name.encode("utf-16-le")) > 512:
        parser.error("Choose a field name of 1–256 characters")
    if args.min_span < 0 or args.deflection <= 0:
        parser.error("--min-span must be nonnegative and --deflection must be positive")
    if suffix == ".stl" and (
        args.shape == "profile" or any(mode == "profile" for _, mode in args.collider)
    ):
        parser.error("profile needs STEP")
    if args.ignore_drills_mm is not None and (
        suffix == ".stl" or args.ignore_drills_mm <= 0
    ):
        parser.error("--ignore-drills-mm needs STEP and a positive diameter")
    if args.max_faces is not None and args.max_faces < 1:
        parser.error("--max-faces must be positive")
    convert(args)


if __name__ == "__main__":
    try:
        main()
    except (
        ValueError,
        OSError,
        RuntimeError,
        subprocess.CalledProcessError,
        struct.error,
    ) as error:
        sys.exit(f"cad.py: {error}")
