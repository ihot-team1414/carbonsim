"""Read a GLB into merged rigid parts and write the repo's gzipped .bin meshes.

The .bin layout matches shared/view/assembly.ts. Every batch stores positions
as int16 tenths of a millimetre, so a batch must stay within 3.27 m of its own
origin. `Pack` splits long assemblies into tiles and appends the tile origin to
the body name as `name|x,y,z`.
"""

import gzip
import json
import struct
from pathlib import Path

import numpy as np

COMPONENT = {5121: np.uint8, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
WIDTH = {"SCALAR": 1, "VEC2": 2, "VEC3": 3, "VEC4": 4}


def matrix(node):
    if "matrix" in node:
        return np.array(node["matrix"], float).reshape(4, 4).T
    m = np.eye(4)
    if "rotation" in node:
        x, y, z, w = node["rotation"]
        m[:3, :3] = [
            [1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
            [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
            [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)],
        ]
    if "scale" in node:
        m[:3, :3] = m[:3, :3] * np.array(node["scale"])
    if "translation" in node:
        m[:3, 3] = node["translation"]
    return m


class Glb:
    """Minimal binary glTF reader. Primitives merge per mesh and material."""

    def __init__(self, path):
        data = Path(path).read_bytes()
        size = struct.unpack_from("<I", data, 12)[0]
        self.json = json.loads(data[20 : 20 + size])
        self.buffer = memoryview(data)[28 + size :]
        self.cache = {}

    def accessor(self, index):
        a = self.json["accessors"][index]
        view = self.json["bufferViews"][a["bufferView"]]
        kind = COMPONENT[a["componentType"]]
        n = WIDTH[a["type"]]
        start = view.get("byteOffset", 0) + a.get("byteOffset", 0)
        stride = view.get("byteStride")
        width = n * np.dtype(kind).itemsize
        if stride and stride != width:
            raw = np.frombuffer(self.buffer, np.uint8, stride * (a["count"] - 1) + width, start)
            rows = np.lib.stride_tricks.as_strided(raw, (a["count"], width), (stride, 1))
            return np.frombuffer(rows.tobytes(), kind).reshape(-1, n)
        return np.frombuffer(self.buffer, kind, a["count"] * n, start).reshape(-1, n)

    def mesh(self, index):
        """[(material index, vertices, faces)] for one mesh, in its own frame."""
        if index in self.cache:
            return self.cache[index]
        groups = {}
        for p in self.json["meshes"][index]["primitives"]:
            if p.get("mode", 4) != 4:
                continue
            v = self.accessor(p["attributes"]["POSITION"]).astype(float)
            f = (
                self.accessor(p["indices"]).reshape(-1, 3).astype(np.int64)
                if "indices" in p
                else np.arange(len(v)).reshape(-1, 3)
            )
            vs, fs = groups.setdefault(p.get("material", -1), ([], []))
            fs.append(f + sum(map(len, vs)))
            vs.append(v)
        out = [(m, np.concatenate(v), np.concatenate(f)) for m, (v, f) in groups.items()]
        self.cache[index] = out
        return out

    def walk(self):
        """Yield (node path, mesh name, mesh index, world matrix)."""
        nodes = self.json["nodes"]

        def visit(i, parent, path):
            node = nodes[i]
            here = parent @ matrix(node)
            path = (*path, node.get("name", ""))
            if "mesh" in node:
                yield path, self.json["meshes"][node["mesh"]].get("name", ""), node["mesh"], here
            for child in node.get("children", []):
                yield from visit(child, here, path)

        for root in self.json["scenes"][self.json.get("scene", 0)]["nodes"]:
            yield from visit(root, np.eye(4), ())

    def colour(self, index):
        """Linear base colour, metalness, roughness and alpha."""
        if index < 0:
            return (0.6, 0.6, 0.6), 0.0, 0.6, 1.0
        m = self.json["materials"][index].get("pbrMetallicRoughness", {})
        r, g, b, a = m.get("baseColorFactor", (1, 1, 1, 1))
        return (r, g, b), m.get("metallicFactor", 1.0), m.get("roughnessFactor", 1.0), a


def weld(v, f, tolerance=2e-5):
    keys = np.round(v / tolerance).astype(np.int64)
    _, first, inverse = np.unique(keys, axis=0, return_index=True, return_inverse=True)
    f = inverse.reshape(-1)[f]
    keep = (f[:, 0] != f[:, 1]) & (f[:, 1] != f[:, 2]) & (f[:, 0] != f[:, 2])
    return v[first], f[keep]


def pieces(v, f):
    """Split a mesh into its connected solids."""
    from scipy.sparse import coo_matrix
    from scipy.sparse.csgraph import connected_components

    n = len(v)
    i, j = np.r_[f[:, 0], f[:, 1]], np.r_[f[:, 1], f[:, 2]]
    graph = coo_matrix((np.ones(len(i), np.int8), (i, j)), shape=(n, n))
    count, label = connected_components(graph, directed=False)
    owner = label[f[:, 0]]
    order = np.argsort(owner, kind="stable")
    ends = np.flatnonzero(np.diff(owner[order])) + 1
    for group in np.split(order, ends):
        used, index = np.unique(f[group], return_inverse=True)
        yield v[used], index.reshape(-1, 3)


def simplify(v, f, density, smallest=0.0, base=48, aggression=5):
    """Decimate each solid to a triangle budget that grows with its size.

    `density` is triangles per metre of bounding diagonal. Solids shorter than
    `smallest` metres are dropped.
    """
    import fast_simplification

    v, f = weld(v, f)
    out_v, out_f, offset = [], [], 0
    for p, q in pieces(v, f):
        size = np.linalg.norm(p.max(0) - p.min(0))
        if size < smallest:
            continue
        goal = int(base + density * size)
        if len(q) > goal:
            r, t = fast_simplification.simplify(
                p.astype(np.float32), q.astype(np.int32), target_count=goal, agg=aggression
            )
            if len(t) >= 4:
                p, q = r.astype(float), t.astype(np.int64)
        out_v.append(p)
        out_f.append(q + offset)
        offset += len(p)
    if not out_v:
        return np.zeros((0, 3)), np.zeros((0, 3), np.int64)
    return np.concatenate(out_v), np.concatenate(out_f)


def shade(v, f, crease=38):
    """Split vertices across creases and average the normals on smooth faces."""
    a, b, c = v[f[:, 0]], v[f[:, 1]], v[f[:, 2]]
    cross = np.cross(b - a, c - a)
    area = np.linalg.norm(cross, axis=1)
    keep = area > 1e-12
    f, cross, area = f[keep], cross[keep], area[keep]
    face = cross / area[:, None]
    corner = f.reshape(-1)
    order = np.argsort(corner, kind="stable")
    owner = np.repeat(np.arange(len(f)), 3)
    normals = np.empty((len(corner), 3))
    limit = np.cos(np.radians(crease))
    ends = np.flatnonzero(np.diff(corner[order])) + 1
    for group in np.split(order, ends):
        faces = owner[group]
        n = face[faces]
        mask = n @ n.T > limit
        total = mask @ (n * area[faces][:, None])
        normals[group] = total / np.maximum(1e-12, np.linalg.norm(total, axis=1))[:, None]
    points = v[corner]
    rows = np.concatenate(
        [np.round(points * 10000), np.round(normals * 1000 / 8) * 8], axis=1
    ).astype(np.int64)
    unique, index = np.unique(rows, axis=0, return_inverse=True)
    return unique, index.reshape(-1)


def split_long(v, f, limit=1.5):
    """Halve long triangles so that every tile holds whole faces."""
    while True:
        edge = np.stack([v[f[:, (i + 1) % 3]] - v[f[:, i]] for i in range(3)], axis=1)
        length = np.linalg.norm(edge, axis=2)
        longest = length.argmax(1)
        far = length.max(1) > limit
        if not far.any():
            return v, f
        t, k = f[far], longest[far]
        r = np.arange(len(t))
        a, b, c = t[r, k], t[r, (k + 1) % 3], t[r, (k + 2) % 3]
        m = len(v) + r
        v = np.concatenate([v, (v[a] + v[b]) / 2])
        f = np.concatenate([f[~far], np.c_[a, m, c], np.c_[m, b, c]])


class Pack:
    def __init__(self):
        self.parts = {}

    def add(self, body, surface, v, f):
        if len(f):
            self.parts.setdefault((body, surface), []).append((v, f))

    def tiles(self):
        for (body, surface), parts in self.parts.items():
            v = np.concatenate([p for p, _ in parts])
            offset = np.cumsum([0, *(len(p) for p, _ in parts[:-1])])
            f = np.concatenate([q + o for (_, q), o in zip(parts, offset)])
            span = v[f].reshape(-1, 3)
            low, high = span.min(0), span.max(0)
            if len(span) and np.abs(span).max() < 3.2:
                yield body, surface, v, f
                continue
            v, f = split_long(v, f)
            count = np.maximum(1, np.ceil((high - low) / 4.8)).astype(int)
            size = (high - low) / count + 1e-9
            tile = np.minimum(((v[f].mean(1) - low) / size).astype(int), count - 1)
            for key in np.unique(tile, axis=0):
                mask = (tile == key).all(1)
                origin = np.round(low + (key + 0.5) * size, 3)
                name = body + "|" + ",".join(f"{x:g}" for x in origin)
                yield name, surface, v - origin, f[mask]

    def write(self, path):
        table, chunks, triangles = [], [], 0
        for body, surface, v, f in self.tiles():
            rows, index = shade(v, f)
            if np.abs(rows[:, :3]).max() > 32767:
                raise ValueError(f"{body} {surface} is too large for one batch")
            table.append([body, surface, len(rows), len(index)])
            triangles += len(index) // 3
            chunks.append(rows.astype("<i2").tobytes())
            chunks.append(index.astype("<u4").tobytes())
            tint = np.full(len(rows), 255, np.uint8).tobytes()
            chunks.append(tint + b"\0" * (-len(tint) % 4))
        head = json.dumps(table, separators=(",", ":"))
        head += " " * (-len(head) % 4)
        raw = struct.pack("<I", len(head)) + head.encode() + b"".join(chunks)
        path = Path(path)
        path.parent.mkdir(parents=True, exist_ok=True)
        # A fixed timestamp keeps repeated exports identical.
        path.write_bytes(gzip.compress(raw, 9, mtime=0))
        print(path, len(table), "batches", triangles, "triangles", path.stat().st_size, "bytes")
