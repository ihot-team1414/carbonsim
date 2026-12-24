"""Where every moving body goes for a pose. A pose is {joint: value}; joints left out stay at home.

Joints live in design.json. "turn" rotates about `axis` through `through` (deg), "slide" moves along `axis` (in).
A body may ride on another body: set `parent` to it. Parts are drawn with every joint at home.
"""

from base import *

JOINTS = D["joints"]


def pose_transforms(pose=None):
    pose, done = pose or {}, {}
    unknown = set(pose) - set(JOINTS)
    if unknown:
        raise ValueError(f"no such joint: {sorted(unknown)}")
    by_body = {j["body"]: (n, j) for n, j in JOINTS.items()}

    def at(body):
        if body not in by_body:
            return shift()
        if body not in done:
            n, j = by_body[body]
            v = pose.get(n, j["home"]) - j["home"]
            move = turn(j["through"], j["axis"], v) if j["type"] == "turn" else shift(*[a * v for a in unit(j["axis"])])
            done[body] = at(j["parent"]).Multiplied(move)
        return done[body]

    return {b: at(b) for b in by_body}


def between(a, b, steps=8):
    """Poses from a to b, all joints moving together."""
    full = lambda p: {n: p.get(n, j["home"]) for n, j in JOINTS.items()}
    a, b = full(a), full(b)
    return [{n: a[n] + (b[n] - a[n]) * i / steps for n in a} for i in range(steps + 1)]
