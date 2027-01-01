"""Photogrammetry for the three wide views and two Haliç insets.

Ground coordinates are metres from midfield, positive right and away in
the wide image, then height. Pixel centres are measured from top left.
Only fixed field landmarks go into each fit.
"""

import csv
from functools import lru_cache
from pathlib import Path

import numpy as np
from scipy.optimize import least_squares
from scipy.spatial.transform import Rotation

HERE = Path(__file__).resolve().parent
INCH = 0.0254
RADIUS = 0.075
HALF_WIDTH = 23.5 * INCH
PITCH = 10.5315 * INCH
ANGLE = np.deg2rad(21)
# GE-26332 upper surface at the end of its shelf, from the FIRST STEP.
EDGE_X = (12.123300831 + 11.875 * np.cos(ANGLE)) * INCH
EDGE_Y = (34.506866026 - 11.875 * np.sin(ANGLE)) * INCH
GATE_Y = EDGE_Y + RADIUS / np.cos(ANGLE) - (HALF_WIDTH - EDGE_X) * np.tan(ANGLE)

# Regularisation for a single view with partial field coverage. The entries
# are camera centre, XYZ angles in radians, focal length, optical centre,
# and the two radial correction terms. Insets look along the field.
START = {
    "O": (0, -7, 6, .7, 0, 0, 915, 960, 405, -.13, .03),
    "A": (0, -15, 5.2, .31, 0, 0, 1300, 960, 590, -.05, .02),
    "T": (0, -14, 5.8, .35, 0, 0, 1450, 960, 390, -.04, .01),
    "Tr": (-2.5, -5, 5, .55, -.25, 0, 640, 482, 912, -.05, .01),
    "Tb": (-2.5, -5, 5, .55, -.25, 0, 640, 1442, 912, -.05, .01),
}
WIDE_SCALE = (.7, 2.4, 1.6, .35, .18, .1, 250, 75, 100, .22, .12)
INSET_SCALE = (1.4, 2, 1.4, .25, .25, .15, 175, 32, 90, .18, .09)
BASIS = np.array([[1, 0, 0], [0, 0, -1], [0, 1, 0]])
INSET_RED = np.array([[0, 1, 0], [-1, 0, 0], [0, 0, 1]])


def rows(name):
    with (HERE / name).open(newline="") as f:
        return list(csv.DictReader(f))


@lru_cache(None)
def marks(view):
    return [r for r in rows("landmarks.csv") if r["view"] == view]


@lru_cache(None)
def face_x(key, side):
    # The upstream-and-downstream coordinate of tag 2 or 21 is at Hub centre.
    tag = ("tag2", "tag21")[side]
    centre = next(float(r["right_m"]) for r in marks(key) if r["feature"] == tag)
    return centre + (1 - 2 * side) * HALF_WIDTH


class Camera:
    def __init__(self, view, params):
        local = {"Tr": INSET_RED, "Tb": INSET_RED.T}.get(view, np.eye(3))
        self.centre = params[:3] @ local
        self.rotation = Rotation.from_euler("xyz", params[3:6]).as_matrix() @ BASIS @ local
        self.focal = params[6]
        self.optical = params[7:9]
        self.k1, self.k2 = params[9:]

    def distortion(self, p):
        r2 = np.sum(p * p, axis=-1, keepdims=True)
        return 1 + self.k1 * r2 + self.k2 * r2**2

    def project(self, points):
        v = (points - self.centre) @ self.rotation.T
        q = v[..., :2] / v[..., 2:]
        return self.optical + q * self.focal * self.distortion(q)

    def intersect(self, pixels, level, axis=2):
        """Back-project image points to a plane of constant height or depth."""
        a = (np.asarray(pixels) - self.optical) / self.focal
        b = a
        for _ in range(10):
            b = a / self.distortion(b)
        direction = np.concatenate((b, np.ones_like(b[..., :1])), axis=-1) @ self.rotation
        scale = (np.asarray(level) - self.centre[axis]) / direction[..., axis]
        return self.centre + direction * scale[..., None]


def calibrate(view, rng=None, omit_lips=False):
    refs = [r for r in marks(view) if not (omit_lips and r["feature"].startswith("lip"))]
    xyz = np.array([[r["right_m"], r["away_m"], r["height_m"]] for r in refs], float)
    pixels = np.array([[r["u_px"], r["v_px"]] for r in refs], float)
    scale = np.array([r["weight_scale_px"] for r in refs], float)[:, None]
    if rng is not None:
        pixels += rng.normal(size=pixels.shape) * scale
    start = np.array(START[view])
    prior_scale = WIDE_SCALE if len(view) == 1 else INSET_SCALE

    def residuals(p):
        errors = Camera(view, p).project(xyz) - pixels
        return np.r_[(errors / scale).ravel(), (p - start) / prior_scale]

    fit = least_squares(residuals, start, loss="soft_l1", f_scale=1.45, max_nfev=130)
    if not fit.success:
        raise ArithmeticError(fit.message)
    camera = Camera(view, fit.x)
    rms_px = np.sqrt(np.mean(np.sum((camera.project(xyz) - pixels) ** 2, axis=1)))
    return camera, rms_px
