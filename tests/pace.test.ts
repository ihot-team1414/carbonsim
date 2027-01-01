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
import { retryMiss } from '../src/2023/recovery'
import { Traffic } from '../src/2023/traffic'
import { alternateAim, draw, nextDelivery, preferredPickup } from '../src/2023/variation'
import { zebraMatches } from '../src/2023/zebra'
import { routeClear } from './routeClearance'
import { expectNear, shovedAside } from './soloDrive'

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
    const { plan: p, impacts, stages } = checkRoute(route, traffic.world())
    expect(p.c).toEqual(raw.c)
    expect(p.missed).toBe(mode === 'cycle')
    expect(p.settled).toBe(Infinity)
    expect(p.sample(p.total).held).toBe(mode === 'pickup')
    expect(stages.flatMap((s) => s.response.intents ?? []).length).toBeGreaterThan(0)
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
  // The crossing cuts right through the pickup spot, a while after a robot
  // that does not wait for it to pass can be gone.
  traffic.now = 28.9
  const raw = thrownCycle()
  const first = traffic.start(raw)
  const { plan: p, impacts } = checkRoute(first, traffic.world())
  const spot = { x: raw.pick[3], z: raw.pick[4], yaw: raw.robot(raw.grab).yaw }
  const taken = (t: number) =>
    traffic
      .world()(t)
      .some((b) => clearance(spot, b) < 0)
  const crossing = Array.from({ length: 100 }, (_, i) => i / 10).find(taken)!
  expect(crossing).toBeWithin(p.grab + 0.5, p.grab + 3)
  expect(p.flight.scored).toBeTrue()
  expect(p.grab).toBeLessThan(raw.grab + 0.4)
  expect(p.settled).toBeLessThan(raw.settled + 4)
  // Nobody gets in the way before the cube is in the hand.
  expect(impacts.first?.time ?? Infinity).toBeGreaterThan(p.grab)
})

test('Auto preserves the cube and requested node when redirected at the instant of release', () => {
  const raw = thrownCycle()
  const match = new Match()
  for (const id of [0, 1, 2])
    match.scores.set(id, { ...defaults, ...nodeInfo(id), piece: id === 1 ? 'cube' : 'cone' })
  const traffic = new Traffic(true)
  traffic.now = 35.6
  const live = checkRoute(traffic.start(raw), traffic.world()).plan
  // The player is about to let go. Once the cube is gone, a change has to wait
  // until the camera has shown where it is.
  const release = live.feedStart - 0.01
  expect(redirect(live, live.feedStart + 0.01, raw.c, 'cycle')).toBeNull()
  const committed = redirect(live, release, raw.c, 'cycle')!
  expect(committed.feedStart).toBeCloseTo(0.01, 3)
  const memory = live.historyAt!(release)!
  traffic.sample(release)
  const route = traffic.start(committed, 0, match, true, memory.camera)
  const { plan: p, impacts } = checkRoute(route, traffic.world(), 0, true, undefined, memory)
  expect(p.c).toEqual(committed.c)
  // One cube, in one flight, whichever command is after it.
  const { tape } = p.pieces!
  expect(tape.events.filter((e) => e.type === 'released' && e.kind === 'cube')).toHaveLength(1)
  for (const t of [0.05, 0.25, 0.5]) {
    const [a, b] = [p.sample(t), live.sample(release + t)].map((s) => s.cargo)
    // The cut falls between two slices, and the cube flies at 4 m/s.
    expect(Math.hypot(...a.map((v, i) => v - b[i]))).toBeLessThan(0.05)
  }
  expect(impacts?.aligned).toBeTrue()
  expect(p.sample(p.driveStart).held).toBeTrue()
  expect(p.flight.scored).toBeTrue()
})

test('a lost throw earns no points and retries with a fresh aim from the measured pose', () => {
  // Deliveries in which somebody stands in front of the player, or knocks the cube away.
  function lost([seed, team, now, id]: readonly [number, number, number, string]) {
    const traffic = new Traffic(
      true,
      zebraMatches.find((m) => m.match.endsWith(id))!,
      team,
    )
    traffic.now = now
    const match = new Match()
    const lane = [904, 905].map((k) => Math.floor(draw(seed, k) * 3))
    const base = { x: GRID - BUMPER, z: laneZ(lane[0] - 1, lane[1]), yaw: 0 }
    const raw = match.auto({ ...defaults, seed, toss: true }, base)!
    const route = traffic.start(raw, 0, match)
    return { seed, match, p: checkRoute(route, traffic.world()).plan }
  }
  const cases = [
    [430, 2075, 42.39, 'sf4m1'],
    [419, 148, 30.4, 'sf13m1'],
    [30, 818, 6.38, 'sf13m1'],
    [14, 818, 22.34, 'sf13m1'],
    [12, 125, 30.28, 'sf10m1'],
    [415, 973, 60.12, 'sf4m1'],
  ] as const
  let found: ReturnType<typeof lost> | undefined
  for (const c of cases) if ((found = lost(c)).p.lostThrow) break
  const { seed, match, p } = found!
  expect(p.lostThrow).toBeTrue()
  expect(p.flight.scored).toBeFalse()
  expect(p.free).toBe(Infinity)
  expect(p.sample(p.total).held).toBeFalse()
  expect(match.projected(p).points).toBe(match.points)
  const retry = retryThrow(p)
  expect(idOf(retry.c)).toBe(idOf(p.c))
  expect(Array.from({ length: 6 }, (_, i) => alternateAim(seed, i))).toContain(retry.req.throwSeed!)
  expect(retry.robot(0).q).toEqual(p.robot(p.total).q)
}, 200000)

test('Auto finishes every open node using successive camera histories and no early score', () => {
  let match = new Match()
  const traffic = new Traffic(true)
  // Somebody is on the way across the first route then.
  const epoch = (traffic.now = 22)
  let raw = match.auto({ ...defaults, toss: true }, startingBase(defaults))!
  let looks = 0,
    deep = 0,
    over = 0,
    sum = 0,
    samples = 0
  let initial: Continuation | undefined
  for (let lap = 0; match.remaining;) {
    const route = traffic.start(raw, 0, match, true, initial?.camera)
    const {
      plan: p,
      impacts,
      stages,
    } = checkRoute(route, traffic.world(), 0, true, undefined, initial, match)
    // Now and then one is knocked away on the drive, or falls off its node.
    const failed = p.lostThrow || p.missed
    const last = match.remaining === 1
    const handoff = failed || last ? p.total : launchTime(p)
    const commanded = stages.at(-1)!.command
    // A replacement can already be an alternate rail pass on assignment.
    const chosen = raw.c.preferredPickup ? p.c : preferredPickup(p.c)
    expect(chosen).toEqual({ ...raw.c, ...nodeInfo(idOf(p.c)) })
    if (raw.req.throwSeed !== undefined) {
      expect(p.req.throwSeed).toBe(raw.req.throwSeed)
      // To the slice of the match in which the player lets go.
      expect(Math.abs(p.feedStart - raw.feedStart)).toBeLessThan(1 / 60)
    }
    expect(matches(p.c.piece, p.c.row, p.c.col)).toBeTrue()
    expect(idOf(p.observedAt!(0).plan.c)).toBe(idOf(raw.c))
    // Another cube may roll into a low node at any time. This one is not in yet.
    for (const stage of stages.slice(0, -1))
      expect(match.projected(stage.plan).scores.has(idOf(p.c))).toBeFalse()
    expect(match.scores.has(idOf(p.c))).toBeFalse()
    expect(impacts?.aligned).toBeTrue()
    if (failed) {
      expect(p.sample(p.total).held).toBeFalse()
      // One that falls off a pole can still end in the low node below, and counts there.
      const { scored } = p.pieces!.piece
      expect(scored?.node).not.toBe(idOf(p.c))
      if (!scored) expect(match.projected(p).points).toBe(match.points)
    } else {
      expect(p.sample(p.driveStart).held).toBeTrue()
      expectNear(p.sample(p.drop).q, commanded.robot(commanded.drop).q, 3, 0.04)
    }
    if (!lap) {
      const direct = observedDrive(raw, traffic.world(), 0, false)!
      const { index, impulse } = direct.first!
      expect(impulse).toBeGreaterThan(50)
      let closest = 1
      for (let t = 0; t < raw.settled; t += 0.01) {
        const { q, yaw } = raw.sample(t)
        closest = Math.min(closest, clearance({ x: q[3], z: q[4], yaw }, traffic.world()(t)[index]))
      }
      expect(closest).toBeLessThan(0)
      expect(impacts!.last).toBeUndefined()
      // Going around costs about as much time as being hit, and nobody gets hurt.
      expect(p.total).toBeLessThan(direct.plan.total + 0.5)
      expect(
        impacts?.intents?.some((i) => i.knots.some((k) => Math.hypot(k.x, k.z) > 0.2)),
      ).toBeTrue()
    }
    for (let t = 0; t < handoff; t += 0.005) {
      const s = p.sample(t)
      const { q, speed } = s
      // Bumpers give a few centimetres when somebody pushes it into a guard, and a corner
      // can poke into a low node.
      if (!routeClear(s, p.c.piece, 0.1) && !shovedAside(s)) over++
      if (q[3] >= -9.5 && q[3] <= -2.5) {
        sum += speed
        samples++
      }
      const frame = impacts!.sample(t)!
      // Two bumpers give up to 6 cm. Beyond that, one of them rides on the other.
      looks++
      if (trafficRisk(frame.own, frame.peers) < -0.06) deep++
    }
    traffic.sample(handoff)
    initial = p.historyAt!(handoff)!
    expect(initial.camera.elapsed).toBeCloseTo(traffic.now - epoch, 8)
    if (p.lostThrow) {
      // A genuine block requires another throw, even if other nodes
      // needed retries earlier in the match. Keep the full-grid time cap.
      expect(traffic.now - epoch).toBeLessThan(520)
      raw = retryThrow(p)
      expect(raw.c.source).toBe('low')
      expect(raw.c.seed).toBe(p.c.seed)
      expect(raw.req.throwSeed).toBeDefined()
      expect(raw.req.throwSeed).not.toBe(p.req.throwSeed ?? p.c.seed)
      expect(p.total - p.feedStart + raw.feedStart).toBeGreaterThanOrEqual(1.35)
      expect(idOf(raw.c)).toBe(idOf(p.c))
      expect(raw.robot(0).q).toEqual(p.robot(p.total).q)
      continue
    }
    if (p.missed) {
      match = match.projected(p)
      raw = retryMiss(p)
      continue
    }
    match = match.projected(p)
    if (p.flight.scored) lap++
    // Three on the top row, or a link further down.
    if (lap === 3) expect(match.points).toBeGreaterThanOrEqual(15)
    if (match.remaining)
      raw = match.auto(nextDelivery(p.c), endBase(p, handoff), departure(p, handoff))!
  }
  expect(deep / looks).toBeLessThan(0.01)
  // A shove can lift it over the corner of a guard, but it never drives there.
  expect(over / looks).toBeLessThan(0.005)
  expect(sum / samples).toBeGreaterThan(2.1)
  expect(match.points).toBe(135)
  // Real contact costs time: this took 400 to 450 s with the engine in different states.
  expect(traffic.now - epoch).toBeLessThan(520)
}, 400000)
