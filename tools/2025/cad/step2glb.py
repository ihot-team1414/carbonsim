"""STEP -> GLB via OCP triangulation (per-leaf mesh, coloured by STEP colour if present)."""
import sys,time
from OCP.STEPCAFControl import STEPCAFControl_Reader
from OCP.TDocStd import TDocStd_Document
from OCP.TCollection import TCollection_ExtendedString, TCollection_AsciiString
from OCP.XCAFDoc import XCAFDoc_DocumentTool
from OCP.TDF import TDF_LabelSequence
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.RWGltf import RWGltf_CafWriter
from OCP.TColStd import TColStd_IndexedDataMapOfStringString
from OCP.Message import Message_ProgressRange
from OCP.RWMesh import RWMesh_CoordinateSystem
doc=TDocStd_Document(TCollection_ExtendedString('cad'))
r=STEPCAFControl_Reader(); r.SetNameMode(True); r.SetColorMode(True)
r.ReadFile(sys.argv[1]); r.Transfer(doc)
s=XCAFDoc_DocumentTool.ShapeTool_s(doc.Main()); l=TDF_LabelSequence(); s.GetFreeShapes(l)
defl=float(sys.argv[3]) if len(sys.argv)>3 else .5
for i in range(l.Length()): BRepMesh_IncrementalMesh(s.GetShape_s(l.Value(i+1)),defl,False,.5,True)
w=RWGltf_CafWriter(TCollection_AsciiString(sys.argv[2]),True)
w.ChangeCoordinateSystemConverter().SetInputLengthUnit(0.001); w.ChangeCoordinateSystemConverter().SetInputCoordinateSystem(RWMesh_CoordinateSystem.RWMesh_CoordinateSystem_Zup)
w.Perform(doc,TColStd_IndexedDataMapOfStringString(),Message_ProgressRange()); print('ok')
