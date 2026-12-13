import { expect, test } from 'bun:test'
import { replayDetours, type Detour } from '../src/avoidance'
import { contactReplay } from '../src/contacts'
import { departure, endBase, idOf, launchTime, Match, nodeInfo } from '../src/match'
import {
  BUMPER,
  defaults,
  DRIVE_ACCEL,
  extent,
  GRID,
  laneZ,
  minReach,
  plan,
  type Plan,
} from '../src/motion'
import { fieldClear } from '../src/navigation'
import { pathGap, Traffic } from '../src/traffic'
import { nextDelivery } from '../src/variation'
import { zebraMatches } from '../src/zebra'

function checkReplay(cycle: Plan, traffic: Traffic, epoch: number) {
  const routes: Record<string, Detour> = {}
  for (const ph of cycle.phases) if (ph.detour) routes[ph.name] = ph.detour
  const restored = plan(
    cycle.c,
    {
      ...cycle.req,
      coordinate: replayDetours(traffic.predict, structuredClone(routes)),
    },
    structuredClone(cycle.prepared),
  )
  expect(restored.total).toBe(cycle.total)
  expect(pathGap(restored, traffic.replay.at, epoch)).toEqual(
    pathGap(cycle, traffic.replay.at, epoch),
  )
  for (let t = 0; t < cycle.total; t += 0.031) {
    const a = cycle.sample(t),
      b = restored.sample(t)
    expect([b.q, b.speed, b.yaw]).toEqual([a.q, a.speed, a.yaw])
  }
}

// Recorded second deliveries. The original choices waited 2–3 seconds at
// the grid for the same feeding lane even though other routes were open.
// Use the recorded remaining stow, independent of how long the piece bounces.
for (const [match, epoch, seed, gap, retract] of [
  ['2023cmptx_sf6m1', 14.119644907330436, 4458, 0.04112309137270506, 0.2203185806657615],
  ['2023cmptx_sf4m1', 67.167754213289, 4459, 0.051421789903957835, 0.13964782080282667],
] as const) {
  test(`${match} launches during the next open crossing and replays the same curve`, () => {
    const traffic = new Traffic(
      true,
      zebraMatches.find((m) => m.match === match)!,
    )
    traffic.now = epoch
    const board = new Match()
    const config = { ...defaults, ...nodeInfo(8), gap, seed, toss: true }
    const previous = plan(config, {
      mode: 'score',
      x: GRID - BUMPER - gap,
      z: laneZ(1, 2),
      yaw: 0,
    })
    board.record(previous)
    const handoff = previous.stowed - retract
    const brake = departure(previous, handoff)
    const raw = board.auto(nextDelivery(config), endBase(previous), brake)!
    const cycle = traffic.start(raw, 0, board)
    expect(traffic.now).toBe(epoch)
    expect(traffic.timeAt(0)).toBe(epoch)
    expect(cycle.sample(0).q).toEqual(previous.sample(handoff).q)
    expect(board.scores.has(idOf(cycle.c))).toBeFalse()
    expect(board.gain(cycle.c).total).toBeGreaterThanOrEqual(5)
    expect(cycle.c.seed).toBe(raw.c.seed)
    expect(cycle.flight.scored).toBeTrue()
    expect(cycle.settled).toBeLessThan(12.5)
    const contact = contactReplay(cycle, traffic.predict)
    expect(contact?.aligned).not.toBe(false)
    expect(contact?.maxOffset ?? 0).toBeLessThan(0.4)

    // Measure sustained motion at both ends, including any real hold
    // hidden inside a drive phase. Enforce the actual chassis acceleration.
    const p = contact?.plan ?? cycle
    const distance = (t: number, dt: number) => {
      const a = p.sample(t).q,
        b = p.sample(t + dt).q
      return Math.hypot(b[3] - a[3], b[4] - a[4])
    }
    expect(distance(0, 0.9)).toBeGreaterThan(0.5)
    expect(distance(p.grab, 1.6)).toBeGreaterThan(0.38)
    const h = 0.005
    let acceleration = 0,
      speed = 0
    for (let t = h; t < cycle.total - h; t += h) {
      const s = cycle.sample(t),
        a = cycle.sample(t - h).q,
        b = cycle.sample(t + h).q
      if (!fieldClear(s.q[3], s.q[4], extent(s.yaw))) throw Error(`Guard contact at ${t}`)
      acceleration = Math.max(
        acceleration,
        Math.hypot(b[3] - 2 * s.q[3] + a[3], b[4] - 2 * s.q[4] + a[4]) / h ** 2,
      )
      speed = Math.max(speed, s.speed)
    }
    expect(acceleration).toBeLessThanOrEqual(DRIVE_ACCEL)
    expect(speed).toBeGreaterThan(3.5)

    checkReplay(cycle, traffic, epoch)
  }, 15000)
}

// The last open column is occupied from 9 to 22.5 s. A direct return
// produces an 18 s recovery even though the rollers eventually line up.
test('SF10 keeps moving and approaches the last node after it clears', () => {
  const traffic = new Traffic(
    true,
    zebraMatches.find((m) => m.match === '2023cmptx_sf10m1')!,
  )
  const epoch = 365.87419454364317
  traffic.now = epoch
  const board = new Match()
  for (let id = 0; id < 27; id++)
    if (id !== 20) board.scores.set(id, { ...defaults, ...nodeInfo(id) })
  const base = { x: 1.092493305320411, z: laneZ(-1, 2), yaw: 0 }
  const c = {
    ...defaults,
    ...nodeInfo(11),
    gap: GRID - BUMPER - base.x,
    seed: 3418254471,
    toss: true,
  }
  const previous = plan(c, { mode: 'score', ...base })
  const brake = departure(previous, previous.stowed - 0.16194673963847706)
  const raw = board.auto(nextDelivery(c), base, brake)!
  const cycle = traffic.start(raw, 0, board)
  expect(traffic.timeAt(0)).toBe(epoch)
  expect(cycle.sample(0.5).speed).toBeGreaterThan(0.2)
  expect(pathGap(cycle, traffic.replay.at, epoch).min).toBeGreaterThan(0.015)
  expect(cycle.settled).toBeLessThan(28)
  expect(nextDelivery(cycle.c).source).toBe('low')
  board.record(cycle)
  expect(board.points).toBe(135)
  checkReplay(cycle, traffic, epoch)
}, 15000)

// In the first three cases, waiting again inside the drive held the chassis
// at the grid for 9.82, 4.22 and 3.56 seconds including the previous stow.
for (const { match, epoch, seed, gap, piece, prior } of [
  {
    match: '2023cmptx_sf4m1',
    epoch: 347.9774916754582,
    seed: 2286925712,
    gap: 0.011097655022475457,
    piece: 'cone',
    prior: [
      6, 8, 7, 4, 16, 0, 1, 5, 25, 3, 13, 2, 26, 24, 10, 23, 15, 17, 22, 21, 14, 19, 18, 12, 20,
    ],
  },
  {
    match: '2023cmptx_sf8m1',
    epoch: 203.41302040733027,
    seed: 2416793966,
    gap: 0.013756251365992934,
    piece: 'cone',
    prior: [6, 8, 5, 4, 7, 0, 3, 16, 2, 1, 17, 15, 13, 25],
  },
  {
    match: '2023cmptx_sf6m1',
    epoch: 253.98560147717617,
    seed: 939598621,
    gap: 0.041599724043685324,
    piece: 'cube',
    prior: [6, 7, 5, 8, 4, 3, 0, 2, 17, 14, 15, 16, 26, 1, 25, 24, 10, 13, 12, 9, 11, 23, 19],
  },
  // A slow return crossing stretched this cycle to 23.86 seconds.
  {
    match: '2023cmptx_sf8m1',
    epoch: 100.31146571242353,
    seed: 1714102616,
    gap: 0.03908698050494749,
    piece: 'cone',
    prior: [6, 8, 5, 7, 17],
  },
  // Taking the first open pickup lane led to a 3.27 m shove on return.
  {
    match: '2023cmptx_sf9m1',
    epoch: 115.57958628678401,
    seed: 3965151084,
    gap: 0.010347684242011896,
    piece: 'cone',
    prior: [8, 6, 7, 2],
  },
  // Two other robots collide near the pickup. A nominal 3 cm gap
  // resulted in a 2.19 m shove once their contact was simulated.
  {
    match: '2023cmptx_sf5m1',
    epoch: 57.30501677159159,
    seed: 4460,
    gap: 0.009767134499390163,
    piece: 'cube',
    prior: [7],
  },
] as const) {
  test(`${match} leaves the grid promptly after score ${prior.length} without stacking waits`, () => {
    const traffic = new Traffic(
      true,
      zebraMatches.find((m) => m.match === match)!,
    )
    traffic.now = epoch
    const board = new Match()
    for (const id of prior) board.scores.set(id, { ...defaults, ...nodeInfo(id) })
    const node = nodeInfo(prior.at(-1)!)
    const previous = plan(
      { ...defaults, ...node, seed, gap, piece, distance: minReach(piece), toss: true },
      { mode: 'score', x: GRID - BUMPER - gap, z: laneZ(node.section, node.col), yaw: 0 },
    )
    const brake = departure(previous, launchTime(previous))
    const raw = board.auto(nextDelivery(previous.c), endBase(previous), brake)!
    const cycle = traffic.start(raw, 0, board)
    expect(traffic.timeAt(0)).toBe(epoch)
    expect(pathGap(cycle, traffic.replay.at, epoch).min).toBeGreaterThan(0.015)
    expect(contactReplay(cycle, traffic.predict)?.maxOffset ?? 0).toBeLessThan(0.4)
    expect(cycle.flight.scored).toBeTrue()
    expect(cycle.settled).toBeLessThan(20)
    checkReplay(cycle, traffic, epoch)
    expect(board.gain(cycle.c).total).toBeGreaterThan(0)
    const a = cycle.sample(0).q,
      b = cycle.sample(1.5).q
    expect(Math.hypot(b[3] - a[3], b[4] - a[4])).toBeGreaterThan(0.12)
    const curve = cycle.phases.find((s) => s.name === 'To pickup')?.detour?.curve
    const wait =
      curve?.kind === 'launch' ? curve.delay : curve?.kind === 'spline' ? (curve.wait ?? 0) : 0
    const hold = cycle.req.brake?.phase
    if (hold?.name === 'Yield') expect(wait).toBe(0)
    expect((hold?.end ?? 0) + wait).toBeLessThanOrEqual(Math.max(1.08, brake?.phase.end ?? 0))
  }, 15000)
}
