"""Statics of the deep-cage climb: where the cage goes, how the robot hangs and what each part carries.

python cage.py            loads through the whole pull, robot fully off the carpet
x forward, z up, robot frame, inches and pounds. The cage is one rigid body on a chain. It touches the
robot at the latch ears, and at the rear bumper or the saddle bar, whichever makes it lean further.
"""

import json
import math
from pathlib import Path

import numpy as np

D = json.loads((Path(__file__).resolve().parents[1] / "design.json").read_text())
J = D["joints"]["climber"]
EDGE = ((-17.25, 5.0), 1.0)  # rounded top edge of the rear bumper: the cage leans on it before it meets the saddle
PIPE, EYE, BASE, CAGE, CAGE_CG = 0.6575, 26.24, 3.13, 21.0, 13.0  # pipe radius, eye above the cage base, base above the carpet, cage weight and cg height
V = lambda *p: np.array(p, float)
cross = lambda a, b: float(a[0] * b[1] - a[1] * b[0])


def pose(angle):
    """Cage pose with the arms `angle` degrees out from the pulled-in pose."""
    q, r, g = V(*J["pivot"]), J["arm"], J["pin_to_pipe"]
    psi = math.radians(J["home_from_vertical"] + angle)
    out = math.radians(J["home_from_vertical"] + J["out"])
    pin = q - r * V(math.sin(psi), math.cos(psi))
    latch = q[1] - r * math.cos(out) - BASE  # height of the latch on the cage
    lean, prop = 0.0, None
    for s, radius in ((J["saddle"], J["saddle_radius"]), EDGE):
        d = pin - V(*s)
        a = math.atan2(d[0], d[1]) + math.asin(max(-1, min(1, (PIPE + radius - g) / np.linalg.norm(d))))
        if a > lean:
            lean, prop = a, s
    u, n = V(math.sin(lean), math.cos(lean)), V(-math.cos(lean), math.sin(lean))  # along the pipes, and from the robot into the cage
    base = pin + g * n - u * latch
    return dict(pin=pin, lean=lean, prop=prop, u=u, n=n, base=base, latch=latch, eye=base + u * EYE + 3 * n, cg=base + u * CAGE_CG + 3 * n)


def hang(cg=None, robot=None):
    """The robot and the cage hang as one body under the cage eye."""
    cg, robot = V(D["cg"][0], D["cg"][2]) if cg is None else V(*cg), D["mass_lb"] if robot is None else robot
    c = pose(0)
    com = (robot * cg + CAGE * c["cg"]) / (robot + CAGE)
    up = (c["eye"] - com) / np.linalg.norm(c["eye"] - com)
    lowest = {k: BASE + EYE - float((c["eye"] - V(*p)) @ up) for k, p in {"front bumper": (18.25, 1.25), "rear bumper": (-18.25, 1.25), "front wheel": (12.9, 0.02), "rear wheel": (-12.9, 0.02)}.items()}
    return up, math.degrees(math.atan2(up[0], up[1])), lowest


def forces(angle, robot=None):
    """Pull on both latch ears together, push of the saddle, torque on both arms together, with the robot clear of the carpet."""
    robot = D["mass_lb"] if robot is None else robot
    up = hang(robot=robot)[0]
    c = pose(angle)
    chain, weight = (robot + CAGE) * up, -CAGE * up
    o = c["base"] + c["u"] * c["latch"]
    m = cross(c["eye"] - o, chain) + cross(c["cg"] - o, weight)
    at = c["u"] * ((V(*(c["prop"] or J["saddle"])) - o) @ c["u"])
    saddle = -m / cross(at, c["n"])
    ears = saddle + (chain + weight) @ c["n"]
    slide = abs((chain + weight) @ c["u"])
    return dict(ears=ears, saddle=saddle, torque=abs(cross(c["pin"] - V(*J["pivot"]), ears * c["n"])), slide=slide, grip=slide / (abs(ears) + abs(saddle)), lean=math.degrees(c["lean"]))


def worst():
    """Largest values over the part of the pull where the robot can already be off the carpet."""
    f = [forces(a) for a in np.linspace(0, J["out"] * 0.45, 24)]
    return {k: max(q[k] for q in f) for k in ("ears", "saddle", "torque")}


if __name__ == "__main__":
    _, tilt, low = hang()
    print(f"hangs {abs(tilt):.1f} deg off level, clear of the carpet by", {k: round(v, 1) for k, v in low.items()})
    for a in (0, 15, 30, 45, 60):
        print(f"arms {a:3d} deg out:", {k: round(v, 2) for k, v in forces(a).items()})
    print("worst", {k: round(v) for k, v in worst().items()})
