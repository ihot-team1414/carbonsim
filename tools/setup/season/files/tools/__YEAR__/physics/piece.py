"""What does each game piece do when the bumper hits it? A first look before drawing an intake (MuJoCo).

python piece.py      reads field.json. Prints how fast and how far each piece leaves the bumper.
Friction and bounce here are guesses. Measure the real piece and change MU, BOUNCE, ROLL and field.json's mass.
tools/2025/physics has a full intake model: rollers with motor limits, sprung arms, thousands of random pickups.
"""

import json
import math
from pathlib import Path

import mujoco

ROOT = Path(__file__).resolve().parents[3]
D = json.loads((ROOT / "tools/__YEAR__/design.json").read_text())
FIELD = json.loads((ROOT / "tools/__YEAR__/field.json").read_text())
IN, MU, BOUNCE, ROLL = 0.0254, 0.45, 0.35, 0.0045  # ROLL: how much carpet slows a rolling piece, metres
Z0, Z1 = (z * IN for z in D["chassis"]["bumper_z"])
WIDE = (D["chassis"]["width_y"] / 2 + D["chassis"]["bumper"]) * IN


def hit(piece, fps, yaw=0.0):
    """Drive the bumper into a resting piece, then brake at 1 g. Returns its top speed (m/s) and the largest gap it opens (m)."""
    r = piece["diameter"] / 2
    if piece["shape"] == "tube":
        geom, turn = f'type="cylinder" size="{r} {piece["length"] / 2}"', f'euler="90 0 {yaw}"'
    else:
        geom, turn = f'type="sphere" size="{r}"', ""
    damp = -math.log(BOUNCE) / math.hypot(math.pi, math.log(BOUNCE))
    m = mujoco.MjModel.from_xml_string(f'''<mujoco><option timestep="0.0005" cone="elliptic" integrator="implicitfast"/>
      <default><geom friction="{MU} 0.004 {ROLL}" condim="6" solref="0.004 {damp:.3f}"/></default><worldbody>
      <geom type="plane" size="20 20 1"/>
      <body name="bumper" mocap="true" pos="0 0 {(Z0 + Z1) / 2}"><geom type="box" size="0.04 {WIDE} {(Z1 - Z0) / 2}"/></body>
      <body name="piece" pos="{0.04 + r + 0.15} 0 {r + 0.0005}" {turn}><freejoint/><geom {geom} mass="{piece["mass"]}"/></body>
      </worldbody></mujoco>''')
    d, v, x, fast, gap, touched = mujoco.MjData(m), fps * 0.3048, 0.0, 0.0, 0.0, False
    while d.time < 3:
        touched = touched or d.ncon > 1 and abs(d.qvel[0]) > 0.05
        if touched:
            v = max(0.0, v - 9.81 * 0.0005)
        x += v * 0.0005
        d.mocap_pos[0][0] = x
        mujoco.mj_step(m, d)
        if touched:
            fast, gap = max(fast, math.hypot(d.qvel[0], d.qvel[1])), max(gap, d.qpos[0] - x - r - 0.04)
    return fast, gap


if __name__ == "__main__":
    if not FIELD["pieces"]:
        print("field.json lists no game pieces yet")
    for p in FIELD["pieces"]:
        top = p["diameter"] / IN
        print(f"{p['name']}: {top:.1f} in tall, bumper from {Z0 / IN:.1f} to {Z1 / IN:.1f} in" + (". It can go under the bumper" if top < Z0 / IN else ""))
        for fps in (5, 10, 15):
            v, gap = hit(p, fps)
            print(f"  hit at {fps:2d} ft/s: leaves at {v / 0.3048:4.1f} ft/s, {gap / 0.3048:4.1f} ft ahead after 3 s if the robot brakes hard")
