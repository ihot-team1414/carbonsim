import { expect, test } from 'bun:test'
import { clearance, replayDetours, routeTraffic, trafficRisk, type Detour } from '../src/avoidance'
import { departure, endBase, idOf, Match, nodeInfo, redirect } from '../src/match'
import { BUMPER, defaults, extent, GRID, laneZ, minReach, plan, startingBase } from '../src/motion'
import { fieldClear } from '../src/navigation'
import { Traffic, pathGap } from '../src/traffic'
import { zebraMatches } from '../src/zebra'

test('changing the recording retains the drive up to the cursor', () => {
  const match = new Match()
  const traffic = new Traffic(true)
  const raw = match.auto(defaults, startingBase(defaults))!
  const first = traffic.start(raw, 0, match)
  const cursor = first.driveStart + 1.15
  const next = new Traffic(true, zebraMatches[1]).start(first, cursor, match)
  expect(next.c).toEqual(first.c)
  for (let t = 0; t <= cursor; t += 0.01) {
    const a = first.sample(t)
    const b = next.sample(t)
    expect([b.q, b.yaw, b.speed]).toEqual([a.q, a.yaw, a.speed])
  }
  expect(next.sample(cursor).q).toEqual(first.sample(cursor).q)
})

for (const mode of ['pickup', 'cycle'] as const) {
  test(`${mode} without a score can take a faster lane while keeping the requested piece and node`, () => {
    const traffic = new Traffic(true)
    traffic.now = 35.6
    const c = { ...defaults, feedError: mode === 'cycle' ? 0.35 : 0 }
    const raw = plan(c, { mode, x: GRID - BUMPER, z: laneZ(1, 2), yaw: 0 })
    const singleLane = plan(c, {
      ...raw.req,
      predict: traffic.predict,
      coordinate: routeTraffic(traffic.predict),
    })
    const match = new Match()
    const p = traffic.start(raw, 0, match)
    expect(p.c).toEqual(raw.c)
    expect(p.missed).toBe(mode === 'cycle')
    expect(p.settled).toBe(Infinity)
    expect(p.total).toBeLessThan(singleLane.total)
    expect(pathGap(p, traffic.replay.at, traffic.now).min).toBeGreaterThanOrEqual(0.015)
    match.record(p)
    expect(match.scores.size).toBe(0)
  })
}

function thrownCycle() {
  const previous = plan(
    { ...defaults, toss: true, row: 1, col: 0, section: 0 },
    { mode: 'score', x: GRID - BUMPER, z: laneZ(0, 0), yaw: 0 },
  )
  return plan(
    {
      ...defaults,
      toss: true,
      piece: 'cube',
      distance: minReach('cube'),
      row: 1,
      col: 1,
      section: -1,
    },
    { mode: 'cycle', ...endBase(previous), brake: departure(previous, previous.settled) },
  )
}

test('a thrown cube can leave before a crossing robot reaches its pickup spot', () => {
  const traffic = new Traffic(true)
  // The crossing cuts through the landing spot during the old chute
  // reservation, after a floor pickup can already be accelerating away.
  traffic.now = 230.92
  const raw = thrownCycle()
  const p = traffic.start(raw)
  expect(p.flight.scored).toBeTrue()
  expect(p.grab).toBeLessThan(raw.grab + 0.25)
  expect(p.settled).toBeLessThan(raw.settled + 0.5)
  expect(pathGap(p, traffic.replay.at, traffic.now).min).toBeGreaterThan(0.1)
})

test('Auto preserves the cube and requested node when redirected at the instant of release', () => {
  const raw = thrownCycle()
  const committed = redirect(raw, raw.feedStart, raw.c, 'cycle')!
  expect(committed.req.throwElapsed).toBe(0)
  const match = new Match()
  for (const id of [0, 1, 2])
    match.scores.set(id, { ...defaults, ...nodeInfo(id), piece: id === 1 ? 'cube' : 'cone' })
  const traffic = new Traffic(true)
  traffic.now = 35.6
  const p = traffic.start(committed, 0, match)
  expect(p.c).toEqual(committed.c)
  expect(p.sample(0.25).cargo).toEqual(committed.sample(0.25).cargo)
  expect(pathGap(p, traffic.replay.at, traffic.now).min).toBeGreaterThanOrEqual(0.015)
})

test('Auto clears fixed traffic at pace and finishes every open node', () => {
  const match = new Match()
  const traffic = new Traffic(true)
  const epoch = traffic.now
  let raw = match.auto(defaults, startingBase(defaults))!
  let redirected = false
  let worst = 1
  let peak = 0
  let minimum = Infinity
  let sum = 0
  let samples = 0
  for (let lap = 0; lap < 27; lap++) {
    const p = traffic.start(raw, 0, match)
    expect(p.c.source).toBe(defaults.source)
    expect(match.scores.has(idOf(p.c))).toBeFalse()
    expect(pathGap(p, traffic.replay.at, traffic.now).min).toBeGreaterThanOrEqual(0.015)
    if (idOf(p.c) !== idOf(raw.c) || p.c.piece !== raw.c.piece) redirected = true
    if (!lap) {
      const index = traffic.replay.teams.findIndex((team) => team.team === 3655)
      let closest = 1
      for (let t = 0; t < raw.settled; t += 0.01) {
        const { q, yaw } = raw.sample(t)
        closest = Math.min(closest, clearance({ x: q[3], z: q[4], yaw }, traffic.predict(t)[index]))
      }
      expect(closest).toBeLessThan(0)
      expect(Math.abs(p.phases.find((s) => s.name === 'Drive')!.avoidance!.bend)).toBeGreaterThan(
        0.4,
      )
    }
    // The worker sends only curve parameters, including any wait before
    // launching a spline. Its reconstruction must preserve the actual clock.
    if (p.phases.some(({ detour }) => detour?.curve?.kind === 'spline' && detour.curve.wait)) {
      const routes: Record<string, Detour> = {}
      for (const phase of p.phases) if (phase.detour) routes[phase.name] = phase.detour
      const restored = plan(p.c, {
        ...p.req,
        coordinate: replayDetours(traffic.predict, structuredClone(routes)),
      })
      expect(restored.total).toBe(p.total)
      for (let t = 0; t < p.total; t += 0.031) {
        const a = p.sample(t)
        const b = restored.sample(t)
        expect([b.q, b.yaw, b.speed]).toEqual([a.q, a.yaw, a.speed])
      }
    }
    for (let t = 0; t < p.settled; t += 0.005) {
      const { q, yaw, speed } = p.sample(t)
      if (!fieldClear(q[3], q[4], extent(yaw)))
        throw Error(`Guard contact on lap ${lap + 1} at ${t}`)
      // A fixed seven-metre band excludes both launch and docking ramps.
      if (q[3] >= -9.5 && q[3] <= -2.5) {
        minimum = Math.min(minimum, speed)
        sum += speed
        samples++
      }
      worst = Math.min(worst, trafficRisk({ x: q[3], z: q[4], yaw }, traffic.predict(t)))
      peak = Math.max(peak, p.forces(t).usage)
    }
    traffic.sample(p.settled)
    match.record(p)
    if (lap === 2) expect(match.points).toBe(20)
    if (lap < 26) raw = match.auto(p.c, endBase(p), departure(p, p.settled))!
  }
  expect(redirected).toBeTrue()
  expect(worst).toBeGreaterThan(0)
  expect(peak).toBeLessThanOrEqual(1)
  expect(minimum).toBeGreaterThan(2.65)
  expect(sum / samples).toBeGreaterThan(4)
  expect(match.points).toBe(135)
  expect(traffic.now - epoch).toBeLessThan(335)
}, 90000)
