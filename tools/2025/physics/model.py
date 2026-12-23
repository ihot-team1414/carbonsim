"""Shared pieces of the contact models: materials, the Kraken X44, an XML writer and rollers (MuJoCo).

Game pieces are free bodies. Nothing tells them where to go: only contact with the carpet, the bumper,
the rollers, the plates and the wheels moves them. Inches in the layouts, SI in the engine.
"""

import json
import math
from pathlib import Path

import numpy as np

ROOT = Path(__file__).resolve().parents[3]
D = json.loads((ROOT / "tools/2025/design.json").read_text())
IN = 0.0254
LB = 4.4482
R_CORAL, L_CORAL = 2.25, 11.875
HX, HY, BUMP = D["chassis"]["length_x"] / 2, D["chassis"]["width_y"] / 2, D["chassis"]["bumper"]
Z0, Z1 = D["chassis"]["bumper_z"]
ARM = D["arm"]
KT, STALL, FREE = 4.05 / 275, 275.0, 7530 * 2 * math.pi / 60  # Kraken X44: N m per amp, amps, rad/s

# Friction against PVC. Low, middle, high. Nothing published covers PVC on Cordura, so the
# bumper range is wide on purpose.
MU = {"cloth": (0.15, 0.30, 0.45), "carpet": (0.30, 0.45, 0.60), "silicone": (0.60, 0.80, 1.00), "flex": (0.65, 0.85, 1.05),
      "belt": (0.50, 0.65, 0.80), "poly": (0.18, 0.28, 0.38), "metal": (0.20, 0.30, 0.40)}
MASS = (1.1, 1.45, 1.8)  # lb, the range in the 2025 manual


def f(*v):
    return " ".join(f"{x:.6g}" for x in v)


def soft(k_lb_in, zeta=0.35, m=0.65, d=0.3):
    """solref and solimp for a contact that behaves like a spring of k lb/in on a body of m kg."""
    k = k_lb_in * LB / IN
    kr = k * (1 - d) / m  # the engine multiplies by 1/d^2 and the impedance d
    b = 2 * zeta * math.sqrt(k / m) * (1 - d)
    return f'solref="{-kr:.6g} {-b:.6g}" solimp="{d} {d} 0.001"'


# Damping is set so about 40% of the speed comes back, livelier than PVC on foam or carpet should be.
CARPET, FOAM, HARD, SLEEVE, FLEX = soft(500, 0.33), soft(260, 0.33), soft(700, 0.33), soft(140, 0.4), soft(22, 0.35)


class Xml:
    def __init__(self):
        self.out, self.depth = [], 0
        self.geoms = {}

    def __call__(self, s):
        self.out.append(s)

    def geom(self, name, kind, size, pos=(0, 0, 0), quat=None, axis=None, mu=0.3, surf=HARD, fromto=None, rgba="0.6 0.6 0.65 1", mass=0.0, condim=1, spin=0.0, roll=0.0):
        a = f'name="{name}" type="{kind}" size="{f(*[s * IN for s in size])}" friction="{mu:.4g} {spin:.4g} {roll:.4g}" {surf} rgba="{rgba}" mass="{mass:.6g}" contype="0" conaffinity="1" condim="{condim}" priority="1"'
        if fromto:
            a += f' fromto="{f(*[v * IN for v in fromto])}"'
        else:
            a += f' pos="{f(*[v * IN for v in pos])}"'
            if axis is not None:
                a += f' zaxis="{f(*axis)}"'
            if quat is not None:
                a += f' quat="{f(*quat)}"'
        self(f"<geom {a}/>")

    def plate(self, name, a, b, half, y0, y1, side, **k):
        """Box along the x-z segment a-b, `half` deep, sitting on the `side` (+1 left, -1 right) of it."""
        a, b = np.array(a, float), np.array(b, float)
        d = b - a
        L = np.linalg.norm(d)
        d /= L
        n = np.array((-d[1], d[0])) * side
        c = (a + b) / 2 + n * half
        t = math.atan2(-d[1], d[0])  # about +y
        self.geom(name, "box", (L / 2, abs(y1 - y0) / 2, half), (c[0], (y0 + y1) / 2, c[1]), quat=(math.cos(t / 2), 0, math.sin(t / 2), 0), **k)


def roller(x, name, pos, spec, mu, spin=1):
    """Live roller. spec: list of (kind, y0, y1, radius). Positive joint speed feeds the coral inward."""
    x(f'<body name="{name}" pos="{f(pos[0] * IN, 0, pos[1] * IN)}">')
    x(f'<joint name="{name}" type="hinge" axis="0 {-spin} 0" armature="2e-5" damping="1e-5"/>')
    x('<inertial pos="0 0 0" mass="0.35" diaginertia="8e-3 5.5e-5 8e-3"/>')
    for j, (kind, y0, y1, r, *mid) in enumerate(spec):
        if kind == "vector":
            h = (-1 if (y0 + y1) / 2 > (mid or [0])[0] else 1) * spin  # toward the middle
            x.geom(f"{name}_{j}_vec{'+' if h > 0 else '-'}", "cylinder", (r, abs(y1 - y0) / 2), (0, (y0 + y1) / 2, 0), axis=(0, 1, 0), mu=mu["silicone"] * 0.9, surf=SLEEVE, rgba="0.15 0.15 0.16 1")
            continue
        n = max(1, round((y1 - y0) / 1.05))
        w = (y1 - y0) / n
        surf, m, c = {"sleeve": (SLEEVE, mu["silicone"], "0.75 0.35 0.12 1"), "flex": (FLEX, mu["flex"], "0.10 0.45 0.75 1"), "belt": (SLEEVE, mu["belt"], "0.2 0.2 0.2 1")}[kind]
        for i in range(n):
            x.geom(f"{name}_s{j}_{i}", "cylinder", (r, w / 2 - 0.01), (0, y0 + w * (i + 0.5), 0), axis=(0, 1, 0), mu=m, surf=surf, rgba=c)
    x("</body>")


def quat_mul(a, b):
    w, x, y, z = a
    W, X, Y, Z = b
    return (w * W - x * X - y * Y - z * Z, w * X + x * W + y * Z - z * Y, w * Y - x * Z + y * W + z * X, w * Z + x * Y - y * X + z * W)
