"""Pull reusable bought parts out of 1414's own 2024 assembly into output/2025/cots."""
import sys
from pathlib import Path
from OCP.BRepTools import BRepTools
from OCP.BRepBndLib import BRepBndLib
from OCP.Bnd import Bnd_Box
from OCP.STEPCAFControl import STEPCAFControl_Reader
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDataStd import TDataStd_Name
from OCP.TDF import TDF_Label, TDF_LabelSequence
from OCP.TDocStd import TDocStd_Document
from OCP.XCAFDoc import XCAFDoc_DocumentTool, XCAFDoc_ShapeTool as ST

out = Path(__file__).resolve().parents[3] / "output/2025/cots"
want = {"Kraken X60 powered by Talon FX (WCP-0940)": "x60"}
doc = TDocStd_Document(TCollection_ExtendedString("cad"))
r = STEPCAFControl_Reader()
r.SetNameMode(True)
r.ReadFile(sys.argv[1])
r.Transfer(doc)
tool = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())


def name(l):
    a = TDataStd_Name()
    return a.Get().ToExtString() if l.FindAttribute(TDataStd_Name.GetID_s(), a) else ""


def visit(l):
    """Names live on the instances, the solid on the referred label."""
    parts = TDF_LabelSequence()
    ST.GetComponents_s(l, parts)
    for i in range(parts.Length()):
        c, ref = parts.Value(i + 1), TDF_Label()
        ST.GetReferredShape_s(c, ref)
        f = next((v for k, v in want.items() if k in (name(c).strip(), name(ref).strip())), None)
        if f:
            want.pop(next(k for k, v in want.items() if v == f))
            shape, b = ST.GetShape_s(ref), Bnd_Box()
            BRepBndLib.Add_s(shape, b)
            print(f, [round(v / 25.4, 3) for v in b.Get()])
            BRepTools.Write_s(shape, str(out / f"{f}.brep"))
        elif ST.IsAssembly_s(ref):
            visit(ref)


roots = TDF_LabelSequence()
tool.GetFreeShapes(roots)
for i in range(roots.Length()):
    visit(roots.Value(i + 1))
