import { expect, test } from 'bun:test'
import { Quaternion, Vector3 } from 'three'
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

/** When the wheels first reach the cube that waits on the tray. */
function firstTouch(p: Plan, start: number) {
  let t = Math.max(start, 0.15)
  const waiting = p.sample(t)
  while (rollerGap(p.sample(t).q, p.sample(t).yaw, waiting) > 0.02) t += 1 / 360
  return t
}

// Stationary cubes are visible throughout Approach, including times before
// feedStart. Measure the complete axles, independently of the intake gates.
function check(p: Plan, prior?: Plan, handoff = 0) {
  const high = p.c.source === 'high'
  const start = p.phases.find((phase) => phase.name === 'Approach')!.start
  // A cube on the carpet is taken from above. On a tray the hand comes at it from
  // the front with its wheels turning, and pushes it back against the rail.
  const end = high ? firstTouch(p, start) : p.intakeStart
  const entry = p.sample(end)
  const moving = !!prior && p.c.moveArmWhileDriving !== false
  // Set out as the clock starts, it takes a moment to settle on the tray.
  const waiting = p.sample(Math.max(start, 0.15))
  const parked = waiting.cargo
  expect(p.incoming).toBeUndefined()
  expect(p.feedStart).toBeCloseTo(p.intakeStart, 8)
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
      for (let j = 0; j < 3; j++) expect(s.cargo[j]).toBeCloseTo(parked[j], high ? 3 : 4)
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
    } else if (!high && t >= end - 0.05) {
      // The hand is over the cube now and only has to come down.
      expect(s.f.mx - s.q[3]).toBeCloseTo(entry.f.mx - entry.q[3], 2)
      expect(s.f.pitch).toBeCloseTo(entry.f.pitch, 0)
      expect(s.f.y).toBeLessThanOrEqual(previous + 1e-9)
      previous = s.f.y
    }
  }
  expect(closest).toBeGreaterThan(0)
  if (moving) expect(p.sample(end - 0.3).speed).toBeGreaterThan(0.5)
  if (high) {
    // The hand comes over the lip of the tray and turns down behind it.
    if (!moving) expect(highest - p.sample(p.grab).f.y).toBeGreaterThan(0.03)
    expect(p.intakeStart - end).toBeLessThan(0.5)
    // The cube slides, but does not tip or come off the tray.
    for (let t = end; t < p.grab; t += 0.01) {
      const { cargo, rotation, q } = p.sample(t)
      expect(Math.hypot(cargo[0] - parked[0], cargo[2] - parked[2])).toBeLessThan(0.17)
      expect(cargo[1]).toBeCloseTo(parked[1], 1)
      expect(new Vector3(0, 1, 0).applyQuaternion(new Quaternion(...rotation)).y).toBeCloseTo(1, 1)
      expect(blocked(q, p.c, false)).toBe('')
    }
    expect(p.sample(p.grab + 0.2).cargo[1] - parked[1]).toBeGreaterThan(0.02)
    expect(p.sample(p.driveStart).held).toBeTrue()
    if (p.req.mode === 'cycle') expect(p.flight.scored).toBeTrue()
    return
  }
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
  test(`the ${variant} high shelf approach leaves the cube alone until the wheels reach it`, () => {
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

test('a parked high shelf pickup takes the waiting cube from the front', () => {
  check(plan(config, { mode: 'pickup', ...startingBase(config) }))
})

test('direct and stopped floor pickups clear the cube on the carpet', () => {
  const c = { ...config, source: 'floor' as const, moveArmWhileDriving: false }
  const [x, , z] = sourcePoint(c)
  for (const range of [c.distance, 3])
    check(plan(c, { mode: 'pickup', x: x + range, z, yaw: Math.PI }))
})
