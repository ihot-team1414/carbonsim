"""Print box colliders measured from the CAD, ready to paste into a robot.

    .venv/bin/python tools/robots/boxes.py src/2023/robots/team3494.ts \\
        "arm:BottomArmTube" "base+:MAXPlanetary"

Each argument is a link and a pattern. Every matching part gets a box, turned
about the lateral axis to follow a tube. Add + after the link to join them.
"""

import re
import sys

import numpy as np

from pack import Config, parts

def fit(points):
    """Smallest box over turns about Z, in millimetres and degrees."""
    best = None
    for degrees in np.arange(-45, 45, 0.5):
        c, s = np.cos(np.radians(degrees)), np.sin(np.radians(degrees))
        flat = points[:, :2] @ np.array([[c, -s], [s, c]])
        low, high = flat.min(0), flat.max(0)
        area = np.prod(high - low + 5)
        if best is None or area < best[0] * 0.995 or (area < best[0] and degrees == 0):
            middle = np.array([[c, -s], [s, c]]) @ ((low + high) / 2)
            best = area, degrees, middle, (high - low) / 2
    _, degrees, middle, half = best
    z = points[:, 2]
    return degrees, [*middle, (z.min() + z.max()) / 2], [*half, np.ptp(z) / 2]


def main(path, *wanted):
    config = Config(path)
    items, _ = parts(config)
    for argument in wanted:
        link, pattern = argument.split(":", 1)
        joined = link.endswith("+")
        link = link.rstrip("+")
        found = [(name, v) for _, name, v, _, _ in items if re.search(pattern, name)]
        groups = [("joined", np.vstack([v for _, v in found]))] if joined and found else found
        for name, v in groups:
            degrees, at, half = fit(v - config.zero[link][:3, 3])
            numbers = lambda a: ", ".join(f"{x / 1000:.3f}".rstrip("0").rstrip(".") for x in a)  # noqa: E731
            turn = f", {degrees:g}" if degrees else ""
            print(f"box('{link}', [{numbers(at)}], [{numbers(half)}]{turn}), // {name[-50:]}")


if __name__ == "__main__":
    main(*sys.argv[1:])
