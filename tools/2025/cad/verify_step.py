"""Read the exported assembly back the way Onshape will: names, tree, units, colours, instance count."""

import sys
from collections import Counter

from OCP.Bnd import Bnd_Box
from OCP.BRepBndLib import BRepBndLib
from OCP.IFSelect import IFSelect_RetDone
from OCP.STEPCAFControl import STEPCAFControl_Reader
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDataStd import TDataStd_Name
from OCP.TDF import TDF_Label, TDF_LabelSequence
from OCP.TDocStd import TDocStd_Document
from OCP.XCAFDoc import XCAFDoc_DocumentTool, XCAFDoc_ShapeTool as ST

doc = TDocStd_Document(TCollection_ExtendedString("v"))
r = STEPCAFControl_Reader()
r.SetNameMode(True)
r.SetColorMode(True)
assert r.ReadFile(sys.argv[1]) == IFSelect_RetDone and r.Transfer(doc)
tool = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
roots = TDF_LabelSequence()
tool.GetFreeShapes(roots)


def name(l):
    a = TDataStd_Name()
    return a.Get().ToExtString() if l.FindAttribute(TDataStd_Name.GetID_s(), a) else "?"


count, tops = Counter(), []


def walk(l, depth):
    parts = TDF_LabelSequence()
    ST.GetComponents_s(l, parts)
    for i in range(parts.Length()):
        c, ref = parts.Value(i + 1), TDF_Label()
        ST.GetReferredShape_s(c, ref)
        if ST.IsAssembly_s(ref):
            if depth == 0:
                tops.append(name(ref))
            walk(ref, depth + 1)
        else:
            count[name(ref)] += 1


print("roots:", roots.Length(), name(roots.Value(1)))
walk(roots.Value(1), 0)
b = Bnd_Box()
BRepBndLib.Add_s(ST.GetShape_s(roots.Value(1)), b)
v = [round(x / 25.4, 2) for x in b.Get()]
print("sub-assemblies:", len(tops), tops)
print("instances:", sum(count.values()), "unique parts:", len(count))
print("bounding box, in:", v[:3], v[3:], "size", [round(v[i + 3] - v[i], 2) for i in range(3)])
