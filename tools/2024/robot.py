"""Build the 1414 mesh from Main Assembly.step. Run from the repo root."""

from pathlib import Path
import sys
import re
import numpy as np
import fast_simplification

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root))
from shared.cad.assembly import Assembly, solids, exterior


def reduce_part(v, f, ratio=None):
    # Weld coincident face seams for quadric simplification, then restore
    # hard edges for lighting. Keep more detail for large structural plates.
    if len(f) < 150:
        return v, f
    size = np.ptp(v, axis=0).max()
    fraction = ratio or (0.33 if size > 150 else 0.14 if size > 46 else 0.105)
    # Match the 0.1 mm encoder precision. Collapse smaller seams on
    # enclosed components, keeping the original surface sample locations.
    cell = 0.45 if ratio == 0.045 else 0.1
    _, first, index = np.unique(
        np.rint(v / cell), axis=0, return_inverse=True, return_index=True
    )
    points = v[first]
    t = index.ravel()[f].astype("i")
    a, b, c = t.T
    t = t[(a != b) & (a != c) & (b != c)]
    if not len(t):
        return v, f
    points, t = fast_simplification.simplify(
        points.astype("d"),
        t,
        target_count=min(len(t), max(48, int(len(t) * fraction))),
        agg=9,
    )
    if not len(t):
        return v, f
    # Coplanar facets are merged by the final batch encoder.
    return points[t].reshape(-1, 3), np.arange(t.size, dtype="i").reshape(-1, 3)


# The remaining body keys are the OCP labels of this specific AP242 export.
# Keep the outer motor housings and tires. Remove bolts, hidden bearings,
# inserts, shaft hardware and enclosed MAXSwerve / planetary internals.
hardware = re.compile(
    r"screw|washer|spacer|socket|bolt|rivet|locknut|lock nut|threaded|button head|shaft collar|standoff|insert|retaining ring|bearing|nut |dowel",
    re.I,
)


def visible(name, key, path, vertices):
    if hardware.search(path[-1]):
        return False
    if name == "Drivetrain" and any("MAXSwerve" in part for part in path):
        return (
            key in (84, 93, 141, 143, 197, 209) or np.ptp(vertices, axis=0).max() > 73
        )
    if key in (2, 3, 438, 415, 416, 419, 421, 422, 423, 425, 426, 427, 429, 430, 431):
        return False
    if key != 319 and np.ptp(vertices, axis=0).max() < 16:
        return False
    return True


def validate_sector(v, center):
    # 80-tooth pitch circle, 10 DP. Compare both the addendum and
    # dedendum to the bearing axis before simplifying away tooth tips.
    radii = np.linalg.norm(v[:, 1:] - center, axis=1)
    for r in (104.14, 98.425):
        if np.sum(abs(radii - r) < 0.03) < 100:
            raise ValueError("Unexpected sector gear geometry")


def build(items, meshes):
    assembly = Assembly()
    cache = {}
    pivot = None
    for path, key, transform in items:
        name = path[0].split()[0]
        vertices, faces = meshes[key]
        if name not in ("Drivetrain", "Shooter", "Indexer", "Intake") or not visible(
            name, key, path, vertices
        ):
            continue
        if key not in cache:
            parts = (
                list(solids(vertices, faces, include_open=True))
                if key in (267, 316, 437)
                else [(vertices, faces)]
            )
            if key == 316:
                shaft = parts[11][0]
                center = (shaft.max(0) + shaft.min(0))[1:] / 2
                for gear in (1, 20):
                    validate_sector(parts[gear][0], center)
                pivot = center
                print("Sector axis, mm", center)
            cache[key] = []
            for index, (v, f) in enumerate(parts):
                ratio = None
                if key in (49, 84, 93, 141, 143, 197, 209, 275, 418):
                    f = exterior(v, f)
                    ratio = 0.045
                elif key in (378, 381, 318) or (key == 316 and index in (1, 20)):
                    ratio = 0.68
                elif key == 267:
                    if index == 11:  # reference cube
                        continue
                    ratio = 0.27 if index in (7, 13, 18, 20, 23, 24, 32, 34) else 0.08
                elif key == 437:
                    if index in (2, 4, 12, 20, 25, 33, 39, 45, 46, 47):
                        continue
                    ratio = 0.47 if index in (34, 40, 44) else 0.25
                cache[key].append((index, *reduce_part(v, f, ratio)))
        for index, vertices, faces in cache[key]:
            v = vertices @ transform[:3, :3].T + transform[:3, 3]
            v = v[:, [1, 2, 0]]  # STEP +Y is intake, STEP +Z is up.
            x, y, z = (v.min(0) + v.max(0)) / 2
            body = "shooter" if name == "Shooter" else "base"
            surface = "plate" if np.ptp(v, axis=0).max() > 130 else "steel"
            part = path[-1].lower()
            if key == 267 and index in (13, 23):
                surface = "deck"
            elif key == 267 and index == 21:
                surface = "rear"
            elif key == 378:
                body = "hook"
            elif key == 381:
                body = "pinions"
                surface = "sprocket"
            elif key in (318, 319):
                surface = "tread" if key == 318 else "dark"
                body = "fly" + str(int(y > 340) * 2 + int(x > -65))
            elif "belt" in part or "tire" in part or key in (10, 13, 20, 141):
                surface = "belt"
            elif (
                "kraken" in part
                or "motor" in part
                or key in (11, 49, 84, 93, 143, 197, 418)
            ):
                surface = "dark"
            elif "shaft" in part or key == 316 and index in (1, 20):
                surface = "machined"
            elif "gear" in part or "pulley" in part:
                surface = "sprocket"
            if key in (10, 13) and abs(x - 327) < 1:
                body = "roller"
            if key == 437 and index == 51:
                # This last compound includes the transverse hook bar.
                mask = (v[faces, 1].mean(axis=1) > 456) & (
                    v[faces, 0].mean(axis=1) < -150
                )
                if mask.any():
                    assembly.add("hook", "steel", v, faces[mask])
                    faces = faces[~mask]
            assembly.add(body, surface, v, faces)
    if pivot is None or not np.allclose(pivot, [335.07, 216.807], atol=0.04):
        raise ValueError("Expected Encore main assembly")
    folder = root / "public" / "2024"
    folder.mkdir(parents=True, exist_ok=True)
    assembly.save(folder / "robot.bin")


if __name__ == "__main__":
    from shared.cad.step import extract

    build(*extract(sys.argv[1]))
