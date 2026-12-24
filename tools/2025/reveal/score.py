"""Original soundtrack for the reveal, synthesised here. 120 bpm, D minor, 80 s, cut to the same grid as film.py.

uv run --no-project --with numpy --with scipy --with numba python score.py out.wav
"""

import sys

import numpy as np
from numba import njit
from scipy.io import wavfile
from scipy.signal import butter, fftconvolve, sosfilt

SR, BEAT, BAR = 48000, 0.5, 2.0
LEN = 80.0
N = int(LEN * SR)
rng = np.random.default_rng(1414)
fr = lambda f: f / 30  # film frame to seconds
hz = lambda m: 440 * 2 ** ((m - 69) / 12)


@njit(cache=True)
def svf(x, cut, q):
    """Low-pass state variable filter with a moving cutoff."""
    y = np.empty_like(x)
    a = b = 0.0
    for i in range(len(x)):
        g = np.tan(np.pi * min(cut[i], 20000.0) / 48000)
        k = 1 / q
        h = 1 / (1 + g * (g + k))
        v3 = x[i] - b
        v1 = h * a + g * h * v3
        v2 = b + g * v1
        a, b = 2 * v1 - a, 2 * v2 - b
        y[i] = v2
    return y


def low(x, f, o=2):
    return sosfilt(butter(o, f, "low", fs=SR, output="sos"), x, axis=0)


def high(x, f, o=2):
    return sosfilt(butter(o, f, "high", fs=SR, output="sos"), x, axis=0)


def band(x, a, b, o=2):
    return sosfilt(butter(o, (a, b), "band", fs=SR, output="sos"), x, axis=0)


def tt(d):
    return np.arange(int(d * SR)) / SR


def saw(f, d, phase=0.0):
    """Band-limited saw. f may be a number or an array."""
    n = int(d * SR)
    f = np.full(n, float(f)) if np.isscalar(f) else f[:n]
    dt = f / SR
    p = (phase + np.cumsum(dt)) % 1.0
    y = 2 * p - 1
    a, b = p < dt, p > 1 - dt
    u = p[a] / dt[a]
    y[a] -= u + u - u * u - 1
    u = (p[b] - 1) / dt[b]
    y[b] -= u * u + u + u + 1
    return y


def adsr(d, a=0.005, r=0.05, dec=None, sus=1.0):
    n = int(d * SR)
    t = np.arange(n) / SR
    e = np.minimum(1, t / max(a, 1e-4))
    if dec:
        e *= sus + (1 - sus) * np.exp(-np.maximum(0, t - a) / dec)
    return e * np.clip((d - t) / r, 0, 1)


class Bus:
    def __init__(self):
        self.x = np.zeros((N + SR * 6, 2))

    def add(self, y, t, g=1.0, pan=0.0):
        i = int(round(t * SR))
        if i < 0:
            y, i = y[-i:], 0
        y = y[: len(self.x) - i]
        if y.ndim == 1:
            y = np.stack([y * np.cos((pan + 1) * np.pi / 4), y * np.sin((pan + 1) * np.pi / 4)], 1) * 1.414
        self.x[i : i + len(y)] += y * g


drums, bass, music, pads, fx, wet = [Bus() for _ in range(6)]
kicks = []


def kick(t, g=1.0):
    q = tt(0.42)
    f = 46 + 130 * np.exp(-q / 0.022) + 60 * np.exp(-q / 0.006)
    y = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-q / 0.16)
    y += high(rng.standard_normal(len(q)), 3000) * np.exp(-q / 0.004) * 0.25
    drums.add(np.tanh(1.7 * y) * adsr(0.42, 0.0005, 0.05), t, 0.92 * g)
    kicks.append((t, g))


def snare(t, g=1.0):
    q = tt(0.35)
    n = rng.standard_normal((len(q), 2))
    y = band(n, 900, 9000) * np.exp(-q / 0.085)[:, None] * 0.75
    y += (np.sin(2 * np.pi * 188 * q) * np.exp(-q / 0.06) * 0.7 + np.sin(2 * np.pi * 331 * q) * np.exp(-q / 0.035) * 0.35)[:, None]
    drums.add(np.tanh(1.5 * y), t, 0.50 * g)
    wet.add(y, t, 0.10 * g)


def clap(t, g=1.0):
    q = tt(0.28)
    n = band(rng.standard_normal((len(q), 2)), 1100, 6500)
    e = sum(np.where(q >= d, np.exp(-(q - d) / 0.011), 0) for d in (0, 0.011, 0.023)) * 0.6 + np.where(q >= 0.03, np.exp(-(q - 0.03) / 0.08), 0)
    drums.add(n * e[:, None], t, 0.36 * g)
    wet.add(n * e[:, None], t, 0.08 * g)


def hat(t, g=1.0, open_=False, pan=0.2):
    d = 0.22 if open_ else 0.06
    q = tt(d)
    y = high(rng.standard_normal(len(q)), 7500, 4) * np.exp(-q / (0.075 if open_ else 0.016))
    drums.add(y, t, 0.23 * g, pan)


def tom(t, m, g=1.0, pan=0.0):
    q = tt(0.6)
    f = hz(m) * (1 + 0.6 * np.exp(-q / 0.03))
    y = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-q / 0.17) + band(rng.standard_normal(len(q)), 200, 1500) * np.exp(-q / 0.02) * 0.3
    drums.add(np.tanh(1.4 * y), t, 0.55 * g, pan)
    wet.add(y, t, 0.12 * g, pan)


def boom(t, g=1.0, m=26, d=2.6):
    """Cinematic low hit."""
    q = tt(d)
    f = hz(m) * (1 + 1.6 * np.exp(-q / 0.05))
    y = np.sin(2 * np.pi * np.cumsum(f) / SR) * np.exp(-q / (d * 0.28))
    n = low(rng.standard_normal((len(q), 2)), 700) * np.exp(-q / 0.18)[:, None] * 2.0
    n += band(rng.standard_normal((len(q), 2)), 1500, 7000) * np.exp(-q / 0.05)[:, None] * 0.5
    fx.add(np.tanh(1.8 * y)[:, None] * 0.75 + n * 0.55, t, 0.75 * g)
    wet.add(n, t, 0.35 * g)
    kicks.append((t, 0.9 * g))


def ping(t, g=1.0, m=86, pan=0.0):
    q = tt(1.8)
    y = (np.sin(2 * np.pi * hz(m) * q) + 0.25 * np.sin(2 * np.pi * hz(m) * 2.003 * q) * np.exp(-q / 0.12)) * np.exp(-q / 0.34) * np.minimum(1, q / 0.004)
    for k in range(4):
        fx.add(y, t + k * 0.75 * BEAT, 0.075 * g * 0.42**k, pan + (0.5 if k % 2 else -0.5) * (k > 0))
    wet.add(y, t, 0.20 * g, pan)


def whoosh(t, d=0.5, g=1.0, peak=0.75, lo=300, hi=5000, pan=(-0.6, 0.6)):
    """Air past the lens; loudest at peak of its length, which lands on t."""
    n = int(d * SR)
    q = np.linspace(0, 1, n)
    e = np.where(q < peak, (q / peak) ** 2.6, ((1 - q) / (1 - peak)) ** 1.8)
    x = rng.standard_normal(n)
    y = svf(x, lo + (hi - lo) * e, 0.9) - svf(x, 0.25 * (lo + (hi - lo) * e), 0.7)
    p = pan[0] + (pan[1] - pan[0]) * q
    y = np.stack([y * np.cos((p + 1) * np.pi / 4), y * np.sin((p + 1) * np.pi / 4)], 1) * e[:, None]
    fx.add(y, t - d * peak, 0.55 * g)
    wet.add(y, t - d * peak, 0.12 * g)


def tonk(t, g=1.0, pitch=1.0, pan=0.0, ring=1.0):
    """A hollow PVC tube being struck."""
    q = tt(0.5)
    y = sum(a * np.sin(2 * np.pi * f * pitch * q + p) * np.exp(-q / (d * ring)) for f, a, d, p in ((312, 1, 0.055, 0), (655, 0.7, 0.04, 1), (1130, 0.5, 0.03, 2), (1840, 0.35, 0.018, 0.5), (2900, 0.2, 0.010, 0)))
    y += band(rng.standard_normal(len(q)), 1500, 6000) * np.exp(-q / 0.006) * 0.8
    fx.add(y, t, 0.34 * g, pan)
    wet.add(y, t, 0.16 * g, pan)


def clank(t, g=1.0, pan=0.0, f0=1.0):
    """Aluminium against aluminium."""
    q = tt(0.9)
    y = sum(a * np.sin(2 * np.pi * f * f0 * q + a * 9) * np.exp(-q / d) for f, a, d in ((523, 0.5, 0.12), (1241, 0.7, 0.16), (2187, 0.6, 0.10), (3390, 0.45, 0.08), (4870, 0.3, 0.05), (6720, 0.2, 0.03)))
    y += high(rng.standard_normal(len(q)), 2500) * np.exp(-q / 0.008)
    fx.add(y, t, 0.20 * g, pan)
    wet.add(y, t, 0.14 * g, pan)


def motor(t, d, f0, f1, g=1.0, pan=0.0, curve=1.0, tail=0.12):
    """Geared brushless whine sliding from f0 to f1."""
    n = int(d * SR)
    q = np.linspace(0, 1, n)
    f = f0 + (f1 - f0) * q**curve
    f = f * (1 + 0.004 * np.sin(2 * np.pi * 31 * q * d))
    y = saw(f, d) * 0.35 + np.sin(2 * np.pi * np.cumsum(f * 4.02) / SR) * 0.30 + np.sin(2 * np.pi * np.cumsum(f * 7.1) / SR) * 0.16
    y = band(y, 260, 6500) * adsr(d, 0.03, tail)
    fx.add(y, t, 0.16 * g, pan)
    wet.add(y, t, 0.04 * g, pan)


def riser(t0, t1, g=1.0, m=50):
    d = t1 - t0
    n = int(d * SR)
    q = np.linspace(0, 1, n)
    x = rng.standard_normal((n, 2))
    y = np.stack([svf(x[:, c], 250 + 9000 * q**2.2, 1.6) for c in (0, 1)], 1)
    y = high(y, 200) * (q**2)[:, None] * 0.55
    f = hz(m) * 2 ** (q**1.6 * 2)
    s_ = np.stack([svf(saw(f * k, d, p), 300 + 7000 * q**2, 1.2) for k, p in ((1.003, 0.1), (0.997, 0.6))], 1) * (q**1.7)[:, None] * 0.20
    gate = 1 - 0.55 * q * (0.5 + 0.5 * np.sign(np.sin(2 * np.pi * np.cumsum(4 + 12 * q**2) / SR)))
    e = np.clip((1 - q) * d / 0.02, 0, 1)[:, None]
    fx.add((y + s_ * gate[:, None]) * e, t0, 0.62 * g)
    wet.add((y + s_) * e, t0, 0.10 * g)


CH = {"Dm": (38, (50, 57, 62, 65, 69)), "Bb": (34, (50, 58, 62, 65, 70)), "F": (41, (48, 57, 60, 65, 69)), "C": (36, (48, 55, 60, 64, 67)), "Gm": (43, (50, 55, 58, 62, 67)), "A": (33, (49, 57, 61, 64, 69)), "D": (38, (50, 57, 62, 66, 69))}


def pad(t, d, ch, g=1.0, c0=500, c1=1800, a=0.5, r=0.8):
    n = int((d + r) * SR)
    y = np.zeros((n, 2))
    for i, m in enumerate(CH[ch][1]):
        for k, (dt, p) in enumerate(((-0.07, -1), (0.0, 0), (0.08, 1))):
            v = saw(hz(m + dt), d + r, rng.random())
            y[:, 0] += v * (0.5 - 0.35 * p)
            y[:, 1] += v * (0.5 + 0.35 * p)
    cut = np.linspace(c0, c1, n) * (1 + 0.15 * np.sin(np.linspace(0, d * 1.7, n)))
    y = np.stack([svf(y[:, c], cut, 0.8) for c in (0, 1)], 1) * adsr(d + r, a, r)[:, None]
    pads.add(y, t, 0.050 * g)
    wet.add(y, t, 0.030 * g)


def reese(t, d, m, g=1.0, cut=700, wob=0.0, rate=4.0):
    """Growling detuned bass."""
    n = int(d * SR)
    y = saw(hz(m) * 1.006, d, 0.2) + saw(hz(m) * 0.994, d, 0.7) + 0.7 * saw(hz(m + 12) * 1.003, d, 0.4)
    c = cut * (1 + wob * np.sin(2 * np.pi * rate * np.arange(n) / SR - np.pi / 2)) + 1400 * np.exp(-np.arange(n) / SR / 0.04)
    y = np.tanh(1.3 * svf(y, np.maximum(c, 60), 1.5)) * adsr(d, 0.004, 0.03)
    y = high(y, 90)
    bass.add(y, t, 0.26 * g)
    q = tt(d)
    bass.add(np.sin(2 * np.pi * hz(m if m >= 33 else m + 12) * q) * adsr(d, 0.004, 0.03), t, 0.40 * g)


def pluck(t, m, g=1.0, pan=0.0, cut=2600, d=0.32):
    n = int(d * SR)
    y = saw(hz(m) * 1.004, d, 0.1) + saw(hz(m) * 0.996, d, 0.5) + 0.5 * saw(hz(m + 12), d, 0.3)
    y = svf(y, 180 + cut * np.exp(-np.arange(n) / SR / 0.07), 1.9) * adsr(d, 0.002, 0.08, 0.13, 0.05)
    music.add(y, t, 0.105 * g, pan)
    music.add(y, t + 0.75 * BEAT, 0.034 * g, -pan)
    wet.add(y, t, 0.035 * g, pan)


def lead(t, d, m, g=1.0):
    n = int((d + 0.15) * SR)
    q = np.arange(n) / SR
    f = hz(m) * (1 + 0.004 * np.sin(2 * np.pi * 5.3 * q) * np.clip(q / 0.25, 0, 1))
    y = sum(saw(f * 2 ** (c / 1200), d + 0.15, rng.random()) for c in (-9, 0, 8))
    y = svf(y, np.full(n, 3200.0), 0.9) * adsr(d + 0.15, 0.01, 0.15, 0.4, 0.6)
    music.add(np.stack([y, np.roll(y, 420)], 1), t, 0.060 * g)
    wet.add(y, t, 0.05 * g)


def stab(t, ch, g=1.0, d=0.42, cut=5200):
    n = int(d * SR)
    y = np.zeros((n, 2))
    for m in CH[ch][1] + (CH[ch][1][2] + 12,):
        for c in (0, 1):
            y[:, c] += saw(hz(m) * (1.004 if c else 0.996), d, rng.random())
    y = np.stack([svf(y[:, c], 300 + cut * np.exp(-np.arange(n) / SR / 0.12), 1.1) for c in (0, 1)], 1) * adsr(d, 0.002, 0.1, 0.2, 0.2)[:, None]
    music.add(y, t, 0.075 * g)
    wet.add(y, t, 0.04 * g)


b = lambda bar, beat=0.0: bar * BAR + beat * BEAT

# ------------------------------------------------------------------- bars 0-6: under water
q = tt(b(6) + 0.3)
drone = (np.sin(2 * np.pi * hz(26) * q) * 0.55 + np.sin(2 * np.pi * hz(38) * q + 1.5 * np.sin(2 * np.pi * 0.11 * q)) * 0.30 + 0.12 * saw(hz(38) * 1.002, len(q) / SR)[: len(q)]) * np.clip(q / 3.0, 0, 1) * np.clip((b(6) - 0.12 - q) / 0.05, 0, 1)
fx.add(low(drone, 260), 0, 0.62)
sea = np.stack([svf(rng.standard_normal(len(q)), 260 + 170 * np.sin(2 * np.pi * 0.13 * q + p), 0.8) for p in (0, 1.4)], 1) * (np.clip(q / 2.5, 0, 1) * np.clip((b(6) - 0.12 - q) / 0.05, 0, 1))[:, None]
fx.add(sea, 0, 0.30)
for bar, m, g in ((0, 86, 1.0), (1, 86, 0.75), (2, 81, 0.9), (3, 86, 0.75), (4, 89, 0.8), (4.5, 88, 0.8), (5, 86, 1.0)):
    ping(b(bar) + 0.06, g, m, 0.15)
pad(b(1), 4.0, "Dm", 0.55, 220, 500, 2.0)
pad(b(3), 2.0, "Bb", 0.7, 400, 700, 0.8)
pad(b(4), 2.0, "C", 0.8, 500, 950, 0.5)
pad(b(5), 1.8, "A", 0.9, 600, 2600, 0.3, 0.1)
for bar, g in ((2, 0.75), (3, 0.65), (4, 0.6), (4.5, 0.65), (5, 0.8)):
    boom(b(bar), g * 0.75, 26, 1.8)
motor(b(3), 2.0, 70, 520, 0.8, 0.1, 2.0)
motor(b(4), 1.0, 180, 420, 0.7, -0.2, 0.7)
boom(b(5.5), 0.35, 26, 0.6)
motor(fr(330), 0.28, 260, 560, 1.4)
clank(fr(339), 2.0, 0.0, 0.8)
tom(fr(339), 36, 1.1)
boom(fr(339), 0.6, 31, 0.9)
motor(fr(341), 0.62, 90, 980, 1.6, 0.0, 1.5, 0.02)
riser(b(4), b(6) - 0.10, 1.0)
for k in range(12):
    tom(b(5, 1) + k * 0.125, 38 + k * 0.5, 0.22 + 0.045 * k, -0.4 + k * 0.07)

# ------------------------------------------------------------------- bars 6-12: the pickup
prog = ["Dm", "Dm", "Bb", "Bb", "F", "C"]
boom(b(6), 1.25)
whoosh(fr(392), 0.9, 1.5, 0.72, 200, 7000, (-0.9, 0.9))
tonk(fr(390), 1.7, 0.9)
clank(fr(394), 0.8, 0.3)
for i, ch in enumerate(prog):
    B, root = 6 + i, CH[ch][0]
    kick(b(B), 1.1)
    kick(b(B, 1.5), 0.8)
    kick(b(B, 2.75), 0.55)
    snare(b(B, 2), 1.0)
    if i >= 3:
        kick(b(B, 1), 0.7)
        clap(b(B, 3), 0.5)
    for k in range(8):
        hat(b(B, k * 0.5), 0.8 if k % 2 else 0.45, k == 7, 0.25 if k % 2 else -0.2)
    if i >= 2:
        for k in range(16):
            hat(b(B, k * 0.25), 0.30, False, -0.35)
    for k, (at, dd) in enumerate(((0, 0.70), (0.75, 0.70), (1.5, 0.45), (2.5, 0.45), (3.0, 0.22), (3.25, 0.22), (3.5, 0.45))):
        reese(b(B, at), dd * BEAT, root - 12 + (12 if k == 5 else 0), 1.0, 520 + 90 * i, 0.4, 4)
    arp = CH[ch][1]
    for k in range(16):
        if i >= 1 and k % 4 != 3 or i >= 3:
            pluck(b(B, k * 0.25), arp[(k * 3) % 5] + 12, 0.45 + 0.09 * i + (0.25 if k % 4 == 0 else 0), 0.5 * (-1) ** k, 900 + 420 * i)
    pad(b(B), 2.0, ch, 0.6, 700, 1500, 0.02, 0.2)
for f, p in ((540, 1.0), (570, 1.12), (600, 0.94), (630, 1.19)):  # the four awkward pickups
    whoosh(fr(f), 0.34, 0.8, 0.7, 400, 6500)
    boom(fr(f), 0.40, 31, 0.8)
    tonk(fr(f) + 0.25, 1.0, p, 0.2)
motor(fr(630), 0.95, 300, 760, 0.8, -0.3)
motor(b(11), 1.35, 180, 640, 1.3, 0.0, 0.8)
whoosh(b(11), 0.5, 0.8)
riser(b(11), b(12), 0.55, 55)

# ------------------------------------------------------------------- bars 12-14: inside the tube (filtered below)
boom(b(12), 0.8)
for i, ch in enumerate(("Gm", "A")):
    B = 12 + i
    pad(b(B), 2.0, ch, 1.3, 900, 2400, 0.05, 0.2)
    for k in range(4):
        kick(b(B, k), 0.75)
    for k in range(16):
        pluck(b(B, k * 0.25), CH[ch][1][(k * 2) % 5] + 12, 0.6, 0.4 * (-1) ** k, 2400)
    reese(b(B), 1.95, CH[ch][0] - 12, 0.8, 420, 0.6, 2)
riser(b(13), b(14) - 0.02, 1.1, 57)

# ------------------------------------------------------------------- bars 14-16: four levels, four falling notes
for k, (ch, m) in enumerate((("Dm", 81), ("Bb", 77), ("F", 72), ("C", 67))):
    t = b(14 + k * 0.5)
    boom(t, 0.62, CH[ch][0] - 12 if CH[ch][0] - 12 > 23 else CH[ch][0], 0.9)
    whoosh(t, 0.36, 0.8, 0.7)
    kick(t, 1.0)
    hat(t + 0.25, 0.8)
    hat(t + 0.75, 0.9, True)
    reese(t, 0.42, CH[ch][0] - 12, 0.9, 600)
    land = t + 15.5 / 30
    tonk(land, 1.9, 1.25 - 0.13 * k, 0.1, 1.5)
    stab(land, ch, 1.35, 0.5)
    lead(land, 0.42, m, 1.1)
    snare(land, 0.95)
    reese(land, 0.45, CH[ch][0], 0.9, 900)

# ------------------------------------------------------------------- bars 16-21: algae, processor, net
for i, ch in enumerate(("Dm", "Dm", "Bb", "F", "C")):
    B, root = 16 + i, CH[ch][0]
    for k in (0, 2):
        kick(b(B, k), 1.0)
    kick(b(B, 2.75), 0.6)
    snare(b(B, 1), 0.85)
    snare(b(B, 3), 0.95)
    for k in range(16):
        hat(b(B, k * 0.25), (0.75 if k % 4 == 2 else 0.35), k % 8 == 6, 0.3 * (-1) ** k)
    for k in range(8):
        reese(b(B, k * 0.5), 0.22, root - 12 + (12 if k in (3, 6) else 0), 0.95, 650 + 120 * i, 0.3, 8)
    for k in range(16):
        pluck(b(B, k * 0.25), CH[ch][1][(k * 3 + i) % 5] + 12, 0.62 + (0.25 if k % 4 == 0 else 0), 0.5 * (-1) ** k, 2600)
    pad(b(B), 2.0, ch, 0.7, 900, 1700, 0.02, 0.2)
for t, d, m in ((16, 1.0, 74), (16.5, 0.5, 77), (16.75, 0.5, 76), (17, 1.5, 74), (17.75, 0.5, 69), (18, 1.0, 74), (18.5, 0.75, 77), (18.875, 0.25, 79), (19, 1.0, 81), (19.5, 1.0, 79), (20, 1.0, 76), (20.5, 1.0, 72)):
    lead(b(t), d * 0.92, m, 0.9)
whoosh(b(16), 0.4, 0.7)
motor(fr(960), 1.6, 260, 420, 0.6, 0.2)
whoosh(b(17.5), 0.4, 0.8)
tonk(fr(1050 + 60), 1.2, 0.55, 0.3, 1.8)  # ball into the processor
whoosh(b(19), 0.4, 0.7)
motor(fr(1150), 1.5, 160, 560, 1.0, -0.2, 0.8)
whoosh(fr(1212), 0.8, 1.6, 0.5, 200, 5200, (-0.3, 0.7))
boom(fr(1243), 0.55, 33, 1.0)
tonk(fr(1243), 1.0, 0.45, 0.5, 2.0)

# ------------------------------------------------------------------- bars 21-26: the match, everything on
boom(b(21), 0.95)
whoosh(b(21), 0.6, 1.0)
for i, ch in enumerate(("Dm", "Bb", "F", "C", "Dm")):
    B, root = 21 + i, CH[ch][0]
    for k in range(4):
        kick(b(B, k), 1.05)
        hat(b(B, k + 0.5), 1.1, True, 0.15)
    clap(b(B, 1), 1.0)
    clap(b(B, 3), 1.0)
    snare(b(B, 1), 0.7)
    snare(b(B, 3), 0.7)
    for k in range(16):
        hat(b(B, k * 0.25), 0.42, False, 0.4 * (-1) ** k)
        if k % 4:
            reese(b(B, k * 0.25), 0.112, root - 12 + (12 if k % 8 == 6 else 0), 1.0, 850 + 100 * i, 0, 1)
        pluck(b(B, k * 0.25), CH[ch][1][(k * 3 + 2 * i) % 5] + (24 if k % 8 == 4 else 12), 0.80, 0.55 * (-1) ** k, 3400)
    for k in (0, 0.75, 1.5, 2.5, 3.25):
        stab(b(B, k), ch, 0.62, 0.24, 4200)
    pad(b(B), 2.0, ch, 0.9, 1200, 2400, 0.01, 0.2)
for t, d, m in ((21, 0.75, 81), (21.375, 0.75, 79), (21.75, 0.5, 77), (22, 0.75, 77), (22.375, 0.75, 74), (22.75, 0.5, 77), (23, 0.75, 81), (23.375, 0.75, 84), (23.75, 0.5, 81), (24, 1.0, 79), (24.5, 1.0, 76), (25, 0.75, 81), (25.375, 0.75, 79), (25.75, 0.5, 77)):
    lead(b(t), d * 0.92, m, 1.15)
for f in (1320, 1350, 1380, 1410, 1440, 1470, 1500):
    whoosh(fr(f), 0.30, 0.75, 0.72, 500, 7000, (0.7 * (-1) ** (f // 30), -0.7 * (-1) ** (f // 30)))

# ------------------------------------------------------------------- bars 26-29: two minutes in six seconds
for i, ch in enumerate(("Bb", "C", "Dm")):
    B, root = 26 + i, CH[ch][0]
    n = (16, 16, 32)[i]
    for k in range(n):
        pluck(b(B, k * 4 / n), CH[ch][1][(k * 2) % 5] + 12 + 12 * (k % 3 == 2), 0.78, 0.6 * (-1) ** k, 1500 + 1400 * i)
    for k in range(4 if i < 2 else 8):
        kick(b(B, k * (1 if i < 2 else 0.5)), 0.95)
    m = (8, 16, 32)[i]
    for k in range(m):
        snare(b(B, k * 4 / m), 0.22 + 0.45 * (i * m + k) / (3 * m) * (1.2 if i == 2 else 1))
    pad(b(B), 2.0, ch, 1.0, 900 + 700 * i, 1900 + 1300 * i, 0.02, 0.1)
    reese(b(B), 1.95, root - 12, 0.75, 420 + 260 * i, 0.6, 4 * 2**i)
riser(b(26), b(29) - 0.04, 1.25, 50)

# ------------------------------------------------------------------- bars 29-33: the climb
boom(b(29), 1.35, 26, 4.0)
ping(b(29) + 0.06, 1.0, 86)
clank(fr(1746), 0.5, 0.1, 0.6)
clank(fr(1777), 1.6, -0.25, 0.9)
clank(fr(1778), 1.4, 0.25, 1.06)
pad(b(29), 4.0, "Dm", 0.8, 260, 600, 0.8)
pad(b(30), 3.8, "Bb", 1.2, 400, 1300, 0.6)
pad(b(31), 1.9, "F", 1.25, 700, 1700, 0.3)
pad(b(32), 1.9, "C", 1.25, 900, 1900, 0.3)
motor(fr(1811), 2.7, 95, 170, 1.8, 0.1, 0.6)
for k in range(26):  # the ratchet
    clank(fr(1813) + k * 0.1, 0.16, 0.2, 1.5)
for bar in (30, 31, 32):
    boom(b(bar), 0.45, 26, 1.6)
    ping(b(bar) + 0.06, 0.7, (81, 84, 79)[bar - 30])
    for k in range(8):
        pluck(b(bar, k * 0.5), CH[("Bb", "F", "C")[bar - 30]][1][(k * 2) % 5] + 12, 0.40, 0.5 * (-1) ** k, 900 + 300 * (bar - 30), 0.5)
q = tt(8.0)
sea = np.stack([svf(rng.standard_normal(len(q)), 300 + 190 * np.sin(2 * np.pi * 0.15 * q + p), 0.8) for p in (0, 1.4)], 1) * (np.clip(q / 1.5, 0, 1) * np.clip((8 - q) / 2, 0, 1))[:, None]
fx.add(sea, b(32), 0.13)

# ------------------------------------------------------------------- bars 33-37: up over the reef, then the name
for B, ch, c in ((33, "Dm", 900), (34, "Bb", 1300), (35, "C", 1900)):
    pad(b(B), 2.0 if B < 35 else 1.4, ch, 1.35, c, c * 1.7, 0.05, 0.15)
    reese(b(B), 1.95 if B < 35 else 1.35, CH[ch][0] - 12, 0.55, 260 + 90 * (B - 33), 0.5, 2)
    for k in range(16 if B < 35 else 11):
        pluck(b(B, k * 0.25), CH[ch][1][(k * 2) % 5] + 12, 0.42 + 0.14 * (B - 33), 0.55 * (-1) ** k, 1100 + 800 * (B - 33), 0.4)
    kick(b(B), 0.7)
    kick(b(B, 2), 0.6)
for t, d, m in ((33, 2.0, 74), (34, 1.0, 77), (34.5, 1.0, 81), (35, 1.4, 79)):
    lead(b(t), d, m, 0.8)
riser(b(34), fr(2144), 0.9, 50)
L = [fr(2145), fr(2153), fr(2168), fr(2175)]
for k, (t, ch) in enumerate(zip(L, ("Bb", "Bb", "C", "D"))):
    boom(t, (0.75, 0.75, 0.85, 1.45)[k], CH[ch][0] - 12 if CH[ch][0] > 36 else CH[ch][0], (0.7, 0.9, 0.7, 5.0)[k])
    stab(t, ch, 1.5, 0.28 if k < 3 else 1.4, 6500)
    if k < 3:
        snare(t, 0.7)
pad(L[3], b(37.2) - L[3], "D", 2.0, 2600, 900, 0.01, 2.2)
lead(L[3], 1.8, 81, 1.2)
lead(L[3], 1.8, 78, 0.9)
reese(L[3], 2.2, 26, 0.9, 380)
ping(L[3] + 0.5, 1.1, 86)

# ------------------------------------------------------------------- bars 37-40: last look, lights out
pad(b(37), 3.6, "D", 0.95, 800, 350, 0.8, 1.5)
motor(fr(2226), 1.15, 150, 420, 0.9, 0.0, 0.7)
clank(fr(2262), 0.5, 0.1, 0.7)
for bar, m, g in ((37.5, 86, 0.8), (38.5, 81, 0.7)):
    ping(b(bar), g, m)
for k in range(8):
    pluck(b(37, k), CH["D"][1][(k * 2) % 5] + 12, 0.34 - 0.03 * k, 0.5 * (-1) ** k, 900, 0.6)
clank(fr(2374), 1.0, 0.0, 0.55)
boom(fr(2374), 0.75, 26, 1.6)

# ------------------------------------------------------------------- mix
M = len(drums.x)
duck = np.ones(M)
for t, g in kicks:
    i = int(t * SR)
    n = min(int(0.26 * SR), M - i)
    q = np.arange(n) / SR
    duck[i : i + n] = np.minimum(duck[i : i + n], 1 - min(1, 0.72 * g) * np.exp(-((q / 0.13) ** 2)) * np.clip(q / 0.002, 0, 1))
ir_t = tt(3.4)
ir = np.stack([band(rng.standard_normal(len(ir_t)), 220, 6200) for _ in range(2)], 1) * (np.exp(-ir_t / 0.62) * np.clip(ir_t / 0.012, 0, 1))[:, None]
ir /= np.sqrt((ir**2).sum(0))
verb = np.stack([fftconvolve(wet.x[:, c], ir[:, c])[:M] for c in (0, 1)], 1)
shelf = lambda x, f, g: x + (g - 1) * high(x, f, 1)  # gentle lift above f
sub_ = lambda x, g: x + (g - 1) * low(x, 90, 2)  # trim the very bottom
tonal = 0.50 * bass.x * duck[:, None] + 2.1 * (shelf(music.x, 2500, 1.7) + 0.9 * pads.x) * (0.30 + 0.70 * duck[:, None])
mix = 0.84 * sub_(shelf(drums.x, 3000, 1.5), 0.80) + tonal + 0.62 * sub_(shelf(fx.x, 2500, 1.3), 0.62) + verb * 1.5 * (0.45 + 0.55 * duck[:, None])
# level over the film: quiet water, loud match, quiet climb, big name
ride_t = [0, b(4), b(5.9), b(6), b(12), b(14), b(21), b(26), b(29) - 0.05, b(29) + 0.02, b(33), b(35.7), fr(2145), b(37), b(39), LEN]
ride_g = [0.40, 0.55, 0.80, 0.95, 0.95, 1.0, 1.05, 1.0, 1.0, 0.62, 0.68, 0.85, 1.05, 0.75, 0.5, 0.4]
mix *= (0.42 * np.interp(np.arange(M) / SR, ride_t, ride_g))[:, None]

# inside the coral the whole track is heard down a pipe: closed low-pass with two tube resonances, opening at the end
i0, i1 = int(b(12) * SR), int(b(14) * SR)
q = np.linspace(0, 1, i1 - i0)
seg = mix[i0:i1].copy()
cut = 420 + 380 * q + 9000 * np.clip((q - 0.86) / 0.14, 0, 1) ** 2
piped = np.stack([svf(seg[:, c], cut, 1.6) for c in (0, 1)], 1) + 0.9 * band(seg, 560, 640) + 0.5 * band(seg, 1130, 1230)
k = np.clip(np.minimum(q / 0.004, (1 - q) / 0.004), 0, 1)[:, None]
mix[i0:i1] = seg * (1 - k) + piped * k * 1.15

mix = high(mix, 28)[:N]
mid, side = mix.mean(1), (mix[:, 0] - mix[:, 1]) / 2
side = high(side, 140)  # keep the bottom end in the middle
mix = np.stack([mid + side, mid - side], 1)
mix = np.tanh(mix * 1.15) / 1.15 * 1.20
# look-ahead limiter
pk = np.abs(mix).max(1)
w = int(0.004 * SR)
hold = np.lib.stride_tricks.sliding_window_view(np.pad(pk, (w, w)), 2 * w + 1).max(1)
g = np.minimum(1, 0.86 / np.maximum(hold, 1e-6))
g = fftconvolve(g, np.ones(w) / w, "same")
mix = mix * g[:, None]
mix *= np.clip((LEN - np.arange(N) / SR) / 0.6, 0, 1)[:, None]
wavfile.write(sys.argv[1], SR, (np.clip(mix, -1, 1) * 32767).astype(np.int16))
print("drums against synths, dB:", {n: round(float(10 * np.log10(((0.84 * drums.x[int(b(a) * SR):int(b(z) * SR)]) ** 2).mean() / (tonal[int(b(a) * SR):int(b(z) * SR)] ** 2).mean())), 1) for a, z, n in ((6, 12, "pickup"), (14, 16, "levels"), (16, 21, "algae"), (21, 26, "match"), (26, 29, "lapse"))})
for a, z, n in ((0, 5, "deep"), (5, 6, "riser"), (6, 12, "pickup"), (12, 14, "tube"), (14, 16, "levels"), (16, 21, "algae"), (21, 26, "match"), (26, 29, "lapse"), (29, 33, "climb"), (33, 37, "title"), (37, 40, "end")):
    x = mix[int(b(a) * SR) : int(b(z) * SR)]
    e = lambda y: 10 * np.log10((y**2).mean() + 1e-12)
    print(f"{n:7s} rms {e(x):6.1f}  <120 {e(low(x, 120, 4)):6.1f}  120-500 {e(band(x, 120, 500)):6.1f}  0.5-2k {e(band(x, 500, 2000)):6.1f}  2-8k {e(band(x, 2000, 8000)):6.1f}  >8k {e(high(x, 8000)):6.1f}  peak {np.abs(x).max():.2f}")
