import { expect, test } from 'bun:test'
import { cubeContact } from '../src/2023/cubeContact'
import { cubeExtent, objectRoll, RAD } from '../src/2023/kinematics'
import { defaults, target } from '../src/2023/motion'

function release(row: number, pitch: number) {
  const goal = target({ ...defaults, piece: 'cube', col: 1, row })
  const roll = objectRoll('cube', pitch)
  return {
    row,
    goalX: goal.x,
    goalY: goal.y,
    rest: goal.rest,
    x: goal.x,
    y: goal.y + cubeExtent(pitch) + (row === 2 ? 0.215 : 0.16),
    roll,
    vx: Math.sin(roll) * 0.72,
    vy: -Math.cos(roll) * 0.72,
    omega: 0,
  }
}

// Distinct pitches selected by the planner across 0–6 inches of bumper gap.
const pitches = [
  [10, 14, 20, 24, 30, 34, 36],
  [2, 0],
  [0, -2],
]
for (const [row, angles] of pitches.entries()) {
  test(`row ${row} rebounds and settles on its support across the gap range`, () => {
    for (const pitch of angles) {
      const input = release(row, pitch)
      const { at, duration, impacts, scored } = cubeContact(input)
      expect(scored).toBe(true)
      expect(impacts).toBeGreaterThanOrEqual(2)
      expect(duration).toBeGreaterThan(0.3)
      expect(duration).toBeLessThan(0.85)
      let rise = 0,
        spin = 0,
        penetration = 0,
        jump = 0
      let prev = at(0)
      for (let ms = 1; ms <= Math.ceil(duration * 1000); ms++) {
        const p = at(ms / 1000)
        rise = Math.max(rise, p.vy)
        spin = Math.max(spin, Math.abs(p.omega))
        penetration = Math.max(penetration, input.rest + cubeExtent(p.roll / RAD) - p.y)
        jump = Math.max(jump, Math.hypot(p.x - prev.x, p.y - prev.y, 0.121 * (p.roll - prev.roll)))
        prev = p
      }
      expect(rise).toBeGreaterThan(0.5)
      if (pitch) expect(spin).toBeGreaterThan(0.3)
      expect(penetration).toBeLessThan(0.0025)
      expect(jump).toBeLessThan(0.0025)
      const end = at(duration)
      expect(end.y).toBeCloseTo(input.rest + 0.121, 3)
      expect(end.roll).toBeCloseTo(0, 3)
      expect([end.vx, end.vy, end.omega]).toEqual([0, 0, 0])
      expect(at(duration + 10)).toEqual(end)
    }
  })
}

test('ballistic motion and spin can be sampled out of order without mutating the trace', () => {
  const input = { ...release(0, 10), omega: 0.5 }
  const { at } = cubeContact(input)
  const { row, goalX, goalY, rest, ...start } = input
  expect(at(-1)).toEqual(start)
  const t = 0.0505
  const p = at(t)
  expect(p.x).toBeCloseTo(input.x + input.vx * t, 8)
  expect(p.y).toBeCloseTo(input.y + input.vy * t - (9.80665 * t * t) / 2, 5)
  expect(p.vy).toBeCloseTo(input.vy - 9.80665 * t, 8)
  expect(p.roll).toBeCloseTo(input.roll + t * input.omega, 8)
  const bounce = at(0.2375)
  at(0.2375).x = 0
  at(2).y = 0
  expect(at(0.2375)).toEqual(bounce)
  expect(cubeContact(input).at(0.2375)).toEqual(bounce)
})

test('the hybrid back wall reverses horizontal velocity and friction slows the fall', () => {
  const input = { ...release(2, 0), vx: 1.2 }
  const { at, scored } = cubeContact(input)
  const wall = input.goalX - 0.154 + 0.3571
  expect(at(0.069).x + 0.121).toBeCloseTo(wall, 2)
  expect(at(0.06).vx).toBe(input.vx)
  expect(at(0.09).vx).toBeLessThan(0)
  expect(at(0.09).vy).toBeGreaterThan(at(0.06).vy)
  expect(scored).toBe(true)
})

test('a short high-row release falls onto the middle shelf and misses its target', () => {
  const mid = release(1, 0)
  const { at, duration, scored } = cubeContact({ ...release(0, 0), x: mid.x })
  expect(scored).toBe(false)
  expect(at(duration).y).toBeCloseTo(mid.rest + 0.121, 3)
  expect(at(duration).x).toBeCloseTo(mid.x, 3)
})
