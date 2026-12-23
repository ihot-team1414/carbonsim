"""Rigid-body mesh batches for the web renderer. All source lengths are millimetres."""

import gzip
import json
import struct
from collections import defaultdict
from pathlib import Path

import numpy as np


def _scenes(batches):
    from embreex.rtcore_scene import EmbreeScene
    from embreex.mesh_construction import TriangleMesh

    scenes = defaultdict(EmbreeScene)
    for (body, surface), parts in batches.items():
        if surface == "glass":
            continue
        for vertices, faces, _ in parts:
            TriangleMesh(
                scenes[body],
                np.ascontiguousarray(vertices, dtype="f"),
                np.ascontiguousarray(faces, dtype="i"),
            )
    return scenes


def _occlusion(scene, vn):
    # Low discrepancy directions around the normal, with an 88 mm falloff.
    v = vn[:, :3].astype("f") * 0.1
    n = vn[:, 3:].astype("f") * 0.001
    origin = v + 0.38 * n
    amount = np.zeros(len(v), "f")
    count = 24
    for i in range(count):
        y = (i + 0.5) * 2 / count - 1
        r = np.sqrt(1 - y * y)
        theta = i * 2.39996323
        rays = n + np.array([r * np.cos(theta), y, r * np.sin(theta)], "f")
        rays /= np.maximum(0.0001, np.linalg.norm(rays, axis=1))[:, None]
        d = scene.run(origin, rays, query="DISTANCE")
        amount += np.maximum(0, 1 - d / 88)
    return np.rint(255 * (1 - 0.87 * amount / count)).astype("u1")


def _indexed(parts):
    vertices, faces, normals = [], [], []
    offset = 0
    for v, f, n in parts:
        vertices.append(v)
        faces.append(f + offset)
        normals.append(n)
        offset += len(v)
    v, f = np.vstack(vertices), np.vstack(faces)
    u = v[f[:, 1]] - v[f[:, 0]]
    w = v[f[:, 2]] - v[f[:, 0]]
    fn = np.cross(u, w)
    norms = np.linalg.norm(fn, axis=1)
    good = norms > 0.0001
    f, fn = f[good], fn[good] / norms[good, None]
    if normals[0] is None:
        n = np.zeros_like(v)
        for i in range(3):
            np.add.at(n, f[:, i], fn)
        n /= np.maximum(0.0001, np.linalg.norm(n, axis=1))[:, None]
    else:
        n = np.vstack(normals)
    if not np.abs(v).max() < 3276:
        raise ValueError("Use a body-local origin for coordinates beyond 3276 mm")
    vn = np.c_[np.rint(v * 10), np.rint(n * 1000)].astype("<i2")
    vn, idx = np.unique(vn, axis=0, return_inverse=True)
    return vn, idx.ravel()[f]


class Assembly:
    """One indexed draw per body and finish, with separately baked body occlusion."""

    def __init__(self):
        self.batches = defaultdict(list)

    def add(self, body, surface, vertices, faces, normals=None):
        """Pass normals for a simplified mesh. Otherwise faces that share a
        vertex index are shaded smoothly. Do not mix the two in one batch."""
        self.batches[body, surface].append((vertices, faces, normals))

    def save(self, path):
        # gzip: u32 JSON size, JSON table, then [i16 xyz+normal, u32 indices,
        # u8 ambient occlusion] for each table row, padded to 4-byte boundaries.
        scenes = _scenes(self.batches)
        payload = bytearray()
        info = []
        for (body, surface), parts in self.batches.items():
            vn, f = _indexed(parts)
            print(body, surface, len(parts), len(vn), len(f))
            info.append([body, surface, len(vn), f.size])
            payload.extend(vn.tobytes())
            payload.extend(f.astype("<u4").tobytes())
            payload.extend(_occlusion(scenes[body], vn).tobytes())
            payload.extend(b" " * (-len(payload) % 4))
        header = json.dumps(info).encode()
        header += b" " * (-len(header) % 4)
        data = struct.pack("<I", len(header)) + header + payload
        Path(path).write_bytes(gzip.compress(data, 5, mtime=0))


def solids(v, f, *, include_open=False):
    # extract.py walks the STEP solids in order, with separate vertices per face.
    # Close one shell at a time so touching parts (plate/standoff, tube/socket)
    # do not get welded together and assigned the same material.
    _, mapping = np.unique(np.round(v, 4), axis=0, return_inverse=True)
    edges = set()
    start = 0
    for end, (a, b, c) in enumerate(mapping.ravel()[f].tolist(), 1):
        for u, w in ((a, b), (b, c), (c, a)):
            if u == w:
                continue
            edge = (min(u, w), max(u, w))
            if edge in edges:
                edges.remove(edge)
            else:
                edges.add(edge)
        if not edges:
            vid, face = np.unique(f[start:end], return_inverse=True)
            yield v[vid], face.reshape(-1, 3)
            start = end
    if edges:
        if not include_open:
            raise ValueError("Unclosed STEP shell")
        vid, face = np.unique(f[start:], return_inverse=True)
        yield v[vid], face.reshape(-1, 3)


def exterior(vertices, faces, samples=40):
    """Cull enclosed parts of a dense manufactured component before decimation.

    Cast from triangle centres toward a Fibonacci sphere. Keep a one-ring
    guard at all seams and recesses. Apply only to rigid components whose
    internals are never exposed, such as closed motor cans and electronics.
    """
    from embreex.rtcore_scene import EmbreeScene
    from embreex.mesh_construction import TriangleMesh

    scene = EmbreeScene()
    TriangleMesh(
        scene,
        np.ascontiguousarray(vertices, dtype="f"),
        np.ascontiguousarray(faces, dtype="i"),
    )
    centers = vertices[faces].mean(axis=1).astype("f")
    keep = np.zeros(len(faces), dtype=bool)
    for i in range(samples):
        y = (i + 0.5) * 2 / samples - 1
        angle = i * 2.39996323
        radius = np.sqrt(1 - y * y)
        rays = np.empty((np.count_nonzero(~keep), 3), "f")
        if not rays.size:
            break
        rays[:] = [radius * np.cos(angle), y, radius * np.sin(angle)]
        keep[~keep] = (
            scene.run(centers[~keep] + 0.01 * rays, rays, query="DISTANCE") > 1e4
        )
    _, welded = np.unique(vertices.round(4), axis=0, return_inverse=True)
    indices = welded.ravel()[faces]
    boundary = np.isin(indices, indices[keep]).any(axis=1)
    return faces[boundary]
