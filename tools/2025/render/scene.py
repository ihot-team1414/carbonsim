"""Shared Blender scene: official field, lights, materials, cameras. Metres, field centred at the origin."""

import json
import math
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import bpy
from mathutils import Matrix, Vector
from rig import *

FIELD = ROOT / "output/2025/cots/field.glb"
REEF_X, FACE = 168.69 * IN, 32.75 * IN
BUMP = D["chassis"]["bumper"]


def reset(engine="CYCLES", samples=96, res=(1920, 1080)):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = engine
    s.render.resolution_x, s.render.resolution_y = res
    s.view_settings.view_transform = "AgX"
    s.view_settings.look = "AgX - Medium High Contrast"
    if engine == "CYCLES":
        p = bpy.context.preferences.addons["cycles"].preferences
        p.compute_device_type = "METAL"
        p.get_devices()
        for d in p.devices:
            d.use = True
        s.cycles.device = "GPU"
        s.cycles.samples = samples
        s.cycles.use_denoising = True
        s.cycles.max_bounces = 6
        s.cycles.transparent_max_bounces = 16
    else:
        s.eevee.taa_render_samples = samples
        s.eevee.use_raytracing = samples > 24  # films skip it: four times faster, little visible change
        s.eevee.use_shadows = True
    w = bpy.data.worlds.new("w")
    w.use_nodes = True
    s.world = w
    return s


def world(strength=0.5, colour=(0.75, 0.82, 0.95)):
    b = bpy.context.scene.world.node_tree.nodes["Background"]
    b.inputs[0].default_value = (*colour, 1)
    b.inputs[1].default_value = strength


def area(loc, target, size, power, colour=(1, 1, 1)):
    l = bpy.data.lights.new("a", "AREA")
    l.size, l.energy, l.color = size, power, colour
    o = bpy.data.objects.new("a", l)
    bpy.context.scene.collection.objects.link(o)
    aim(o, loc, target)
    return o


def camera(eye, target, lens=50, fstop=None, ortho=None):
    c = bpy.data.cameras.new("cam")
    o = bpy.data.objects.new("cam", c)
    bpy.context.scene.collection.objects.link(o)
    c.lens, c.clip_end = lens, 200
    if ortho:
        c.type, c.ortho_scale = "ORTHO", ortho
    aim(o, eye, target)
    if fstop:
        c.dof.use_dof = True
        c.dof.focus_distance = (Vector(target) - Vector(eye)).length
        c.dof.aperture_fstop = fstop
    bpy.context.scene.camera = o
    return o


def plane(size, z, mat, name="floor"):
    bpy.ops.mesh.primitive_plane_add(size=size, location=(0, 0, z))
    o = bpy.context.object
    o.name = name
    o.data.materials.append(mat)
    return o


def carpet():
    m = material("carpet", (0.085, 0.088, 0.095), 0.95)
    n = m.node_tree
    if "bump" not in n.nodes:
        t = n.nodes.new("ShaderNodeTexNoise")
        t.inputs["Scale"].default_value = 900
        b = n.nodes.new("ShaderNodeBump")
        b.name = "bump"
        b.inputs["Strength"].default_value = 0.25
        n.links.new(t.outputs["Fac"], b.inputs["Height"])
        n.links.new(b.outputs["Normal"], n.nodes["Principled BSDF"].inputs["Normal"])
    return m


RED, BLUE = (0.62, 0.02, 0.03), (0.015, 0.09, 0.55)


def field(algae_=True):
    """Official field CAD. The STEP is Y up, so stand it upright after import."""
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=str(FIELD))
    new = [o for o in bpy.data.objects if o not in before]
    stand = Matrix.Rotation(math.pi / 2, 4, "X")
    for o in new:
        if o.parent is None:
            o.matrix_world = stand @ o.matrix_world
    bpy.context.view_layer.update()
    for o in new:
        if o.type == "MESH":  # flatten the import tree so parts can be moved on their own
            m = o.matrix_world.copy()
            o.parent = None
            o.matrix_world = m
    bpy.context.view_layer.update()
    for o in list(new):
        if o.type == "MESH":
            c = sum((o.matrix_world @ Vector(v) for v in o.bound_box), Vector()) / 8
            o["c"] = c
    M = lambda n, c, r=0.5, m=0.0, a=1.0: material(n, c, r, m, a)
    steel, grey = M("field steel", (0.55, 0.57, 0.6), 0.42, 0.7), M("field grey", (0.16, 0.165, 0.175), 0.5)
    pc, net = M("field poly", (0.85, 0.9, 0.95), 0.06, 0, 0.10), M("net", (0.75, 0.78, 0.82), 0.8, 0, 0.30)
    tint = {1: M("blue", BLUE, 0.4), -1: M("red", RED, 0.4)}
    purple, green, pvc = M("reef pipe", (0.42, 0.02, 0.46), 0.35), M("algae", (0.01, 0.40, 0.24), 0.55), M("coral", (0.86, 0.87, 0.86), 0.5)
    white, black = M("white tape", (0.8, 0.8, 0.8), 0.8), M("black tape", (0.01, 0.01, 0.012), 0.8)
    for o in new:
        if o.type != "MESH":
            continue
        n, s = o.name + " " + o.data.name, sorted(o.dimensions)
        c = Vector(o["c"])
        side, half = 1 if c.x < 0 else -1, 1 if c.y > 0 else -1
        near_reef = math.hypot(abs(c.x) - REEF_X, c.y) < 1.0
        m = steel
        if "FE-2024-01" in n:
            m = carpet()
        elif "tape_Truss" in n:
            m = tint[1 if "Blue" in n else -1]
        elif "tape_goal" in n:
            m = tint[side]
        elif "tape_startingLine" in n or "HP Tape" in n:
            m = white
        elif "tape_AutoLine" in n:
            m = black
        elif "Processor Tape" in n:
            m = tint[-side]
        elif abs(s[0] - 0.413) < 0.02 and abs(s[2] - 0.413) < 0.02:
            m = green
            if near_reef and not algae_:
                o.hide_render = True
        elif abs(s[2] - 0.302) < 0.01 and abs(s[0] - 0.114) < 0.01:
            m = pvc
        elif near_reef:
            m = purple if "GE-25301" in n else tint[side] if any(k in n for k in ("GE-25304", "GE-25306", "GE-25307", "GE-25308", "GE-25305")) else grey if "GE-25302" in n or "GE-25303" in n else white if "Vinyl" in n else steel
        elif abs(c.x) < 0.12 and abs(c.y) > 0.9 and c.z < 1.5 and s[2] < 0.65 and abs(c.y) < 3.4:
            m = tint[half]
        elif abs(c.x) < 0.75 and c.z > 1.85 and ("GE-25228" in n):
            m = net
        elif "Vinyl" in n:
            m = tint[half] if abs(c.x) < 0.75 else white
        elif s[0] < 0.014 and s[1] > 0.4 and s[2] > 0.6:
            m = pc
        elif abs(abs(c.x) - 7.9) < 1.0 and abs(c.y) > 2.4 and c.z < 0.4 and s[1] > 0.25:
            m = grey
        o.data.materials.clear()
        o.data.materials.append(m)
    plane(60, -0.02, material("arena floor", (0.03, 0.031, 0.034), 0.6))
    return new


def at_face(robot, face, branch, sgn=-1, back=0.0):
    """Park with the left side on a reef face. face 0 points at the barge; branch -1, 0 or 1."""
    a = face * math.pi / 3 + (0 if sgn < 0 else math.pi)
    out = Vector((math.cos(a), math.sin(a), 0))
    along = Vector((-math.sin(a), math.cos(a), 0))
    yaw = math.atan2(-out.y, -out.x) - math.pi / 2  # robot +y looks at the reef
    fwd = Vector((math.cos(yaw), math.sin(yaw), 0))
    d = FACE + (D["chassis"]["width_y"] / 2 + BUMP) * IN + back
    p = Vector((sgn * REEF_X, 0, 0)) + out * d + along * (branch * 6.47 * IN)
    p -= fwd * D["arm"]["plane_x"] * IN
    robot.place(p.x, p.y, yaw)
    return p, yaw


def hold(o, robot, Pz, arm, push=0.0):
    """Put a coral in the wheels, axis along the mouth."""
    s, c, _ = slot(Pz, arm)
    q = c.to_track_quat("Z", "X").to_matrix().to_4x4()
    o.matrix_world = robot.root.matrix_world @ Matrix.Translation(s + c * push) @ q


def hold_algae(o, robot, Pz, arm):
    o.matrix_world = robot.root.matrix_world @ Matrix.Translation(slot(Pz, arm)[2])


def shoot(path):
    s = bpy.context.scene
    s.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)
    print("SAVED", path, flush=True)
