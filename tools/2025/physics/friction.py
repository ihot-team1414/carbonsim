"""Coulomb friction for every contact, added on top of MuJoCo's frictionless contact forces.

MuJoCo's own friction is a convex relaxation: a surface that slips fast also gets a larger normal
force. A roller intake is nothing but fast slip, so that model squeezed the coral several times
harder than the springs allow. Here the engine solves the normal forces only, and friction is the
textbook rule: mu N against the slip. Gripping wheels also get a stick spring, so a held coral stays put.
"""

import math

import mujoco
import numpy as np
from numba import njit

V0 = 0.03  # m/s of slip at which friction is about 70% developed
KT, CT = 9000.0, 14.0  # stick spring and damper of one wheel tread, N/m and N s/m
ROLL = 0.0045  # rolling resistance arm on carpet, m


@njit(cache=True)
def _apply(n, geom, pos, frame, adr, force, body, xipos, cvel, com, axle, along, belt, mu, mode, hand, kind, coral, mass, dt, disp, stamp, step, xfrc, load, scrub):
    load[:] = 0
    active = 0
    for i in range(n):
        if adr[i] >= 0 and force[adr[i]] > 0 and (coral[geom[i, 0]] or coral[geom[i, 1]]):
            active += 1
    if not active:
        return
    lim = 0.35 * mass / dt / active  # keeps the explicit step from overshooting
    for i in range(n):
        if adr[i] < 0:
            continue
        N = force[adr[i]]
        g1, g2 = geom[i, 0], geom[i, 1]
        if N <= 0 or not (coral[g1] or coral[g2]):
            continue
        s = 1.0
        if coral[g1] and not coral[g2]:
            g1, g2, s = g2, g1, -1.0
        b1, b2 = body[g1], body[g2]  # b2 carries the coral
        p = pos[i]
        nrm = s * frame[i, :3]
        v = np.zeros(3)
        w2 = np.zeros(3)
        for b, sg in ((b1, -1.0), (b2, 1.0)):
            r = p - com[b]
            w, l = cvel[b, :3], cvel[b, 3:]
            v[0] += sg * (l[0] + w[1] * r[2] - w[2] * r[1])
            v[1] += sg * (l[1] + w[2] * r[0] - w[0] * r[2])
            v[2] += sg * (l[2] + w[0] * r[1] - w[1] * r[0])
        if belt[g1] != 0:
            v -= belt[g1] * along[g1]
        v -= nrm * (v @ nrm)
        m = mu[g1]
        load[kind[g1]] += N
        F = np.zeros(3)
        if mode[g1] == 1:  # angled free rollers push only along their own axis
            y = axle[g1]
            t = np.array((nrm[1] * y[2] - nrm[2] * y[1], nrm[2] * y[0] - nrm[0] * y[2], nrm[0] * y[1] - nrm[1] * y[0]))
            d = y + hand[g1] * 0.95 * t
            d /= math.sqrt(d @ d)
            u = v @ d
            c = min(m * N / math.sqrt(u * u + V0 * V0), lim)
            F = -c * u * d
        elif mode[g1] == 2 and stamp[g1] != step:  # wheel tread that can stick
            if stamp[g1] != step - 1:
                disp[g1] = 0.0
            stamp[g1] = step
            q = disp[g1] + v * dt
            q -= nrm * (q @ nrm)
            F = -KT * q - CT * v
            f = math.sqrt(F @ F)
            if f > m * N:
                F *= m * N / f
                q = -(F + CT * v) / KT
                k = math.sqrt(q @ q)
                if k > 2 * m * N / KT:
                    q *= 2 * m * N / KT / k
            disp[g1] = q
        else:
            u = math.sqrt(v @ v)
            c = min(m * N / math.sqrt(u * u + V0 * V0), lim)
            F = -c * v
        if kind[g1] == 3:
            u = math.sqrt(v @ v)
            ax = abs(v @ axle[g1])
            scrub[g1, 0] += ax * dt
            scrub[g1, 1] += u * dt
            scrub[g1, 2] += abs(F @ v) * dt
            scrub[g1, 3] = max(scrub[g1, 3], N)
        for b, sg in ((b2, 1.0), (b1, -1.0)):
            r = p - xipos[b]
            xfrc[b, 0] += sg * F[0]
            xfrc[b, 1] += sg * F[1]
            xfrc[b, 2] += sg * F[2]
            xfrc[b, 3] += sg * (r[1] * F[2] - r[2] * F[1])
            xfrc[b, 4] += sg * (r[2] * F[0] - r[0] * F[2])
            xfrc[b, 5] += sg * (r[0] * F[1] - r[1] * F[0])
        if kind[g1] == 6:
            w = cvel[b2, :3]
            k = ROLL * N / math.sqrt(w @ w + 1.0)
            xfrc[b2, 3] -= k * w[0]
            xfrc[b2, 4] -= k * w[1]


class Friction:
    """Call after every mj_step. Reads this step's normal forces, writes the friction for the next one."""

    def __init__(self, m, d, kinds=None, mass=0.65):
        n = m.ngeom
        names = [m.geom(i).name for i in range(n)]
        self.m, self.d, self.mass = m, d, mass
        self.coral = np.array([q.startswith("coral") for q in names])
        self.mu = m.geom_friction[:, 0].copy()
        self.mode = np.array([1 if "_vec" in q else 2 if q.startswith("wheel") and not q.startswith("wheelplate") else 0 for q in names])
        self.hand = np.array([1.0 if "_vec+" in q else -1.0 for q in names])
        self.kind = np.zeros(n, int) if kinds is None else np.asarray(kinds)
        self.disp, self.stamp = np.zeros((n, 3)), np.full(n, -9)
        self.load, self.scrub = np.zeros(8), np.zeros((n, 4))
        self.root = m.body_rootid.copy()
        self.belt = np.zeros(n)  # surface speed of a belt along its own x axis, m/s
        self.step = 0

    def __call__(self):
        m, d = self.m, self.d
        c = d.contact
        self.step += 1
        d.xfrc_applied[:] = 0
        if d.ncon == 0:
            self.load[:] = 0
            return
        axle = d.geom_xmat[:, 2::3]
        _apply(d.ncon, np.asarray(c.geom), np.asarray(c.pos), np.asarray(c.frame), np.asarray(c.efc_address), np.asarray(d.efc_force), m.geom_bodyid, d.xipos, d.cvel, d.subtree_com[self.root],
               np.ascontiguousarray(axle), np.ascontiguousarray(d.geom_xmat[:, 0::3]), self.belt, self.mu, self.mode, self.hand, self.kind, self.coral, self.mass, m.opt.timestep, self.disp, self.stamp, self.step, d.xfrc_applied, self.load, self.scrub)
