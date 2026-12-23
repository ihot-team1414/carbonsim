"""STEP assembly, per-part STEP, DXF, body GLB, BOM and mass properties."""

import csv
import json
import re
from collections import defaultdict

import numpy as np
from OCP.BRep import BRep_Tool
from OCP.BRepCheck import BRepCheck_Analyzer
from OCP.BRepMesh import BRepMesh_IncrementalMesh
from OCP.IFSelect import IFSelect_RetDone
from OCP.Interface import Interface_Static
from OCP.Quantity import Quantity_Color, Quantity_ColorRGBA, Quantity_TOC_RGB
from OCP.STEPCAFControl import STEPCAFControl_Writer
from OCP.STEPControl import STEPControl_AsIs, STEPControl_Writer
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDataStd import TDataStd_Name
from OCP.TDocStd import TDocStd_Document
from OCP.TopAbs import TopAbs_FACE, TopAbs_REVERSED
from OCP.TopExp import TopExp_Explorer
from OCP.TopLoc import TopLoc_Location
from OCP.TopoDS import TopoDS
from OCP.XCAFDoc import XCAFDoc_ColorSurf, XCAFDoc_DocumentTool

from base import *

OUT = ROOT / "output/2025"


def colour(p):
    return p.colour or MATERIALS[p.material][1]


def matrix(t):
    return np.array([[t.Value(i, j) for j in range(1, 5)] for i in range(1, 4)] + [[0, 0, 0, 1.0]])


def write_step(robot, path, skip=()):
    doc = TDocStd_Document(TCollection_ExtendedString("atoll"))
    st = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())
    ct = XCAFDoc_DocumentTool.ColorTool_s(doc.Main())
    st.SetAutoNaming_s(False)
    label, protos = lambda l, n: TDataStd_Name.Set_s(l, TCollection_ExtendedString(n)), {}

    def proto(p):
        if id(p) not in protos:
            l = st.AddShape(p.shape, False)
            label(l, f"{p.pn} {p.name}" if p.pn not in p.name else p.name)
            c = colour(p)
            ct.SetColor(l, Quantity_ColorRGBA(Quantity_Color(*c[:3], Quantity_TOC_RGB), c[3]), XCAFDoc_ColorSurf)
            protos[id(p)] = l
        return protos[id(p)]

    def asm(a):
        l = st.NewShape()
        label(l, a.name)
        for item, t in a.items:
            if isinstance(item, Part) and item.detail in skip:
                continue
            ref = proto(item) if isinstance(item, Part) else asm(item)
            c = st.AddComponent(l, ref, TopLoc_Location(t))
            label(c, item.pn if isinstance(item, Part) else item.name)
        return l

    asm(robot)
    st.UpdateAssemblies()
    Interface_Static.SetCVal_s("write.step.schema", "AP242DIS")
    w = STEPCAFControl_Writer()
    w.SetColorMode(True)
    w.SetNameMode(True)
    if not w.Transfer(doc, STEPControl_AsIs) or w.Write(str(path)) != IFSelect_RetDone:
        raise RuntimeError("STEP export failed")
    print(f"{path.name}: {path.stat().st_size / 1e6:.1f} MB, {len(protos)} unique parts")


def posed(robot, Pz, arm, intake, climber=None):
    """Same assembly with every moving body at another pose. The climber stays up unless told."""
    from clash import pose_transforms

    m = pose_transforms(Pz, arm, intake, climber)
    return Asm(robot.name, robot.body, [(i, m[i.body].Multiplied(t) if i.body in m else t) for i, t in robot.items])


def mesh(shape, deflection=0.12, angle=0.35):
    BRepMesh_IncrementalMesh(shape, deflection, False, angle, True)
    vs, fs, n = [], [], 0
    e = TopExp_Explorer(shape, TopAbs_FACE)
    while e.More():
        face, loc = TopoDS.Face_s(e.Current()), TopLoc_Location()
        t = BRep_Tool.Triangulation_s(face, loc)
        e.Next()
        if t is None:
            continue
        m = matrix(loc.Transformation())
        v = np.array([(q.X(), q.Y(), q.Z()) for q in (t.Node(i + 1) for i in range(t.NbNodes()))])
        f = np.array([t.Triangle(i + 1).Get() for i in range(t.NbTriangles())]) - 1 + n
        vs.append(v @ m[:3, :3].T + m[:3, 3])
        fs.append(f[:, ::-1] if face.Orientation() == TopAbs_REVERSED else f)
        n += len(v)
    return (np.vstack(vs), np.vstack(fs)) if vs else (np.zeros((0, 3)), np.zeros((0, 3), int))


def write_glb(robot, path, fasteners=True, deflection=0.12):
    """One node per rigid body, one mesh per material. Metres, Z up, joints at home."""
    import trimesh
    from trimesh.visual.material import PBRMaterial

    cache, bodies = {}, defaultdict(lambda: defaultdict(list))
    for p, t, body, _ in robot.walk():
        if p.detail == "fastener" and not fasteners:
            continue
        if id(p) not in cache:
            cache[id(p)] = mesh(p.shape, deflection)
        v, f = cache[id(p)]
        if len(f):
            m = matrix(t)
            bodies[body][(p.material, colour(p))].append((v @ m[:3, :3].T + m[:3, 3], f))
    scene = trimesh.Scene()
    metal = {"aluminium": (1, 0.38), "6061 tube": (1, 0.35), "black aluminium": (0.7, 0.42), "steel": (1, 0.32), "black steel": (0.8, 0.45), "brass": (1, 0.3)}
    for body, mats in bodies.items():
        scene.graph.update(body, "world", matrix=np.eye(4))
        for (mat, c), parts in mats.items():
            vs, fs, n = [], [], 0
            for v, f in parts:
                vs.append(v)
                fs.append(f + n)
                n += len(v)
            k, r = metal.get(mat, (0, 0.6 if mat not in ("smoked polycarbonate",) else 0.12))
            g = trimesh.Trimesh(np.vstack(vs) / 1000, np.vstack(fs), process=False)
            g.visual = trimesh.visual.TextureVisuals(material=PBRMaterial(
                name=mat, baseColorFactor=[int(255 * x) for x in c], metallicFactor=k, roughnessFactor=r,
                alphaMode="BLEND" if c[3] < 1 else "OPAQUE", doubleSided=True))
            scene.add_geometry(g, node_name=f"{body}|{mat}", geom_name=f"{body}|{mat}", parent_node_name=body)
    tmp = path.with_suffix(".tmp")
    tmp.write_bytes(scene.export(file_type="glb"))
    tmp.replace(path)  # renders may be reading the old file
    tris = sum(len(g.faces) for g in scene.geometry.values())
    print(f"{path.name}: {path.stat().st_size / 1e6:.1f} MB, {len(bodies)} bodies, {tris:,} triangles")


def write_dxf(p, folder):
    import ezdxf
    from kit import _segments, polygons

    d = ezdxf.new("R2010", units=1)
    m = d.modelspace()
    for g in polygons(p.profile):
        for ring in [g.exterior, *g.interiors]:
            for s in _segments(ring):
                if s[0] == "circle":
                    m.add_circle(tuple(s[1]), s[2])
                elif s[0] == "line":
                    m.add_line(tuple(s[1]), tuple(s[2]))
                else:
                    a, b, c = s[1], s[2], s[3]
                    from kit import _circle, _cross

                    o, r = _circle(a, b, c)
                    t = [math.degrees(math.atan2(*(q - o)[::-1])) for q in (a, c)]
                    ccw = _cross(b - a, c - b) > 0
                    m.add_arc(tuple(o), r, *(t if ccw else t[::-1]))
    d.saveas(folder / f"{p.pn}.dxf")


def write_part(p, folder):
    w = STEPControl_Writer()
    w.Transfer(p.shape, STEPControl_AsIs)
    w.Write(str(folder / f"{p.pn}.step"))


def summary(robot):
    count, parts, bodies = defaultdict(int), {}, defaultdict(lambda: [0.0, np.zeros(3)])
    groups = defaultdict(float)
    for p, t, body, path in robot.walk():
        m, c = p.massprops()
        count[p.pn] += 1
        parts[p.pn] = p
        w = bodies[body]
        w[0] += m
        w[1] += m * apply(t, c)
        groups[path[1] if len(path) > 1 else "--"] += m
    return count, parts, bodies, groups


def run(robot, args):
    OUT.mkdir(parents=True, exist_ok=True)
    count, parts, bodies, groups = summary(robot)
    bad = [p.pn for p in parts.values() if not BRepCheck_Analyzer(p.shape).IsValid()]
    print("invalid solids:", bad or "none")
    allm = sum(b[0] for b in bodies.values())
    battery_, bump = 13.0, bodies["bumpers"][0]
    # 31 ft of paired 12 AWG to 14 motors 1.45, battery leads and SB50 0.6, CAN 0.25, Ethernet and small loads 0.4, connectors 0.15, sleeve and ties 0.25, cable chain 0.4
    wiring = 3.5
    robot_lb = allm - battery_ - bump + wiring
    cg = sum(b[1] for b in bodies.values()) / allm
    props = {"robot_lb": round(robot_lb, 1), "limit_lb": 115, "bumpers_lb": round(bump, 1), "battery_lb": battery_, "wiring_allowance_lb": wiring,
             "cg_all_in_home": [round(float(x), 2) for x in cg],
             "bodies": {k: {"lb": round(m, 2), "cg": [round(float(x), 2) for x in s / m]} for k, (m, s) in sorted(bodies.items())},
             "groups_lb": {k: round(v, 1) for k, v in sorted(groups.items())}, "instances": sum(count.values()), "unique": len(count)}
    (OUT / "mass.json").write_text(json.dumps(props, indent=1))
    print(json.dumps({k: v for k, v in props.items() if k != "bodies"}))
    with open(OUT / "bom.csv", "w", newline="") as fh:
        w = csv.writer(fh)
        w.writerow(["part number", "description", "qty", "material", "process", "source", "each lb", "total lb"])
        for pn in sorted(count, key=lambda k: (not k.startswith("1414"), k)):
            p, m = parts[pn], parts[pn].massprops()[0]
            w.writerow([pn, p.name, count[pn], p.material, p.process, p.source, f"{m:.3f}", f"{m * count[pn]:.2f}"])
    write_glb(robot, OUT / "robot-bodies.glb", fasteners=False, deflection=0.25)
    if "--quick" in args:
        return
    write_glb(robot, OUT / "robot-full.glb")
    start, l4, up = D["poses"]["start"], D["poses"]["L4"], D["joints"]["intake"]["home"]
    write_step(posed(robot, start["Pz"], start["arm"], D["joints"]["intake"]["start"]), OUT / "Atoll 1414-25-A-0001.step")
    write_step(posed(robot, l4["Pz"], l4["arm"], D["joints"]["intake"]["floor"]), OUT / "Atoll L4 and intake down, no fasteners.step", skip=("fastener",))
    for sub in ("dxf", "parts"):
        (OUT / sub).mkdir(exist_ok=True)
        for f in (OUT / sub).glob("1414-*"):
            f.unlink()
    for p in CUSTOM.values():
        if p.pn.startswith("1414"):
            write_part(p, OUT / "parts")
            if p.profile is not None:
                write_dxf(p, OUT / "dxf")
    print("custom parts:", len(list((OUT / "parts").glob("*.step"))), "dxf:", len(list((OUT / "dxf").glob("*.dxf"))))
