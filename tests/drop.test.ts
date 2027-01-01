import { beforeAll, expect, test } from 'bun:test'
import { loadPhysics } from '../shared/physics/rigid'
import { dropBall } from '../shared/trial'
import { invent, seasonPieces } from '../src/bench/pieces'

beforeAll(loadPhysics)
const ball = (id: string) => seasonPieces.find((p) => p.id === id)!
const cargo = ball('blueCargo')
const tennis = ball('tennis')

test('recorded clearance, first contact and first rebound use the actual game and ITF balls', () => {
  for (const [piece, floor, clearance, low, high] of [
    [cargo, 'carpet', 0.9144, 0.635, 0.762],
    [tennis, 'granite', 2.54, 1.35, 1.47],
  ] as const) {
    const run = dropBall(piece.spec, floor, clearance)
    expect(run.heights[0]).toBe(clearance)
    expect(run.impact / run.rate).toBeCloseTo(Math.sqrt((2 * clearance) / 9.81), 1)
    expect(run.peak).toBeGreaterThan(run.impact)
    expect(run.heights[run.peak]).toBeGreaterThanOrEqual(low)
    expect(run.heights[run.peak]).toBeLessThanOrEqual(high)
    expect(run.heights[run.peak]).toBe(Math.max(...run.heights.slice(run.impact)))
    expect(run.heights.every((h) => Number.isFinite(h) && h >= 0)).toBeTrue()
  }
})

test('changing the surface or custom ball changes the trace without retuning the original', () => {
  const before = structuredClone(cargo.spec)
  const carpet = dropBall(cargo.spec, 'carpet', 1)
  const foam = dropBall(cargo.spec, 'bumper', 1)
  const custom = invent('mine', { ...cargo.draft, bounce: 0 })
  const dead = dropBall(custom.spec, 'carpet', 1)
  expect(carpet.heights[carpet.peak]).toBeGreaterThan(foam.heights[foam.peak])
  expect(dead.heights[dead.peak]).toBeLessThan(0.003)
  expect(carpet).toEqual(dropBall(cargo.spec, 'carpet', 1))
  expect(cargo.spec).toEqual(before)
})

test('all standard balls drop from the same bottom clearance, including foam Fuel', () => {
  const balls = seasonPieces.filter((p) => p.draft.base === 'ball')
  for (const { spec, id } of balls) {
    const run = dropBall(spec, 'carpet', 1)
    expect(run.heights[0], id).toBe(1)
    expect(run.heights[run.peak], id).toBeGreaterThan(0)
    expect(run.heights[run.peak], id).toBeLessThan(1)
    expect(run.heights[run.impact], id).toBeLessThan(0.025)
  }
})

test('a slowly falling custom ball reaches the plate, and invalid drop setups fail early', () => {
  const slow = invent('mine', { ...tennis.draft, mass: 10, drag: 0.2 })
  const run = dropBall(slow.spec, 'carpet', 2.54)
  expect(run.impact / run.rate).toBeGreaterThan(3)
  for (const height of [NaN, 0, -1, Infinity, 999]) {
    expect(() => dropBall(tennis.spec, 'granite', height)).toThrow(/height/)
  }
  expect(() => dropBall(ball('cube').spec, 'carpet', 1)).toThrow(/ball/)
  expect(() => dropBall(tennis.spec, 'no plate' as never, 1)).toThrow(/surface/)
})
