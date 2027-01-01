import { afterAll, afterEach, expect, test } from 'bun:test'
import * as T from 'three'
import type { GamePiece } from '../shared/game'
import { turn, type Solid } from '../shared/physics/rigid'
import { pipe } from '../shared/physics/rigid/pipe'
import { createFrcMaterials } from '../shared/view/frcMaterials'
import { gamePieceModel } from '../shared/view/gamePiece'
import { pieces as cubes } from '../src/2018/cubes'
import { annulus, pieces as panels } from '../src/2019/pieces'
import { pieces as tennis } from '../src/2022/cargo'
import { pieces as reef } from '../src/2025/pieces'
import { pieces as fuel } from '../src/2026/fuel'

const paint = createFrcMaterials()
const geometries = new Set<T.BufferGeometry>()
afterEach(() => {
  for (const g of geometries) g.dispose()
  geometries.clear()
})
afterAll(() => paint.dispose())

const inch = 0.0254
const { algae, coral } = reef

type Part = T.Mesh<T.BufferGeometry, T.MeshStandardMaterial>
function model(piece: GamePiece) {
  const root = gamePieceModel(piece, paint)
  expect(root.name).toBe(piece.name)
  const parts = root.children as Part[]
  for (const mesh of parts) {
    expect(mesh.constructor).toBe(T.Mesh)
    expect(mesh.children).toHaveLength(0)
    expect(mesh.material).toBeInstanceOf(T.MeshStandardMaterial)
    expect(mesh.castShadow).toBe(!mesh.material.transparent)
    expect(mesh.receiveShadow).toBeTrue()
    const { position, normal } = mesh.geometry.attributes
    expect(position.count).toBeGreaterThan(0)
    expect(position.count).toBe(normal.count)
    expect(position.array.every(Number.isFinite)).toBeTrue()
    expect(normal.array.every(Number.isFinite)).toBeTrue()
    geometries.add(mesh.geometry)
    // The renderer reads each local matrix directly to create the batch.
    const transform = new T.Matrix4().compose(mesh.position, mesh.quaternion, mesh.scale)
    expect(mesh.matrix.equals(transform)).toBeTrue()
  }
  root.updateMatrixWorld(true)
  return { root, parts }
}

function size(root: T.Object3D, x: number, y: number, z: number) {
  const box = new T.Box3().setFromObject(root, true)
  expect(box.getCenter(new T.Vector3()).length()).toBeLessThan(1e-6)
  const extent = box.getSize(new T.Vector3())
  expect(extent.x).toBeCloseTo(x, 6)
  expect(extent.y).toBeCloseTo(y, 6)
  expect(extent.z).toBeCloseTo(z, 6)
}

test('ball skins see the centred rest sphere, with one instancing batch per colour', () => {
  const balls: [GamePiece, number][] = [
    [panels.cargo2019, 6.5 * inch],
    [tennis.redCargo, 4.75 * inch],
    [tennis.blueCargo, 4.75 * inch],
    [algae, 8.125 * inch],
    [fuel.fuel, 0.075],
  ]
  for (const [piece, radius] of balls) {
    const { root, parts } = model(piece)
    expect(parts).toHaveLength(1)
    const [m] = parts
    expect(m.material).toBe(paint.get(piece.material, piece.color))
    expect(m.matrix.equals(new T.Matrix4())).toBeTrue()
    size(root, 2 * radius, 2 * radius, 2 * radius)
    const p = m.geometry.attributes.position
    const vertex = new T.Vector3()
    let error = 0
    for (let i = 0; i < p.count; i++) {
      error = Math.max(error, Math.abs(vertex.fromBufferAttribute(p, i).length() - radius))
    }
    expect(error).toBeLessThan(1e-7)
    if (piece.style === 'fuel') {
      expect(m.geometry.index!.count / 3).toBeLessThanOrEqual(560)
    }
  }
})

// Cast in both directions. A correct bounding box alone would allow a solid
// plug, a missing back face, or a pipe with inward and outward normals swapped.
function hit(root: T.Group, x: number, y: number, dx: number, dy: number) {
  const ray = new T.Raycaster(new T.Vector3(x, y, 0), new T.Vector3(dx, dy, 0))
  return ray.intersectObject(root)[0]
}

test('the sheet, printed faces and loop tape follow a resized annular collider', () => {
  for (const [outer, bore, depth, body] of [
    [9.625 * inch, 3 * inch, 0.44 * inch, panels.hatch.spec.body],
    [0.314, 0.123, 0.014, annulus(0.123, 0.314, 0.014, 12)],
  ] as const) {
    const piece = { ...panels.hatch, spec: { ...panels.hatch.spec, body } }
    const { root, parts } = model(piece)
    size(root, 2 * outer, depth, 2 * outer)
    const sheet = parts.find((m) => m.material === paint.get('polycarbonate'))!
    size(sheet, (2 * outer * 19) / 19.25, (depth * 0.1875) / 0.44, (2 * outer * 19) / 19.25)
    expect(hit(root, 0, 0, 1, 0).distance).toBeCloseTo(bore, 6)
    expect(parts).toHaveLength(4)
    for (const sign of [-1, 1]) {
      expect(hit(root, bore - 0.0005, sign, 0, -sign)).toBeUndefined()
      const rim = hit(root, outer * 0.97, sign, 0, -sign)
      expect(rim.point.y).toBeCloseTo((sign * depth) / 2, 6)
      expect((rim.object as Part).material.color.r).toBeGreaterThan(0.85)
      expect((rim.object as Part).material.color.b).toBeGreaterThan(0.8)
      // Both faces have printed and clear regions, and no ink in the bore.
      const seen = new Set<T.Material>()
      for (let i = 1; i <= 60; i++) {
        const x = bore + ((outer - bore) * i) / 60
        const front = hit(root, x, sign, 0, -sign)
        if (front) seen.add((front.object as Part).material)
      }
      expect(seen.size).toBe(4)
      expect(seen.has(paint.get('vinyl', piece.color))).toBeTrue()
    }
  }
})

test('the cut film still faces out when the bore is 97% of the panel diameter', () => {
  const body = annulus(0.35 * 0.97, 0.35, 0.003)
  const { parts } = model({ ...panels.hatch, spec: { ...panels.hatch.spec, body } })
  const a = new T.Vector3(),
    b = new T.Vector3(),
    c = new T.Vector3()
  for (const { geometry } of parts) {
    const { position, normal } = geometry.attributes
    const index = geometry.index!
    let reversed = 0
    for (let i = 0; i < index.count; i += 3) {
      const first = index.getX(i)
      const side = normal.getY(first)
      if (Math.abs(side) !== 1) continue
      a.fromBufferAttribute(position, first)
      b.fromBufferAttribute(position, index.getX(i + 1)).sub(a)
      c.fromBufferAttribute(position, index.getX(i + 2)).sub(a)
      if (b.cross(c).y * side <= 0) reversed++
    }
    expect(reversed).toBe(0)
  }
})

test('chamfered pipe ends and the inner wall follow independent bore and length edits', () => {
  const edit: GamePiece = {
    ...coral,
    spec: {
      ...coral.spec,
      body: [{ shape: { type: 'cylinder', radius: 0.11, halfHeight: 0.18 } }],
      cavity: pipe(0.11, 0.065, 0.18),
    },
  }
  for (const [piece, r, bore, h] of [
    [coral, 2.25 * inch, 2 * inch, (11.875 * inch) / 2],
    [edit, 0.11, 0.065, 0.18],
  ] as const) {
    const { root, parts } = model(piece)
    expect(parts).toHaveLength(1)
    size(root, 2 * r, 2 * h, 2 * r)
    for (const sign of [-1, 1]) {
      expect(hit(root, bore - 0.0001, sign, 0, -sign)).toBeUndefined()
      expect(hit(root, (r + bore) / 2, sign, 0, -sign).point.y).toBeCloseTo(sign * h, 6)
      expect(Math.abs(hit(root, r - 0.0001, sign, 0, -sign).point.y)).toBeLessThan(h)
      expect(hit(root, 0, h * 0.9 * sign, sign, 0).distance).toBeCloseTo(bore, 6)
      expect(hit(root, sign, 0, -sign, 0).distance).toBeCloseTo(1 - r, 6)
    }
  }
})

test('raised cube details stay inside the cover envelope, including a non-square edit', () => {
  const base = cubes.powerCube
  for (const half of [base.spec.body[0].shape.half, [0.18, 0.15, 0.215]] as const) {
    const { root, parts } = model({
      ...base,
      spec: { ...base.spec, body: [{ shape: { ...base.spec.body[0].shape, half } }] },
    })
    size(root, 2 * half[0], 2 * half[1], 2 * half[2])
    expect(parts.some((m) => m.material === paint.get('powerCube'))).toBeTrue()
    expect(new Set(parts.map((m) => m.material)).size).toBeGreaterThan(1)
    expect(parts.length).toBeLessThanOrEqual(4)
  }
})

test('an unstyled compound piece retains every solid and local transform', () => {
  const body: Solid[] = [
    {
      shape: { type: 'box', half: [0.1, 0.07, 0.02] },
      at: [0.12, 0.03, -0.1],
      rotation: turn([0, 0, 1], 0.73),
    },
    { shape: { type: 'torus', radius: 0.1, tube: 0.01 }, at: [0.04, 0.1, 0.12] },
  ]
  const piece = { ...coral, style: undefined, color: 0xabc123, spec: { ...coral.spec, body } }
  const { parts } = model(piece)
  expect(parts.map((m) => m.geometry.type)).toEqual(['BoxGeometry', 'TorusGeometry'])
  for (const [i, m] of parts.entries()) {
    expect(m.material).toBe(paint.get('coral', piece.color))
    expect(body[i].at).toEqual(m.position.toArray())
    expect(body[i].rotation ?? [0, 0, 0, 1]).toEqual(m.quaternion.toArray())
  }
})
