import { expect, test } from 'bun:test'
import { trafficRisk } from '../src/2023/avoidance'
import { FIELD_MAX_Z, FIELD_MIN_Z } from '../src/2023/fieldLayout'
import { departure, endBase, idOf, launchTime, Match, nodeInfo } from '../src/2023/match'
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
} from '../src/2023/motion'
import { fieldClear } from '../src/2023/navigation'
import { resumeSource, retryMiss } from '../src/2023/recovery'
import { checkRoute, restoreRun, retryThrow, type Recording } from '../src/2023/rejoin'
import { Traffic } from '../src/2023/traffic'
import { nextDelivery } from '../src/2023/variation'
import { zebraMatches } from '../src/2023/zebra'
import { posted } from './recordings'
import { routeClear } from './routeClearance'
import { expectNear, shovedAside } from './soloDrive'

function checkReplay(cycle: Plan, traffic: Traffic, epoch: number) {
  let data!: Recording[]
  const run = checkRoute(cycle, traffic.world(), 0, true, (record) => (data = posted(record)))
  const p = run.plan
  const restored = restoreRun(plan(cycle.c, cycle.req, structuredClone(cycle.prepared)), data)
  expect(traffic.timeAt(0)).toBe(epoch)
  expect(p.c).toEqual(cycle.c)
  expect(p.flight.scored).toBe(!p.lostThrow && !p.missed)
  expect(run.impacts?.aligned).not.toBe(false)
  expect(restored.plan.total).toBe(p.total)
  expect(restored.plan.grab).toBe(p.grab)
  expect(restored.plan.settled).toBe(p.settled)
  expect(restored.impacts?.last).toEqual(run.impacts?.last)
  let gap = Infinity
  for (let t = 0; t < p.total; t += 0.031) {
    const a = p.sample(t),
      b = restored.plan.sample(t)
    expect([b.q, b.speed, b.yaw, b.cargo, b.held]).toEqual([a.q, a.speed, a.yaw, a.cargo, a.held])
    expect(restored.impacts?.sample(t)).toEqual(run.impacts?.sample(t))
    const peers = run.impacts?.sample(t)?.peers ?? []
    gap = Math.min(gap, trafficRisk({ x: a.q[3], z: a.q[4], yaw: a.yaw }, peers))
    // Bumpers give a little when somebody pushes it.
    if (!routeClear(a, p.c.piece, 0.1) && !shovedAside(a)) throw Error('Outside the guard at ' + t)
  }
  expect(gap).toBeGreaterThan(-0.12)
  return p
}

// Recorded second deliveries. The original choices waited 2–3 seconds at
// the grid for the same feeding lane even though other routes were open.
for (const [match, epoch, seed, gap] of [
  ['2023cmptx_sf6m1', 14.119644907330436, 4458, 0.04112309137270506],
  ['2023cmptx_sf4m1', 67.167754213289, 4459, 0.051421789903957835],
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
    const handoff = launchTime(previous)
    const brake = departure(previous, handoff)
    const raw = board.auto(nextDelivery(config), endBase(previous, handoff), brake)!
    const cycle = traffic.start(raw, 0, board)
    expect(traffic.now).toBe(epoch)
    expect(traffic.timeAt(0)).toBe(epoch)
    expect(cycle.robot(0).q).toEqual(previous.robot(handoff).q)
    expect(board.scores.has(idOf(cycle.c))).toBeFalse()
    expect(board.gain(cycle.c).total).toBeGreaterThanOrEqual(5)
    expect(cycle.c.seed).toBe(raw.c.seed)
    expect(cycle.flight.scored).toBeTrue()
    expect(cycle.settled).toBeLessThan(12.5)
    const p = checkReplay(cycle, traffic, epoch)
    // Measure sustained motion at both ends. Use the nominal spline for
    // the acceleration bound, since an external hit also changes velocity.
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
  const brake = departure(previous, launchTime(previous))
  const raw = board.auto(nextDelivery(c), base, brake)!
  const cycle = traffic.start(raw, 0, board)
  expect(traffic.timeAt(0)).toBe(epoch)
  expect(cycle.sample(0.5).speed).toBeGreaterThan(0.2)
  const actual = checkReplay(cycle, traffic, epoch)
  expect(actual.settled).toBeGreaterThan(22)
  expect(actual.settled).toBeLessThan(34)
  expect(nextDelivery(actual.c).source).toBe('low')
  board.record(actual)
  expect(board.points).toBe(135)
}, 15000)

// A slow return crossing stretched this cycle to 23.86 seconds. The old
// 1.68 s release also put the cube against the rail, forcing a second pass.
const sf8Rail = {
  match: '2023cmptx_sf8m1',
  epoch: 100.31146571242353,
  seed: 1714102616,
  gap: 0.03908698050494749,
  piece: 'cone',
  prior: [6, 8, 5, 7, 17],
} as const

// In the first three cases, waiting again inside the drive held the chassis
// at the grid for 9.82, 4.22 and 3.56 seconds including the previous stow.
for (const fixture of [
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
    seed: 939598623,
    gap: 0.041599724043685324,
    piece: 'cube',
    prior: [6, 7, 5, 8, 4, 3, 0, 2, 17, 14, 15, 16, 26, 1, 25, 24, 10, 13, 12, 9, 11, 23, 19],
  },
  sf8Rail,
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
  const { match, epoch, seed, gap, piece, prior } = fixture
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
    const handoff = launchTime(previous)
    const brake = departure(previous, handoff)
    const raw = board.auto(nextDelivery(previous.c), endBase(previous, handoff), brake)!
    const cycle = traffic.start(raw, 0, board)
    expect(traffic.timeAt(0)).toBe(epoch)
    let p = checkReplay(cycle, traffic, epoch)
    expectNear(p.sample(0).q, previous.robot(handoff).q)
    let moving = 0
    while (moving < p.total && p.sample(moving).speed < 0.2) moving += 0.01
    expect(moving).toBeLessThan(Math.max(1.25, (brake?.phase.end ?? 0) + 0.35))
    const a = p.sample(0).q,
      b = p.sample(1.5).q
    expect(Math.hypot(b[3] - a[3], b[4] - a[4])).toBeGreaterThan(0.12)
    // A pass that a crossing robot knocks away, or a cube that will not go in, is
    // tried again. Advance the real clock only after the attempt is over.
    let elapsed = 0
    const gone: number[] = []
    while (p.lostThrow || p.missed) {
      expect(p.free).toBe(Infinity)
      expect(p.sample(p.total).held).toBeFalse()
      expect(board.projected(p).points).toBe(board.points)
      const old = p.pieces!.piece.id
      if (old !== undefined) gone.push(old)
      const initial = p.historyAt!(p.total)!
      elapsed += p.total
      expect(elapsed).toBeLessThan(20)
      traffic.sample(p.total)
      const again = p.lostThrow ? retryThrow(p) : retryMiss(p)
      const retry = traffic.start(again, 0, board, true, initial.camera)
      expect(traffic.timeAt(0)).toBeCloseTo(epoch + elapsed, 9)
      expect(idOf(retry.c)).toBe(idOf(p.c))
      expect(retry.c.seed).toBe(p.c.seed)
      if (p.lostThrow && retry.incoming) {
        expect(retry.req.throwSeed).toBeDefined()
        expect(retry.req.throwSeed).not.toBe(p.req.throwSeed ?? p.c.seed)
      }
      expect(retry.robot(0).q).toEqual(p.robot(p.total).q)
      const records: Recording[] = []
      const recovery = checkRoute(
        retry,
        traffic.world(),
        0,
        true,
        (r) => records.push(...r),
        initial,
      )
      const restored = restoreRun(retry, posted(records))
      const next = recovery.plan
      const starts = recovery.stages.map((s) => s.start)
      for (const t of [next.total, next.grab, next.feedStart, ...starts].filter(Number.isFinite)) {
        expect(restored.plan.sample(t).q).toEqual(next.sample(t).q)
        expect(restored.plan.sample(t).cargo).toEqual(next.sample(t).cargo)
        expect(restored.impacts!.sample(t)).toEqual(recovery.impacts!.sample(t))
      }
      // The pieces from before carry on from where they were. They roll, stop or
      // get shoved, but none of them jumps or leaves the field.
      const { tape, piece } = next.pieces!
      for (const id of gone) {
        const { position } = p.pieces!.tape.track.piece(id, p.pieces!.piece.origin + p.total)!
        const at = (t: number) => tape.track.piece(id, piece.origin + t)?.position
        if (!at(0)) continue
        position.forEach((v, i) => expect(at(0)![i]).toBeCloseTo(v, 6))
        for (let t = 0.01; t < next.total; t += 0.01) {
          const [x, y, z] = at(t)!
          const [u, v, w] = at(t - 0.01)!
          expect(Math.hypot(x - u, y - v, z - w)).toBeLessThan(0.12)
          expect(z).toBeWithin(FIELD_MIN_Z, FIELD_MAX_Z)
        }
      }
      p = next
    }
    const gain = board.gain(p.c).total
    expect(gain).toBeGreaterThan(0)
    expect(p.flight.scored).toBeTrue()
    expect(p.sample(p.driveStart).held).toBeTrue()
    expect(elapsed + p.settled).toBeLessThan(30)
    const score = board.points
    board.record(p)
    expect(board.points).toBeGreaterThan(score)
  }, 30000)
}

test('a new delivery leaves the cubes of earlier passes where they are', () => {
  const traffic = new Traffic(
    true,
    zebraMatches.find((m) => m.match === '2023cmptx_sf8m1')!,
  )
  traffic.now = 100.3
  const board = new Match()
  const c = { ...defaults, piece: 'cube' as const, col: 1, seed: 1414, toss: true }
  const lone = { mode: 'cycle', x: GRID - BUMPER, z: laneZ(1, 2), yaw: 0 } as const
  // Nobody to hinder the pass, but it stops to one side of the cube.
  const wide = plan({ ...c, distance: minReach('cube'), feedError: 0.32 }, lone)
  const { plan: p } = checkRoute(wide, () => [], 0, true)
  expect(p.missed).toBeTrue()
  const id = p.pieces!.piece.id!
  const memory = p.historyAt!(p.total)!
  const old = p.sample(p.total).cargo
  const fresh = plan(
    { ...resumeSource(p.c), piece: 'cone', col: 0, source: 'high' },
    {
      mode: 'cycle',
      ...endBase(p),
    },
  )
  const { plan: next } = checkRoute(fresh, () => [], 0, true, undefined, memory, board)
  expect(next.flight.scored).toBeTrue()
  const { tape, piece } = next.pieces!
  const { position } = tape.track.piece(id, piece.origin + next.total)!
  expect(Math.hypot(position[0] - old[0], position[2] - old[2])).toBeLessThan(0.7)
}, 15000)
