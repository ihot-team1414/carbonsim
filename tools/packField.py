"""From arm-lab run .venv/bin/python tools/packField.py after extract.py.
Only static field fixtures. The practice assemblies remain in assembly.bin.
"""
import base64
from collections import defaultdict
import gzip
import json
import pickle
import struct
import subprocess
from pathlib import Path

import numpy as np
from embreex.rtcore_scene import EmbreeScene
from embreex.mesh_construction import TriangleMesh

items, meshes = pickle.loads(Path('cad/field.pkl').read_bytes())


def fixture(path, k):
    assembly = int(path[0][4:])
    if assembly in (29, 30, 31):
        if k in (20, 48, 50, 55):
            return 'rail', 'clear'
        if k == 30:
            return 'rail', 'yellow'
        if k in (42, 44, 51, 52, 60, 61, 69, 70):
            return 'rail', 'latch'
        return 'rail', 'alloy'
    if assembly == 33:
        return 'wall', {73: 'plate', 100: 'clear', 81: 'trim'}.get(k, 'alloy')
    if assembly == 35:
        return 'wall', {193: 'clear', 195: 'white', 189: 'plate'}.get(k, 'alloy')
    if assembly == 38:
        return 'supply', {375: 'tray', 376: 'cube', 377: 'cone'}[k]
    if assembly == 42:
        # Only the outer dividers, coloured ramps, and back/side guards
        # absent from the center bay in tools/pack.py.
        sub = int(path[1][4:])
        if k in (395, 398):
            return ('leftRamp' if sub in (1259, 1286) else 'rightRamp'), 'ramp'
        if k in (300, 305, 313):
            return 'wings', 'clear'
        if k in (302, 303, 306, 309) or (sub in (1276, 1281) and k in
                (206, 207, 210, 212, 214, 216, 217, 261, 262)):
            return 'wings', 'alloy'


groups = defaultdict(list)
for path, k, tm in items:
    role = fixture(path, k)
    if role:
        groups[role].append((k, tm))

# Simplify each unique fastener, extrusion etc. once, before placing it.
# Three's bundled meshoptimizer uses absolute error in the source CAD units.
library = {}
for parts in groups.values():
    for k, _ in parts:
        if k in library:
            continue
        v, f = meshes[k]
        v, index = np.unique(v.round(4), axis=0, return_inverse=True)
        library[k] = [v.ravel().tolist(), index.ravel()[f].ravel().tolist()]
script = """
import { MeshoptSimplifier as opt } from 'three/examples/jsm/libs/meshopt_simplifier.module.js'
import { readFileSync } from 'node:fs'
await opt.ready
const parts = JSON.parse(readFileSync(0,'utf8'))
for (const [key, [v,f]] of Object.entries(parts)) {
  const tol = key === '376' || key === '377' ? 1.5 : 1.1
  const [tri] = opt.simplify(new Uint32Array(f), new Float32Array(v), 3,
    Math.min(f.length, 36), tol, ['ErrorAbsolute'])
  parts[key] = [...tri]
}
process.stdout.write(JSON.stringify(parts))
"""
indices = json.loads(subprocess.check_output(['node', '--input-type=module', '-e', script],
                                            input=json.dumps(library).encode()))


def unit(v):
    return v / np.maximum(np.linalg.norm(v, axis=1, keepdims=True), 1e-9)


def prepare(k):
    v = np.array(library[k][0]).reshape(-1, 3)
    f = np.array(indices[str(k)]).reshape(-1, 3)
    a, b, c = v[f].transpose(1, 0, 2)
    face = unit(np.cross(b - a, c - a))
    # Split sharp edges, keeping radii and rolled tubes smooth.
    adjacent = defaultdict(list)
    for i, n in zip(f.ravel(), face.repeat(3, axis=0)):
        adjacent[i].append(n)
    normals = []
    for i, n in zip(f.ravel(), face.repeat(3, axis=0)):
        neighbors = np.array(adjacent[i])
        normals.append(neighbors[neighbors @ n > .7].sum(axis=0))
    vn = np.c_[v[f.ravel()], unit(np.array(normals)).round(3)]
    vn, idx = np.unique(vn, axis=0, return_inverse=True)
    return vn[:, :3], vn[:, 3:], idx.ravel().reshape(-1, 3)


parts = {k: prepare(k) for k in library}
payload = bytearray()
header = []
scene = EmbreeScene()
batches = {}
for key, placements in groups.items():
    vertices, normals, faces = [], [], []
    offset = 0
    for k, tm in placements:
        v, n, f = parts[k]
        vertices.append(v @ tm[:3, :3].T + tm[:3, 3])
        normals.append(n @ tm[:3, :3].T)
        faces.append(f + offset)
        offset += len(v)
    v = np.vstack(vertices).astype('f')
    f = np.vstack(faces).astype('i')
    if key[1] != 'clear':
        TriangleMesh(scene, v, f)
    batches[key] = v, np.vstack(normals).astype('f'), f

for (name, surface), (v, n, f) in batches.items():
    ao = np.ones(len(v))
    if surface != 'clear':
        for i in range(20):
            y = (i + .5) / 10 - 1
            r = np.sqrt(1 - y*y)
            ray = unit(n + [r*np.cos(i*2.39996), y, r*np.sin(i*2.39996)])
            d = scene.run(v + .45*n, ray.astype('f'), query='DISTANCE')
            ao -= .045 * np.clip(1 - d/110, 0, 1)
    center = ((v.min(0) + v.max(0)) / 2).round().astype(int)
    scale = min(10, int(32766 / np.abs(v-center).max()))
    assert scale > 0 and len(v) < 65536
    header.append([name, surface, len(v), f.size, center.tolist(), scale])
    payload.extend(np.rint((v-center)*scale).astype('<i2').tobytes())
    payload.extend(np.rint(np.c_[n*127, ao*255]).astype('i2').astype('u1').tobytes())
    payload.extend(f.astype('<u2').tobytes())
    print(name, surface, len(v), len(f))

encoded = base64.b64encode(gzip.compress(payload, compresslevel=9, mtime=0)).decode()
Path('src/2023/renderer/fieldCad.ts').write_text(
    '// Generated by tools/packField.py from the FIRST 2023 CHARGED UP field STEP.\n'
    'export const fixtures: [string, string, number, number, number[], number][] = [\n' +
    ''.join('  ' + json.dumps(row) + ',\n' for row in header) +
    "]\nexport const geometry =\n  '" + encoded + "'\n")
