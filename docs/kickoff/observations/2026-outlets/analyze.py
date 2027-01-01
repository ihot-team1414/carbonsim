"""Recompute the independent shelf-to-carpet estimates from pixel observations.

Run from this directory with single-threaded NumPy and SciPy. No network,
broadcast files, simulator, force law, or assumptions about roller speed.
"""

import csv
from dataclasses import dataclass

import numpy as np
from scipy.optimize import brentq, minimize_scalar

from camera import GATE_Y, HERE, PITCH, RADIUS, START, calibrate, face_x, rows

FPS = 60
CORE = ("seconds", "out_m", "avg_out_mps", "landing_z_m", "drift_z_m")


def save(name, results):
    with (HERE / name).open("w", newline="") as f:
        writer = csv.DictWriter(f, fieldnames=results[0].keys(), lineterminator="\n")
        writer.writeheader()
        for r in results:
            writer.writerow({k: round(float(v), 5) if isinstance(v, (float, np.floating)) else v
                             for k, v in r.items()})


def observations(prefix=""):
    series = {}
    for r in rows(prefix + "centres.csv"):
        f = (int(r["frame_first"]) + int(r["frame_last"])) / 2
        series.setdefault(r["track"], []).append((f, float(r["u_px"]), float(r["v_px"])))
    for w in rows(prefix + "windows.csv"):
        if w["quality"] == "clear":
            yield w, np.array(series[w["track"]])


def joined(q, pivot, curved_after):
    """A continuous quadratic before impact and a line or quadratic after."""
    a = np.minimum(q - pivot, 0)
    b = np.maximum(q - pivot, 0)
    columns = [np.ones_like(a), a, a * a, b]
    if curved_after:
        columns.append(b * b)
    return np.column_stack(columns)


def reversal(q, values, lo, hi, curved_after, enforce_reversal):
    def estimate(pivot):
        m = joined(q, pivot, curved_after)
        coef = np.linalg.lstsq(m, values, rcond=None)[0]
        res = m @ coef - values
        return coef, np.sum(res * res) / len(q)

    def loss(pivot):
        coef, error = estimate(pivot)
        if enforce_reversal:
            # In the wide view v increases downwards, then decreases at the bounce.
            error += 100 * (min(0, coef[1]) ** 2 + max(0, coef[3]) ** 2)
        return error

    fit = minimize_scalar(loss, bounds=(lo, hi), method="bounded")
    coef, error = estimate(fit.x)
    return fit.x, coef, np.sqrt(error)


@dataclass
class Arc:
    # Signed horizontal pixels (wide) or frames (inset), zero at impact.
    pixel_poly: np.ndarray
    frame_poly: np.ndarray
    gate_guess: float
    rms_px: float
    rms_frames: float

    def at(self, q):
        return self.pixel_poly[0] + q * (self.pixel_poly[1] + q * self.pixel_poly[2])

    def elapsed_to_impact(self, q):
        return -q * (self.frame_poly[1] + q * self.frame_poly[2])


def wide_arc(w, pts, simple=False):
    f, u, v = pts.T
    direction = 1 - 2 * int(w["side"])
    q = direction * u
    assert np.all(np.diff(q) > 0)
    peak = int(np.argmax(v))
    pivot, b, rms = reversal(q, v, q[peak - 2], q[peak + 2],
                             len(q) - peak >= 6 and not simple, True)
    assert b[1] > 0 and b[3] < 0
    # Estimate the clock separately so uneven duplicated frames do not move
    # the fitted contact point. Haliç has stronger judder, use straight lines.
    matrix = joined(q, pivot, False)
    if simple or w["key"] == "T":
        matrix[:, 2] = 0
    clock = np.linalg.lstsq(matrix, f, rcond=None)[0]
    residual = np.sqrt(np.mean((matrix @ clock - f) ** 2))
    poly = np.array([[direction * pivot, b[0]], [direction, b[1]], [0, b[2]]])
    return Arc(poly, clock[:3], q[0] - pivot, rms, residual)


def inset_arc(w, pts):
    # Nearly head-on. Fit both pixels against its own clock because horizontal
    # motion may be small or reverse. Do not use the wide fit or its times.
    f = pts[:, 0]
    h = float(w["hit"])
    pivot, b, rms = reversal(f, pts[:, 1:], h - 2.4, h + 2.4,
                             np.sum(f > h + .9) >= 4, False)
    return Arc(b[:3], np.array([pivot, 1, 0]), float(w["t0"]) - pivot, rms, 0)


def measure(w, arc, cam, rng=None):
    side = int(w["side"]) % 2
    direction = 1 - 2 * side
    face = face_x(w["key"], side)
    height, impact_height = GATE_Y, RADIUS
    centre = arc.at(0)
    gate_offset = contact_offset = 0
    if rng is not None:
        # Stress plausible digitisation and geometric choices. Not a sampling CI.
        height += rng.uniform(-.020, .020)
        impact_height += rng.uniform(-.010, .005)
        centre = centre + rng.uniform(-1.5, 1.5, size=2)
        gate_offset, contact_offset = rng.uniform(-1, 1, size=2)

    def gate_error(q):
        return cam.intersect(arc.at(q), height)[0] - face

    span = 5 if int(w["side"]) >= 2 else 16
    q0 = brentq(gate_error, arc.gate_guess - span, arc.gate_guess + span)
    gate_uv = arc.at(q0)
    gate = cam.intersect(gate_uv, height)
    landing = cam.intersect(centre, impact_height)
    assert abs(gate[0] - face) < 1e-6 and q0 < 0
    f_hit = arc.frame_poly[0] + contact_offset
    f_gate = arc.frame_poly[0] - arc.elapsed_to_impact(q0) + gate_offset
    seconds = (f_hit - f_gate) / FPS
    travel = (landing[0] - face) * direction
    assert travel > 0 and seconds > 0
    # Convert depth to local Hub z. Positive is to the left when facing the
    # Hub from midfield. Red is screen left on all three calibrated fields.
    z_gate, z_land = -direction * np.array([gate[1], landing[1]])
    return dict(f_gate=f_gate, f_contact=f_hit, u_gate=gate_uv[0], v_gate=gate_uv[1],
                u_contact=centre[0], v_contact=centre[1], seconds=seconds, out_m=travel,
                avg_out_mps=travel / seconds, gate_z_m=z_gate, landing_z_m=z_land,
                drift_z_m=z_land - z_gate)


def at_fraction(arc, seconds, fraction):
    q = brentq(lambda x: arc.elapsed_to_impact(x) - seconds * FPS * (1 - fraction),
               arc.gate_guess - 16, 0)
    return arc.at(q)


def early_speed(w, arc, cam, result):
    # A secondary estimate only. Assume uniform sideways motion to break the
    # depth ambiguity during the first third of the measured interval.
    direction = 1 - 2 * int(w["side"])
    face = face_x(w["key"], int(w["side"]))
    seconds = result["seconds"]
    depth = -direction * (result["gate_z_m"] + result["drift_z_m"] / 3)
    pos = cam.intersect(at_fraction(arc, seconds, 1/3), depth, axis=1)
    return direction * (pos[0] - face) * 3 / seconds


def triangulate(cam_a, pixel_a, cam_b, pixel_b):
    # Midpoint of the shortest segment between the two rays. Height is free.
    ray_a = cam_a.intersect(pixel_a, 0) - cam_a.centre
    ray_b = cam_b.intersect(pixel_b, 0) - cam_b.centre
    design = np.column_stack((ray_a, -ray_b))
    a, b = np.linalg.lstsq(design, cam_b.centre - cam_a.centre, rcond=None)[0]
    first = cam_a.centre + a * ray_a
    second = cam_b.centre + b * ray_b
    return (first + second) / 2, np.linalg.norm(first - second)


def compare_insets(cameras, main, tracks):
    wide_arcs = {w["track"]: arc for w, pts, arc in tracks}
    out, stereo = [], []
    for w, pts in observations("inset_"):
        view = "Tr" if w["side"] == "2" else "Tb"
        arc = inset_arc(w, pts)
        r = measure(w, arc, cameras[view])
        wide = main[w["track"]]
        diff = {"delta_" + col: r[col] - wide[col]
                for col in ("f_gate", "f_contact", "gate_z_m", *CORE)}
        out.append(dict(track=w["track"], view=view, **r, rms_uv_px=arc.rms_px, **diff))
        # Pair the two measured reversals and the same fraction of each
        # measured flight. Broadcast frame numbers need not be synchronous.
        side = int(w["side"]) - 2
        direction = 1 - 2 * side
        face = face_x("T", side)
        wide_arc_fit = wide_arcs[w["track"]]
        for fraction in (1/3, 2/3, 1.0):
            u = at_fraction(wide_arc_fit, wide["seconds"], fraction)
            v = at_fraction(arc, r["seconds"], fraction)
            point, gap = triangulate(cameras["T"], u, cameras[view], v)
            travel = direction * (point[0] - face)
            stereo.append(dict(track=w["track"], flight_fraction=fraction,
                               out_m=travel, height_m=point[2], z_m=-direction * point[1],
                               ray_gap_m=gap, avg_out_mps=travel / (wide["seconds"] * fraction)))
    save("triangulated.csv", stereo)
    save("inset_checks.csv", out)
    for key in diff:
        vals = np.array([r[key] for r in out])
        print(key, "signed median, median and max absolute",
              np.round([np.median(vals), np.median(abs(vals)), max(abs(vals))], 4))


def sensitivity(tracks, cameras, main, trials=64):
    rng = np.random.default_rng(26400)
    variations = {k: [] for k in main}
    no_lips = {k: calibrate(k, omit_lips=True)[0] for k in "OAT"}
    for _ in range(trials):
        # All tracks in one view share the same perturbed calibration.
        perturbed = {k: calibrate(k, rng=rng)[0] for k in "OAT"}
        for w, pts, arc in tracks:
            r = measure(w, arc, perturbed[w["key"]], rng)
            variations[w["track"]].append(r)

    output = []
    for w, pts, arc in tracks:
        k, t = w["key"], w["track"]
        base = main[t]
        alt = measure(w, wide_arc(w, pts, simple=True), cameras[k])
        other = measure(w, arc, no_lips[k])
        r = dict(track=t)
        for col in CORE:
            d = np.array([a[col] - base[col] for a in variations[t]])
            r["p90_abs_" + col] = np.percentile(abs(d), 90)
            r["no_lip_delta_" + col] = other[col] - base[col]
            r["linear_delta_" + col] = alt[col] - base[col]
        output.append(r)
    save("sensitivity.csv", output)
    for col in list(output[0])[1:]:
        vals = np.abs([r[col] for r in output])
        print(col, "median and max magnitude", np.round([np.median(vals), max(vals)], 4))


def summary(results):
    report = []
    for k in ("O", "A", "T", "all"):
        subset = [r for r in results if r["key"] == k or k == "all"]
        for col in (*CORE, "first_third_mps", "minus_lane_z_m", "abs_drift_z_m",
                    "abs_landing_z_m", "abs_minus_lane_z_m"):
            vals = [abs(r[col[4:]]) if col.startswith("abs_") else r[col] for r in subset]
            quartiles = np.percentile(vals, [0, 25, 50, 75, 100])
            report.append(dict(key=k, n=len(subset), measure=col,
                               **dict(zip(("min", "q1", "median", "q3", "max"), quartiles))))
            print(k, len(subset), col, np.round(quartiles, 4))
    save("summary.csv", report)


def main():
    cameras = {}
    for view in START:
        cameras[view], err = calibrate(view)
        print(view, "landmark RMS in px", round(err, 3))
    tracks = [(w, pts, wide_arc(w, pts)) for w, pts in observations()]
    results = {}
    for w, pts, arc in tracks:
        k, side, lane = w["key"], int(w["side"]), int(w["lane"])
        cam = cameras[k]
        r = measure(w, arc, cam)
        local_lane = lane if side == 0 else 5 - lane
        nominal = (2.5 - local_lane) * PITCH
        assert abs(r["gate_z_m"] - nominal) < PITCH / 2
        assert pts[0, 0] - 2 <= r["f_gate"] <= pts[0, 0] + 3
        assert abs(r["f_contact"] - float(w["hit"])) < 3
        results[w["track"]] = dict(
            track=w["track"], key=k, hub=("red", "blue")[side], lane_near_to_far=lane,
            lane_left_to_right=local_lane, **r, lane_z_m=nominal,
            minus_lane_z_m=r["landing_z_m"] - nominal,
            first_third_mps=early_speed(w, arc, cam, r), n_images=len(pts),
            rms_v_px=arc.rms_px, rms_clock_frames=arc.rms_frames)
    save("measurements.csv", list(results.values()))
    summary(results.values())
    compare_insets(cameras, results, tracks)
    sensitivity(tracks, cameras, results)


if __name__ == "__main__":
    main()
