import { expect, test } from 'bun:test'
import { RollingPlan, projectedCube } from '../src/rolling'
import { trafficRisk } from '../src/avoidance'
import { departure, endBase, launchTime, Match, nodeInfo, redirect } from '../src/match'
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
  startingBase,
  type Plan,
} from '../src/motion'
import { fieldClear } from '../src/navigation'
import { draw, nextDelivery } from '../src/variation'
import { Traffic } from '../src/traffic'
import { zebraMatches } from '../src/zebra'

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
  const p = plan(cube, start),
    driver = new RollingPlan(p)
  expect(driver.at(p.feedStart).plan).toBe(p)
  const first = driver.at(p.feedStart + 0.2),
    change = first.change!
  expect(change.reason).toBe('throw')
  expect(p.sample(change.from).speed).toBeGreaterThan(2)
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
  const p = plan(cube, start),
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
  const recording = zebraMatches.find((m) => m.match === '2023cmptx_sf12m1')!
  const tr = new Traffic(true, recording),
    board = new Match()
  const c = { ...defaults, toss: true, seed: 1414 }
  const original = tr.start(board.auto(c, startingBase(c))!, 0, board)
  const route = new RollingPlan(original, tr.predict)
  const final = route.at(original.total)
  expect(final.change?.reason).toBe('pass')
  const empty = new RollingPlan(original, () => []).at(original.total)
  expect(empty.plan).toBe(original)
  const gap = (p: Plan) => {
    let d = 1
    for (let t = 0; t < p.total; t += 0.005) {
      const { q, yaw } = p.sample(t)
      d = Math.min(d, trafficRisk({ x: q[3], z: q[4], yaw }, tr.predict(t)))
    }
    return d
  }
  expect(gap(final.plan)).toBeGreaterThan(gap(original) + 0.08)
  const apex = (final.change!.from + final.change!.until) / 2
  const a = original.sample(apex),
    b = final.plan.sample(apex)
  expect(b.held).toBeTrue()
  expect(difference(original, final.plan, apex)).toBeGreaterThan(0.15)
  expect(b.cargo[0] - b.q[3]).toBeCloseTo(a.cargo[0] - a.q[3], 8)
  expect(b.cargo[2] - b.q[4]).toBeCloseTo(a.cargo[2] - a.q[4], 8)
  expect(final.plan.forces(apex).wheels).not.toEqual(original.forces(apex).wheels)
  const stepped = new RollingPlan(original, tr.predict)
  for (let t = 0; t < original.total; t += 1 / 47) {
    const replayed = stepped.at(t)
    expect(replayed.plan.sample(t).q).toEqual(final.plan.sample(t).q)
  }
  physical(final.plan)
})

test('calibration and a replay joined in motion retain the unmodified past', () => {
  const fixed = plan({ ...cube, seed: 0 }, start)
  expect(new RollingPlan(fixed).at(fixed.total).plan).toBe(fixed)
  const p = plan(cube, start)
  const cursor = p.feedStart + p.incoming!.impact + 0.15
  const joined = new RollingPlan(p, undefined, cursor).at(p.total).plan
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
  const base = traffic.start(raw, 0, board)
  const { plan: corrected, change } = new RollingPlan(base, traffic.predict).at(1.695)
  expect(change?.reason).toBe('throw')
  expect(difference(base, corrected, 1.695)).toBeGreaterThan(0.03)
  for (let i = 16000; i <= 18000; i++) {
    const { q, yaw } = corrected.sample(i / 10000)
    if (!fieldClear(q[3], q[4], extent(yaw))) throw Error('Guard contact at ' + i / 10000)
  }
})
