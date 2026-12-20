import { expect, test } from 'bun:test'
import { Compliance } from '../src/2023/compliance'
import { rollerContact } from '../src/2023/intake'
import { departure, endBase, launchTime, nodeInfo } from '../src/2023/match'
import {
  BUMPER, GRID, blocked, defaults, laneZ, limits, minReach, plan, sourcePoint, startingBase,
  type Plan,
} from '../src/2023/motion'
import { checkRoute } from '../src/2023/rejoin'
import { clearance } from './approachGeometry'

const config = {
  ...defaults, seed: 8, piece: 'cube' as const, row: 1, col: 1, section: 0,
  side: -1 as const, distance: minReach('cube'), source: 'high' as const, toss: true,
}

// Stationary cubes are visible throughout Approach, including times before
// feedStart. Measure the complete axles, independently of the intake gates.
function check(p: Plan, prior?: Plan, handoff = 0) {
  const start = p.phases.find((phase) => phase.name === 'Approach')!.start
  const end = p.intakeStart
  const entry = p.sample(end)
  const high = p.c.source === 'high'
  const moving = !!prior && p.c.moveArmWhileDriving !== false
  const parked = p.sample(start).cargo
  expect(p.incoming).toBeUndefined()
  expect(p.feedStart).toBeCloseTo(end, 8)
  expect(parked[1]).toBeCloseTo(high ? 0.948 : 0, 8)
  const flex = new Compliance(config.seed)
  if (prior) {
    expect(p.sample(0).q).toEqual(prior.sample(handoff).q)
    flex.at(prior, handoff)
    flex.handoff(prior, handoff, p)
  }
  let closest = Infinity, contacts = 0, previous = Infinity, highest = 0
  const hz = 360
  for (let i = Math.floor(start * hz); i <= Math.ceil(end * hz); i++) {
    const t = Math.min(end, Math.max(start, i / hz))
    const s = p.sample(t)
    expect(s.held).toBeFalse()
    expect(s.cargo).toEqual(parked)
    expect(Math.abs(s.roll) + Math.abs(s.bank)).toBeLessThan(1e-9)
    expect(s.rollerAngle).toBe(0)
    expect(s.drawForce).toBe(0)
    closest = Math.min(closest, clearance(p, t, flex))
    if (rollerContact('cube', s.q, s.yaw, s)) contacts++
    expect(blocked(s.q, p.c, false)).toBe('')
    expect(p.forces(t).usage).toBeLessThanOrEqual(1)
    const before = p.sample(t - 1 / hz)
    for (const [j, rate] of [78, 290, 510].entries()) {
      expect(hz * Math.abs(s.q[j] - before.q[j])).toBeLessThanOrEqual(rate)
      expect(s.q[j]).toBeGreaterThanOrEqual(limits[j][0])
      expect(s.q[j]).toBeLessThanOrEqual(limits[j][1])
    }
    if (!moving) {
      expect(s.speed).toBe(0)
      highest = Math.max(highest, s.f.y)
    } else if (t >= end - 0.37) {
      expect(s.f.mx - s.q[3]).toBeCloseTo(entry.f.mx - entry.q[3], 8)
      expect(s.f.pitch).toBeCloseTo(entry.f.pitch, 8)
      expect(s.f.y).toBeLessThanOrEqual(previous + 1e-9)
      previous = s.f.y
      const after = p.sample(t + 1 / hz)
      // A 39 mm quintic descent in 180 ms peaks just below 7 m/s².
      expect(Math.abs(after.f.y + before.f.y - 2 * s.f.y) * hz ** 2).toBeLessThan(7.1)
    }
  }
  expect(closest).toBeGreaterThan(0)
  expect(contacts).toBe(0)
  if (moving) {
    const early = p.sample(end - 0.3)
    expect(early.speed).toBeGreaterThan(0.5)
    expect(early.f.y - entry.f.y).toBeGreaterThan(0.03)
  } else if (high) expect(highest - entry.f.y).toBeGreaterThan(0.03)
  expect(entry.f.y - parked[1] - 0.121).toBeCloseTo(0.061, 8)
  expect(p.grab - end).toBeCloseTo(high ? 0.26 : 0.23, 8)
  const bite = p.capture!.contact
  expect(bite - end).toBeCloseTo(high ? 0.042312 : 0.03293, 5)
  const before = p.sample(bite - 1e-6)
  expect(before.cargo).toEqual(parked)
  expect(rollerContact('cube', before.q, before.yaw, before)).toBeUndefined()
  const first = p.sample(bite)
  expect(rollerContact('cube', first.q, first.yaw, first)).toBeDefined()
  expect(first.rollerAngle).toBeGreaterThan(0)
  expect(p.sample(bite + 0.001).drawForce).toBeGreaterThan(0)
  expect(p.sample(p.grab - 1e-7).held).toBeFalse()
  expect(p.sample(p.grab).held).toBeTrue()
  expect(p.sample(p.grab).cargo[1] - parked[1]).toBeCloseTo(high ? 0.042 : 0.034, 8)
  if (p.req.mode === 'cycle') expect(p.flight.scored).toBeTrue()
}

for (const variant of ['moving', 'otherShelf', 'stopped'] as const) {
  test(`the ${variant} high shelf approach clears the cube before the full powered draw`, () => {
    const base = { ...defaults, seed: config.seed, moveArmWhileDriving: variant !== 'stopped', toss: true }
    const prior = plan(
      { ...base, ...nodeInfo(0) },
      { mode: 'score', x: GRID - BUMPER, z: laneZ(-1, 0), yaw: 0 },
    )
    const handoff = launchTime(prior)
    const next = plan(
      { ...base, ...config, pickupVariant: variant === 'otherShelf' ? variant : undefined },
      { mode: 'cycle', ...endBase(prior, handoff), brake: departure(prior, handoff) },
    )
    check(variant === 'moving' ? checkRoute(next, () => []).plan : next, prior, handoff)
  })
}

test('a parked high shelf pickup reaches over the waiting cube', () => {
  check(plan(config, { mode: 'pickup', ...startingBase(config) }))
})

test('direct and stopped floor pickups clear the cube on the carpet', () => {
  const c = { ...config, source: 'floor' as const, moveArmWhileDriving: false }
  const [x, , z] = sourcePoint(c)
  for (const range of [c.distance, 3])
    check(plan(c, { mode: 'pickup', x: x + range, z, yaw: Math.PI }))
})
