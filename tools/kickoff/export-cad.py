# /// script
# requires-python = ">=3.12,<3.13"
# dependencies = ["cadquery-ocp-novtk==8.0.1.2.0"]
# ///
"""CAD backends for export-cad.ts. Stdin is its solved, millimetre assembly plan."""

import inspect
import json
import math
import re
import sys
from pathlib import Path
from tempfile import TemporaryDirectory

from OCP.Bnd import Bnd_Box
from OCP.BRepBndLib import BRepBndLib
from OCP.BRepBuilderAPI import (
    BRepBuilderAPI_MakeFace,
    BRepBuilderAPI_MakePolygon,
    BRepBuilderAPI_MakeSolid,
    BRepBuilderAPI_Sewing,
)
from OCP.BRepCheck import BRepCheck_Analyzer
from OCP.BRepFilletAPI import BRepFilletAPI_MakeFillet
from OCP.BRepGProp import BRepGProp
from OCP.BRepLib import BRepLib
from OCP.BRepPrimAPI import (
    BRepPrimAPI_MakeBox,
    BRepPrimAPI_MakeCylinder,
    BRepPrimAPI_MakeSphere,
)
from OCP.collections import Sequence_TDF_Label
from OCP.gp import gp_Ax2, gp_Dir, gp_Pnt, gp_Quaternion, gp_Trsf, gp_Vec
from OCP.GProp import GProp_GProps
from OCP.IFSelect import IFSelect_RetDone
from OCP.Message import Message, Message_Warning
from OCP.Quantity import Quantity_Color, Quantity_TOC_sRGB
from OCP.ShapeUpgrade import ShapeUpgrade_UnifySameDomain
from OCP.Standard import Standard_Failure
from OCP.STEPCAFControl import STEPCAFControl_Reader, STEPCAFControl_Writer
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDataStd import TDataStd_Name
from OCP.TDF import TDF_Label
from OCP.TDocStd import TDocStd_Document
from OCP.TopAbs import TopAbs_EDGE, TopAbs_SOLID
from OCP.TopExp import TopExp_Explorer
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS
from OCP.XCAFDoc import XCAFDoc_ColorGen, XCAFDoc_DocumentTool
from OCP.XCAFDoc import XCAFDoc_ShapeTool as ST

COLORS = {
    "collider": (0.55, 0.68, 0.80),
    "shell": (0.96, 0.63, 0.22),
    "tread": (0.13, 0.32, 0.27),
    "reference": (0.90, 0.18, 0.36),
}


def placement(part):
    tr = gp_Trsf()
    tr.SetTransformation(
        gp_Quaternion(*part.get("rotation", [0, 0, 0, 1])),
        gp_Vec(*part.get("at", [0, 0, 0])),
    )
    return TopLoc_Location(tr)


def polygon(points, closed=False):
    builder = BRepBuilderAPI_MakePolygon()
    for p in points:
        builder.Add(gp_Pnt(*p))
    if closed:
        builder.Close()
    return builder.Wire()


def geometry(g):
    kind = g["type"]
    if kind == "wire":
        return polygon(g["points"])
    if kind == "ball":
        return BRepPrimAPI_MakeSphere(g["diameter"] / 2).Shape()
    if kind == "cylinder":
        axis = gp_Ax2(gp_Pnt(0, 0, -g["length"] / 2), gp_Dir(0, 0, 1))
        return BRepPrimAPI_MakeCylinder(axis, g["diameter"] / 2, g["length"]).Shape()
    if kind == "box":
        x, y, z = g["size"]
        box = BRepPrimAPI_MakeBox(gp_Pnt(-x / 2, -y / 2, -z / 2), x, y, z).Shape()
        if not g["round"]:
            return box
        # Leave a 0.0002 mm flat at an exactly full radius. The fillet
        # builder fails if opposite fillets consume their common face.
        radius = min(g["round"], min(x, y, z) / 2 - 0.0001)
        fillet = BRepFilletAPI_MakeFillet(box)
        edges = TopExp_Explorer(box, TopAbs_EDGE)
        while edges.More():
            fillet.Add(radius, TopoDS.Edge(edges.Current()))
            edges.Next()
        return fillet.Shape()
    if kind == "hull":
        sewing = BRepBuilderAPI_Sewing()
        for face in g["faces"]:
            sewing.Add(BRepBuilderAPI_MakeFace(polygon(face, True)).Face())
        sewing.Perform()
        shell = TopoDS.Shell(sewing.SewedShape())
        solid = BRepBuilderAPI_MakeSolid(shell).Solid()
        if not BRepLib.OrientClosedSolid_s(solid):
            raise ValueError("open hull")
        # Turn coplanar triangles back into one selectable planar CAD face.
        merge = ShapeUpgrade_UnifySameDomain(solid, True, True, False)
        merge.Build()
        return merge.Shape()
    raise ValueError(f"unsupported geometry {kind}")


def measure(shape, is_wire):
    bounds = Bnd_Box()
    BRepBndLib.AddOptimal_s(shape, bounds, False, False)
    props = GProp_GProps()
    if is_wire:
        BRepGProp.LinearProperties_s(shape, props)
    else:
        solids = TopExp_Explorer(shape, TopAbs_SOLID)
        if not solids.More():
            raise ValueError("missing solid")
        solids.Next()
        if solids.More():
            raise ValueError("extra solid")
        BRepGProp.VolumeProperties_s(shape, props)
    if props.Mass() <= 0 or not BRepCheck_Analyzer(shape).IsValid():
        raise ValueError("invalid or empty geometry")
    low, high = bounds.CornerMin().Coord(), bounds.CornerMax().Coord()
    return (*low, *high, *props.CentreOfMass().Coord(), props.Mass())


def name(label, text):
    TDataStd_Name.Set_s(label, TCollection_ExtendedString(text, True))


def assembly(plan, pose):
    doc = TDocStd_Document(TCollection_ExtendedString("CAD"))
    XCAFDoc_DocumentTool.SetLengthUnit_s(doc, 0.001)
    shapes = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
    colors = XCAFDoc_DocumentTool.ColorTool_s(doc.Main())
    expected = {}

    def component(parent, title, local, shape=None):
        definition = (
            shapes.NewShape() if shape is None else shapes.AddShape(shape, False)
        )
        name(definition, title)
        name(shapes.AddComponent(parent, definition, local), title)
        return definition

    def add_part(parent, path, absolute, part):
        local = placement(part)
        world = absolute.Multiplied(local)
        title = part["label"]
        path = (*path, title)
        if part["shape"]["type"] == "assembly":
            group = component(parent, title, local)
            for child in part["shape"]["parts"]:
                add_part(group, path, world, child)
            return
        try:
            shape = geometry(part["shape"])
            definition = component(parent, title, local, shape)
            color = Quantity_Color(*COLORS[part["role"]], Quantity_TOC_sRGB)
            colors.SetColor(definition, color, XCAFDoc_ColorGen)
            wire = part["shape"]["type"] == "wire"
            expected[path] = (wire, measure(shape.Moved(world), wire))
        except (Standard_Failure, ValueError) as exc:
            raise ValueError(f"{' / '.join(path)}: {exc}") from exc

    root = shapes.NewShape()
    title = f"{plan['name']} - {pose['name']} - {plan['scope']} (mm)"
    name(root, title)
    # The solver gives absolute link frames. STEP components are relative
    # to their parent, so a rotating parent must be undone before insertion.
    groups = {None: (root, (title,), TopLoc_Location())}
    for link in plan["links"]:
        key = link["id"]
        parent, path, parent_frame = groups[link.get("parent")]
        world = placement(pose["placements"][key])
        label = "Link " + key
        group = component(parent, label, parent_frame.Inverted().Multiplied(world))
        groups[key] = group, (*path, label), world
        for part in link["parts"]:
            add_part(*groups[key], part)
    shapes.UpdateAssemblies()
    return doc, expected


def verify(filename, expected):
    """Read a fresh XCAF tree. Check each named occurrence in assembly coordinates."""
    doc = TDocStd_Document(TCollection_ExtendedString("CAD"))
    reader = STEPCAFControl_Reader()
    reader.SetNameMode(True)
    if reader.ReadFile(str(filename)) != IFSelect_RetDone or not reader.Transfer(doc):
        raise ValueError("cannot read back STEP")
    roots = Sequence_TDF_Label()
    XCAFDoc_DocumentTool.ShapeTool_s(doc.Main()).GetFreeShapes(roots)
    if roots.Length() != 1:
        raise ValueError("expected a single root assembly")

    def walk(label, path, frame):
        attr = TDataStd_Name()
        if not label.FindAttribute(TDataStd_Name.GetID_s(), attr):
            raise ValueError(f"unnamed component under {path}")
        path = (*path, attr.Get().ToExtString())
        if ST.IsAssembly_s(label):
            children = Sequence_TDF_Label()
            ST.GetComponents_s(label, children)
            for child in children:
                ref = TDF_Label()
                ST.GetReferredShape_s(child, ref)
                walk(ref, path, frame.Multiplied(ST.GetLocation_s(child)))
            return
        if path not in expected:
            raise ValueError(f"unexpected STEP component {' / '.join(path)}")
        wire, original = expected.pop(path)
        actual = measure(ST.GetShape_s(label).Moved(frame), wire)
        if any(
            not math.isclose(a, b, rel_tol=1e-7, abs_tol=1e-4)
            for a, b in zip(original, actual)
        ):
            raise ValueError(f"geometry changed in STEP for {' / '.join(path)}")

    walk(roots.Value(1), (), TopLoc_Location())
    if expected:
        raise ValueError(f"missing STEP component {next(iter(expected))}")


def write(plan, pose, target):
    doc, expected = assembly(plan, pose)
    solids = sum(not wire for wire, _ in expected.values())
    refs = len(expected) - solids
    writer = STEPCAFControl_Writer()
    writer.SetNameMode(True)
    writer.SetColorMode(True)
    target.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=target.parent) as tmp:
        path = Path(tmp) / "assembly.step"
        if not writer.Transfer(doc) or writer.Write(str(path)) != IFSelect_RetDone:
            raise ValueError("cannot write STEP")
        verify(path, expected)
        path.replace(target)
    print(f"{target}  verified {solids} solids and {refs} references", flush=True)


def freecad(plan, colors):
    """Self-contained FreeCAD macro. Create a new document and leave it unsaved."""
    import FreeCAD as App
    import Part

    pose = plan["poses"][0]
    doc = App.newDocument("RobotReference")
    root = doc.addObject("App::Part", "Robot")
    root.Label = f"{plan['name']} - {pose['name']} - {plan['scope']} (mm)"
    doc.Label = root.Label

    def frame(part):
        at = App.Vector(*part.get("at", [0, 0, 0]))
        return App.Placement(at, App.Rotation(*part.get("rotation", [0, 0, 0, 1])))

    def wire(points):
        return Part.makePolygon([App.Vector(*p) for p in points])

    def add_part(parent, part):
        g, local = part["shape"], frame(part)
        kind = g["type"]
        if kind == "assembly":
            group = parent.newObject("App::Part", "Roller")
            group.Label, group.Placement = part["label"], local
            for child in g["parts"]:
                add_part(group, child)
            return
        if kind == "box":
            x, y, z = g["size"]
            obj = parent.newObject("Part::Box", "Box")
            obj.Length, obj.Width, obj.Height = x, y, z
            # Native boxes start at a corner, cylinders at the bottom face.
            obj.Placement = local.multiply(frame({"at": [-x / 2, -y / 2, -z / 2]}))
            if g["round"]:
                radius = min(g["round"], min(x, y, z) / 2 - 0.0001)
                base = obj
                obj = parent.newObject("Part::Fillet", "Rounded")
                obj.Base = base
                obj.Edges = [(i, radius, radius) for i in range(1, 13)]
                base.Visibility = False
        elif kind == "cylinder":
            obj = parent.newObject("Part::Cylinder", "Cylinder")
            obj.Radius, obj.Height = g["diameter"] / 2, g["length"]
            obj.Placement = local.multiply(frame({"at": [0, 0, -g["length"] / 2]}))
        elif kind == "ball":
            obj = parent.newObject("Part::Sphere", "Ball")
            obj.Radius, obj.Placement = g["diameter"] / 2, local
        else:
            obj = parent.newObject(
                "Part::Feature", "Reference" if kind == "wire" else "Hull"
            )
            if kind == "wire":
                obj.Shape = wire(g["points"])
            else:
                faces = [Part.Face(wire(face + [face[0]])) for face in g["faces"]]
                obj.Shape = Part.makeSolid(Part.makeShell(faces)).removeSplitter()
            obj.Placement = local
        obj.Label = part["label"]
        if App.GuiUp:
            color = colors[part["role"]]
            if kind == "wire":
                obj.ViewObject.LineColor = color
            else:
                obj.ViewObject.ShapeColor = color

    groups = {None: (root, App.Placement())}
    for link in plan["links"]:
        key = link["id"]
        parent, parent_frame = groups[link.get("parent")]
        world = frame(pose["placements"][key])
        group = parent.newObject("App::Part", "Link")
        group.Label = "Link " + key
        group.Placement = parent_frame.inverse().multiply(world)
        groups[key] = group, world
        for part in link["parts"]:
            add_part(group, part)
    doc.recompute()
    if not root.Shape.isValid() or any("Invalid" in obj.State for obj in doc.Objects):
        raise ValueError(
            "FreeCAD could not build every reference feature. Check the model tree."
        )
    if App.GuiUp:
        import FreeCADGui as Gui

        view = Gui.activeDocument().activeView()
        view.viewAxonometric()
        view.fitAll()


def write_macro(plan, target):
    # The complete model is a data literal. No source files or imports from
    # the robot are needed when a designer opens this on another machine.
    program = inspect.getsource(freecad) + f"\nfreecad({plan!r}, {COLORS!r})\n"
    compile(program, str(target), "exec")
    target.parent.mkdir(parents=True, exist_ok=True)
    with target.open("x", encoding="utf-8") as f:
        f.write(program)
    print(f"{target}  run this macro in FreeCAD to create an editable document")


def main():
    for printer in Message.DefaultMessenger_s().Printers():
        printer.SetTraceLevel(Message_Warning)
    plan = json.load(sys.stdin)
    print(f"{plan['scope']}. Units in {plan['units']}. {plan['frame']}", flush=True)
    out = Path(sys.argv[1])
    if out.suffix.lower() == ".fcmacro":
        return write_macro(plan, out)
    for i, pose in enumerate(plan["poses"], start=1):
        # Pose names come from the robot. Keep paths confined to the chosen
        # directory, even when a file uses slashes or duplicate slugs.
        slug = re.sub(r"[^a-zA-Z0-9_-]+", "-", pose["name"])[:64].strip("-") or "pose"
        target = out / f"{i:03}-{slug}.step" if "--all" in sys.argv[2:] else out
        write(plan, pose, target)


if __name__ == "__main__":
    try:
        main()
    except (OSError, Standard_Failure, ValueError) as exc:
        sys.exit(f"CAD export failed: {exc}")
