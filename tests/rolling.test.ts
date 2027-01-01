import { expect, test } from 'bun:test'
import { RollingPlan, projectedCube } from '../src/2023/rolling'
import { clearance } from '../src/2023/avoidance'
import { observedDrive } from '../src/2023/contacts'
import { departure, endBase, launchTime, Match, nodeInfo, redirect } from '../src/2023/match'
import {
  BUMPER,
  GRID,
  defaults,
  DRIVE_ACCEL,
  DRIVE_SPEED,
  extent,
  laneZ,
  minReach,
  plan,
  windUp,
  type Plan,
} from '../src/2023/motion'
import { fieldClear } from '../src/2023/navigation'
import { draw, nextDelivery } from '../src/2023/variation'
import { Traffic } from '../src/2023/traffic'
import { zebraMatches } from '../src/2023/zebra'
import { expectNear } from './soloDrive'

const cube = {
  ...defaults,
  piece: 'cube' as const,
  seed: 1414,
  toss: true,
  col: 1,
  section: 1,
  distance: minReach('cube'),
}
const start = { mode: 'cycle' as const, x: GRID - BUMPER, z: laneZ(1, 2), yaw: 0 }
// Give the wheels a head start for tests of a new observation at speed.
const inMotion = { ...start, signal: 0.5 }
const difference = (a: Plan, b: Plan, t: number) => {
  const q = a.sample(t).q,
    r = b.sample(t).q
  return Math.hypot(q[3] - r[3], q[4] - r[4])
}
function physical(p: Plan) {
  const dt = 0.005
  let peak = 0,
    acceleration = 0,
    speed = 0
  for (let t = dt; t < p.total - dt; t += dt) {
    const s = p.sample(t),
      q = s.q,
      a = p.sample(t - dt).q,
      b = p.sample(t + dt).q
    if (!fieldClear(q[3], q[4], extent(s.yaw))) throw Error('Guard at ' + t)
    acceleration = Math.max(
      acceleration,
      Math.hypot(a[3] - 2 * q[3] + b[3], a[4] - 2 * q[4] + b[4]) / dt ** 2,
    )
    speed = Math.max(speed, s.speed)
    peak = Math.max(peak, p.forces(t).usage)
  }
  expect(acceleration).toBeLessThanOrEqual(DRIVE_ACCEL)
  expect(speed).toBeLessThan(DRIVE_SPEED)
  expect(peak).toBeLessThan(1)
}

test('a fresh observation changes the interception estimate after the bounce', () => {
  const flight = plan(cube, start).incoming!
  const estimate = (age: number) =>
    projectedCube(flight.at(age - 0.035).cargo, flight.at(age).cargo, 0.035)
  const launch = estimate(0.085),
    bounce = estimate(flight.impact + 0.07)
  expect(Math.hypot(launch.x - bounce.x, launch.z - bounce.z)).toBeGreaterThan(0.1)
  expect(estimate(flight.duration + 0.1)).toEqual(flight.landing)
})

test('the actual wheels change line in flight without rewriting the driven prefix, grip or worker handoff', () => {
  const p = plan(cube, inMotion),
    driver = new RollingPlan(p)
  expect(p.feedStart).toBe(inMotion.signal)
  expect(driver.at(p.feedStart).plan).toBe(p)
  const first = driver.at(p.feedStart + 0.2),
    change = first.change!
  expect(change.reason).toBe('throw')
  // The earlier cue reaches the camera during acceleration.
  expect(p.sample(change.from).speed).toBeGreaterThan(1.5)
  expect(p.sample(change.from + 0.2).speed).toBeGreaterThan(2)
  expect(difference(p, first.plan, (change.from + change.until) / 2)).toBeGreaterThan(0.2)
  for (let t = 0; t <= change.from; t += 0.01) expect(first.plan.sample(t).q).toEqual(p.sample(t).q)
  for (const edge of [change.from, change.until]) {
    expect(first.plan.sample(edge).q).toEqual(p.sample(edge).q)
    expect(difference(p, first.plan, edge + 0.0001)).toBeLessThan(1e-8)
    expect(difference(p, first.plan, edge - 0.0001)).toBeLessThan(1e-8)
  }
  const final = driver.at(p.total).plan
  expect(final).not.toBe(first.plan)
  expect(final.sample(p.feedStart + 0.2).cargo).toEqual(p.sample(p.feedStart + 0.2).cargo)
  expect(final.sample(p.grab).q).toEqual(p.sample(p.grab).q)
  expect(final.sample(p.grab).held).toBeTrue()
  expect(final.sample(p.settled).cargo).toEqual(p.sample(p.settled).cargo)
  expect(launchTime(final)).toBe(launchTime(p))
  expect(endBase(final)).toEqual(endBase(p))
  expect(departure(final, launchTime(final))!.final).toEqual(departure(p, launchTime(p))!.final)
  expect(driver.at(p.feedStart).plan).toBe(p)
  expect(driver.at(p.feedStart + 0.2)).toBe(first)
  expect(driver.at(p.total).plan).toBe(final)
  physical(final)
})

test('redirecting while chasing a bouncing cube inherits position, velocity and flight clock', () => {
  const p = plan(cube, inMotion),
    t = p.feedStart + 0.88
  const latest = new RollingPlan(p).at(t).plan
  expect(difference(p, latest, t)).toBeGreaterThan(0.08)
  const next = redirect(latest, t, { ...cube, row: 1 }, 'cycle')!
  const now = latest.sample(t),
    changed = next.sample(0)
  expect(changed.q).toEqual(now.q)
  expect(changed.cargo).toEqual(now.cargo)
  expect(changed.speed).toBeCloseTo(now.speed, 4)
  expect(next.feedStart).toBeCloseTo(p.feedStart - t, 8)
  expect(next.missed).toBeFalse()
})

test('a rolling pass responds to traffic and keeps the held piece in the gripper', () => {
  const original = plan(
    { ...defaults, seed: 1414, row: 0, section: 1, col: 2 },
    { mode: 'score', x: -8.4, z: 2.13, yaw: 0 },
  )
  const { q } = original.sample(1.53)
  const bot = { x: q[3], z: q[4], vx: 0, vz: 0, yaw: 0 }
  const run = observedDrive(original, () => [bot])!
  expect(run.last).toBeUndefined()
  expect(covered(original)).toBeLessThan(-0.5)
  expect(covered(run.plan)).toBeGreaterThan(0.015)
  function covered(p: Plan) {
    let d = Infinity
    for (let t = 0; t < p.drop; t += 0.005) {
      const { q, yaw } = p.sample(t)
      d = Math.min(d, clearance({ x: q[3], z: q[4], yaw }, bot))
    }
    return d
  }
  let moved = false
  const seat = run.plan.sample(0).grasp!.position
  for (let t = 0; t < run.plan.drop - 1 / 60; t += 1 / 47) {
    const b = run.plan.sample(t)
    const elapsed = run.clock(t)
    const a = original.sample(elapsed)
    expect(b.held).toBeTrue()
    // The cone rides where the wheels took it, however hard the drive swerves.
    const at = b.grasp!.position
    expect(Math.hypot(...at.map((v, i) => v - seat[i]))).toBeLessThan(0.01)
    if (!moved && Math.hypot(b.q[3] - a.q[3], b.q[4] - a.q[4]) > 0.25) {
      moved = true
      expect(run.plan.forces(t).wheels).not.toEqual(original.forces(elapsed).wheels)
      run.plan.sample(run.plan.total)
      expect(run.plan.sample(t).q).toEqual(b.q)
    }
    // Worked out from how it moved. A swerve takes a little more than the plan did.
    expect(run.plan.forces(t).usage).toBeLessThan(1.5)
  }
  expect(moved).toBeTrue()
  expectNear(run.plan.sample(run.plan.drop).q, original.robot(original.drop).q)
})

test('calibration and a replay joined in motion retain the unmodified past', () => {
  const fixed = plan({ ...cube, seed: 0 }, start)
  expect(new RollingPlan(fixed).at(fixed.total).plan).toBe(fixed)
  const p = plan(cube, start)
  const cursor = p.feedStart + p.incoming!.impact + 0.15
  const joined = new RollingPlan(p, cursor).at(p.total).plan
  for (let t = 0; t <= cursor; t += 0.012) expect(joined.sample(t).q).toEqual(p.sample(t).q)
})

test('a late SF9 interception leaves the deck guard clear between steering samples', () => {
  const board = new Match()
  for (let i = 0; i < 27; i++) {
    if (i !== 19) board.scores.set(i, { ...defaults, ...nodeInfo(i) })
  }
  const seed = 3661672725
  const gap = 0.064 * draw(seed, 4) ** 2
  const prev = plan(
    { ...cube, ...nodeInfo(20), seed, gap },
    {
      mode: 'score',
      x: GRID - BUMPER - gap,
      z: laneZ(-1, 2),
      yaw: 0,
    },
  )
  const traffic = new Traffic(
    true,
    zebraMatches.find((m) => m.match === '2023cmptx_sf9m1')!,
  )
  traffic.now = 293.29551006733374
  const raw = board.auto(nextDelivery(prev.c), endBase(prev), departure(prev, launchTime(prev)))!
  // This correction follows the early throw, while the cube is rolling.
  const base = traffic.start(raw)
  expect(base.feedStart).toBeCloseTo(windUp, 9)
  const seen = 1.695 + windUp
  const { plan: corrected, change } = new RollingPlan(base).at(seen)
  expect(change?.reason).toBe('throw')
  expect(difference(base, corrected, seen)).toBeGreaterThan(0.03)
  for (let i = Math.floor(10000 * (seen - 0.1)); i <= 10000 * (seen + 0.1); i++) {
    const { q, yaw } = corrected.sample(i / 10000)
    if (!fieldClear(q[3], q[4], extent(yaw))) throw Error('Guard contact at ' + i / 10000)
  }
})
