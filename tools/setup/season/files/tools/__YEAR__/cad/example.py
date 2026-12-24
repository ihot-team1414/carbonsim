"""Example mechanism: an arm on a hex shaft held at both ends. Read it, copy its habits, then delete it.

What it shows
- a moving body is a sub-assembly with a body name, and design.json says how that body moves
- uprights are box tube with tapped plugs, clamped between the two cross rails
- the shaft runs in a bearing at each end, which supports.py checks
- every part touches something it is bolted to, which loose.py checks
It has no motor, and nobody has checked its strength.
"""

from base import *
from chassis import RAILS

J = D["joints"]["arm"]
PX, _, PZ = J["through"]
Y, TOP = 6.0, PZ - 2.0  # uprights, and where they end below the shaft


def build(asm):
    a = asm.sub("03 Example arm tower", "chassis")
    cheek = hull(disc((-0.6, -4.3), 0.8), disc((0.6, -4.3), 0.8), disc((0, 0), 2.0))
    holes = [(0, 0, 1.125)] + [(x, z, 0.201) for x in (-0.5, 0.5) for z in (-2.37, -3.87)]
    for s in (1, -1):
        beam(a, "0301", "Arm upright", (PX, s * Y, 1.75), (PX, s * Y, TOP), (1, 0, 0), faces=(s, s))
        for x, d in ((RAILS[1] + 0.5, 1), (RAILS[0] - 0.5, -1)):
            screws(a, [(x, s * Y, 2.12)], (d, 0, 0), plate_=1.0)
        if s == 1:
            p = flat("0302", "Bearing plate", cheek, 0.25, AL, holes, pocket=False)
        out = s * (Y + 0.5)
        a.add(p, frame((PX, out, PZ), (0, s, 0), (-s, 0, 0)))  # local Y must point up
        a.add(bearing(), frame((PX, out + s * 0.25, PZ), (0, s, 0)))
        screws(a, [(PX + x, out + s * 0.25, PZ + z) for x, z, _ in holes[1:]], (0, s, 0))
    m = asm.sub("04 Example arm", J["body"])
    half = Y + 0.5 + 0.25 + 0.06
    m.add(shaft(2 * half), frame((PX, -half, PZ), (0, 1, 0)))
    retain(m, (PX, -half, PZ), (PX, half, PZ))
    side = hull(disc((0, 0), 2.2), disc((15, 0), 1.4))
    ties = [(4.0, 0), (9.5, 0), (15.0, 0)]
    p = flat("0401", "Arm side plate", side, 0.25, AL, [(*q, 0.201) for q in ties], slots=[roundhex(0.5)])
    for y in (1.5, -1.25):  # the face each plate starts from, going toward -y
        m.add(p, frame((PX, y, PZ), (0, -1, 0), (1, 0, 0)))
    for x, z in ties:
        post(m, (PX + x, -1.25, PZ + z), (PX + x, 1.25, PZ + z))
    m.add(spacer(2.5), frame((PX, -1.25, PZ), (0, 1, 0)))
    for s in (1, -1):
        gap = Y + 0.5 - 1.5
        m.add(spacer(round(gap, 3)), frame((PX, s * 1.5, PZ), (0, s, 0)))
