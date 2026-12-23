"""Blender rig for Atoll: loads robot-bodies/robot-full.glb and poses it from design.json."""

import json
import math
from pathlib import Path

import bpy
from mathutils import Matrix, Vector

ROOT = Path(__file__).resolve().parents[3]
D = json.loads((ROOT / "tools/2025/design.json").read_text())
IN = 0.0254
UNTURN = Matrix.Rotation(-math.pi / 2, 4, "X")  # the glTF importer assumes Y up


def load(path):
    """Import a Z-up GLB with mesh data baked in file coordinates."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(path))
    new = [o for o in bpy.data.objects if o not in before]
    meshes = [o for o in new if o.type == "MESH"]
    names = {}
    for o in meshes:
        names[o] = (o.name.split("|")[0], o.data.name)
        m = UNTURN @ o.matrix_world
        o.parent = None
        if o.data.users > 1:
            o.data = o.data.copy()
        o.data.transform(m)
        o.matrix_world = Matrix()
    for o in new:
        if o.type != "MESH":
            bpy.data.objects.remove(o)
    return meshes, names


class Robot:
    def __init__(self, path, name="atoll", collection=None):
        meshes, names = load(path)
        self.root = bpy.data.objects.new(name, None)
        col = collection or bpy.context.scene.collection
        col.objects.link(self.root)
        self.body = {}
        for o in meshes:
            b = names[o][0]
            if b not in self.body:
                e = bpy.data.objects.new(f"{name}:{b}", None)
                e.empty_display_size = 0.02
                col.objects.link(e)
                e.parent = self.root
                self.body[b] = e
            o.parent = self.body[b]
            for m in o.data.materials:
                if m.name.startswith("smoked"):
                    m.surface_render_method = "BLENDED"
        self.pose()

    def place(self, x, y, yaw, roll=None):
        self.root.matrix_world = Matrix.Translation((x, y, 0)) @ Matrix.Rotation(yaw, 4, "Z") @ (roll or Matrix())

    def pose(self, Pz=None, arm=None, intake=None, climber=None, steer=(0, 0, 0, 0), roll=(0, 0, 0, 0), head=None, front=0.0, jaw=0.0, spin=0.0, turn=None):
        """climber counts from the pulled-in pose, as in design.json. front lifts roller A, jaw opens both jaws, spin turns the wheels (deg)."""
        J, A = D["joints"], D["arm"]
        Pz = J["elevator"]["home"] if Pz is None else Pz
        arm = J["arm"]["home"] if arm is None else arm
        intake = J["intake"]["home"] if intake is None else intake
        climber = J["climber"]["home"] if climber is None else climber
        dz = (Pz - J["elevator"]["home"]) * IN
        T = lambda *p: Matrix.Translation(Vector(p) * IN)
        R = lambda d, ax: Matrix.Rotation(math.radians(d), 4, ax)
        up = Matrix.Translation((0, 0, dz))
        p = (A["plane_x"], A["pivot_y"], J["elevator"]["home"])
        swing = up @ T(*p) @ R(arm - J["arm"]["home"], "X") @ T(*[-c for c in p])
        px, pz = J["intake"]["pivot"]
        fold = T(px, 0, pz) @ R(-(intake - J["intake"]["home"]), "Y") @ T(-px, 0, -pz)
        qx, qz = J["climber"]["pivot"]
        hook = T(qx, 0, qz) @ R(climber - J["climber"]["home"], "Y") @ T(-qx, 0, -qz)
        m = {"stage1": Matrix.Translation((0, 0, dz / 2)), "carriage": up, "arm": swing, "intake": fold, "climber": hook, "climber_head": hook}
        # jaws and wheels turn about axes that point away from the arm pivot
        a0, k = math.radians(J["arm"]["home"]), math.radians(A["coral_axis_offset"])
        s0 = Vector((A["plane_x"], A["pivot_y"] + A["length"] * math.cos(a0), J["elevator"]["home"] + A["length"] * math.sin(a0)))
        cd, wd = Vector((0, math.cos(a0 + k), math.sin(a0 + k))), Vector((0, -math.sin(a0 + k), math.cos(a0 + k)))
        for sx, n in ((1, "front"), (-1, "rear")):
            h = s0 + Vector((sx * A["jaw"]["hinge"][0], 0, 0)) + cd * A["jaw"]["hinge"][1]
            m[f"ee_{n}"] = swing @ T(*h) @ Matrix.Rotation(math.radians(-sx * spin), 4, wd) @ T(*[-v for v in h])
            m[f"jaw_{n}"] = swing @ T(*h) @ Matrix.Rotation(math.radians(-sx * jaw), 4, wd) @ T(*[-v for v in h])
        if head is not None:  # cage latched: the head turns with the cage about the cross tube
            c = J["climber"]
            r = math.radians(c["home_from_vertical"] + c["home"])
            pin = (qx - c["arm"] * math.sin(r), 0, qz - c["arm"] * math.cos(r))
            m["climber_head"] = hook @ T(*pin) @ R(head, "Y") @ T(*[-v for v in pin])
        m["latch_l"] = m["latch_r"] = m["climber_head"]
        home = T(px, 0, pz) @ R(-J["intake"]["home"], "Y") @ T(-px, 0, -pz)
        hx, hz = J["intake"]["hinge"]
        lift = fold @ home @ T(hx, 0, hz) @ R(-front, "Y") @ T(-hx, 0, -hz) @ home.inverted()
        m["intake_swing"] = lift
        for n, base in (("A", lift), ("K", fold)):
            x, z = J["intake"][n]
            m[f"roller_{n}"] = base @ home @ T(x, 0, z) @ R((turn or {}).get(n, 0.0), "Y") @ T(-x, 0, -z) @ home.inverted()
        for i, k in enumerate(("fl", "fr", "rl", "rr")):
            wx, wy = D["chassis"]["wheel_centres"][i]
            s = T(wx, wy, 0) @ Matrix.Rotation(steer[i], 4, "Z") @ T(-wx, -wy, 0)
            m[f"module_{k}"] = s
            m[f"wheel_{k}"] = s @ T(wx, wy, 2) @ Matrix.Rotation(roll[i], 4, "Y") @ T(-wx, -wy, -2)
        for k, e in self.body.items():
            e.matrix_local = m.get(k, Matrix())


def slot(Pz, arm):
    """Coral slot centre, mouth direction and algae centre in the robot frame, metres."""
    A = D["arm"]
    a, f = math.radians(arm), math.radians(arm + A["coral_axis_offset"])
    s = Vector((A["plane_x"], A["pivot_y"] + A["length"] * math.cos(a), Pz + A["length"] * math.sin(a)))
    c = Vector((0, math.cos(f), math.sin(f)))
    w = Vector((0, -math.sin(f), math.cos(f)))
    return s * IN, c, (s + c * A["algae_centre_from_slot"] + w * A["algae_centre_outward"]) * IN


def coral(name="coral"):
    import bmesh

    r0, r1, h = 2.25 * IN, 2.0 * IN, 11.875 * IN
    bm = bmesh.new()
    n = 64
    rings = []
    for r, z in ((r1, -h / 2), (r0, -h / 2), (r0, h / 2), (r1, h / 2)):
        rings.append([bm.verts.new((r * math.cos(2 * math.pi * i / n), r * math.sin(2 * math.pi * i / n), z)) for i in range(n)])
    for a, b in zip(rings, rings[1:] + rings[:1]):
        for i in range(n):
            bm.faces.new((a[i], a[(i + 1) % n], b[(i + 1) % n], b[i]))
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    me.materials.append(material("coral", (0.86, 0.87, 0.86), 0.55))
    return o


def algae(name="algae"):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=64, ring_count=32, radius=8.125 * IN)
    o = bpy.context.object
    o.name = name
    bpy.ops.object.shade_smooth()
    o.data.materials.append(material("algae", (0.02, 0.42, 0.30), 0.6))
    return o


def material(name, rgb, rough=0.5, metal=0.0, alpha=1.0, emit=0.0):
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*rgb, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    b.inputs["Alpha"].default_value = alpha
    if emit:
        b.inputs["Emission Color"].default_value = (*rgb, 1)
        b.inputs["Emission Strength"].default_value = emit
    m.diffuse_color = (*rgb, alpha)
    if alpha < 1 and hasattr(m, "surface_render_method"):
        m.surface_render_method = "BLENDED"
    return m


def aim(obj, eye, target):
    obj.location = eye
    obj.rotation_euler = (Vector(target) - Vector(eye)).to_track_quat("-Z", "Y").to_euler()
