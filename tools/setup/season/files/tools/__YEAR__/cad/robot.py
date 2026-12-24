"""The whole robot. `python robot.py` builds and exports everything, `--quick` skips the STEP files."""

import sys

import chassis
import example
from base import *


def build():
    r = Asm(f"1414-{D['season'] % 100}-A-0001 {D['name']}", "chassis")
    for m in (chassis, example):  # add each mechanism here
        m.build(r)
    chassis.bumpers(r)
    return r


if __name__ == "__main__":
    import export

    def finals(robot):
        for name, pose in D["poses"].items():
            yield f"{D['name']} {name}.step", export.posed(robot, pose), ()

    export.run(build(), sys.argv[1:], finals)
