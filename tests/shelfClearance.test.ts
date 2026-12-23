import { expect, test } from 'bun:test'
import { Compliance } from '../src/2023/compliance'
import { departure, endBase, launchTime, nodeInfo } from '../src/2023/match'
import {
  BUMPER,
  GRID,
  blocked,
  defaults,
  laneZ,
  limits,
  minReach,
  plan,
  sourcePoint,
  startingBase,
  type Plan,
} from '../src/2023/motion'
import { checkRoute } from '../src/2023/rejoin'
import { clearance, rollerGap } from './approachGeometry'

const config = {
  ...defaults,
  seed: 8,
  piece: 'cube' as const,
  row: 1,
  col: 1,
  section: 0,
  side: -1 as const,
  distance: minReach('cube'),
  source: 'high' as const,
  toss: true,
}

// Stationary cubes are visible throughout Approach, including times before
// feedStart. Measure the complete axles, independently of the intake gates.
function check(p: Plan, prior?: Plan, handoff = 0) {
  const start = p.phases.find((phase) => phase.name === 'Approach')!.start
  const end = p.intakeStart
  const entry = p.sample(end)
  const high = p.c.source === 'high'
  const moving = !!prior && p.c.moveArmWhileDriving !== false
  // Set out as the clock starts, it takes a moment to settle on the tray.
  const waiting = p.sample(Math.max(start, 0.15))
  const parked = waiting.cargo
  expect(p.incoming).toBeUndefined()
  expect(p.feedStart).toBeCloseTo(end, 8)
  expect(parked[1]).toBeCloseTo(high ? 0.948 : 0, 3)
  const flex = new Compliance(config.seed)
  if (prior) {
    expect(p.sample(0).q).toEqual(prior.sample(handoff).q)
    flex.at(prior, handoff)
    flex.handoff(prior, handoff, p)
  }
  let closest = Infinity,
    previous = Infinity,
    highest = 0
  const hz = 360
  for (let i = Math.floor(start * hz); i <= Math.ceil(end * hz); i++) {
    const t = Math.min(end, Math.max(start, i / hz))
    const s = p.sample(t)
    expect(s.held).toBeFalse()
    if (t > 0.15) {
      for (let j = 0; j < 3; j++) expect(s.cargo[j]).toBeCloseTo(parked[j], 4)
      expect(Math.abs(s.roll) + Math.abs(s.bank)).toBeLessThan(1e-3)
    }
    closest = Math.min(closest, clearance(p, t, flex))
    expect(blocked(s.q, p.c, false)).toBe('')
    expect(p.forces(t).usage).toBeLessThanOrEqual(1)
    const before = p.sample(t - 1 / hz)
    for (const [j, rate] of [78, 290, 510].entries()) {
      expect(hz * Math.abs(s.q[j] - before.q[j])).toBeLessThanOrEqual(rate)
      expect(s.q[j]).toBeGreaterThanOrEqual(limits[j][0])
      expect(s.q[j]).toBeLessThanOrEqual(limits[j][1])
    }
    if (!moving) {
      // A driver lines up to within a centimetre. That is all that is left to do.
      expect(s.speed).toBeLessThan(0.07)
      highest = Math.max(highest, s.f.y)
    } else if (t >= end - 0.05) {
      // The hand is over the cube now and only has to come down.
      expect(s.f.mx - s.q[3]).toBeCloseTo(entry.f.mx - entry.q[3], 2)
      expect(s.f.pitch).toBeCloseTo(entry.f.pitch, 0)
      expect(s.f.y).toBeLessThanOrEqual(previous + 1e-9)
      previous = s.f.y
    }
  }
  expect(closest).toBeGreaterThan(0)
  if (moving) {
    const early = p.sample(end - 0.3)
    expect(early.speed).toBeGreaterThan(0.5)
    expect(early.f.y - entry.f.y).toBeGreaterThan(0.03)
  } else if (high) expect(highest - entry.f.y).toBeGreaterThan(0.03)
  expect(rollerGap(entry.q, entry.yaw, waiting)).toBeGreaterThan(0.01)
  // Then straight down into it. The treads touch the vinyl on the way, and
  // before that nothing has moved the cube.
  let bite = end
  while (rollerGap(p.sample(bite).q, p.sample(bite).yaw, waiting) > 0) bite += 1e-3
  expect(bite).toBeLessThan(p.grab)
  for (let j = 0; j < 3; j++) expect(p.sample(bite - 1 / 60).cargo[j]).toBeCloseTo(parked[j], 4)
  expect(p.sample(bite).held).toBeFalse()
  // The wheels pull it up off the surface before the arm moves on.
  expect(p.sample(p.grab + 0.1).cargo[1] - parked[1]).toBeGreaterThan(0.02)
  expect(p.sample(p.driveStart).held).toBeTrue()
  if (p.req.mode === 'cycle') expect(p.flight.scored).toBeTrue()
}

for (const variant of ['moving', 'otherShelf', 'stopped'] as const) {
  test(`the ${variant} high shelf approach clears the cube before the full powered draw`, () => {
    const base = {
      ...defaults,
      seed: config.seed,
      moveArmWhileDriving: variant !== 'stopped',
      toss: true,
    }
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
