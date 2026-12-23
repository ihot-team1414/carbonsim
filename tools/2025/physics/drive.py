"""What the driver does once a coral is aboard. Each returns chassis acceleration (ahead, left, turn) in m/s2 and rad/s2.

The carpet gives about 1.1 g to four MK5n modules, so 10 m/s2 is a full-effort stop, launch or cut.
"""

import math

G = 10.0


def cruise(t, s):
    return 0.0, 0.0, 0.0


def brake(t, s):
    """Slam the brakes the moment the coral is off the carpet."""
    return (-G if s.vx > 0.03 else 0.0), 0.0, 0.0


def reverse(t, s):
    """Full reverse: brake, then back away at speed."""
    return (-G if s.vx > -4.0 else 0.0), 0.0, 0.0


def launch(t, s):
    """Hold the accelerator down."""
    return (G if s.vx < 4.8 else 0.0), 0.0, 0.0


def left(t, s):
    """Cut hard left while still rolling forward."""
    return (-0.5 * G if s.vx > 0.5 else 0.0), (0.87 * G if s.vy < 4.0 else 0.0), 0.0


def right(t, s):
    return (-0.5 * G if s.vx > 0.5 else 0.0), (-0.87 * G if s.vy > -4.0 else 0.0), 0.0


def spin(t, s):
    """Spin 270 deg at up to 540 deg/s while slowing down, then stop."""
    turn = 45.0 if s.om < 9.4 and t < 0.5 else -45.0 if t >= 0.5 and s.om > 0.05 else 0.0
    return (-0.6 * G if s.vx > 0.3 else 0.0), 0.0, turn


def turn_and_go(t, s):
    """The usual cycle: brake, spin half a turn, drive back to the reef, stop there."""
    if t < 0.35:
        return (-G if s.vx > 0.2 else 0.0), 0.0, (45.0 if s.om < 9.0 else 0.0)
    if t < 0.55:
        return -0.3 * G if s.vx > -0.5 else 0.0, 0.0, 0.0
    if t < 1.15:
        return (-G if s.vx > -4.5 else 0.0), 0.0, (-45.0 if s.om > 0.3 else 0.0)
    return (G if s.vx < -0.05 else 0.0), 0.0, 0.0


def shuffle(seed):
    """A new full-effort direction every 0.15 s: worse than any driver."""
    import random

    r = random.Random(seed)
    moves = [(r.uniform(-math.pi, math.pi), r.uniform(0.6, 1.0) * G, r.uniform(-30, 30)) for _ in range(40)]

    def f(t, s):
        a, m, w = moves[min(39, int(t / 0.15))]
        ax, ay = m * math.cos(a), m * math.sin(a)
        if abs(s.vx + ax * 0.02) > 4.8:
            ax = -ax
        if abs(s.vy + ay * 0.02) > 4.8:
            ay = -ay
        return ax, ay, (w if abs(s.om + w * 0.02) < 9 else -w)

    return f


def go_to(x, y, yaw, a=8.5, v=4.4, w=8.0, al=40.0):
    """Drive to a pose in the starting frame (m, rad), turning on the way, as fast as the carpet allows."""
    def f(t, s):
        dx, dy, dth = x - s.q("bx"), y - s.q("by"), yaw - s.q("yaw")
        d = math.hypot(dx, dy)
        sp = min(v, math.sqrt(2 * a * d)) if d > 0.004 else 0.0
        ux, uy = (dx / d, dy / d) if d > 1e-6 else (0.0, 0.0)
        ex, ey = (sp * ux - s.world[0]) / 0.03, (sp * uy - s.world[1]) / 0.03
        k = min(1.0, G / max(1e-9, math.hypot(ex, ey)))
        wd = math.copysign(min(w, math.sqrt(2 * al * 0.8 * abs(dth))), dth) if abs(dth) > 0.003 else 0.0
        c, q = math.cos(s.q("yaw")), math.sin(s.q("yaw"))
        ax, ay = ex * k, ey * k
        return ax * c + ay * q, -ax * q + ay * c, max(-al, min(al, (wd - s.om) / 0.02))

    return f


MOVES = {f.__name__: f for f in (cruise, brake, reverse, launch, left, right, spin, turn_and_go)}
