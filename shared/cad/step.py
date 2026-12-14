"""Extract STEP occurrences as indexed face meshes in mm, preserving instance names."""

from OCP.STEPCAFControl import STEPCAFControl_Reader
from OCP.TDocStd import TDocStd_Document
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDataStd import TDataStd_Name
from OCP.XCAFDoc import XCAFDoc_DocumentTool, XCAFDoc_ShapeTool as ST
from OCP.TDF import TDF_Label
from OCP.collections import Sequence_TDF_Label as TDF_LabelSequence
from OCP.TopLoc import TopLoc_Location
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.BRep import BRep_Tool
from OCP.TopExp import TopExp_Explorer
from OCP.TopAbs import TopAbs_FACE, TopAbs_REVERSED
from OCP.TopoDS import TopoDS
import numpy as np


def label(l):
    a = TDataStd_Name()
    return a.Get().ToExtString() if l.FindAttribute(TDataStd_Name.GetID_s(), a) else "?"


def matrix(loc):
    t = loc.Transformation()
    return np.array(
        [[t.Value(i, j) for j in range(1, 5)] for i in range(1, 4)]
        + [[0.0, 0.0, 0.0, 1.0]]
    )


def triangles(shape):
    BRepMesh_IncrementalMesh(shape, 0.38, False, 0.48, False)
    exp = TopExp_Explorer(shape, TopAbs_FACE)
    vs = []
    fs = []
    start = 0
    while exp.More():
        face = TopoDS.Face(exp.Current())
        exp.Next()
        loc = TopLoc_Location()
        t = BRep_Tool.Triangulation_s(face, loc)
        if not t or not t.NbTriangles():
            continue
        m = matrix(loc)
        v = np.array([t.Node(i + 1).Coord() for i in range(t.NbNodes())])
        f = (
            np.array(
                [t.Triangle(i + 1).Get() for i in range(t.NbTriangles())], np.int32
            )
            - 1
            + start
        )
        vs.append(v @ m[:3, :3].T + m[:3, 3])
        fs.append(f[:, ::-1] if face.Orientation() == TopAbs_REVERSED else f)
        start += len(v)
    return (np.vstack(vs).astype("f"), np.vstack(fs)) if vs else (None, None)


def extract(filename):
    doc = TDocStd_Document(TCollection_ExtendedString("cad"))
    r = STEPCAFControl_Reader()
    r.SetColorMode(False)
    r.SetNameMode(True)
    print(r.ReadFile(str(filename)), flush=True)
    r.Transfer(doc)
    s = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
    roots = TDF_LabelSequence()
    s.GetFreeShapes(roots)
    cache = {}
    items = []

    def walk(l, tm, path):
        if ST.IsReference_s(l):
            ref = TDF_Label()
            ST.GetReferredShape_s(l, ref)
            return walk(
                ref,
                tm @ matrix(ST.GetLocation_s(l)),
                path + [label(l) if label(l) not in ["?", ""] else label(ref)],
            )
        if ST.IsAssembly_s(l):
            cs = TDF_LabelSequence()
            ST.GetComponents_s(l, cs)
            for i in range(cs.Length()):
                walk(cs.Value(i + 1), tm, path)
            return
        key = l.Tag()
        if key not in cache:
            cache[key] = triangles(ST.GetShape_s(l))
        v, f = cache[key]
        if v is None:
            return
        vv = v @ tm[:3, :3].T + tm[:3, 3]
        low = vv.min(0)
        high = vv.max(0)
        print(
            "%4d %3d %7d " % (len(items), key, len(f)),
            " ".join("%6.1f" % a for a in np.r_[(low + high) / 2, high - low]),
            " / ".join(path + [label(l)]),
            flush=True,
        )
        items.append((path, key, tm))

    for i in range(roots.Length()):
        walk(roots.Value(i + 1), np.eye(4), [])
    return items, cache
