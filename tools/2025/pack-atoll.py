"""Repack 1414's jointed Atoll CAD using the robot packer's environment (README).

Run from the repository root with the reefscape-2025 commit available locally.

    mkdir -p output/atoll
    git show 44327ab3d20a477b2c9b32eddee2caa116b5c380:public/2025/robot.bin > output/atoll/robot.bin
    .venv/bin/python tools/2025/pack-atoll.py

The source uses the same assembly format, but all parts are in the robot frame
at home, and the materials use linear RGB. The bench wants link-local XYZ and sRGB.
"""

import gzip
import json
import struct
import subprocess
import sys
from pathlib import Path

import numpy as np
from scipy.spatial.transform import Rotation

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))
from shared.cad.assembly import Assembly  # noqa: E402
from tools.robots.pack import compact, matrices, shade, simplify, visible  # noqa: E402

INCH = 25.4  # the packer works in millimetres
CORNERS = ["fl", "fr", "rl", "rr"]
LINKS = {
    "base": ["chassis", "bumpers", *(f"{p}_{c}" for p in ("wheel", "module") for c in CORNERS)],
    "stage1": ["stage1"],
    "carriage": ["carriage"],
    "arm": ["arm", "ee_front", "ee_rear"],
    "jawFront": ["jaw_front"],
    "jawRear": ["jaw_rear"],
    "intake": ["intake", "roller_K"],
    "swing": ["intake_swing", "roller_A"],
    "climber": ["climber", "climber_head", "latch_l", "latch_r"],
}


def frames():
    """Use the bench's solved pivots and poses for both packing and visibility."""
    command = ["bun", "tools/robots/config.ts", "src/2025/robots/atoll.ts"]
    config = json.loads(subprocess.check_output(command, cwd=ROOT))
    poses = {name: matrices(pose) for name, pose in config["poses"].items()}
    # Sample open jaws at low and high arm angles and both ends of the fold.
    names = ["load", "L4", "start", "L2", "algae_low", "net", "climb", "pull", "transfer", "floor"]
    # The loaded poses leave travel in the sprung links. Expose the faces
    # behind them at their stops too, keeping the pivots in the floor pose.
    spread = {link: frame.copy() for link, frame in poses["floor"].items()}
    for joint in config["spec"]["joints"]:
        link = joint["id"]
        if link in ("jawFront", "jawRear", "swing"):
            parent = spread[joint["parent"]][:3, :3]
            turn = Rotation.from_rotvec(np.array(joint["axis"]) * joint["max"])
            spread[link][:3, :3] = parent @ turn.as_matrix()
    return matrices(config["zero"]), [poses[name] for name in names] + [spread]


def weight(link, material):
    # Keep the small shafts and wheel profiles. The drive motors and gearboxes
    # inside the bumper can tolerate more error than the exposed mechanisms.
    if material in ("6061 tube", "belt", "flex"):
        return 0.55
    if link == "base" and material in ("black plastic", "black aluminium"):
        return 1.5
    return 0.85 if link in ("arm", "jawFront", "jawRear", "climber") else 1.0


def finish(surface):
    name, rgb, metal, _, alpha = surface.split("|")
    if name == "bumper":
        return "bumper#ffffff"
    if float(alpha) < 0.99:
        kind = "clear"
    elif float(metal) > 0.5:
        kind = "metal"
    elif name in ("tread", "belt", "flex"):
        kind = "rubber"
    elif name == "amber":
        kind = "light"
    else:
        kind = "plastic"

    def srgb(x):
        return round(255 * (12.92 * x if x <= 0.0031308 else 1.055 * x ** (1 / 2.4) - 0.055))

    return kind + "#" + "".join(f"{srgb(float(c)):02x}" for c in rgb.split(","))


def batches(path):
    with gzip.open(path) as src:
        size = struct.unpack("<I", src.read(4))[0]
        for name, surface, count, indices in json.loads(src.read(size)):
            rows = np.frombuffer(src.read(count * 12), "<i2").reshape(-1, 6)
            faces = np.frombuffer(src.read(indices * 4), "<u4").reshape(-1, 3)
            src.read(count + (-count % 4))  # rebake occlusion for each new link
            # Roller names also carry their individual spin axes after '#'.
            yield name.split("#")[0], surface, rows[:, :3] / 10, faces, rows[:, 3:] / 1000


def tread(chassis, corner, vertices):
    # The source decimator left only 5–7 outer vertices per tyre, suspended
    # 5–8 mm above the carpet. Retain the CAD hubs and refit the rubber at
    # the specified diameter and axle centre, using the CAD tread width.
    x, left = chassis["wheel_centres"][CORNERS.index(corner)]
    r = chassis["wheel_diameter"] * INCH / 2
    centre = np.array([x * INCH, r, -left * INCH])
    radius = np.linalg.norm((vertices - centre)[:, :2], axis=1)
    half = np.ptp(vertices[radius > r * 0.7, 2]) / 2
    rings = [(0.3 * r, -half), (r, -half), (r, half), (0.3 * r, half)]
    points = [
        [d * np.cos(a), d * np.sin(a), z]
        for d, z in rings
        for a in np.arange(32) * np.pi / 16
    ]
    a = np.arange(len(points)).reshape(4, -1)
    b, c = np.roll(a, -1, axis=1), np.roll(a, -1, axis=0)
    d = np.roll(c, -1, axis=1)
    faces = np.stack([a, b, d, a, d, c], axis=2).reshape(-1, 3)
    return shade(centre + points, faces), radius < 0.45 * r


def main():
    design = json.loads((ROOT / "src/2025/design.json").read_text())
    zero, views = frames()
    owner = {name: link for link, names in LINKS.items() for name in names}
    parts, fixed = [], []
    seen = set()
    cover = None
    for name, surface, v, f, n in batches(ROOT / "output/atoll/robot.bin"):
        seen.add(name)
        # The shared renderer prints the team number on the cloth.
        material = surface.split("|")[0]
        if material == "bumper mark":
            continue
        link, paint = owner[name], finish(surface)
        if material == "bumper":
            cover = dict(link=link, finish=paint, v=v, f=f)
            fixed.append((link, paint, v, f, n))
            continue
        if name.startswith("wheel_"):
            rubber, hub = tread(design["chassis"], name[6:], v)
            fixed.append((link, paint, *rubber))
            f = f[hub[f].all(axis=1)]
        parts.append(dict(link=link, finish=paint, v=v, f=f, n=n, weight=weight(link, material)))

    if missing := owner.keys() - seen:
        raise ValueError(f"Missing Atoll bodies: {sorted(missing)}")
    if not cover:
        raise ValueError("Missing Atoll bumper cloth")
    # The cover hides the drive, but keep it intact for the shared cloth UVs.
    visible([*parts, cover], views, zero)
    parts = [p for p in parts if len(p["f"])]
    for p in parts:
        compact(p)
    count = sum(len(f) for _, _, _, f, _ in fixed)
    simplify(parts, 60000 - count)
    assembly = Assembly()
    for part in parts:
        if len(part["f"]):
            link = part["link"]
            local = part["v"] - zero[link][:3, 3]
            assembly.add(link, part["finish"], local, part["f"], part["n"])
            count += len(part["f"])
    for batch in fixed:
        assembly.add(*batch)
    path = ROOT / "public/robots/atoll.bin"
    assembly.save(path)
    print(path.relative_to(ROOT), path.stat().st_size, "bytes", count, "triangles")


if __name__ == "__main__":
    main()
