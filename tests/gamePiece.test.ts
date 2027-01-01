import { expect, test } from 'bun:test'
import * as T from 'three'
import { cubeSkin, gamePiece, setCubePrintFrame } from '../src/2023/renderer/gamePiece'
import { REAR_HALF_SPACING } from '../src/2023/intake'
import {
  CONE_HEIGHT,
  CONE_REACH,
  FEED,
  HAND,
  CUBE_FEED,
  CUBE_OFFSET,
  CUBE_GAP,
  REAR_RADIUS,
  REAR_ROLLER,
  ROLLER_HALF_SPACING,
  ROLLER_RADIUS,
} from '../src/2023/kinematics'

// Project each triangle edge into the plane perpendicular to the roller.
// A chord can cut through the tread even when both endpoints are clear.
function clearance(geometry: T.BufferGeometry, x: number, y: number, radius: number) {
  const pos = geometry.attributes.position
  const indices = geometry.index!.array
  let closest = Infinity
  for (let i = 0; i < indices.length; i++) {
    const a = indices[i],
      b = indices[i % 3 === 2 ? i - 2 : i + 1]
    const ax = pos.getX(a) - x,
      ay = pos.getY(a) - y
    const dx = pos.getX(b) - pos.getX(a),
      dy = pos.getY(b) - pos.getY(a)
    const length = dx * dx + dy * dy
    const t = length ? T.MathUtils.clamp(-(ax * dx + ay * dy) / length, 0, 1) : 0
    closest = Math.min(closest, (ax + t * dx) ** 2 + (ay + t * dy) ** 2)
  }
  return Math.sqrt(closest) - radius
}

test('the cone flattens across the green pair, spreads along the shafts and keeps an open tip', () => {
  const cone = gamePiece(new T.Group(), 'cone')
  const shell = (cone.children[0] as T.Mesh).geometry
  expect((cone.clone().children[0] as T.Mesh).geometry).toBe(shell)
  const pos = shell.attributes.position
  const rest = pos.array.slice()
  for (let i = 0; i <= 20; i++) {
    cone.userData.compress(i / 20)
    const reach = CONE_REACH + FEED * (1 - i / 20)
    const front = clearance(shell, ROLLER_HALF_SPACING, reach - HAND, ROLLER_RADIUS)
    const back = clearance(shell, REAR_HALF_SPACING, reach - REAR_ROLLER, REAR_RADIUS)
    expect(front).toBeGreaterThan(0)
    expect(back).toBeGreaterThan(0)
    if (i === 20) {
      expect(front).toBeLessThan(0.001)
      expect(back).toBeLessThan(0.001)
    }
  }
  let spread = 0,
    opening = Infinity
  for (let i = 0; i < pos.count; i++) {
    if (Math.abs(pos.getY(i) - (CONE_REACH - HAND)) < 0.002)
      spread = Math.max(spread, Math.abs(pos.getZ(i)))
    if (Math.abs(pos.getY(i) - CONE_HEIGHT) < 0.00001)
      opening = Math.min(opening, Math.hypot(pos.getX(i), pos.getZ(i)))
  }
  expect(spread).toBeGreaterThan(0.085)
  expect(opening).toBeGreaterThan(0.002)
  expect(opening).toBeLessThan(0.009)
  cone.userData.compress(0)
  expect(pos.array).toEqual(rest)
})

test('the cube makes separate side contacts and recovers its exact panel shape after seeking', () => {
  const { geometry, deform } = cubeSkin()
  const { position, normal } = geometry.attributes
  const rest = position.array.slice()
  const edges = new Map<string, number>()
  const seams: [number, number][] = []
  for (let i = 0; i < position.count; i++) {
    const key = new T.Vector3().fromBufferAttribute(position, i).toArray().join(',')
    const other = edges.get(key)
    if (other === undefined) edges.set(key, i)
    else seams.push([other, i])
  }
  expect(seams.length).toBeGreaterThan(0)
  for (let i = 0; i <= 20; i++) {
    const u = i / 20
    deform(u)
    const offset = CUBE_OFFSET + CUBE_FEED * (1 - u)
    const green = clearance(
      geometry,
      CUBE_GAP / 2 + ROLLER_RADIUS,
      offset - ROLLER_HALF_SPACING,
      ROLLER_RADIUS,
    )
    const black = clearance(
      geometry,
      -CUBE_GAP / 2 - REAR_RADIUS,
      offset - REAR_HALF_SPACING,
      REAR_RADIUS,
    )
    expect(green).toBeGreaterThan(0)
    expect(black).toBeGreaterThan(0)
    if (u === 0.5) {
      expect(green).toBeLessThan(0.001)
      expect(black).toBeGreaterThan(0.005)
    }
    if (u === 1) {
      expect(green).toBeLessThan(0.001)
      expect(black).toBeLessThan(0.001)
    }
  }
  for (const [a, b] of seams) {
    for (const attr of [position, normal]) {
      expect(new T.Vector3().fromBufferAttribute(attr, a)).toEqual(
        new T.Vector3().fromBufferAttribute(attr, b),
      )
    }
  }
  const held = position.array.slice()
  deform(0.62)
  deform(1)
  expect(position.array).toEqual(held)
  deform(0)
  expect(position.array).toEqual(rest)
})

test('each cube symmetry carries both prints upright without moving the skin or another clone', () => {
  const cube = gamePiece(new T.Group(), 'cube')
  const pivot = cube.children[0]
  const skin = pivot.children[0] as T.Mesh
  const original = skin.geometry
  const copy = cube.clone()
  const other = copy.children[0].children[0] as T.Mesh
  const axes = [new T.Vector3(1, 0, 0), new T.Vector3(0, 1, 0), new T.Vector3(0, 0, 1)]
  axes.push(...axes.map((axis) => axis.clone().negate()))
  const layouts = new Set()
  for (const front of axes) {
    for (const up of axes) {
      if (front.dot(up)) continue
      const right = new T.Vector3().crossVectors(up, front)
      const q = new T.Quaternion().setFromRotationMatrix(
        new T.Matrix4().makeBasis(right, up, front),
      )
      setCubePrintFrame(copy, q.toArray())
      const { uv, position, normal } = other.geometry.attributes
      layouts.add(uv)
      expect(position).toBe(original.attributes.position)
      expect(normal).toBe(original.attributes.normal)
      expect(other.geometry.index).toBe(original.index)
      expect(skin.geometry).toBe(original)

      // The upper-right quadrant of the printed atlas tile must land at
      // the same physical point on each face when seen from outside.
      const sides: number[] = []
      for (let i = 0; i < uv.count; i++) {
        if (uv.getX(i) !== 0.375 || uv.getY(i) !== 0.75) continue
        const p = new T.Vector3().fromBufferAttribute(position, i)
        const side = Math.sign(p.dot(front))
        sides.push(side)
        expect(p.dot(up)).toBeCloseTo(0.0605, 6)
        expect(p.dot(right)).toBeCloseTo(0.0605 * side, 6)
        expect(p.dot(front) * side).toBeGreaterThan(0.11)
      }
      expect(sides.sort()).toEqual([-1, 1])
      setCubePrintFrame(copy, [-q.x, -q.y, -q.z, -q.w])
      expect(other.geometry.attributes.uv).toBe(uv)
    }
  }
  expect(layouts.size).toBe(24)
  setCubePrintFrame(copy)
  expect(other.geometry).toBe(original)

  cube.userData.grip(0.85, 0.7, -0.22, 0.31)
  const held = original.attributes.position.array.slice()
  setCubePrintFrame(cube, [0, Math.SQRT1_2, 0, Math.SQRT1_2])
  expect(pivot.rotation.toArray()).toEqual([-0.22, -0.31, 0.7, 'ZXY'])
  expect(skin.geometry.attributes.position.array).toEqual(held)
  expect(skin.geometry.boundingSphere).toBe(original.boundingSphere)
})
