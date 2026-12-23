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


b = M["bodies"]
lb = lambda *k: sum(b[x]["lb"] for x in k if x in b)
arm = lb("arm", "ee_wheels_front", "ee_wheels_rear")
carriage, stage = lb("carriage"), lb("stage1")
cassette = lb("intake", "intake_swing", *[f"roller_{k}" for k in ("A", "B", "C", "K1", "K2", "K3")])
robot = M["robot_lb"] + M["bumpers_lb"] + 13  # battery

# 1 elevator: hard stop from full speed with an algae held out on the arm
g = 1.2
F = g * (arm + 1.5 + carriage)
Mx = F * (73 - 41) + g * stage * 15
case("Stage 1 uprights, fore-aft", f"1.2 g stop at full height, {F:.0f} lb at 73 in", Mx / 2 / T21_16[2], Y_TUBE, F * 32**3 / (3 * E_AL * 2 * T21_16[1]), "two 2x1x1/16, strong axis")
case("Stage 1 uprights, sideways", f"1.2 g stop at full height, {F:.0f} lb", F / 2 * 32 / 2 / T12_16[2], Y_TUBE, F * 32**3 / (24 * E_AL * T12_16[1]), "portal with plugged crossbars")
Mb = F * 73 + g * stage * 52 + g * 6 * 21
case("Mast sway braces", "same sideways stop, whole overturning moment in the braces", Mb / (2 * 8.0) / (10.85 / 11.6) / T11_16[0], Y_TUBE, None, "axial, one 1x1x1/16 a side")
Ma = 2.5 * (arm + 1.5) * 16
case("WCP 3/4 in bearings", "arm and algae stopping at 2.5 g, 16 in off the pivot", Ma / 5.8 / 2, 280, None, "lb per bearing against its static rating")
Fl = (2 * (arm + carriage + 3.3) + stage) * (1 + 14 / 9.8)
case("#25H lift chain", f"14 m/s2 lift with coral and algae on one chain only, {Fl:.0f} lb", Fl, 1050, None, "lb against ultimate; normally shared by two")

# 2 arm
Fp = 3 * (arm + 1.5)
T = 100 * 1.18 * 8.851 * 0.8
chain = T / 2.87
case("Arm pivot axle, held both ends", f"3 g shock plus {chain:.0f} lb chain pull", (Fp / 2 * 1.6 + chain * 2.1 * 5.0 / 7.1) / AXLE[2], 40000, None, "1 in x 1/8 wall 6061-T6")
case("#35 arm chain", f"80 A stall, {T:.0f} in-lb on 48T", chain, 2100, None, "lb against ultimate tensile")
case("Arm plates at the pivot", "same torque, bending in the plane of two pocketed plates", T / (2 * 0.25 * 4.6**2 / 6 * 0.35), Y_AL, None, "35% of the section left after pocketing")

# 3 intake
side, head = 200.0, 300.0
HEX = (0.0037, 0.0147)  # 1/2 in hex with a 0.2 in bore: I, Z
Y_7075 = 73000
CHEEK = 0.55  # share of a pocketed plate that is left at its weakest section
case("Wall roller shaft, hard coral hit", "1.45 lb coral at 15 ft/s stopped in 0.4 in, 350 lb over three shafts", 350 / 3 * 11.0 / 4 / HEX[1], Y_7075, 350 / 3 * 11.0**3 / (48 * E_AL * HEX[0]), "1/2 in hex 7075, held at both ends and by the centre link")
case("Intake cheeks, sideways", "50 lb sideways at the lowest roller", 25 * 12.7 / (2.2 * 0.25**2 / 6), Y_AL, 25 * 12.7**3 / (3 * E_AL * 2.2 * 0.25**3 / 12), "two 1/4 in cheeks as 12.7 in cantilevers below the ladder; springs back")
case("Intake cheeks, sideways and hard", "110 lb sideways at the lowest roller", 55 * 12.7 / (2.2 * 0.25**2 / 6), Y_AL, 55 * 12.7**3 / (3 * E_AL * 2.2 * 0.25**3 / 12), "the plate starts to bend here, before the towers do")
case("Intake ladder, sideways", "200 lb at roller C", side / 2 * 2.6 / 2 / T11_16[2], Y_TUBE, None, "2x1 and 1x1 cross tubes, moment shared by two joints")
case("Front roller arms, sideways", "60 lb sideways on roller A", 60 / 2 * 7.9 / (1.7 * 0.25**2 / 6), Y_AL, 60 / 2 * 7.9**3 / (3 * E_AL * 1.7 * 0.25**3 / 12), "two 1/4 in aluminium arms as cantilevers from roller C")
case("Intake pivot axle", "300 lb head-on, both sides", head / 2 * 1.75 / AXLE[2], 40000, None, "1 in x 1/8 wall 6061-T6 clamped through the beam")
web = 0.25 * 4.6**2 / 6 * CHEEK
case("Intake tower, head-on", "300 lb at the pivot", head / 2 * 12.3 / (T21_16[2] + web), Y_TUBE, None, "2x1x1/16 post plus the 1/4 in gusset that runs down to the side rail")
case("Intake tower to rail screws", "300 lb at the pivot", head / 2 * 13.2 / 2.0 / 2, SCREW, None, "lb per 10-32, four through the gusset into the rail")
case("Intake tower, sideways", "200 lb at the pivot", side / 2 * (13 - 6) / T12_16[2], Y_TUBE, side / 2 * 7**3 / (3 * E_AL * T12_16[1]), "2x1x1/16 posts tied by the cross tube and its corner gussets")

# 4 climb, everything at twice the static hang
W = robot
Fh = 2 * 259 * W / 145 / 2  # per side, normal to the cage pipe
Tq = Fh * 7.91 * 0.36  # pipe force is 21 deg off the arm at rest
Tmax = Fh * 7.91 * 0.84  # worst point in the swing
case("Climber arm at the hub", f"2x hang, {Fh:.0f} lb a side at the worst angle", Tmax / (0.25 * 2.9**2 / 6 * 0.6), Y_AL, None, "1/4 in plate, 1 in bore removed")
case("Climber pivot tube", f"{Tmax:.0f} in-lb a side", Tmax * 0.5 / (2 * AXLE[1]), 0.58 * Y_4130, None, "1 in x 1/8 wall 4130 in torsion")
case("Climber jackshaft, lifting", f"1.25x hang, {2 * Tmax / 2 * 1.25 / 4:.0f} in-lb, both sides through one end", 16 * (2 * Tmax / 2 * 1.25 / 4) / (math.pi * 0.5**3), 58000, None, "1/2 in hex, 1144 or 4340 steel, shear")
case("Climber jackshaft, on the ratchet", "2x hang, one side carried across to the ratchet", 16 * (Tmax / 4) / (math.pi * 0.5**3), 58000, None, "shear")
case("#35 climber chain", "2x hang on 48T", Tmax / 2.87, 2100, None, "lb a side against ultimate tensile")
case("Climber saddle", "2x hang on two pipes 6 in apart", 2 * 300 * W / 145 / 2 * 1.5 / AXLE[2], 40000, None, "1 in x 1/8 wall 6061-T6 on a 9 in span")
plate_z = 0.25 * 0.95**2 / 6
case("Climber latch head plate", f"2x hang, {Fh:.0f} lb a side", Fh * 1.3 / plate_z, Y_AL, None, "1/4 in aluminium, was steel")
case("Climber tower bolts", "2x hang, eight 10-32 a side", Fh * 21 / (8 * 3.2), SCREW, None, "lb per screw, single shear")

# 5 frame
case("Side rail, bumper hit", "600 lb between the swerve module and the first cross rail", 600 * 11.3 / 8 / T12_16[2], Y_TUBE, None, "2x1x1/16, 11.3 in span, ends fixed")
case("Front rail, bumper hit", "600 lb at mid-span of the 19.5 in rail", 600 * 19.5 / 8 / punched(rect(2, 1, 0.125), 1, 0.125)[2], Y_TUBE, None, "2x1x1/8, ends fixed, bellypan ignored")


def stability():
    """Static tip limit: deceleration that lifts a wheel, by elevator height."""
    out = []
    home = {k: (v["lb"], v["cg"][2]) for k, v in b.items()}
    for name, dz in (("docked", 0.0), ("L3", 21.9), ("L4", 53.6)):
        m = z = 0.0
        for k, (w, h) in home.items():
            rise = dz / 2 if k == "stage1" else dz if k in ("carriage", "arm", "ee_wheels_front", "ee_wheels_rear") else 0
            m, z = m + w, z + w * (h + rise)
        m, z = m + 3.5 + 1.5, z + 3.5 * 4 + 1.5 * (10.5 + dz)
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
