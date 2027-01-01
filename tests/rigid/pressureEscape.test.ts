import { expect, test } from 'bun:test'
import { compile } from '../../shared/physics/rigid/dents'
import { squeeze, type Plate } from '../../shared/physics/rigid/squeeze'
import type { Vec3 } from '../../shared/physics/rigid/math'
import { pieces } from '../../src/2025/pieces'

test('an open vertical or oblique escape rules out a roller corner', () => {
  const stock = compile(pieces.algae.spec)
  const wall = (sign: number): Plate => ({
    other: { type: 'fixture', id: String(sign) },
    at: [0, 0, 0],
    support: [0, 0, 0],
    normal: [Math.SQRT1_2, 0, sign * Math.SQRT1_2],
    collider: sign,
    friction: 0,
    gap: -0.003,
    travel: [0, 0, 0],
  })
  function closes(normals: Vec3[]) {
    const walls = [wall(-1), wall(1)]
    const rollers = normals.map((normal) => ({ normal }))
    return !!squeeze(1, stock, walls, [0, 0, 0], rollers)?.enclosure
  }
  // All three layouts have the same enclosing projection on X/Z.
  expect(
    closes([
      [-0.6, -0.8, 0],
      [0.8, -0.6, 0],
    ]),
  ).toBeFalse()
  // Both rollers clear if the ball moves along (-1,-1,0), even
  // with one roller above the ball and one below.
  expect(
    closes([
      [-0.6, 0.8, 0],
      [0.8, -0.6, 0],
    ]),
  ).toBeFalse()
  expect(
    closes([
      [-0.8, 0.6, 0],
      [0.6, -0.8, 0],
    ]),
  ).toBeTrue()
})

test('bumper pressure needs enough friction even close to parallel', () => {
  const stock = compile(pieces.algae.spec)
  for (const angle of [0.05, 0.13, 0.2]) {
    const threshold = Math.tan(angle)
    const face = (sign: number, friction: number): Plate => ({
      other: { type: 'robot', id: sign > 0 ? 1 : 0, link: 'base' },
      at: [sign * 0.2, 0, 0],
      support: [sign * 0.2, 0, 0],
      normal: [sign * Math.cos(angle), 0, Math.sin(angle)],
      collider: sign,
      friction,
      gap: -0.003,
      travel: [0, 0, 0],
    })
    // The paired solve uses the bisector. Its lateral component must
    // fit inside the narrower of the two friction cones.
    const a = face(1, threshold + 0.2)
    const b = face(-1, threshold - 0.001)
    expect(squeeze(1, stock, [a, b], [0, 0, 0])).toBeUndefined()
    expect(squeeze(1, stock, [b, a], [0, 0, 0])).toBeUndefined()
    const c = face(-1, threshold + 0.001)
    const pair = squeeze(1, stock, [a, c], [0, 0, 0])
    expect(pair).toBeDefined()
    const shear = Math.min(...pair!.ends.map((p) => p.friction))
    expect(shear).toBeCloseTo(0.001 / (1 + threshold * c.friction), 6)
  }
})
