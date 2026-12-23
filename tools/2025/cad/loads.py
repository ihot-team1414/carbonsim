"""Hand-calc strength and stiffness of the structure, with abusive load cases.

Beam and bolt formulas only, no FEA. Every load is stated so the team can argue with it.
Units: lb, in, psi. Safety factors are on yield. Target: 3 or better, 2 for polycarbonate
parts that are meant to be replaced.
"""

import json
import math
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
OUT = ROOT / "output/2025"
M = json.loads((OUT / "mass.json").read_text())
E_AL, Y_AL = 10.0e6, 35000  # 6061-T6 / 6063-T52 tube is weaker: use 21000 for punched tube
Y_TUBE = 21000
E_ST, Y_4130 = 29.0e6, 63000
E_PC, Y_PC = 0.34e6, 9000
SCREW = 0.0200 * 100000  # 10-32 alloy SHCS root area x shear strength, lb


def rect(b, h, t):
    """Tube outside b wide, h tall in the bending direction: area, I, Z."""
    i = (b * h**3 - (b - 2 * t) * (h - 2 * t) ** 3) / 12
    return b * h - (b - 2 * t) * (h - 2 * t), i, i / (h / 2)


def punched(props, h, t, d=0.196):
    """Knock out one 0.196 in hole row through both faces at the extreme fibre."""
    a, i, _ = props
    i -= 2 * d * t * (h / 2 - t / 2) ** 2
    return a - 2 * d * t, i, i / (h / 2)


def roundtube(od, id_):
    i = math.pi * (od**4 - id_**4) / 64
    return math.pi * (od**2 - id_**2) / 4, i, i / (od / 2)


T21_16 = punched(rect(1, 2, 0.0625), 2, 0.0625)  # 2x1x1/16 bent the strong way
T12_16 = punched(rect(2, 1, 0.0625), 1, 0.0625)  # and the weak way
T21_8 = punched(rect(1, 2, 0.125), 2, 0.125)
T11_16 = punched(rect(1, 1, 0.0625), 1, 0.0625)
AXLE = roundtube(1.0, 0.75)
ROLLER = roundtube(1.25, 1.125)

rows = []


def case(part, load, stress, allow, defl=None, note=""):
    rows.append((part, load, stress, allow, allow / stress if stress else 99, defl, note))


import sys

sys.path.insert(0, str(ROOT / "tools/2025/physics"))
import cage as hangs  # statics of the cage

D = json.loads((ROOT / "tools/2025/design.json").read_text())
b = M["bodies"]
lb = lambda *k: sum(b[x]["lb"] for x in k if x in b)
arm = lb("arm", "ee_front", "ee_rear", "jaw_front", "jaw_rear")
carriage, stage = lb("carriage"), lb("stage1")
cassette = lb("intake", "intake_swing", "roller_A", "roller_K")
robot = M["robot_lb"] + M["bumpers_lb"] + 13  # battery
ALGAE = 1.5

# 1 elevator: hard stop from full speed with an algae held out on the arm
g = 1.2
F = g * (arm + ALGAE + carriage)
Mx = F * (73 - 41) + g * stage * 15
case("Stage 1 uprights, fore-aft", f"1.2 g stop at full height, {F:.0f} lb at 73 in", Mx / 2 / T21_16[2], Y_TUBE, F * 32**3 / (3 * E_AL * 2 * T21_16[1]), "two 2x1x1/16, strong axis")
case("Stage 1 uprights, sideways", f"1.2 g stop at full height, {F:.0f} lb", F / 2 * 32 / 2 / T12_16[2], Y_TUBE, F * 32**3 / (24 * E_AL * T12_16[1]), "portal with plugged crossbars")
Mb = F * 73 + g * stage * 52 + g * 6 * 21
case("Mast sway braces", "same sideways stop, whole overturning moment in the braces", Mb / (2 * 8.0) / (10.85 / 11.6) / T11_16[0], Y_TUBE, None, "axial, one 1x1x1/16 a side")
over = D["arm"]["plane_x"] + 0.5  # arm plane ahead of the elevator plane
Ma = 2.5 * (arm + ALGAE) * 16 + 2.5 * (arm + ALGAE) * over
case("WCP 3/4 in bearings", "arm and algae stopping at 2.5 g, 16 in off the pivot", Ma / 5.8 / 2, 280, None, "lb per bearing against its static rating")
Fl = (2 * (arm + carriage + 3.3) + stage) * (1 + 14 / 9.8)
case("#25H lift chain", f"14 m/s2 lift with coral and algae on one chain only, {Fl:.0f} lb", Fl, 1050, None, "lb against ultimate; normally shared by two")

# 2 arm. The axle is held at x = rear block and front yoke; the arm sits between them
T = 100 * 1.18 * 8.851 * 0.8
chain = T / 2.87
rear, front, hub = 0.62, D["arm"]["plane_x"] + 1.68, D["arm"]["plane_x"]
span = front - rear
sprk = hub - 1.78
bend = lambda P, x: P * (x - rear) * (front - x) / span  # simply supported, load P at x
drop = 3 * (arm + ALGAE)
case("Arm pivot axle, between tower and yoke", f"3 g shock, {drop:.0f} lb, plus {chain:.0f} lb chain pull at an 80 A stall", (bend(drop, hub) + bend(chain, sprk)) / AXLE[2], 40000, None, "1 in x 1/8 wall 6061-T6, held at both ends")
hit, reach = 60.0, 15.0
couple = hit * reach / span  # the pair of forces that stops the arm twisting off its axle
case("Arm axle, end effector hit from the side", f"{hit:.0f} lb fore-aft on the wheels, {reach:.0f} in from the pivot", couple * (front - hub) / AXLE[2], 40000, None, "the case one plate could not take")
yoke = 8.3
Fy = (couple + drop * (hub - rear) / span) / 2
case("Yoke tubes, same side hit", f"{2 * Fy:.0f} lb at the front of the yoke", Fy * yoke / T12_16[2], Y_TUBE, Fy * yoke**3 / (3 * E_AL * T12_16[1]), "two 2x1x1/16 from the carriage, bent the weak way")
twist = Fy * 2 * yoke
case("Arm tower uprights, same side hit", f"{twist:.0f} in-lb handed to the two carriage uprights", twist / 2 / T21_16[2], Y_TUBE, None, "2x1x1/16, strong axis, plates ignored")
spar = rect(2, 2, 0.0625)
case("Arm spar, motor stall", f"{T:.0f} in-lb", T / spar[2], Y_TUBE, T * 7.5**2 / (2 * E_AL * spar[1]), "2x2x1/16 tube on its own, gussets ignored")
case("#35 arm chain", f"80 A stall, {T:.0f} in-lb on 48T", chain, 2100, None, "lb against ultimate tensile")
old = 6 * (hit * reach) / (8.0 * 0.5 * 0.25**2)
case("For comparison: the old single plate, same side hit", f"{hit * reach:.0f} in-lb out of its plane", old, Y_AL, hit * reach * 3.0 / (E_AL * 8.0 * 0.5 * 0.25**3 / 12) * 12, "1/4 in plate, 8 in wide, half pocketed away. Replaced")

# 3 intake
side, head = 200.0, 300.0
HEX = (0.0037, 0.0147)  # 1/2 in hex with a 0.2 in bore: I, Z
Y_7075 = 73000
PZI, K, H, CK = D["joints"]["intake"]["pivot"][1], D["joints"]["intake"]["K"], D["joints"]["intake"]["hinge"], D["joints"]["intake"]["cheek_y"]
case("Intake pivot posts, head-on", "300 lb into the rollers, both posts", head / 2 * (PZI - 3.75) / T21_8[2], Y_TUBE, None, "2x1x1/8 posts, 3.9 in tall, gussets ignored")
case("Intake torque tube", "same hit, plus 90 A on the pivot", math.hypot(head / 2 * (CK - 7.1) / AXLE[2], 2 * 0.5 * 500 / (2 * AXLE[1])), 40000, None, "1 in x 1/8 wall 6061-T6, four bearings")
low = 7.33 - K[1]
case("Intake cheeks, sideways", "50 lb sideways at the lower roller", 25 * low / (1.9 * 0.25**2 / 6), Y_AL, 25 * low**3 / (3 * E_AL * 1.9 * 0.25**3 / 12), f"two 1/4 in cheeks, {low:.1f} in below the main cross tube, was 12.7 in")
case("Lower roller shaft, hard coral hit", "1.45 lb coral at 15 ft/s stopped in 0.4 in, 350 lb over both rollers", 175 * CK * 0.156 / HEX[1], Y_7075, 175 * CK**3 * 0.0093 / (E_AL * HEX[0]), "1/2 in hex 7075, held at both ends and in the middle")
ra = math.dist(D["joints"]["intake"]["A"], H)
case("Front roller arms, sideways", "60 lb sideways on roller A", 60 / 2 * (ra - 3.4) / (1.7 * 0.25**2 / 6), Y_AL, 60 / 2 * (ra - 3.4) ** 3 / (3 * E_AL * 1.7 * 0.25**3 / 12), "two 1/4 in arms below their cross tube")
case("#35 intake chain", "90 A stall, 500 in-lb on 30T", 500 / 1.79, 2100, None, "lb against ultimate tensile")

# 4 climb. Forces come from the cage statics in physics/cage.py, then doubled for shock
w = hangs.worst()
L, S, Tq = 2 * w["ears"], 2 * w["saddle"], 2 * w["torque"]
lever, back = 3.0 - 2.13, 2.13 - 1.45  # pipe to the edge of the load block, and block to the ear pivot
ear = 1.4 * 0.5**2 / 6
case("Latch ear, sharing the load", f"2x hang, {L / 2:.0f} lb on each ear", L / 2 * lever / ear, Y_AL, None, "1/2 in thick, bears on the solid block in the head")
case("Latch ear, one pipe carries everything", f"2x hang, {L:.0f} lb on one ear", L * lever / ear, Y_AL, None, "if only one side has latched")
case("Ear pivot bolt, one pipe carries everything", f"{L * lever / back:.0f} lb", L * lever / back / (2 * math.pi * 0.375**2 / 4), 80000, None, "3/8 in shoulder bolt, double shear")
case("Latch head plates", f"2x hang, {L:.0f} lb through both plates", L / (2 * 0.25 * 2 * 0.9) + L * lever / (2 * 0.25 * 3.0**2 / 6), Y_AL, None, "two 1/4 in plates across the ear pivots, tension and bending")
case("Climber cross tube", f"2x hang, {L:.0f} lb on one side of the head", L * 3.6 * 7.3 / 10.9 / AXLE[2], Y_4130, L * 10.9**3 / (48 * E_ST * AXLE[1]), "1 in x 1/8 wall 4130 on a 10.9 in span")
case("Climber arm at the hub", f"2x hang, {Tq / 2:.0f} in-lb a side", Tq / 2 / (0.25 * 2.9**2 / 6 * 0.6), Y_AL, None, "1/4 in plate, 1 in bore removed")
case("Climber pivot tube", f"{Tq / 2:.0f} in-lb a side", Tq / 2 * 0.5 / (2 * AXLE[1]), 0.58 * Y_4130, None, "1 in x 1/8 wall 4130 in torsion")
case("Climber jackshaft, lifting", f"1.25x hang, {Tq / 2 * 1.25 / 4:.0f} in-lb, both sides through one end", 16 * (Tq / 2 * 1.25 / 4) / (math.pi * 0.5**3), 58000, None, "1/2 in hex, 1144 or 4340 steel, shear")
case("Climber jackshaft, on the ratchet", "2x hang, one side carried across to the ratchet", 16 * (Tq / 2 / 4) / (math.pi * 0.5**3), 58000, None, "shear")
case("#35 climber chain", "2x hang on 48T", Tq / 2 / 2.87, 2100, None, "lb a side against ultimate tensile")
case("Climber saddle", f"2x hang, {S:.0f} lb on two pipes 6 in apart", S / 2 * 3.0 / AXLE[2], 40000, None, "1 in x 1/8 wall 6061-T6 on a 12 in span")
case("Climber tower bolts", "2x hang, eight 10-32 a side", L / 2 * 20 / (8 * 3.2), SCREW, None, "lb per screw, single shear")

# 5 frame
case("Side rail, bumper hit", "600 lb between the swerve module and the first cross rail", 600 * 9.7 / 8 / T12_16[2], Y_TUBE, None, "2x1x1/16, 9.7 in span, ends fixed")
case("Front rail, bumper hit", "600 lb at mid-span, propped by the two intake rails", 600 * 14.2 / 8 / punched(rect(2, 1, 0.125), 1, 0.125)[2], Y_TUBE, None, "2x1x1/8, 14.2 in between the rails, bellypan ignored")


def stability():
    """Static tip limit: deceleration that lifts a wheel, by elevator height."""
    out = []
    home = {k: (v["lb"], v["cg"][2]) for k, v in b.items()}
    for name, dz in (("handover", 0.0), ("L3", D["poses"]["L3"]["Pz"] - D["joints"]["elevator"]["home"]), ("L4", D["poses"]["L4"]["Pz"] - D["joints"]["elevator"]["home"])):
        m = z = 0.0
        for k, (w, h) in home.items():
            rise = dz / 2 if k == "stage1" else dz if k in ("carriage", "arm", "ee_front", "ee_rear", "jaw_front", "jaw_rear") else 0
            m, z = m + w, z + w * (h + rise)
        m, z = m + 3.5 + 1.5, z + 3.5 * 4 + 1.5 * (17.5 + dz)
        out.append((name, z / m, 11.375 / (z / m), 12.375 / (z / m)))
    return out


if __name__ == "__main__":
    out = ["| Part | Load case | Demand | Allowable | Safety factor | Deflection |", "| --- | --- | ---: | ---: | ---: | ---: |"]
    for p, l, s, a, sf, d, n in rows:
        out.append(f"| {p} | {l}. {n} | {s:,.0f} | {a:,.0f} | {sf:.1f} | {'' if d is None else f'{d:.2f} in'} |")
    (OUT / "loads.md").write_text("\n".join(out))
    print("\n".join(out))
    print("| Pose | CG height | Tips sideways at | Tips fore-aft at |\n| --- | ---: | ---: | ---: |")
    for n, z, y, x in stability():
        print(f"| {n} | {z:.1f} in | {y:.2f} g | {x:.2f} g |")
    print("masses", dict(arm=round(arm, 1), carriage=round(carriage, 1), stage=round(stage, 1), cassette=round(cassette, 1), robot=round(robot, 1)))
