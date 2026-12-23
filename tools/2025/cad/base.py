"""Shared layout numbers and assembly helpers for Atoll. Inches, robot frame."""

import json
from pathlib import Path

import cots
from cots import *
from kit import *

ROOT = Path(__file__).resolve().parents[3]
D = json.loads((ROOT / "tools/2025/design.json").read_text())
cots.X60_FRAME = frame((0, -1.23, 0), (0, -1, 0), (1, 0, 0)).Inverted()

HX, HY = D["chassis"]["length_x"] / 2, D["chassis"]["width_y"] / 2
ARM_X = D["arm"]["plane_x"]
PIVOT_Y, ARM_R, SKEW = D["arm"]["pivot_y"], D["arm"]["length"], D["arm"]["coral_axis_offset"]
PZ, HOME = D["joints"]["elevator"]["min"], D["joints"]["arm"]["home"]  # drawn at the bottom stop
LIFT = D["joints"]["elevator"]["home"] - PZ  # exported in the docked start pose
CORAL_D, CORAL_L = 4.5, 11.875

AL, BK, PC = "aluminium", "black aluminium", "smoked polycarbonate"
LENGTHS = [0.375, 0.5, 0.625, 0.75, 0.875, 1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 2.75, 3, 3.5, 4]
CUSTOM = {}


def part(n, name, shape, mat, process, profile=None, t=None, mass=None, detail="full"):
    pn = f"1414-25-P-{n}"
    if pn in CUSTOM:
        raise ValueError(f"duplicate {pn}")
    CUSTOM[pn] = Part(pn, name, shape, mat, process, mass, profile, t, detail=detail)
    return CUSTOM[pn]


# plate frames: local XY -> robot plane, thickness along local Z
def on_x(x):
    """Local X is robot y, local Y is z, thickness +x."""
    return frame((x, 0, 0), (1, 0, 0), (0, 1, 0))


def on_y(y):
    """Local X is robot x, local Y is z, thickness -y starting at y."""
    return frame((0, y, 0), (0, -1, 0), (1, 0, 0))


def on_z(z):
    return shift(z=z)


def fit(length):
    return min((l for l in LENGTHS if l >= length - 1e-6), default=LENGTHS[-1])


def bolt(asm, p, d, stack, nut=True):
    """10-32 SHCS with its head on p facing d, through `stack` inches of material."""
    d = unit(d)
    asm.add(shcs(fit(stack + 0.24 if nut else stack + 0.35)), frame(p, d))
    if nut:
        asm.add(locknut(), frame(V(p) - d * (stack + 0.23), d))


def post(asm, a, b, t=0.25):
    """Standoff between plate faces a and b, screwed from outside both plates."""
    a, b = V(a), V(b)
    d = unit(b - a)
    asm.add(standoff(round(float(np.linalg.norm(b - a)), 3)), frame(a, d))
    asm.add(shcs(fit(t + 0.35)), frame(b + d * t, d))
    asm.add(shcs(fit(t + 0.35)), frame(a - d * t, -d))


def retain(asm, a, b, length=0.75):
    """1/4-20 button heads in both ends of a tapped shaft."""
    d = unit(V(b) - V(a))
    asm.add(bhcs(length), frame(V(b), d))
    asm.add(bhcs(length), frame(V(a), -d))


def tube(n, name, a, b, up, w=2, t=1, wall=0.125, pitch=0.5, holes=(), **kw):
    """Box tube from a to b with its w side along `up`."""
    a, b = V(a), V(b)
    s = boxtube(float(np.linalg.norm(b - a)), w, t, wall, holes, pitch, **kw)
    p = part(n, name, s, BK, "tube")
    return p, frame(a, b - a, up)


def flat(n, name, profile, t, mat, holes=(), pocket=True, process="laser", detail="full", **kw):
    s, p = plate(profile, t, holes, pocket, **kw)
    return part(n, name, s, mat, process, p, t, detail=detail)


def mirror_y(profile):
    from shapely.affinity import scale

    return scale(profile, -1, 1, origin=(0, 0))


def rect(x0, x1, y0, y1, r=0.12):
    return poly([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], r)


def grid(x0, x1, y0, y1, nx, ny, d=0.201):
    return [(x, y, d) for x in np.linspace(x0, x1, nx) for y in np.linspace(y0, y1, ny)]


# ---------------------------------------------------------------- box-tube structure
TUBES = {}


@lru_cache(None)
def plug(size="2x1"):
    """Tapped aluminium tube plug. Local Z points out of the tube end, end face at 0."""
    a, b = (1.74, 0.74) if size == "2x1" else (0.74, 0.74)
    from shapely.geometry import box as sbox

    s = extrude(soften(sbox(-a / 2, -b / 2, a / 2, b / 2), 0.06, 0), 0.74)
    drill = [cyl((x, 0, -1), (x, 0, 2), 0.159) for x in ((-0.5, 0, 0.5) if size == "2x1" else (0,))]
    drill += [cyl((x, -1, 0.37), (x, 1, 0.37), 0.159) for x in ((-0.5, 0.5) if size == "2x1" else (0,))]
    drill += [cyl((-2, 0, 0.37), (2, 0, 0.37), 0.159)]
    pn = {"2x1": "WCP-0374", "1x1": "WCP-0376"}[size]
    return Part(pn, f"{size} aluminium tube plug, 10-32 tapped", moved(cut(s, *drill), shift(z=-0.74)), AL, source="WCP", mass={"2x1": 0.07, "1x1": 0.04}[size])


def beam(asm, n, name, a, b, up, w=2, t=1, wall=0.125, plugs=(1, 1), pitch=0.5, mat=AL, holes=(), end=0.5, faces=(1, -1)):
    """Punched box tube from a to b with tapped plugs and their screws in both ends."""
    a, b = V(a), V(b)
    d, L = unit(b - a), float(np.linalg.norm(b - a))
    key = f"1414-25-P-{n}"
    if key not in CUSTOM:
        s = boxtube(L, w, t, wall, holes, pitch, edge=end)
        part(n, f"{name}, {w}x{t}x{'1/8' if wall > 0.1 else '1/16'} x {L:.2f}", s, mat, "tube")
    f = frame(a, d, up)
    asm.add(CUSTOM[key], f)
    side = unit(np.cross(d, V(up) - np.dot(V(up), d) * d))
    u = unit(V(up) - np.dot(V(up), d) * d)
    for on, p, q in ((plugs[0], a, -d), (plugs[1], b, d)):
        if not on:
            continue
        asm.add(plug(f"{w}x{t}" if w == 2 else "1x1"), frame(p, q, up))
        for o, s in (((-0.5, faces[0]), (0.5, faces[-1])) if w == 2 else ((0, 1), (0, -1))):
            asm.add(shcs(0.375), frame(p - q * 0.37 + u * o + side * s * t / 2, side * s))
    return f


def screws(asm, pts, d, plate_=0.25, tap=0.35):
    """Screws through a plate of the given thickness into a tapped plug, nut strip or billet."""
    for p in pts:
        asm.add(shcs(fit(plate_ + tap)), frame(p, d))


def sandwich(asm, p, d, stack):
    """Through bolt with locknut across a plate / tube / plate joint."""
    bolt(asm, p, d, stack)
