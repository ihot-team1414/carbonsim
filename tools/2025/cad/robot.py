"""Atoll, Team 1414's 2025 robot. `python robot.py` builds and exports everything."""

import sys
import time

import arm
import chassis
import climb
import intake
import lift
from base import *


def build():
    r = Asm("1414-25-A-0001 Atoll", "chassis")
    for m in (chassis, lift, arm, intake, climb):
        t = time.time()
        m.build(r)
        print(f"{m.__name__:8s} {time.time() - t:5.1f} s", flush=True)
    chassis.bumpers(r)
    rise = {"stage1": LIFT / 2, **{b: LIFT for b in ("carriage", "arm", "ee_front", "ee_rear", "jaw_front", "jaw_rear")}}
    r.items = [(i, shift(z=rise[i.body]).Multiplied(t) if i.body in rise else t) for i, t in r.items]
    return r


if __name__ == "__main__":
    import export

    export.run(build(), sys.argv[1:])
