"""Turn a STEP assembly into a light, jointed robot for the browser.

    .venv/bin/python tools/robots/pack.py src/2023/robots/team2910.ts

The one argument is the robot's data file. It holds the joints and rollers the
game uses and the part names that belong to each link. See
docs/architecture/new-robot.md. Nothing here knows about a season or a piece.

1. Read the STEP file once and cache the tessellation in cad/cache.
2. Turn it to robot axes, centre it on the bumpers and stand it on its treads.
3. Sort parts into links and finishes.
4. Drop loose pieces that touch nothing, and report parts that a pose leaves
   hanging in the air.
5. Keep the surfaces a camera above the floor can see in any named pose.
6. Simplify to the triangle budget and bake occlusion per link.
"""

import argparse
import hashlib
import json
import pickle
import re
import struct
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from scipy.ndimage import label
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root))
from shared.cad.assembly import Assembly  # noqa: E402

CACHE = root / "cad" / "cache"
BUDGET = 58000
# Fasteners hide in their holes or read as noise at this size.
FASTENER = re.compile(
    r"screw|washer|\bshcs|bhcs|\bbhts|rivet|lock ?nut|hex nut|tee nut|\bbolt\b|dowel|retaining ring",
    re.I,
)
UNPAINTED = (150, 152, 156)


class Config:
    """A robot's data file, with link frames in millimetres."""

    def __init__(self, path):
        command = ["bun", "tools/robots/config.ts", str(path)]
        done = subprocess.run(command, cwd=root, capture_output=True, text=True)
        if done.returncode:
            raise SystemExit(done.stderr)
        if done.stderr:
            print(done.stderr.strip())
        data = json.loads(done.stdout)
        self.id, self.mesh, self.cad = data["id"], data["mesh"], data["cad"]
        self.zero = matrices(data["zero"])
        self.poses = {name: matrices(pose) for name, pose in data["poses"].items()}
        self.moved = matrices(data.get("moved") or {})

    def pattern(self, key):
        return re.compile(self.cad.get(key) or r"(?!)", re.I)


def matrices(pose):
    def matrix(position, rotation):
        x, y, z, w = rotation
        m = np.eye(4)
        m[:3, :3] = [
            [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
            [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
            [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
        ]
        m[:3, 3] = np.array(position) * 1000
        return m

    return {link: matrix(**p) for link, p in pose.items()}


def load(file):
    """Tessellated occurrences, cached because a STEP file takes minutes."""
    source = (root / file).resolve()
    # Teams often keep several robot.step exports. Keep just one entry per path
    # and check its actual content even if a replacement kept the old timestamp.
    key = hashlib.sha256(bytes(source)).hexdigest()
    cache = CACHE / "robot-v1" / f"{key}.pkl"
    with source.open("rb") as stream:
        digest = hashlib.file_digest(stream, "sha256").digest()
    if cache.is_file():
        with cache.open("rb") as stream:
            if stream.read(len(digest)) == digest:
                return pickle.load(stream)

    from shared.cad.coloured import read

    print("reading", file, flush=True)
    robot = read(source, linear=0.45, angular=0.5, holes=55, skip=FASTENER)
    cache.parent.mkdir(parents=True, exist_ok=True)
    # A concurrent box measurement must never see half a mesh.
    with tempfile.TemporaryDirectory(dir=cache.parent) as staging:
        pending = Path(staging) / cache.name
        with pending.open("wb") as stream:
            stream.write(digest)
            pickle.dump(robot, stream, protocol=5)
        pending.replace(cache)
    return robot


def axes(cad):
    """Rows give the robot's forward, up and right in CAD coordinates."""

    def unit(name):
        return np.eye(3)["xyz".index(name[1])] * (1 if name[0] == "+" else -1)

    front, up = unit(cad["front"]), unit(cad["up"])
    return np.array([front, up, np.cross(front, up)])


def placed(robot, cad):
    """Parts in robot axes, before centring."""
    turn = axes(cad)
    mirror = cad.get("mirror")
    for index, o in enumerate(robot.occurrences):
        part = robot.parts[o.key]
        name = " / ".join(o.names[1:]) or o.names[0]
        m = turn @ o.transform[:3, :3]
        v = part.vertices @ m.T + turn @ o.transform[:3, 3]
        f = part.faces if np.linalg.det(m) > 0 else part.faces[:, ::-1]
        if v[:, 1].max() < cad.get("below", -np.inf):
            continue
        colours = part.colours.copy()
        if o.colour:
            colours[:] = o.colour
        yield index, name, v, f, colours
        if mirror and re.search(mirror["parts"], name, re.I):
            k = "xyz".index(mirror["axis"])
            twin = v.copy()
            twin[:, k] = 2 * mirror["at"] - v[:, k]
            yield index, name, twin, f[:, ::-1], colours


def solids(item):
    """Split one part into the bodies that make it up, numbered from 1."""
    index, name, v, f, colours = item
    _, weld = np.unique(np.rint(v * 20), axis=0, return_inverse=True)
    corner = weld.ravel()[f]
    a, b = corner[:, [0, 1]].ravel(), corner[:, [1, 2]].ravel()
    links = coo_matrix((np.ones(len(a)), (a, b)), shape=[weld.max() + 1] * 2)
    owner = connected_components(links, directed=False)[1][corner[:, 0]]
    for number, body in enumerate(np.unique(owner), 1):
        mask = owner == body
        used, faces = np.unique(f[mask], return_inverse=True)
        yield index, f"{name} / {number}", v[used], faces.reshape(-1, 3), colours[mask]


def parts(config):
    """Everything worth drawing, centred and standing on the floor."""
    drop, split = config.pattern("drop"), config.pattern("solids")
    items = [
        item
        for whole in placed(load(config.cad["file"]), config.cad)
        for item in (solids(whole) if split.search(whole[1]) else [whole])
        if not FASTENER.search(item[1].split(" / ")[-1]) and not drop.search(item[1])
    ]

    def bounds(key):
        found = [v for _, name, v, _, _ in items if config.pattern(key).search(name)]
        if not found:
            raise SystemExit(f"No part matches {key} {config.cad[key]!r}")
        return np.min([v.min(0) for v in found], 0), np.max([v.max(0) for v in found], 0)

    low, high = bounds("bumpers")
    middle, half = (low + high) / 2, (high - low) / 2
    origin = np.array([middle[0], bounds("treads")[0][1], middle[2]])
    print(config.id, "origin", origin.round(1), "half length and width", half[[0, 2]].round(1))
    return [(i, name, v - origin, f, c) for i, name, v, f, c in items], origin


def linker(config, origin):
    """Name the link that carries a part."""
    rules = [
        (re.compile(rule[0], re.I), rule[1], rule[2] if len(rule) > 2 else None)
        for rule in config.cad.get("links", [])
    ]
    for _, link, _ in rules:
        if link not in config.zero:
            raise SystemExit(f"links names {link!r}, which is not a joint")

    def named(name, middle):
        for pattern, link, inside in rules:
            if inside and np.linalg.norm(middle / 1000 - inside[:3]) > inside[3]:
                continue
            if pattern.search(name):
                return link
        return None

    moved = config.cad.get("moved")
    if not moved:
        return lambda name, middle, index: named(name, middle) or "base"

    # Compare the same part in both files with what each joint would do to it.
    frame = np.eye(4)
    frame[:3, :3] = axes(config.cad)
    frame[:3, 3] = -origin
    a, b = load(config.cad["file"]).occurrences, load(moved["file"]).occurrences
    if [o.names for o in a] != [o.names for o in b]:
        raise SystemExit("The two files list different parts")
    motion = {link: config.moved[link] @ np.linalg.inv(config.zero[link]) for link in config.zero}

    def link(name, middle, index):
        if chosen := named(name, middle):
            return chosen
        before, after = frame @ a[index].transform, frame @ b[index].transform
        error = {k: np.abs(m @ before - after)[:3].max() for k, m in motion.items()}
        best = min(error, key=error.get)
        if error[best] > 3:
            print(f"{name} moves {error[best]:.0f} mm differently from {best}")
        return best

    return link


def hexed(c):
    return "%02x%02x%02x" % tuple(c[:3])


def finisher(config):
    rules = [(re.compile(p, re.I), p, f) for p, f in config.cad.get("finishes", [])]

    def guess(colour):
        """Most CAD greys are bare aluminium and most dark parts are plastic."""
        if 0 < colour[3] < 240:
            return "clear#"
        rgb = colour[:3] if colour[3] else UNPAINTED
        if max(rgb) - min(rgb) > 34:
            return "painted#"
        return "metal#" if max(rgb) > 92 else "plastic#"

    def finish(name, colour):
        paint = hexed(colour if colour[3] else UNPAINTED)
        for compiled, pattern, result in rules:
            if compiled.search(f"{name} #{paint}" if "#" in pattern else name):
                break
        else:
            result = guess(colour)
        surface, _, chosen = result.partition("#")
        if surface == "bumper":
            return "bumper#ffffff"  # The renderer dyes it for the alliance.
        # Nearly equal greys would otherwise each become a batch.
        chosen = chosen or paint
        steps = [round(int(chosen[i : i + 2], 16) / 17) * 17 for i in (0, 2, 4)]
        return f"{surface}#{hexed(steps)}"

    return finish


def shade(v, f, crease=32):
    """Split vertices at hard edges and give each corner its own normal."""
    _, first, weld = np.unique(
        np.rint(v * 50), axis=0, return_index=True, return_inverse=True
    )
    f = weld.ravel()[f]
    v = v[first]
    f = f[(f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 2] != f[:, 0])]
    n = np.cross(v[f[:, 1]] - v[f[:, 0]], v[f[:, 2]] - v[f[:, 0]])
    area = np.linalg.norm(n, axis=1)
    f, n, area = f[area > 1e-6], n[area > 1e-6], area[area > 1e-6]
    if not len(f):
        return v[:0], f, v[:0]
    unit = n / area[:, None]
    corner = f.ravel()
    order = np.argsort(corner, kind="stable")
    corner, face = corner[order], np.repeat(np.arange(len(f)), 3)[order]
    # Pair every corner with each corner at the same point, then add up the
    # faces that meet it at a shallow angle.
    starts = np.searchsorted(corner, np.arange(len(v) + 1))
    sizes = np.diff(starts)[corner]
    mine = np.repeat(np.arange(len(corner)), sizes)
    step = np.arange(len(mine)) - np.repeat(np.cumsum(sizes) - sizes, sizes)
    theirs = face[starts[corner[mine]] + step]
    near = np.einsum("ij,ij->i", unit[face[mine]], unit[theirs]) > np.cos(np.radians(crease))
    normals = np.stack(
        [np.bincount(mine[near], n[theirs[near], k], len(corner)) for k in range(3)], 1
    )
    normals /= np.maximum(1e-9, np.linalg.norm(normals, axis=1))[:, None]
    # Coarse steps are invisible and make the file a third smaller.
    normals = np.rint(normals * 80) / 80
    key = np.c_[corner, np.rint(normals * 80)]
    _, first, index = np.unique(key, axis=0, return_index=True, return_inverse=True)
    out = np.empty(len(corner), "i8")
    out[order] = index.ravel()
    return v[corner[first]], out.reshape(-1, 3), normals[first]


def touching(pieces, pose, zero, gap=8.0):
    """Label each triangle with the connected group of parts it belongs to.

    Works on a grid, so parts within about one cell of each other count as
    joined. That bridges the space left by fasteners and bearings.
    """
    points, owners, start = [], [], 0
    for p in pieces:
        m = pose[p["link"]] @ np.linalg.inv(zero[p["link"]])
        corners = (p["v"] @ m[:3, :3].T + m[:3, 3])[p["f"]]
        edges = np.linalg.norm(corners - np.roll(corners, 1, axis=1), axis=2).max(1)
        steps = np.ceil(edges / (gap * 0.75)).astype(int).clip(1)
        for n in np.unique(steps):
            a, b = np.meshgrid(np.arange(n + 1), np.arange(n + 1))
            weights = np.stack([a, b, n - a - b], -1).reshape(-1, 3)
            weights = weights[weights[:, 2] >= 0] / n
            rows = np.flatnonzero(steps == n)
            points.append(np.rint(weights @ corners[rows] / gap).reshape(-1, 3).astype("i4"))
            owners.append(np.repeat(rows + start, len(weights)))
        start += len(p["f"])
    points, owners = np.vstack(points), np.concatenate(owners)
    points -= points.min(0)
    grid = np.zeros(points.max(0) + 1, bool)
    grid[tuple(points.T)] = True
    group = label(grid, np.ones((3, 3, 3)))[0]
    found = np.zeros(start, "i4")
    found[owners] = group[tuple(points.T)]
    robot = np.bincount(group[group > 0]).argmax()
    offsets = np.cumsum([0] + [len(p["f"]) for p in pieces])
    return [found[a:b] for a, b in zip(offsets[:-1], offsets[1:])], robot


def strays(pieces, pose, zero):
    """Groups of parts that touch nothing else, as a description, size and members."""
    labels, robot = touching(pieces, pose, zero)
    groups = {}
    for p, found in zip(pieces, labels):
        for group in np.unique(found[found != robot]):
            groups.setdefault(group, []).append((p, found == group))
    for members in groups.values():
        v = np.vstack([p["v"][p["f"][mask]].reshape(-1, 3) for p, mask in members])
        middle, size = (v.min(0) + v.max(0)) / 2000, np.ptp(v, axis=0).max()
        names = ", ".join(dict.fromkeys(p["name"].split(" / ")[-1] for p, _ in members))
        at = ", ".join(f"{x:.3f}" for x in middle)
        yield f"{names[:120]} on {members[0][0]['link']} at [{at}], {size:.0f} mm", size, members


def loose(pieces, config):
    """Drop small pieces left floating, and warn about any that a pose strands."""
    for text, size, members in list(strays(pieces, config.zero, config.zero)):
        if size > 450:
            print("Stands apart:", text)
            continue
        print("Dropped as loose:", text)
        for p, mask in members:
            p["loose"] = p.get("loose", False) | mask
    for p in pieces:
        if "loose" in p:
            p["f"] = p["f"][~p.pop("loose")]
    pieces = [p for p in pieces if len(p["f"])]
    stranded = {}
    for name, pose in config.poses.items():
        for text, _, _ in strays(pieces, pose, config.zero):
            stranded.setdefault(text, []).append(name)
    for text, where in stranded.items():
        print(f"Comes away: {text}, in {', '.join(where)}")
    return pieces


def visible(pieces, poses, zero):
    """Triangles a camera can see from around the robot in any pose."""
    from embreex.mesh_construction import TriangleMesh
    from embreex.rtcore_scene import EmbreeScene

    solid = [p for p in pieces if not p["finish"].startswith("clear")]
    offsets = np.cumsum([0] + [len(p["f"]) for p in solid])
    seen = np.zeros(offsets[-1], bool)
    for number, pose in enumerate(poses):
        vertices, faces, start = [], [], 0
        for p in solid:
            m = pose[p["link"]] @ np.linalg.inv(zero[p["link"]])
            vertices.append(p["v"] @ m[:3, :3].T + m[:3, 3])
            faces.append(p["f"] + start)
            start += len(p["v"])
        v = np.vstack(vertices).astype("f4")
        scene = EmbreeScene()
        TriangleMesh(scene, v, np.vstack(faces).astype("i4"))
        reach = np.abs(v[v[:, 1] < 200][:, [0, 2]]).max() + 130
        # Look hard at the first pose, then share the directions among the rest.
        views = 56 if number == 0 else 14
        for i in range(views):
            # Fibonacci directions, from slightly below level to straight up.
            up = -0.3 + 1.29 * (i + 0.5) / views
            turn = i * 2.39996323 + number
            side = np.sqrt(1 - up * up)
            eye = np.array([side * np.cos(turn), up, side * np.sin(turn)])
            right = np.cross([0, 1, 0], eye)
            right /= np.linalg.norm(right)
            top = np.cross(eye, right)
            a, b = v @ right, v @ top
            step = 1.7
            x, y = np.meshgrid(
                np.arange(a.min(), a.max(), step), np.arange(b.min(), b.max(), step)
            )
            rays = x[..., None] * right + y[..., None] * top
            rays = rays.reshape(-1, 3)
            distance = np.full(len(rays), (v @ eye).max() + 10)
            if up < 0:
                # A camera never goes under the carpet. Start low rays there,
                # and skip the ones that begin beneath the chassis.
                distance = np.minimum(distance, (5 - rays[:, 1]) / up)
                start = rays + distance[:, None] * eye
                keep = np.abs(start[:, [0, 2]]).max(1) > reach
                keep |= start[:, 1] > 6
                rays, distance = rays[keep], distance[keep]
            origin = (rays + distance[:, None] * eye).astype("f4")
            towards = np.broadcast_to((-eye).astype("f4"), origin.shape).copy()
            hit = scene.run(np.ascontiguousarray(origin), towards)
            seen[hit[hit >= 0]] = True
    for p, a, b in zip(solid, offsets[:-1], offsets[1:]):
        shown = seen[a:b]
        # Keep the neighbours too, or an edge seen between rays opens a gap.
        _, weld = np.unique(np.rint(p["v"] * 50), axis=0, return_inverse=True)
        near = np.zeros(weld.max() + 1, bool)
        corners = weld.ravel()[p["f"]]
        near[corners[shown]] = True
        p["f"] = p["f"][shown | near[corners].all(1)]


def compact(p):
    used, index = np.unique(p["f"], return_inverse=True)
    p["v"], p["n"], p["f"] = p["v"][used], p["n"][used], index.reshape(-1, 3)


def simplify(pieces, budget):
    """Hand every part to meshoptimizer in one go and split the answer."""
    weights = sorted({p["weight"] for p in pieces})
    header, blocks, owners = [], [], []
    for weight in weights:
        group = [p for p in pieces if p["weight"] == weight]
        points, faces, start = [], [], [0]
        for i, p in enumerate(group):
            # Simplify shapes alone. Split corners would lock every hard edge.
            _, first, weld = np.unique(
                np.rint(p["v"] * 50), axis=0, return_index=True, return_inverse=True
            )
            p["points"], p["weld"] = p["v"][first], weld.ravel()
            # Points shared by two parts would join them. Move each part by a
            # few microns so that none coincide.
            points.append(p["points"] + np.array([i % 9, i // 9 % 9, i // 81]) * 0.004)
            faces.append(p["weld"][p["f"]] + start[-1])
            start.append(start[-1] + len(first))
        owners.append((group, np.array(start)))
        blocks += [
            np.vstack(points).astype("<f4").tobytes(),
            np.vstack(faces).astype("<u4").tobytes(),
        ]
        header.append(
            {"weight": weight, "vertices": start[-1], "triangles": sum(map(len, faces))}
        )
    text = json.dumps(header).encode()
    text += b" " * (-len(text) % 4)
    with tempfile.TemporaryDirectory() as folder:
        source, target = Path(folder) / "in", Path(folder) / "out"
        source.write_bytes(struct.pack("<I", len(text)) + text + b"".join(blocks))
        command = ["node", "tools/robots/simplify.mjs", source, target, str(budget)]
        done = subprocess.run(command, cwd=root, check=True, capture_output=True, text=True)
        print(done.stdout.strip())
        data = np.frombuffer(target.read_bytes(), "<u4")
    sizes, data = data[: len(weights)], data[len(weights) :]
    for (group, start), size in zip(owners, sizes):
        faces, data = data[:size].reshape(-1, 3).astype("i8"), data[size:]
        owner = np.searchsorted(start, faces[:, 0], side="right") - 1
        for i, p in enumerate(group):
            reshade(p, faces[owner == i] - start[i])


def reshade(p, f):
    """Give each corner of the light mesh the original normal that suits it.

    A tube cut down to eight sides still shades as a tube, because every
    remaining corner sits on the original surface.
    """
    points = p["points"]
    n = np.cross(points[f[:, 1]] - points[f[:, 0]], points[f[:, 2]] - points[f[:, 0]])
    length = np.linalg.norm(n, axis=1)
    f, n = f[length > 1e-3], n[length > 1e-3] / length[length > 1e-3, None]
    order = np.argsort(p["weld"], kind="stable")
    starts = np.searchsorted(p["weld"][order], np.arange(len(points) + 1))
    corner, facing = f.ravel(), np.repeat(n, 3, axis=0)
    best = np.full(len(corner), 0.45)
    normal = facing.copy()
    for k in range(int(np.diff(starts).max(initial=0))):
        there = starts[corner] + k < starts[corner + 1]
        candidate = p["n"][order[np.minimum(starts[corner] + k, len(order) - 1)]]
        match = np.where(there, np.einsum("ij,ij->i", candidate, facing), -1)
        better = match > best
        best[better], normal[better] = match[better], candidate[better]
    key = np.c_[corner, np.rint(normal * 80)]
    _, first, index = np.unique(key, axis=0, return_index=True, return_inverse=True)
    p["v"], p["n"], p["f"] = points[corner[first]], normal[first], index.reshape(-1, 3)


def pack(path, triangles=None, check=False):
    config = Config(path)
    cad = config.cad
    items, origin = parts(config)
    link_of, finish_of = linker(config, origin), finisher(config)
    inner = config.pattern("inner")
    pieces = []
    for index, name, v, f, colours in items:
        if np.ptp(v, axis=0).max() < cad.get("smallest", 14):
            continue
        link = link_of(name, (v.min(0) + v.max(0)) / 2, index)
        paint, which = np.unique(colours, axis=0, return_inverse=True)
        finishes = [finish_of(name, tuple(c)) for c in paint.tolist()]
        for finish in dict.fromkeys(finishes):
            mask = np.isin(which.ravel(), [i for i, x in enumerate(finishes) if x == finish])
            a, b, n = shade(v, f[mask])
            if len(b):
                weight = 2.5 if inner.search(name) else 1.0
                pieces.append(
                    dict(name=name, link=link, finish=finish, v=a, f=b, n=n, weight=weight)
                )
    count = lambda: sum(len(p["f"]) for p in pieces)  # noqa: E731
    print("parts", len(pieces), "triangles", count())
    pieces = loose(pieces, config)
    if check:
        return
    visible(pieces, list(config.poses.values()), config.zero)
    pieces = [p for p in pieces if len(p["f"])]
    for p in pieces:
        compact(p)
    print("in view", len(pieces), "triangles", count())
    simplify(pieces, triangles or cad.get("triangles", BUDGET))
    assembly = Assembly()
    order = list(config.zero)
    for p in sorted(pieces, key=lambda p: (order.index(p["link"]), p["finish"])):
        if len(p["f"]):
            local = p["v"] - config.zero[p["link"]][:3, 3]
            assembly.add(p["link"], p["finish"], local, p["f"], p["n"])
    empty = [link for link in order if not any(link == body for body, _ in assembly.batches)]
    if empty:
        print("No parts on", ", ".join(empty))
    target = root / "public" / config.mesh
    target.parent.mkdir(parents=True, exist_ok=True)
    assembly.save(target)
    print(target.relative_to(root), target.stat().st_size, "bytes", count(), "triangles")


if __name__ == "__main__":
    options = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    options.add_argument("robots", nargs="+", help="robot data files")
    options.add_argument("--triangles", type=int, help="override the budget")
    options.add_argument("--check", action="store_true", help="only sort and check parts")
    chosen = options.parse_args()
    for robot in chosen.robots:
        pack(robot, chosen.triangles, chosen.check)
