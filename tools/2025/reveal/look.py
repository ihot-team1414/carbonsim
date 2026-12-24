"""Materials, bumpers, stand-in robots and lights for the reveal film. Shared by build.py and film.py."""

import json
import math
import os
import sys
from pathlib import Path

sys.path[:0] = [str(Path(__file__).resolve().parents[1] / "render"), str(Path(__file__).resolve().parents[2])]
from fonts import face
from scene import *

J, P = D["joints"], D["poses"]
C = J["climber"]
HERE = Path(os.environ.get("REVEAL", ROOT / "output/2025/reveal"))


def lerp(a, b, k):
    return a + (b - a) * k


def turn(a, b, k):
    return a + math.remainder(b - a, math.tau) * k


# --------------------------------------------------------------- materials
def nodes(m):
    m.use_nodes = True
    n = m.node_tree
    return n, n.nodes["Principled BSDF"]


def noise(n, scale, detail=2.0, stretch=None):
    c = n.nodes.get("Texture Coordinate") or n.nodes.new("ShaderNodeTexCoord")
    t = n.nodes.new("ShaderNodeTexNoise")
    t.inputs["Scale"].default_value, t.inputs["Detail"].default_value = scale, detail
    out = c.outputs["Object"]
    if stretch:
        mp = n.nodes.new("ShaderNodeMapping")
        mp.inputs["Scale"].default_value = stretch
        n.links.new(out, mp.inputs["Vector"])
        out = mp.outputs["Vector"]
    n.links.new(out, t.inputs["Vector"])
    return t.outputs["Fac"]


def remap(n, src, lo, hi, a=0.3, b=0.7):
    r = n.nodes.new("ShaderNodeMapRange")
    for k, v in zip(("From Min", "From Max", "To Min", "To Max"), (a, b, lo, hi)):
        r.inputs[k].default_value = v
    n.links.new(src, r.inputs["Value"])
    return r.outputs["Result"]


def mix(n, fac, c0, c1):
    x = n.nodes.new("ShaderNodeMix")
    x.data_type = "RGBA"
    for s, c in (("A", c0), ("B", c1)):
        i = next(i for i in x.inputs if i.name == s and i.type == "RGBA")
        if isinstance(c, tuple):
            i.default_value = (*c, 1)
        else:
            n.links.new(c, i)
    n.links.new(fac, x.inputs["Factor"])
    return next(o for o in x.outputs if o.type == "RGBA")


def bump(n, b, src, strength, dist=0.001):
    p = n.nodes.new("ShaderNodeBump")
    p.inputs["Strength"].default_value, p.inputs["Distance"].default_value = strength, dist
    n.links.new(src, p.inputs["Height"])
    n.links.new(p.outputs["Normal"], b.inputs["Normal"])


def fresh(name):
    m = bpy.data.materials.get(name)
    if m is None:
        return None, None, None
    n, b = nodes(m)
    for x in list(n.nodes):
        if x.type not in ("BSDF_PRINCIPLED", "OUTPUT_MATERIAL"):
            n.nodes.remove(x)
    return m, n, b


def metal(name, col, lo, hi, stretch=(1, 1, 1), scale=55, tone=0.86, metallic=1.0):
    """Machined or extruded stock: streaky roughness, faint tonal change, no mirror finish."""
    m, n, b = fresh(name)
    if not m:
        return
    f = noise(n, scale, 4, stretch)
    n.links.new(remap(n, f, lo, hi), b.inputs["Roughness"])
    n.links.new(mix(n, remap(n, noise(n, 9, 3), 0, 1), tuple(c * tone for c in col), col), b.inputs["Base Color"])
    b.inputs["Metallic"].default_value = metallic


def solid(name, col, lo, hi, scale=40, grain=0.0, gscale=900, coat=0.0, sheen=0.0, tone=0.8, alpha=None):
    m, n, b = fresh(name)
    if not m:
        return
    n.links.new(remap(n, noise(n, scale, 4), lo, hi), b.inputs["Roughness"])
    n.links.new(mix(n, remap(n, noise(n, scale / 5, 3), 0, 1), tuple(c * tone for c in col), col), b.inputs["Base Color"])
    b.inputs["Metallic"].default_value = 0
    if grain:
        bump(n, b, noise(n, gscale, 2), grain)
    b.inputs["Coat Weight"].default_value = coat
    b.inputs["Coat Roughness"].default_value = 0.12
    b.inputs["Sheen Weight"].default_value = sheen
    if alpha is not None:
        b.inputs["Alpha"].default_value = alpha
        m.surface_render_method = "BLENDED"


def dress():
    # robot
    metal("aluminium", (0.80, 0.81, 0.82), 0.28, 0.42, (1, 1, 0.12), 55, 0.92)
    metal("6061 tube", (0.76, 0.77, 0.79), 0.28, 0.40, (1, 1, 0.08), 55, 0.94)
    metal("steel", (0.50, 0.51, 0.53), 0.20, 0.38)
    metal("black aluminium", (0.040, 0.042, 0.047), 0.30, 0.46, metallic=0.85)
    metal("black steel", (0.05, 0.05, 0.055), 0.30, 0.48, metallic=0.9)
    solid("black plastic", (0.022, 0.022, 0.025), 0.38, 0.58, 60, 0.12, 700)
    solid("smoked polycarbonate", (0.030, 0.034, 0.040), 0.04, 0.12, 12, alpha=0.52, coat=0.5)
    solid("flex", (0.86, 0.23, 0.030), 0.42, 0.62, 50, 0.18, 500, sheen=0.15)
    solid("tread", (0.030, 0.030, 0.033), 0.70, 0.92, 40, 0.45, 420)
    solid("belt", (0.016, 0.016, 0.018), 0.55, 0.75, 60, 0.2, 800)
    solid("silicone", (0.035, 0.035, 0.038), 0.45, 0.6, 40)
    solid("delrin", (0.82, 0.82, 0.79), 0.30, 0.42, 30)
    solid("electronics", (0.055, 0.060, 0.066), 0.30, 0.48, 30, coat=0.2)
    solid("battery", (0.035, 0.035, 0.040), 0.35, 0.5, 30)
    solid("bumper mark", (0.86, 0.86, 0.85), 0.55, 0.7, 40, 0.1, 900)
    m, n, b = fresh("plywood")
    if m:
        g = noise(n, 14, 6, (0.12, 1, 6))
        n.links.new(mix(n, remap(n, g, 0, 1), (0.36, 0.21, 0.095), (0.62, 0.43, 0.23)), b.inputs["Base Color"])
        b.inputs["Roughness"].default_value = 0.6
    for name, col in (("bumper", (0.008, 0.050, 0.30)), ("peer red", (0.40, 0.010, 0.014)), ("peer blue", (0.008, 0.050, 0.30))):
        m, n, b = fresh(name)  # stretched nylon: weave, a few soft wrinkles, some sheen
        if not m:
            continue
        w = noise(n, 420, 1)
        wr = noise(n, 5, 2, (1, 1, 2.2))
        s = n.nodes.new("ShaderNodeMath")
        s.operation = "MULTIPLY_ADD"
        n.links.new(w, s.inputs[0])
        s.inputs[1].default_value = 0.05
        n.links.new(wr, s.inputs[2])
        bump(n, b, s.outputs[0], 0.35, 0.012)
        n.links.new(mix(n, remap(n, w, 0, 1), tuple(c * 0.85 for c in col), tuple(c * 1.1 for c in col)), b.inputs["Base Color"])
        b.inputs["Roughness"].default_value, b.inputs["Sheen Weight"].default_value = 0.78, 0.35
        b.inputs["Metallic"].default_value = 0
    # field
    metal("field steel", (0.56, 0.57, 0.59), 0.34, 0.42, (1, 1, 1), 14, 0.95)
    metal("peer mast", (0.70, 0.71, 0.73), 0.26, 0.44, (1, 1, 0.1))
    solid("peer body", (0.035, 0.037, 0.042), 0.35, 0.55, 30, coat=0.1)
    solid("field grey", (0.085, 0.088, 0.095), 0.38, 0.58, 10, 0.1, 300)
    solid("field poly", (0.75, 0.82, 0.88), 0.02, 0.06, 5, alpha=0.075, coat=0.6)
    solid("net", (0.55, 0.58, 0.62), 0.7, 0.85, 20, alpha=0.16)
    solid("red", (0.46, 0.010, 0.014), 0.28, 0.44, 12, coat=0.25)
    solid("blue", (0.008, 0.060, 0.38), 0.28, 0.44, 12, coat=0.25)
    solid("reef pipe", (0.27, 0.012, 0.34), 0.20, 0.36, 9, 0.05, 260, coat=0.35)
    solid("algae", (0.004, 0.27, 0.17), 0.36, 0.52, 7, 0.25, 230, sheen=0.1)
    solid("coral", (0.76, 0.765, 0.75), 0.28, 0.48, 9, 0.05, 350, coat=0.1, tone=0.88)
    solid("white tape", (0.62, 0.62, 0.60), 0.45, 0.65, 12)
    solid("black tape", (0.012, 0.012, 0.014), 0.40, 0.6, 12)
    m, n, b = fresh("carpet")  # grey loop pile: flecks, mottling, traffic marks
    fl, mo, tr = noise(n, 230, 2), noise(n, 16, 4), noise(n, 1.3, 5, (1, 2.2, 1))
    c1 = mix(n, remap(n, fl, 0, 1, 0.35, 0.65), (0.015, 0.016, 0.018), (0.060, 0.062, 0.068))
    c2 = mix(n, remap(n, mo, 0.0, 0.35), c1, (0.032, 0.033, 0.037))
    c3 = mix(n, remap(n, tr, 0.0, 0.45, 0.5, 0.78), c2, (0.015, 0.016, 0.018))
    n.links.new(c3, b.inputs["Base Color"])
    b.inputs["Roughness"].default_value, b.inputs["Sheen Weight"].default_value = 0.97, 0.04
    b.inputs["Sheen Roughness"].default_value = 0.6
    bump(n, b, fl, 0.6, 0.003)
    m, n, b = fresh("arena floor")  # polished dark concrete
    n.links.new(mix(n, remap(n, noise(n, 0.9, 6), 0, 1), (0.004, 0.0043, 0.0052), (0.0065, 0.007, 0.008)), b.inputs["Base Color"])
    n.links.new(remap(n, noise(n, 0.7, 3), 0.42, 0.56), b.inputs["Roughness"])
    b.inputs["Specular IOR Level"].default_value = 0.10



FONT = face("CondensedBold")
DIGIT = 4.0  # number height, in. R412 asks for 3.75 tall and a 0.5 stroke


def section(depth, z0, z1, outer=1.45, inner=0.22):
    """Closed bumper section as (distance out from the frame, z), inches: big soft outer edges, cloth all the way round."""
    pts = []
    for cx, cz, r, a0 in ((depth - outer, z1 - outer, outer, 90), (depth - outer, z0 + outer, outer, 0), (0.03 + inner, z0 + inner, inner, -90), (0.03 + inner, z1 - inner, inner, -180)):
        for i in range(17):
            a = math.radians(a0 - 90 * i / 16)
            pts.append((cx + r * math.cos(a), cz + r * math.sin(a)))
    return pts


def face(depth, z0, z1, z, outer=1.45):
    """How far out the cloth is at height z."""
    e = max(0.0, z - (z1 - outer), (z0 + outer) - z)
    return depth - outer + math.sqrt(max(0.0, outer**2 - e**2))


def bumper(name, text, hx, hy, depth, z0, z1, cloth):
    """One continuous cover swept round the frame. Corners are full arcs about the frame corner. Numbers sit right aligned."""
    prof = section(depth, z0, z1)
    ring = []
    for cx, cy, a0 in ((hx, hy, 0), (-hx, hy, 90), (-hx, -hy, 180), (hx, -hy, 270)):
        for i in range(25):
            a = math.radians(a0 + 90 * i / 24)
            ring.append((cx, cy, math.cos(a), math.sin(a)))
    dense = []
    for a, b in zip(ring, ring[1:] + ring[:1]):  # split the straights so the cloth shades evenly
        dense.append(a)
        if math.hypot(a[0] - b[0], a[1] - b[1]) > 1:
            dense += [tuple(lerp(p, q, k / 24) for p, q in zip(a, b)) for k in range(1, 24)]
    vs = [((x + ux * d) * IN, (y + uy * d) * IN, z * IN) for x, y, ux, uy in dense for d, z in prof]
    n, m = len(dense), len(prof)
    fs = [(i * m + j, i * m + (j + 1) % m, ((i + 1) % n) * m + (j + 1) % m, ((i + 1) % n) * m + j) for i in range(n) for j in range(m)]
    me = bpy.data.meshes.new(name)
    me.from_pydata(vs, [], fs)
    me.polygons.foreach_set("use_smooth", [True] * len(fs))
    o = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(o)
    me.materials.append(cloth)
    import bmesh

    bm = bmesh.new()
    bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me)
    font = bpy.data.fonts.get(Path(FONT).stem) or bpy.data.fonts.load(FONT, check_existing=True)
    c = bpy.data.curves.new(name + " text", "FONT")
    c.body, c.font, c.size, c.resolution_u = text, font, 1.0, 10
    t = bpy.data.objects.new(name + " text", c)
    bpy.context.scene.collection.objects.link(t)
    bpy.context.view_layer.update()
    flat = bpy.data.meshes.new_from_object(t.evaluated_get(bpy.context.evaluated_depsgraph_get()))
    bpy.data.objects.remove(t)
    ys, xs = [v.co.y for v in flat.vertices], [v.co.x for v in flat.vertices]
    k = DIGIT / (max(ys) - min(ys))
    bm = bmesh.new()
    bm.from_mesh(flat)
    mid = (z0 + z1) / 2
    for v in bm.verts:
        v.co = ((v.co.x - max(xs)) * k, (v.co.y - min(ys)) * k + mid - DIGIT / 2, 0)
    for i in range(1, 40):  # cut into thin bands so the vinyl can follow the curve
        z = mid - DIGIT / 2 + DIGIT * i / 40
        bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:], plane_co=(0, z, 0), plane_no=(0, 1, 0))
    out = [o]
    for ux, uy, half, run in ((1, 0, hx, hy), (-1, 0, hx, hy), (0, 1, hy, hx), (0, -1, hy, hx)):
        rx, ry = -uy, ux  # the reader's right when facing this side
        b2 = bm.copy()
        for v in b2.verts:
            along, z = run - 0.55 + v.co.x, v.co.y
            d = half + face(depth, z0, z1, z) + 0.022
            v.co = ((ux * d + rx * along) * IN, (uy * d + ry * along) * IN, z * IN)
        b2.normal_update()
        if sum((f.normal.x * ux + f.normal.y * uy) * f.calc_area() for f in b2.faces) < 0:
            bmesh.ops.reverse_faces(b2, faces=b2.faces[:])
        q = bpy.data.meshes.new(f"{name} number")
        b2.to_mesh(q)
        q.polygons.foreach_set("use_smooth", [True] * len(q.polygons))
        q.materials.append(material("bumper mark", (0.9, 0.9, 0.9), 0.6))
        w = bpy.data.objects.new(q.name, q)
        bpy.context.scene.collection.objects.link(w)
        out.append(w)
    return out


# ------------------------------------------------------------- other robots
def peer(name, side):
    """Generic stand-in for the other robots: bumper ring, frame, swerve corners, two-stage lift and a claw."""
    e = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(e)
    body, mast = material("peer body", (0.09, 0.095, 0.105), 0.5), material("peer mast", (0.5, 0.52, 0.55), 0.4, 0.8)
    pad = material("peer blue" if side == "blue" else "peer red", BLUE if side == "blue" else RED, 0.6)
    tyre, orange, poly = [bpy.data.materials.get(k) or material(k, (0.05,) * 3) for k in ("tread", "flex", "smoked polycarbonate")]
    groups = {}

    def put(key, o, mat):
        o.data.materials.clear()
        o.data.materials.append(mat)
        groups.setdefault(key, []).append(o)

    def box(key, size, loc, mat, bevel=0.0, rot=(0, 0, 0)):
        bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=rot)
        o = bpy.context.object
        o.scale = size
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        if bevel:
            m = o.modifiers.new("b", "BEVEL")
            m.width, m.segments = bevel, 5
            bpy.ops.object.modifier_apply(modifier="b")
            bpy.ops.object.shade_smooth_by_angle(angle=math.radians(40))
        put(key, o, mat)

    def rod(key, r, a, b, mat):
        a, b = Vector(a), Vector(b)
        bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=(b - a).length, vertices=28, location=(a + b) / 2, rotation=(b - a).to_track_quat("Z", "Y").to_euler())
        o = bpy.context.object
        bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)
        bpy.ops.object.shade_smooth_by_angle(angle=math.radians(40))
        put(key, o, mat)

    h, w = 0.439, 0.083
    for sx in (1, -1):
        box("base", (0.66, 0.026, 0.05), (0, sx * 0.325, 0.085), mast)
        box("base", (0.026, 0.66, 0.05), (sx * 0.325, 0, 0.085), mast)
        for sy in (1, -1):
            rod("base", 0.05, (sx * 0.27, sy * 0.27 - 0.02, 0.05), (sx * 0.27, sy * 0.27 + 0.02, 0.05), tyre)
            box("base", (0.11, 0.11, 0.05), (sx * 0.27, sy * 0.27, 0.135), body, 0.01)
            rod("base", 0.03, (sx * 0.29, sy * 0.25, 0.16), (sx * 0.29, sy * 0.25, 0.245), body)
    box("base", (0.62, 0.62, 0.004), (0, 0, 0.062), mast)
    box("base", (0.19, 0.17, 0.15), (-0.20, 0.0, 0.145), body, 0.008)
    box("base", (0.16, 0.10, 0.04), (-0.02, 0.17, 0.09), body, 0.004)
    box("base", (0.13, 0.12, 0.03), (0.0, -0.16, 0.085), body, 0.004)
    for sy in (1, -1):
        box("base", (0.05, 0.026, 0.94), (0.05, sy * 0.21, 0.56), mast)
        box("base", (0.024, 0.024, 0.62), (-0.13, sy * 0.21, 0.36), mast, 0, (0, math.radians(32), 0))
        box("top", (0.046, 0.024, 0.90), (0.05, sy * 0.172, 0.60), mast)
        box("top", (0.20, 0.006, 0.13), (0.17, sy * 0.10, 0.90), poly, 0)
    box("base", (0.05, 0.446, 0.026), (0.05, 0, 1.02), mast)
    box("base", (0.05, 0.40, 0.026), (0.05, 0, 0.13), mast)
    box("top", (0.046, 0.37, 0.024), (0.05, 0, 1.038), mast)
    box("top", (0.05, 0.30, 0.10), (0.075, 0, 0.90), mast)
    for x, z in ((0.20, 0.95), (0.25, 0.86)):
        rod("top", 0.028, (x, -0.095, z), (x, 0.095, z), orange)
    rod("top", 0.028, (0.12, 0.12, 0.96), (0.12, 0.19, 0.96), body)
    for o in bumper(f"{name} bumper", name, h / IN - 3.25, h / IN - 3.25, 3.25, 1.35, 6.1, pad):
        o.parent = e
    out = {}
    for k, obs in groups.items():
        out[k] = join(obs, f"{name} {k}")
        out[k].parent = e
    return e, out["top"]


def join(obs, name):
    bpy.ops.object.select_all(action="DESELECT")
    for o in obs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]
    if len(obs) > 1:
        bpy.ops.object.join()
    o = bpy.context.view_layer.objects.active
    o.name = name
    return o


def cage_pose(angle, lean_on):
    """Near-pipe cage frame in the robot frame, from the climber arm angle in degrees (as match.py)."""
    psi = math.radians(C["home_from_vertical"] + angle)
    pin = Vector((C["pivot"][0] - C["arm"] * math.sin(psi), 0, C["pivot"][1] - C["arm"] * math.cos(psi)))
    d = pin - Vector((C["saddle"][0], 0, C["saddle"][1]))
    ph = max(0.0, math.atan2(d.x, d.z) + math.asin((0.6575 + C["saddle_radius"] - C["pin_to_pipe"]) / d.length)) if lean_on else 0.0
    out = math.radians(C["home_from_vertical"] + C["out"])
    grip = C["pivot"][1] - C["arm"] * math.cos(out) - 3.13
    up = Vector((math.sin(ph), 0, math.cos(ph)))
    base = pin + Vector((-math.cos(ph), 0, math.sin(ph))) * C["pin_to_pipe"] - up * grip
    centre = base + Vector((math.cos(ph), 0, -math.sin(ph))) * -3.0
    return Matrix.Translation(centre * IN) @ Matrix.Rotation(ph, 4, "Y"), ph


# ------------------------------------------------------------------- additions for close-ups
def round_edges(names, radius=0.0005):
    """Catch light on every CAD edge: the Bevel node rounds the shading normal, so the mesh stays exact."""
    for name in names:
        m = bpy.data.materials.get(name)
        if not m:
            continue
        n = m.node_tree
        b = n.nodes["Principled BSDF"]
        v = n.nodes.new("ShaderNodeBevel")
        v.samples = 4
        v.inputs["Radius"].default_value = radius
        inp = b.inputs["Normal"]
        if inp.links:
            q = inp.links[0].from_node
            n.links.new(v.outputs[0], q.inputs["Normal"])
        else:
            n.links.new(v.outputs[0], inp)


def caustic_light(name, size, blend=0.35):
    """Spot whose beam carries a moving water-caustic pattern."""
    l = bpy.data.lights.new(name, "SPOT")
    l.spot_size, l.spot_blend, l.shadow_soft_size = size, blend, 0.02
    l.use_nodes = True
    n = l.node_tree
    em = next(x for x in n.nodes if x.type == "EMISSION")
    co = n.nodes.new("ShaderNodeTexCoord")
    sep, div = n.nodes.new("ShaderNodeSeparateXYZ"), n.nodes.new("ShaderNodeVectorMath")
    div.operation = "DIVIDE"  # direction over its own z: a flat coordinate across the beam
    com = n.nodes.new("ShaderNodeCombineXYZ")
    n.links.new(co.outputs["Normal"], sep.inputs[0])
    for i in range(3):
        n.links.new(sep.outputs[2], com.inputs[i])
    n.links.new(co.outputs["Normal"], div.inputs[0])
    n.links.new(com.outputs[0], div.inputs[1])
    clock = n.nodes.new("ShaderNodeValue")
    clock.name = "clock"
    warp = n.nodes.new("ShaderNodeTexNoise")
    warp.noise_dimensions = "4D"
    warp.inputs["Scale"].default_value, warp.inputs["Detail"].default_value = 3.0, 1.0
    n.links.new(div.outputs[0], warp.inputs["Vector"])
    n.links.new(clock.outputs[0], warp.inputs["W"])
    add = n.nodes.new("ShaderNodeVectorMath")
    add.operation = "MULTIPLY_ADD"
    n.links.new(warp.outputs["Color"], add.inputs[0])
    add.inputs[1].default_value = (0.30, 0.30, 0.30)
    n.links.new(div.outputs[0], add.inputs[2])
    out = None
    for k, (scale, w) in enumerate(((7.0, 1.0), (11.0, -0.8))):
        v = n.nodes.new("ShaderNodeTexVoronoi")
        v.voronoi_dimensions, v.feature = "4D", "F1"
        v.inputs["Scale"].default_value = scale
        mul = n.nodes.new("ShaderNodeMath")
        mul.operation = "MULTIPLY"
        mul.inputs[1].default_value = w
        n.links.new(clock.outputs[0], mul.inputs[0])
        n.links.new(mul.outputs[0], v.inputs["W"])
        n.links.new(add.outputs[0], v.inputs["Vector"])
        pw = n.nodes.new("ShaderNodeMath")
        pw.operation = "POWER"
        pw.inputs[1].default_value = 4.5
        n.links.new(v.outputs["Distance"], pw.inputs[0])
        if out is None:
            out = pw
        else:
            s = n.nodes.new("ShaderNodeMath")
            s.operation = "ADD"
            n.links.new(out.outputs[0], s.inputs[0])
            n.links.new(pw.outputs[0], s.inputs[1])
            out = s
    g = n.nodes.new("ShaderNodeMath")
    g.operation = "MULTIPLY_ADD"
    g.inputs[1].default_value, g.inputs[2].default_value = 7.0, 0.10
    n.links.new(out.outputs[0], g.inputs[0])
    n.links.new(g.outputs[0], em.inputs["Strength"])
    o = bpy.data.objects.new(name, l)
    bpy.context.scene.collection.objects.link(o)
    return o


def letters(z=0.004):
    """A T [reef] L L cut from straight strokes with the reef's own 60 degree corners. One object per letter, on the carpet."""
    H, S = 1.72, 0.30  # cap height and stroke, metres
    h = H / 2
    c = S * 0.5
    A = [[(-0.72, -h), (-0.72 + S * 1.12, -h), (0.17, h), (-0.17, h)], [(0.72, -h), (0.17, h), (-0.17, h), (0.72 - S * 1.12, -h)], [(-0.42, -0.42), (0.42, -0.42), (0.34, -0.42 + S * 0.8), (-0.34, -0.42 + S * 0.8)]]
    T = [[(-0.62, h - S), (0.62, h - S), (0.62 - c * 0.58, h), (-0.62 + c * 0.58, h)], [(-S / 2, -h), (S / 2, -h), (S / 2, h), (-S / 2, h)]]
    L = [[(-0.45, -h), (-0.45 + S, -h), (-0.45 + S, h), (-0.45, h)], [(-0.45, -h), (0.50, -h), (0.50 - c * 0.58, -h + S), (-0.45, -h + S)]]
    out = []
    for i, (name, polys, x) in enumerate((("A", A, -3.00), ("T", T, -1.78), ("L1", L, 1.76), ("L2", L, 2.96))):
        me = bpy.data.meshes.new(f"letter {name}")
        v, f = [], []
        for k, p in enumerate(polys):
            b = len(v)
            v += [(q[0], q[1], z + k * 0.0004) for q in p]
            f.append(tuple(range(b, b + len(p))))
        me.from_pydata(v, [], f)
        o = bpy.data.objects.new(f"letter {name}", me)
        bpy.context.scene.collection.objects.link(o)
        o.location = (-REEF_X + x, 0, 0)
        m = material(f"letter {i}", (0.9, 0.9, 0.88), 0.55)
        m.node_tree.nodes["Principled BSDF"].inputs["Emission Color"].default_value = (1, 1, 1, 1)
        me.materials.append(m)
        out.append(o)
    return out
