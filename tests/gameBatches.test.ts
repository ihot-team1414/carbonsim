import { test, expect } from 'bun:test'
import * as T from 'three'
import {
  softRod,
  solidPoses,
  turn,
  type PieceSpec,
  type TrackedPiece,
} from '../shared/physics/rigid'
import { pieceMaterial } from '../shared/materials'
import { gameBatches } from '../shared/view/gameBatches'
import { createFrcMaterials } from '../shared/view/frcMaterials'
import { seasonsByYear } from '../src/bench/seasons'

test('a field of Fuel uses one instanced draw, including changes in roster and rewind', () => {
  const paint = createFrcMaterials()
  const batches = gameBatches(seasonsByYear[2026].pieces, paint)
  const states = Array.from({ length: 504 }, (_, id) => ({
    kind: 'fuel',
    id,
    position: [id / 10, 1, 2] as const,
    rotation: [0, 0, 0, 1] as const,
  }))
  batches.show(states.slice(0, 1))
  batches.show(states)
  expect(batches.root.children).toHaveLength(1)
  const mesh = batches.root.children[0] as T.InstancedMesh
  expect(mesh.count).toBe(504)
  const m = new T.Matrix4()
  mesh.getMatrixAt(503, m)
  expect(m.elements[12]).toBeCloseTo(50.3)
  batches.show([])
  expect(mesh.count).toBe(0)
  batches.show([states[33]])
  mesh.getMatrixAt(0, m)
  expect(m.elements[12]).toBeCloseTo(3.3)
  batches.dispose()
  expect(batches.root.children.length).toBe(0)
  paint.dispose()
})

test('every segment of a flexible piece follows the recorded bend and its own local rotation', () => {
  const spec: PieceSpec = {
    ...softRod(0.36, 0.018, { young: 4e5 }, 4),
    ...pieceMaterial('foam'),
    mass: 0.1,
    inertia: [0.0011, 0.00002, 0.0011],
  }
  const paint = createFrcMaterials()
  const batches = gameBatches({ wand: { name: 'Wand', material: 'foam', spec } }, paint)
  const rest: TrackedPiece = {
    kind: 'wand',
    id: 0,
    position: [0.5, 1, -2],
    rotation: turn([0, 0, 1], 0.5),
  }
  const bent: TrackedPiece = { ...rest, bend: [0, 0, -0.44, 0, 0, -0.25, 0, 0, 0.25, 0, 0, 0.44] }
  try {
    for (const state of [rest, bent, rest]) {
      batches.show([state])
      const solids = solidPoses(spec, state)
      expect(batches.root.children).toHaveLength(solids.length)
      for (const [i, { position, rotation }] of solids.entries()) {
        const mesh = batches.root.children[i] as T.InstancedMesh
        const m = new T.Matrix4()
        mesh.getMatrixAt(0, m)
        expect(
          new T.Vector3().setFromMatrixPosition(m).distanceTo(new T.Vector3(...position)),
        ).toBeLessThan(1e-6)
        const actual = new T.Quaternion().setFromRotationMatrix(m).normalize()
        expect(actual.angleTo(new T.Quaternion(...rotation))).toBeLessThan(1e-5)
      }
    }
  } finally {
    batches.dispose()
    paint.dispose()
  }
})
