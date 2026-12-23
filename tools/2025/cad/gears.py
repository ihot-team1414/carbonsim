"""Do the spur gears mesh? Centre distance of every pair in one plane against the pitch distance.

python gears.py
"""

import re
from itertools import combinations

import numpy as np
from base import *
from export import matrix
from robot import build

if __name__ == "__main__":
    found, bad = [], 0
    for p, t, body, _ in build().walk():
        m = re.search(r"(\d+)T (\d+)DP", f"{p.pn} {p.name}")
        if m and "gear" in p.name.lower():
            q = matrix(t)
            found.append((int(m[1]), int(m[2]), q[:3, 3] / IN, q[:3, 2], body))
    for a, b in combinations(found, 2):
        if a[1] != b[1] or abs(a[3] @ b[3]) < 0.99:
            continue
        d = b[2] - a[2]
        apart, r, want = abs(d @ a[3]), np.linalg.norm(d - a[3] * (d @ a[3])), (a[0] + b[0]) / 2 / a[1]
        if apart < 0.45 and 0.05 < r < want + 0.25:
            bad += abs(r - want) > 0.005
            print(f"{a[0]}T and {b[0]}T on {a[4]}: {r:.3f} in apart, pitch distance {want:.3f}{'' if abs(r - want) < 0.005 else '  WRONG'}")
    print(f"{len(found)} gears, {bad} wrong")
