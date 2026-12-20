import { expect, test } from 'bun:test'
import { clearance, trafficRisk } from '../src/2023/avoidance'
import { checkRoute, retryThrow } from '../src/2023/rejoin'
import { observedDrive, type Continuation } from '../src/2023/contacts'
import { departure, endBase, idOf, launchTime, Match, nodeInfo, redirect } from '../src/2023/match'
import {
  BUMPER,
  defaults,
  GRID,
  laneZ,
  matches,
  minReach,
  plan,
  startingBase,
} from '../src/2023/motion'
import { Traffic, pathGap } from '../src/2023/traffic'
import { alternateAim, nextDelivery, preferredPickup } from '../src/2023/variation'
import { zebraMatches } from '../src/2023/zebra'
import { routeClear } from './routeClearance'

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
  test(`${mode} without a score steers around traffic while keeping the requested piece and node`, () => {
    const traffic = new Traffic(true)
    traffic.now = 35.6
    const c = { ...defaults, feedError: mode === 'cycle' ? 0.35 : 0 }
    const raw = plan(c, { mode, x: GRID - BUMPER, z: laneZ(1, 2), yaw: 0 })
    const match = new Match()
    const route = traffic.start(raw, 0, match)
    const { plan: p, impacts } = checkRoute(route, traffic.world())
    expect(p.c).toEqual(raw.c)
    expect(p.missed).toBe(mode === 'cycle')
    expect(p.settled).toBe(Infinity)
    expect(p.sample(p.total).held).toBe(mode === 'pickup')
    expect(impacts?.intents?.length).toBeGreaterThan(0)
    expect(impacts?.aligned).toBeTrue()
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
  const route = traffic.start(committed, 0, match)
  const { plan: p, impacts } = checkRoute(route, traffic.world())
  expect(p.c).toEqual(committed.c)
  expect(p.sample(0.25).cargo).toEqual(committed.sample(0.25).cargo)
  expect(impacts?.aligned).toBeTrue()
  expect(p.sample(p.grab).held).toBeTrue()
  expect(p.flight.scored).toBeTrue()
})

test('an unseeded lost throw earns no points and retries with a fresh aim from the measured pose', () => {
  const traffic = new Traffic(true, zebraMatches[0], 2075)
  // One driver update earlier than the clear crossing, the impact
  // still takes this cube out of play.
  const epoch = 315.2097950455602
  const initial = { camera: { seed: 0, elapsed: epoch - traffic.now, frames: [] }, peers: [] }
  traffic.now = epoch
  const match = new Match()
  for (let id = 0; id < 27; id++)
    if (id < 18 || id > 21) match.scores.set(id, { ...defaults, ...nodeInfo(id) })
  const c = { ...defaults, piece: 'cube' as const, distance: 0.8, toss: true }
  const base = { x: GRID - BUMPER, z: 0, yaw: 0 }
  const previous = plan({ ...c, ...nodeInfo(22) }, { ...base, mode: 'score' })
  const brake = departure(previous, previous.stowed - 0.26851612886295984)
  const raw = plan({ ...c, ...nodeInfo(21) }, { ...base, mode: 'cycle', brake })
  const route = traffic.start(raw, 0, match, true, initial.camera)
  const { plan: p } = checkRoute(route, traffic.world(), 0, true, undefined, initial, match)
  expect(p.lostThrow).toBeTrue()
  expect(p.req.deflection?.lost).toBeTrue()
  expect(p.flight.scored).toBeFalse()
  expect(p.free).toBe(Infinity)
  expect(p.sample(p.total).held).toBeFalse()
  expect(match.projected(p).points).toBe(match.points)
  const retry = retryThrow(p)
  expect(idOf(retry.c)).toBe(idOf(p.c))
  expect(retry.req.throwSeed).toBe(alternateAim(0, 0))
  expect(retry.sample(0).q).toEqual(p.sample(p.total).q)
}, 15000)

test('Auto finishes every open node using successive camera histories and no early score', () => {
  let match = new Match()
  const traffic = new Traffic(true)
  const epoch = traffic.now
  let raw = match.auto({ ...defaults, toss: true }, startingBase(defaults))!
  let worst = 1,
    sum = 0,
    samples = 0
  let initial: Continuation | undefined
  for (let lap = 0; lap < 27;) {
    const route = traffic.start(raw, 0, match, true, initial?.camera)
    const {
      plan: p,
      impacts,
      stages,
    } = checkRoute(route, traffic.world(), 0, true, undefined, initial, match)
    const handoff = p.lostThrow || lap === 26 ? p.total : launchTime(p)
    const commanded = stages.at(-1)!.command
    // A replacement can already be an alternate rail pass on assignment.
    const chosen = raw.c.preferredPickup ? p.c : preferredPickup(p.c)
    expect(chosen).toEqual({ ...raw.c, ...nodeInfo(idOf(p.c)) })
    if (raw.req.throwSeed !== undefined) {
      expect(p.req.throwSeed).toBe(raw.req.throwSeed)
      expect(p.feedStart).toBeCloseTo(raw.feedStart, 10)
    }
    expect(matches(p.c.piece, p.c.row, p.c.col)).toBeTrue()
    expect(idOf(p.observedAt!(0).plan.c)).toBe(idOf(raw.c))
    for (const stage of stages.slice(0, -1))
      expect(match.projected(stage.plan).points).toBe(match.points)
    expect(match.scores.has(idOf(p.c))).toBeFalse()
    expect(impacts?.aligned).toBeTrue()
    if (p.lostThrow) {
      expect(p.sample(p.total).held).toBeFalse()
      expect(p.flight.scored).toBeFalse()
      expect(match.projected(p).points).toBe(match.points)
    } else {
      expect(p.flight.scored).toBeTrue()
      expect(p.sample(p.grab).held).toBeTrue()
      expect(p.sample(p.drop).q).toEqual(commanded.sample(commanded.drop).q)
    }
    if (!lap) {
      const index = traffic.replay.teams.findIndex((team) => team.team === 3655)
      let closest = 1
      for (let t = 0; t < raw.settled; t += 0.01) {
        const { q, yaw } = raw.sample(t)
        closest = Math.min(closest, clearance({ x: q[3], z: q[4], yaw }, traffic.world()(t)[index]))
      }
      expect(closest).toBeLessThan(0)
      const direct = observedDrive(raw, traffic.world(), 0, false)!
      expect(direct.first?.index).toBe(index)
      expect(direct.first!.impulse).toBeGreaterThan(50)
      expect(impacts!.last).toBeUndefined()
      expect(p.total).toBeLessThan(direct.plan.total)
      expect(
        impacts?.intents?.some((i) => i.knots.some((k) => Math.hypot(k.x, k.z) > 0.2)),
      ).toBeTrue()
    }
    for (let t = 0; t < handoff; t += 0.005) {
      const s = p.sample(t)
      const { q, speed } = s
      if (!routeClear(s, p.c.piece, 2e-6))
        throw Error(`Guard contact on lap ${lap + 1} at ${t}`)
      if (q[3] >= -9.5 && q[3] <= -2.5) {
        sum += speed
        samples++
      }
      const frame = impacts!.sample(t)!
      worst = Math.min(worst, trafficRisk(frame.own, frame.peers))
    }
    expect(routeClear(p.sample(handoff), p.c.piece, 2e-6)).toBeTrue()
    traffic.sample(handoff)
    initial = p.historyAt!(handoff)!
    expect(initial.camera.elapsed).toBeCloseTo(traffic.now - epoch, 8)
    if (p.lostThrow) {
      // A genuine block requires another throw, even if other nodes
      // needed retries earlier in the match. Keep the full-grid time cap.
      expect(traffic.now - epoch).toBeLessThan(430)
      raw = retryThrow(p)
      expect(raw.c.source).toBe('low')
      expect(raw.c.seed).toBe(p.c.seed)
      expect(raw.req.throwSeed).toBeDefined()
      expect(raw.req.throwSeed).not.toBe(p.req.throwSeed ?? p.c.seed)
      expect(p.total - p.feedStart + raw.feedStart).toBeGreaterThanOrEqual(1.35)
      expect(idOf(raw.c)).toBe(idOf(p.c))
      expect(raw.sample(0).q).toEqual(p.sample(p.total).q)
      continue
    }
    match = match.projected(p)
    if (lap === 2) expect(match.points).toBe(20)
    lap++
    if (lap < 27) raw = match.auto(nextDelivery(p.c), endBase(p, handoff), departure(p, handoff))!
  }
  expect(worst).toBeGreaterThan(-0.01)
  expect(sum / samples).toBeGreaterThan(2.1)
  expect(match.points).toBe(135)
  expect(traffic.now - epoch).toBeLessThan(430)
}, 90000)
