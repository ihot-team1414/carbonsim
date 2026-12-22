"""Pack the official FE-2025 field into public/2025/field.bin.

    .venv/bin/python tools/2025/field.py [output/2025/cots/field.glb]

The source is FIRST's FE-2025 STEP triangulated in metres, with x along the
field, z of the glTF pointing down and y toward the scoring table. Assemblies
that repeat on the field are stored once in their own frame:

    reef     origin at the Reef centre, +x toward the Barge
    station  origin at the panel centre of the blue, -z corner
    wall     origin at the middle of the blue Alliance Wall
    rail     the -z guardrail with the red Processor
    cage     one deep Cage, origin on the carpet below it
    chain    the chain that holds it, same origin
    barge    truss, nets, dividers and legs
"""

import math
import re
import sys

import numpy as np

from meshes import Glb, Pack, simplify

INCH = 0.0254
FASTENERS = re.compile(
    r"rivet|nylock|Configurable Bolt|flat_phil|round_hex|hex_\.|washer|pin_quick|clinchnut|"
    r"shoulder_|Zinc-Plated|clinch|FE-00045|FE-00046|FE-00054|Trip Tape|GE-25501|GE-25500",
    re.I,
)
# Material index in the source to a surface the renderer knows.
SURFACE = {1: "rail", 2: "pole", 3: "steel", 5: "steel", 6: "steel", 7: "steel", 8: "black",
           9: "mesh", 10: "steel", 13: "black", 16: "black", 0: "panel"}  # fmt: skip
CLEAR = {"FE-00008", "FE-00009", "FE-00010", "FE-00044", "GE-25009", "GE-25021", "GE-25020",
         "GE-25017", "GE-25022"}  # fmt: skip


def surface(name, material):
    if name in CLEAR or name.startswith("FE-00004-01"):
        return "glass"
    if name.startswith("GE-25301"):
        return "pipe"
    if name.startswith(("GE-25306", "GE-25307")):
        return "alliance"
    if name.startswith(("GE-25302", "GE-25313", "GE-25315", "GE-25316", "GE-25311", "GE-25304")):
        return "black"
    if name.startswith("GE-25228"):
        return "net"
    if name.startswith(("GE-25213", "GE-25202", "GE-25201", "GE-25214")):
        return "alliance"
    if name.startswith(("GE-25223", "GE-25222", "GE-25224")):
        return "light"
    if name.startswith("GE-25221"):
        return "panel"
    if name.startswith("3216T41"):
        return "steel"
    if "Vinyl" in name and name.startswith("FE-00083"):
        return "tag"
    if name.startswith(("GE-25207", "GE-25208", "GE-25209", "GE-25210", "GE-25211")):
        return "sign"
    if name.startswith(("GE-25007", "GE-25008")):
        return "panel"
    return SURFACE.get(material, "steel")


def main():
    source = sys.argv[1] if len(sys.argv) > 1 else "output/2025/cots/field.glb"
    glb = Glb(source)
    pack = Pack()
    tilt = math.radians(36.05)
    station = np.array([-312.15 * INCH, 0, -133.05 * INCH])
    inward = np.array([math.sin(tilt), 0, math.cos(tilt)])
    along = np.array([math.cos(tilt), 0, -math.sin(tilt)])
    # Rows of each frame: x out from the panel, y up, z along it.
    station_axes = np.stack([inward, [0, 1, 0], np.cross(inward, [0, 1, 0])])
    assert abs(abs(station_axes[2] @ along) - 1) < 1e-9
    for path, name, mesh, world in glb.walk():
        top = path[1]
        if FASTENERS.search(name):
            continue
        for material, v, f in glb.mesh(mesh):
            p = np.c_[v, np.ones(len(v))] @ world.T
            # glTF (x, y, z) to field (x, -z, y), centred on the carpet.
            p = np.c_[p[:, 0], -p[:, 2], p[:, 1]]
            mid = (p.min(0) + p.max(0)) / 2
            kind = surface(name, material)
            density = 700
            if top == "NAUO55":
                # Framing hidden inside the base.
                if re.match(r"GE-253(03|04|2\d|3\d)", name):
                    continue
                body, q = "reef", p - [-168.69 * INCH, 0, 0]
                density = 1500 if kind == "pipe" else 700
            elif top == "NAUO54":
                body, q = "station", (p - station) @ station_axes.T
            elif top == "NAUO5":
                body, q = "wall", p - [-345.44 * INCH, 0, 0]
            elif top in ("NAUO7", "NAUO183", "NAUO184"):
                continue
            elif top == "NAUO3" or top in ("NAUO37", "NAUO38", "NAUO39"):
                body, q = "rail", p
            elif top == "NAUO58":
                x, y, z = mid / INCH
                hanging = abs(x) < 5 and y < 61.5 and min(
                    abs(abs(z) - c) for c in (41.44, 84.37, 127.31)
                ) < 5
                if hanging:
                    # One deep Cage stands for all six.
                    if abs(z - 41.44) > 5:
                        continue
                    body = "cage" if y < 28 else "chain"
                    q = p - [0, 0, 41.44 * INCH]
                    density = 2200
                    kind = "alliance" if name.startswith("GE-2520") else "steel"
                else:
                    body, q = "barge", p
                    if kind in ("alliance", "light"):
                        kind = "red" if z > 0 else "blue"
                        if name.startswith(("GE-25223", "GE-25222", "GE-25224")):
                            kind = "light-" + kind
            else:
                continue
            q, f = simplify(q, f, density, smallest=0.02, base=28)
            pack.add(body, kind, q, f)
    pack.write("public/2025/field.bin")


if __name__ == "__main__":
    main()
