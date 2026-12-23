"""Check the engine against sums that can be done by hand before trusting it on the robot."""

import math

import mujoco
import numpy as np
from friction import Friction
from model import *


def world(body, opt=""):
    x = Xml()
    x('<mujoco><compiler angle="radian" inertiafromgeom="auto"/><option timestep="0.00025" integrator="implicitfast" ' + opt + "/><worldbody>")
    body(x)
    x("</worldbody></mujoco>")
    m = mujoco.MjModel.from_xml_string("\n".join(x.out))
    d = mujoco.MjData(m)
    mujoco.mj_forward(m, d)
    return m, d, Friction(m, d)  # no rolling resistance here, so the sums stay simple


def coral(x, pos, quat, mass=1.45):
    m, a, b = mass * 0.45359, R_CORAL * IN, 2 * IN
    x(f'<body name="c" pos="{f(*[p * IN for p in pos])}" quat="{f(*quat)}"><freejoint/><inertial pos="0 0 0" mass="{m}" diaginertia="{f(*[m * (3 * (a * a + b * b) + (L_CORAL * IN) ** 2) / 12] * 2, m * (a * a + b * b) / 2)}"/>')
    x(f'<geom name="coral" type="cylinder" size="{f(a, L_CORAL * IN / 2)}" friction="0.3 0 0" {HARD} contype="1" conaffinity="1" condim="1"/></body>')


FLAT = (math.sqrt(0.5), math.sqrt(0.5), 0, 0)  # axis along y


def slide(mu=0.45, v=2.0):
    """Pushed along its own axis the coral slides: stopping distance v^2 / 2 mu g."""
    m, d, fr = world(lambda x: (x.geom("p", "plane", (400, 400, 4), mu=mu, surf=CARPET), coral(x, (0, 0, 2.25), FLAT)))
    d.qvel[1] = v
    while d.time < 2:
        mujoco.mj_step(m, d)
        fr()
    return d.qpos[1], v * v / (2 * mu * 9.81)


def ramp(mu=0.3):
    """A hollow cylinder rolling down a slope: a = g sin(t) / (1 + k), k = I / m r^2."""
    t = math.radians(10)
    m, d, fr = world(lambda x: (x.geom("p", "plane", (400, 400, 4), mu=mu, surf=CARPET), coral(x, (0, 0, 2.25), FLAT)), f'gravity="{9.81 * math.sin(t)} 0 {-9.81 * math.cos(t)}"')
    while d.time < 0.5:
        mujoco.mj_step(m, d)
        fr()
    k = (2.25**2 + 2.0**2) / 2 / 2.25**2
    return d.qvel[0], 9.81 * math.sin(t) / (1 + k) * 0.5


def bounce(surf, v=3.0):
    """Restitution of a coral thrown squarely at a surface."""
    m, d, fr = world(lambda x: (x.geom("p", "box", (2, 20, 20), (-2 - 2.25 - 1, 0, 0), mu=0.3, surf=surf), coral(x, (0, 0, 0), FLAT)), 'gravity="0 0 0"')
    d.qvel[0] = -v
    while d.time < 0.2:
        mujoco.mj_step(m, d)
        fr()
    return d.qvel[0] / v


def climb(cloth, silicone=1.0, load=20.0):
    """Roller A pressed on a coral sitting against a wall. Hand sum: climbs when the net force is up."""
    A = np.array((1.79, 2.33)) * 2.9 / 2.94
    u = -A / np.linalg.norm(A)

    def body(x):
        x.geom("p", "plane", (400, 400, 4), mu=0.45, surf=CARPET)
        for i in range(12):
            x.geom(f"w{i}", "box", (2, 0.5, 6), (-4.25, i - 5.5, 6), mu=cloth, surf=FOAM)
        coral(x, (0, 0, 2.25), FLAT)
        x(f'<body name="A" pos="{f(A[0] * IN, 0, (2.25 + A[1]) * IN)}"><joint name="s" type="slide" axis="{f(u[0], 0, u[1])}" damping="60"/><inertial pos="0 0 0" mass="1.5" diaginertia="0.01 0.01 0.01"/>')
        roller(x, "R", (0, 0), [("sleeve", -6, 6, 0.6875)], {"silicone": silicone, "flex": 1, "belt": 1}, -1)
        x("</body>")

    m, d, fr = world(body)
    dof = m.jnt_dofadr[m.joint("R").id]
    s = m.jnt_dofadr[m.joint("s").id]
    top = 0
    while d.time < 0.4:
        d.qfrc_applied[s] = load * LB + d.qfrc_bias[s]
        d.qfrc_applied[dof] = np.clip(0.5 * (60 - d.qvel[dof]), -3, 3)
        mujoco.mj_step(m, d)
        fr()
        top = max(top, d.qpos[2] / IN - 2.25)
    c, z = -u[0], -u[1]
    fr = min(cloth * c / (1 - cloth * z), silicone)
    net = load * (fr + fr * c - z) - 1.45
    return round(top, 2), round(net, 1)


if __name__ == "__main__":
    print("slide, m: engine %.3f, hand %.3f" % slide())
    print("roll down 10 deg, m/s: engine %.3f, hand %.3f" % ramp())
    for n, s in (("bumper foam", FOAM), ("carpet", CARPET), ("plate", HARD)):
        print(f"bounce off {n}: {bounce(s):.2f} of the speed comes back")
    print("old intake, coral against a wall: cloth friction, rise in 0.4 s (in), hand sum of upward force (lb)")
    for mu in (0.15, 0.3, 0.45, 0.55, 0.65, 0.8):
        print("  ", mu, *climb(mu))
