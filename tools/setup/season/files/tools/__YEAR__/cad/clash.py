"""Do parts run into each other?

python clash.py static     inside the robot as drawn
python clash.py motion     moving bodies along every move between two named poses
"""

import sys
from itertools import permutations

from pose import JOINTS, between, pose_transforms
from robot import build
from solids import *

if __name__ == "__main__":
    if sys.argv[1:] != ["motion"]:
        print(static(build()), "overlaps")
    else:
        s, seen = Scene(build()), {}
        for a, b in permutations(D["poses"], 2):
            for p in between(D["poses"][a], D["poses"][b]):
                for r in s.clashes(pose_transforms(p), bodies=[j["body"] for j in JOINTS.values()]):
                    if not all(any(w in q for w in EXPECT) for q in (r[2], r[4])):
                        seen.setdefault((r[2], r[4]), (r[0], f"{a} to {b}", {k: round(v, 1) for k, v in p.items()}))
        for k, v in seen.items():
            print(*v, *k, sep=" | ")
        print(len(seen), "moving clashes")
