import { expect, test } from 'bun:test'
import { checkPiece } from '../../shared/physics/rigid/definitions'
import { compile, pressedBody } from '../../shared/physics/rigid/dents'
import { identity, turn } from '../../shared/physics/rigid/math'
import { samplePiece } from '../../shared/physics/rigid/variation'
import { press, type Shaft } from '../../shared/physics/rigid/wheels'
import { pieces, coralInner } from '../../src/2025/pieces'

const { spec } = pieces.coral
const pose = { position: [0, 0, 0] as const, rotation: identity }
const bore = coralInner
const h = spec.body[0].shape.halfHeight

test('a wheel can enter a hollow tube, then press on its bore and rim', () => {
  const piece = compile(spec)
  const tube = pressedBody(piece, pose)
  const shaft: Shaft = {
    center: [0.005, h + 0.002, 0],
    axis: [0, 0, 1],
    velocity: [0, 0, 0],
    axisVelocity: [0, 0, 0],
    width: 0.01,
    radius: 0.012,
    wheels: [0],
    friction: 0.8,
    stiffness: 10000,
    target: 0.2,
    speed: 0.2,
    pull: 8,
  }
  expect(press([shaft], [], [], tube, 1 / 480, 0)).toBeUndefined()
  const near = { d: 0, x: 0, y: 0, z: 0, part: 0 }
  tube.parts[0].surface(bore - 0.003, h + 0.004, 0, near)
  expect(near.d).toBeCloseTo(0.005, 10)
  expect(near.x).toBeCloseTo(-0.6, 10)
  expect(near.y).toBeCloseTo(0.8, 10)
  tube.parts[0].surface(bore + 0.002, 0, 0, near)
  expect(near.d).toBeCloseTo(-0.002, 10)
  expect(near.x).toBe(-1)
  shaft.center = [bore - 0.009, h - 0.01, 0]
  expect(press([shaft], [], [], tube, 1 / 480, 0)).toBeDefined()
  // Rotating the piece moves the opening with it.
  const turned = pressedBody(piece, { ...pose, rotation: turn([0, 0, 1], Math.PI / 2) })
  turned.parts[0].surface(h - 0.005, 0, 0, near)
  expect(near.d).toBeCloseTo(bore, 9)
})

test('a circular bore stays inside the piece and scales with the sampled wall', () => {
  expect(checkPiece(spec)).toEqual([])
  for (const rollerBore of [0, -0.1, 0.08, Infinity, NaN])
    expect(checkPiece({ ...spec, rollerBore })).not.toEqual([])
  expect(checkPiece({ ...pieces.algae.spec, rollerBore: bore })).not.toEqual([])
  const sampled = samplePiece(spec, 'coral', 1, {
    seed: 22,
    profiles: { coral: { size: [0.99, 0.99] } },
  })
  expect(sampled.rollerBore).toBeCloseTo(0.99 * bore, 12)
})
