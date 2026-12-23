"""The intake as the physics sees it. `python layout.py` publishes it to design.json, which the CAD reads."""

import json
import math

import numpy as np
from model import IN, LB, ROOT, D

A_ = D["arm"]
ARM = dict(pivot_y=A_["pivot_y"], length=A_["length"], skew=A_["coral_axis_offset"], load=D["poses"]["load"]["arm"])
P = dict(  # floor pose, inches, robot frame. The search in search.py settled these
    px=13.0, pz=7.6,  # pivot, on the front rail
    kx=19.45, kz=1.85, ax=23.6, az=4.8,  # lower roller, front roller on its stop
    hx=19.2, hz=11.04,  # hinge of the front roller arms
    back=18.6, back_top=10.0, hood=7.53, slope=0.28,  # pocket: back plate and hood
    side=6.92, guidex=22.84, cheek=9.4,  # angled side guides, and the cheeks
    A=">f>>>><<", K=">ffff.<f", pitch=2.0,  # wheels right to left. f grips, > pushes left, < pushes right
    press=9.9, rate=0.8, damp=0.15, open=40.0,  # lb at the front roller, N m/rad, N m s/rad, deg
    va=190.0, vk=190.0, carry=0.57, feed=0.47,  # surface speeds in/s; share of it while folding and while handing over
    tilt=4.5, seat=2.15, vfold=700.0, afold=9000.0,  # lean of the cradle, height of the coral above the two rollers, deg/s
    hover=6.0, cap=0.94, duck=40.0, perch=0.025,  # end effector: waits here, closes the lid here, starts down, dwell
)
# end effector, from the slot: robot x, along the coral, away from the arm pivot
EE = dict(rr=A_["jaw"]["rear_wheel"] / 2, rf=A_["jaw"]["front_wheel"] / 2, xr=A_["jaw"]["hinge"][0], cr=A_["jaw"]["hinge"][1], xf=A_["jaw"]["front"][0], cf=A_["jaw"]["front"][1],
          lo=A_["jaw"]["wheel_w"][0], hi=A_["jaw"]["wheel_w"][1], lead=0.25, jaw=A_["jaw"]["press_lb"], jrate=1.0)


def turned(p, o, deg):
    """Turn p about o the way the intake folds: the front goes up."""
    a = math.radians(deg)
    d = np.array(p, float) - o
    return np.array(o, float) + (d[0] * math.cos(a) - d[1] * math.sin(a), d[0] * math.sin(a) + d[1] * math.cos(a))


def make(**k):
    """Layout with the handover worked out: fold until the two rollers form a V, then put the end effector over it."""
    assert not set(k) - set(P), set(k) - set(P)
    o = {**P, **k}
    o["fold"] = 180 - math.degrees(math.atan2(o["az"] - o["kz"], o["ax"] - o["kx"])) + o["tilt"]
    k_, a_, p = np.array((o["kx"], o["kz"])), np.array((o["ax"], o["az"])), (o["px"], o["pz"])
    u = (a_ - k_) / np.linalg.norm(a_ - k_)
    o["armx"], o["zd"] = turned((k_ + a_) / 2 + np.array((u[1], -u[0])) * o["seat"], p, o["fold"])
    o["pz_load"] = o["zd"] - ARM["length"] * math.sin(math.radians(ARM["load"]))
    return o


def publish():
    r = lambda v: round(float(v), 3)
    o = make()
    J = D["joints"]["intake"]
    J.update(home=r(o["fold"]), start=r(o["fold"]), pivot=[r(o["px"]), r(o["pz"])], K=[r(o["kx"]), r(o["kz"])], A=[r(o["ax"]), r(o["az"])], hinge=[r(o["hx"]), r(o["hz"])], plate_x=o["back"], hood=[r(o["hood"]), r(o["slope"])],
             guide=[r(o["guidex"]), r(o["side"])], cheek_y=o["cheek"], wheels=dict(A=o["A"], K=o["K"]), pitch=o["pitch"], press_lb=r(o["press"]), swing_deg=o["open"], surface_in_s=[r(o["va"]), r(o["vk"])])
    D["arm"]["plane_x"] = r(o["armx"])
    D["joints"]["elevator"]["home"] = r(o["pz_load"])
    for k, up in dict(load=0, hover=6).items():
        D["poses"][k]["Pz"] = r(o["pz_load"] + up)
    (ROOT / "tools/2025/design.json").write_text(json.dumps(D, indent=2) + "\n")
    print(f"fold {o['fold']:.1f} deg, arm plane {o['armx']:.2f}, handover at z {o['zd']:.2f}, pivot height {o['pz_load']:.2f}")


if __name__ == "__main__":
    publish()
