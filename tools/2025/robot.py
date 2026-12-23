"""Pack output/2025/robot-bodies.glb into public/2025/robot.bin.

    .venv/bin/python tools/2025/robot.py [source.glb] [--density=6000]

The source is in metres in the robot frame of design.json (x forward, y left,
z up) with every joint at home and one top-level node per rigid body. The
output keeps the body names and stores vertices as (x, z, -y), the renderer's
y-up frame. Each surface name carries the CAD material:

    name|linear r,g,b|metalness|roughness|alpha

Bodies that hold several rollers are split so that each one can spin. Their
names become `body#n@x,y,z`, where the point is on the roller's axis.
"""

import sys
from pathlib import Path

import numpy as np

from meshes import Glb, Pack, pieces, simplify, weld

BODIES = {
    "chassis", "stage1", "carriage", "arm", "ee_wheels_front", "ee_wheels_rear",
    "intake", "intake_swing", "climber", "climber_head", "bumpers",
    *(f"latch_{k}" for k in ("il", "ol", "ir", "or")),
    *(f"roller_{k}" for k in ("A", "B", "C", "K1", "K2", "K3", "I1", "I3", "T", "U")),
    *(f"{part}_{corner}" for part in ("module", "wheel") for corner in ("fl", "fr", "rl", "rr")),
}  # fmt: skip


def turn(v):
    """Robot frame to the renderer's y-up frame."""
    return np.c_[v[:, 0], v[:, 2], -v[:, 1]]


# Bodies that hold several rollers, with the source axis they turn about.
ROLLERS = {
    "ee_wheels_front": 2,
    "ee_wheels_rear": 2,
    **{b: 1 for b in BODIES if b.startswith("roller_")},
}


def rollers(solids, axis):
    """Group solids around the shafts and tubes that run along one axis."""
    flat = [i for i in range(3) if i != axis]
    centre = np.array([(p.min(0) + p.max(0)) / 2 for p, _, _ in solids])
    length = np.array([np.ptp(p[:, axis]) for p, _, _ in solids])
    shafts = []
    for i in np.argsort(-length):
        if length[i] < 0.6 * length.max():
            break
        if all(np.linalg.norm(centre[i][flat] - c[flat]) > 0.013 for c in shafts):
            shafts.append(centre[i])
    owner = [min(range(len(shafts)), key=lambda k: np.linalg.norm(c[flat] - shafts[k][flat])) for c in centre]
    for k, shaft in enumerate(shafts):
        yield shaft, [s for s, o in zip(solids, owner) if o == k]


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    flags = dict(a[2:].split("=") for a in sys.argv[1:] if a.startswith("--"))
    source = args[0] if args else "output/2025/robot-bodies.glb"
    density = float(flags.get("density", 6000))
    if Path("tools/2025/design.json").stat().st_mtime > Path(source).stat().st_mtime:
        # The renderer poses each body relative to `home` in design.json.
        print("WARNING: design.json is newer than", source, "- export the CAD again first")
    glb = Glb(source)
    pack = Pack()
    before, seen, loose = 0, set(), {}
    for path, _, mesh, world in glb.walk():
        body = next((p for p in path if p in BODIES), None)
        if body is None:
            raise SystemExit(f"{'/'.join(path)} is outside every known body")
        seen.add(body)
        for material, v, f in glb.mesh(mesh):
            before += len(f)
            v = (np.c_[v, np.ones(len(v))] @ world.T)[:, :3]
            (r, g, b), metal, rough, alpha = glb.colour(material)
            name = glb.json["materials"][material].get("name", "part") if material >= 0 else "part"
            surface = f"{name}|{r:.3f},{g:.3f},{b:.3f}|{metal:.2f}|{rough:.2f}|{alpha:.2f}"
            if body in ROLLERS:
                loose.setdefault(body, []).extend((p, q, surface) for p, q in pieces(*weld(v, f)))
                continue
            v, f = simplify(v, f, density, smallest=0.006)
            pack.add(body, surface, turn(v), f)
    for body, solids in loose.items():
        for n, (axis, group) in enumerate(rollers(solids, ROLLERS[body])):
            x, y, z = turn(axis[None])[0]
            name = f"{body}#{n}@{x:.4f},{y:.4f},{z:.4f}"
            print(name)
            for p, q, surface in group:
                p, q = simplify(p, q, density, smallest=0.006)
                pack.add(name, surface, turn(p), q)
    missing = BODIES - seen
    if missing:
        print("Missing bodies:", ", ".join(sorted(missing)))
    print(before, "source triangles")
    pack.write("public/2025/robot.bin")


if __name__ == "__main__":
    main()
