"""Read a STEP assembly with product names and face colours.

`step.extract` is enough when materials are assigned by hand from part IDs.
Published robots arrive with hundreds of unknown parts, so here every
occurrence keeps its full product path and every triangle its CAD colour.
"""

from dataclasses import dataclass, field

import numpy as np
from OCP.BRep import BRep_Tool
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.collections import Sequence_TDF_Label
from OCP.IFSelect import IFSelect_RetDone
from OCP.Quantity import Quantity_ColorRGBA, Quantity_TOC_sRGB
from OCP.ShapeUpgrade import ShapeUpgrade_RemoveInternalWires
from OCP.STEPCAFControl import STEPCAFControl_Reader
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDF import TDF_Label
from OCP.TDocStd import TDocStd_Document
from OCP.TopAbs import TopAbs_FACE, TopAbs_REVERSED
from OCP.TopExp import TopExp_Explorer
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS
from OCP.XCAFDoc import (
    XCAFDoc_ColorGen,
    XCAFDoc_ColorSurf,
    XCAFDoc_ColorTool,
    XCAFDoc_DocumentTool,
    XCAFDoc_ShapeTool,
)

from shared.cad.step import label, matrix


@dataclass
class Occurrence:
    names: list[str]
    """Product or instance name at each level, root first."""
    key: int
    """Index of the shared part mesh."""
    transform: np.ndarray
    colour: tuple | None = None
    """Colour and opacity set on the instance or on an assembly above it."""


@dataclass
class Part:
    vertices: np.ndarray
    faces: np.ndarray
    colours: np.ndarray
    """One u8 sRGB and opacity per triangle. Zero marks an unpainted face."""


@dataclass
class Robot:
    occurrences: list[Occurrence] = field(default_factory=list)
    parts: dict[int, Part] = field(default_factory=dict)


def _colour(target):
    c = Quantity_ColorRGBA()
    for kind in (XCAFDoc_ColorSurf, XCAFDoc_ColorGen):
        if XCAFDoc_ColorTool.GetColor_s(target, kind, c):
            rgba = [*c.GetRGB().Values(Quantity_TOC_sRGB), c.Alpha()]
            r, g, b, a = (round(255 * min(1, max(0, v))) for v in rgba)
            return r, g, b, max(1, a)
    return None


def _painted(l, shape):
    """Colours of individual solids and faces, keyed by the face's TShape."""
    found = {}
    labels = Sequence_TDF_Label()
    XCAFDoc_ShapeTool.GetSubShapes_s(l, labels)
    painted = []
    for i in range(labels.Length()):
        sub = labels.Value(i + 1)
        colour = _colour(sub)
        if colour:
            painted.append((XCAFDoc_ShapeTool.GetShape_s(sub), colour))
    # A face colour wins over the solid that contains it.
    painted.sort(key=lambda item: item[0].ShapeType() == TopAbs_FACE)
    for sub, colour in painted:
        faces = TopExp_Explorer(sub, TopAbs_FACE)
        while faces.More():
            found[faces.Current().TShape()] = colour
            faces.Next()
    return found


def _faces(shape):
    explorer = TopExp_Explorer(shape, TopAbs_FACE)
    while explorer.More():
        yield TopoDS.Face(explorer.Current())
        explorer.Next()


def _fill(shape, painted, area):
    """Close bolt and rivet holes, which cost more triangles than the plate."""
    tool = ShapeUpgrade_RemoveInternalWires(shape)
    tool.MinArea = area
    if not tool.Perform():
        return shape, painted
    context = tool.Context()
    moved = {}
    for face in _faces(shape):
        colour = painted.get(face.TShape())
        if colour:
            for new in _faces(context.Apply(face)):
                moved[new.TShape()] = colour
    return tool.GetResult(), moved


def _mesh(l, shape, linear, angular, holes):
    own = _colour(l)
    painted = _painted(l, shape)
    if holes:
        shape, painted = _fill(shape, painted, holes)
    BRepMesh_IncrementalMesh(shape, linear, False, angular, True)
    vertices, faces, colours = [], [], []
    start = 0
    for face in _faces(shape):
        location = TopLoc_Location()
        t = BRep_Tool.Triangulation_s(face, location)
        if not t or not t.NbTriangles():
            continue
        m = matrix(location)
        v = np.array([t.Node(i + 1).Coord() for i in range(t.NbNodes())])
        f = np.array([t.Triangle(i + 1).Get() for i in range(t.NbTriangles())], "i4")
        f += start - 1
        vertices.append(v @ m[:3, :3].T + m[:3, 3])
        faces.append(f[:, ::-1] if face.Orientation() == TopAbs_REVERSED else f)
        colour = painted.get(face.TShape(), own)
        colours.append(np.tile(colour or [0] * 4, (len(f), 1)))
        start += len(v)
    if not vertices:
        return None
    return Part(
        np.vstack(vertices).astype("f4"), np.vstack(faces), np.vstack(colours).astype("u1")
    )


def read(filename, linear=0.38, angular=0.48, holes=0.0, skip=None):
    """Occurrences in millimetres and CAD axes.

    Holes smaller than `holes` square millimetres are closed. Products whose
    name matches the `skip` pattern, such as screws, are never meshed.
    """
    document = TDocStd_Document(TCollection_ExtendedString("cad"))
    reader = STEPCAFControl_Reader()
    reader.SetColorMode(True)
    reader.SetNameMode(True)
    if reader.ReadFile(str(filename)) != IFSelect_RetDone:
        raise ValueError(f"Unreadable STEP file {filename}")
    reader.Transfer(document)
    shapes = XCAFDoc_DocumentTool.ShapeTool_s(document.Main())
    roots = Sequence_TDF_Label()
    shapes.GetFreeShapes(roots)
    robot = Robot()
    empty = set()

    def walk(l, transform, names, colour):
        if XCAFDoc_ShapeTool.IsReference_s(l):
            target = TDF_Label()
            XCAFDoc_ShapeTool.GetReferredShape_s(l, target)
            instance, product = label(l), label(target)
            # SolidWorks and Creo number their instances. Prefer the product.
            useful = instance not in ("?", "") and not instance.startswith("NAUO")
            name = instance if useful and product in ("?", "", "COMPOUND", "SOLID") else product
            walk(
                target,
                transform @ matrix(XCAFDoc_ShapeTool.GetLocation_s(l)),
                [*names, name],
                colour or _colour(l),
            )
        elif XCAFDoc_ShapeTool.IsAssembly_s(l):
            children = Sequence_TDF_Label()
            XCAFDoc_ShapeTool.GetComponents_s(l, children)
            for i in range(children.Length()):
                walk(children.Value(i + 1), transform, names, colour or _colour(l))
        else:
            key = l.Tag()
            if key in empty or skip and skip.search(names[-1]):
                return
            if key not in robot.parts:
                part = _mesh(l, XCAFDoc_ShapeTool.GetShape_s(l), linear, angular, holes)
                if not part:
                    empty.add(key)
                    return
                robot.parts[key] = part
            robot.occurrences.append(Occurrence(names, key, transform, colour))

    for i in range(roots.Length()):
        walk(roots.Value(i + 1), np.eye(4), [label(roots.Value(i + 1))], None)
    return robot
