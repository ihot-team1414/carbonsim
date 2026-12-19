import { expect, test } from 'bun:test'
import { Euler, Quaternion, Vector3 } from 'three'
import { trafficRisk } from '../src/2023/avoidance'
import { observedDrive } from '../src/2023/contacts'
import { cubeBumpers } from '../src/2023/cubeBumpers'
import { FloorCubes } from '../src/2023/cubeFloor'
import { support } from '../src/2023/cubeTumble'
import { FIELD_MAX_Z, HIGH_X } from '../src/2023/fieldLayout'
import { checkRoute, restoreRun, retryThrow, type Recording } from '../src/2023/rejoin'
import { departure, endBase, idOf, launchTime, Match, nodeInfo, redirect } from '../src/2023/match'
import {
  BUMPER,
  defaults,
  DRIVE_ACCEL,
  extent,
  GRID,
  grip,
  laneZ,
  minReach,
  plan,
  type Plan,
} from '../src/2023/motion'
import { fieldClear } from '../src/2023/navigation'
import { framePeriod, latency, visible } from '../src/2023/perception'
import { resumeSource } from '../src/2023/recovery'
import { switchField } from '../src/2023/switching'
import { Traffic } from '../src/2023/traffic'
import { nextDelivery } from '../src/2023/variation'
import { zebraMatches } from '../src/2023/zebra'
import { routeClear } from './routeClearance'

function rotationOf(loose: NonNullable<Plan['c']['loose']>) {
  const q = new Quaternion().setFromEuler(new Euler(loose.bank ?? 0, -loose.yaw, loose.roll, 'YZX'))
  return loose.printFrame ? q.multiply(new Quaternion(...loose.printFrame)) : q
}

function checkReplay(cycle: Plan, traffic: Traffic, epoch: number) {
  let data!: Recording[]
  const run = checkRoute(
    cycle,
    traffic.world(),
    0,
    true,
    (record) => (data = structuredClone(record)),
  )
  const p = run.plan
  const restored = restoreRun(plan(cycle.c, cycle.req, structuredClone(cycle.prepared)), data)
  expect(traffic.timeAt(0)).toBe(epoch)
  expect(p.c).toEqual(cycle.c)
  expect(p.flight.scored).toBe(!p.lostThrow)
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
    if (!routeClear(a, p.c.piece, 2e-6)) throw Error('Outside the guard at ' + t)
  }
  expect(gap).toBeGreaterThan(-0.01)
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
    expect(cycle.sample(0).q).toEqual(previous.sample(handoff).q)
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
    pin: true,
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
  sf8Rail,
  { ...sf8Rail, signal: 1.68 },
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
  const signal = 'signal' in fixture ? fixture.signal : undefined
  const scenario =
    signal === undefined
      ? `leaves the grid promptly after score ${prior.length} without stacking waits`
      : `retries the lost low cube after the recorded ${signal} s cue`
  test(`${match} ${scenario}`, () => {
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
    const requested = signal === undefined ? raw : plan(raw.c, { ...raw.req, signal })
    const cycle = traffic.start(requested, 0, board)
    expect(traffic.timeAt(0)).toBe(epoch)
    if (cycle.incoming) expect(cycle.feedStart).toBe(signal ?? 0)
    const p = checkReplay(cycle, traffic, epoch)
    if ('pin' in fixture) {
      expect(idOf(p.c)).toBe(10)
      expect(p.c.seed).toBe(1596988222)
      expect(p.lostThrow).toBeTrue()
      expect(p.req.deflection?.lost).not.toBeTrue()
      expect(p.total).toBeLessThan(5.5)
      const hit = p.req.deflection!.hits[0]
      expect(hit.index).toBe(traffic.replay.teams.length)
      const exposure = Math.ceil((p.feedStart + hit.time + 0.02) / framePeriod) * framePeriod
      expect(p.total).toBeCloseTo(exposure + latency, 10)
      expect(p.passNotice!.flight!.hits[0]).toEqual(hit)
    }
    if (signal !== undefined) {
      expect(p.feedStart).toBeCloseTo(signal, 12)
      expect(idOf(p.c)).toBe(4)
      expect(p.c.seed).toBe(1107569496)
      expect(p.lostThrow).toBeTrue()
      // 870 hits the cube out of sight and strikes it again during the
      // brake. The driver can see the empty landing, never those hits.
      const body = p.req.deflection!
      expect(body.hits.map((h) => traffic.replay.teams[h.index].team)).toEqual([870, 870, 870])
      const notice = p.passNotice!.time
      expect(p.feedStart + body.hits[0].time).toBeLessThan(notice - latency)
      expect(p.feedStart + body.hits.at(-1)!.time).toBeGreaterThan(notice)
      expect(p.feedStart + body.duration).toBeGreaterThan(p.total)
      const ref = observedDrive(cycle, traffic.world(), 0, true, undefined, undefined, notice + 1 / 180)!
      const first = Math.ceil((p.feedStart + body.hits[0].time + 0.02) / framePeriod)
      const last = Math.round((notice - latency) / framePeriod)
      expect(last).toBeGreaterThan(first)
      for (let tick = first; tick <= last; tick++) {
        const t = tick * framePeriod
        const frame = ref.sample(t)!
        const inView = ([x, , z]: number[]) =>
          visible(frame, { x, z }, Math.hypot(x - frame.own.x, z - frame.own.z))
        expect(inView(cycle.incoming!.at(t - signal).cargo)).toBe(tick === last)
        expect(inView(body.at(t - signal).cargo)).toBeFalse()
        expect(p.sample(t).q).toEqual(ref.plan.sample(t).q)
      }
      expect(notice).toBeCloseTo(last * framePeriod + latency, 10)
      expect(p.passNotice!.flight).toBeUndefined()
      expect(p.observedAt!(notice).plan.req.deflection).toBeUndefined()
      expect(p.sample(notice).phase.name).toBe('Redirect')
    }
    expect(board.gain(p.c).total).toBeGreaterThan(0)
    expect(p.sample(0).q).toEqual(previous.sample(handoff).q)
    let moving = 0
    while (moving < p.total && p.sample(moving).speed < 0.2) moving += 0.01
    expect(moving).toBeLessThan(Math.max(1.25, (brake?.phase.end ?? 0) + 0.35))
    if (p.lostThrow) {
      // The SF8 crossing pins a cube against the rail. Advance the real
      // clock only after the failed recovery, and retry the same node.
      const score = board.points,
        gain = board.gain(p.c).total
      board.record(p)
      expect(board.points).toBe(score)
      expect(p.free).toBe(Infinity)
      expect(p.sample(p.total).held).toBeFalse()
      const initial = p.historyAt?.(p.total)
      traffic.sample(p.total)
      const retry = traffic.start(retryThrow(p), 0, board, true, initial?.camera)
      expect(idOf(retry.c)).toBe(idOf(p.c))
      expect(retry.c.seed).toBe(p.c.seed)
      if (p.req.deflection?.lost || 'pin' in fixture || signal !== undefined) {
        expect(retry.c.source).toBe('low')
        expect(retry.incoming).toBeDefined()
        expect(retry.req.throwSeed).toBeDefined()
        expect(retry.req.throwSeed).not.toBe(p.req.throwSeed ?? p.c.seed)
      }
      expect(retry.sample(0).q).toEqual(p.sample(p.total).q)
      expect(traffic.timeAt(0)).toBe(epoch + p.total)
      const records: Recording[] = []
      const recovery = checkRoute(retry, traffic.world(), 0, true, (r) => records.push(...r), initial)
      const restored = restoreRun(retry, structuredClone(records))
      const recovered = recovery.plan
      expect(recovered.flight.scored).toBeTrue()
      expect(recovered.sample(recovered.grab).held).toBeTrue()
      expect(recovered.settled + p.total).toBeLessThan(30)
      for (const t of [recovered.settled, recovered.grab, recovered.feedStart, ...recovery.stages.map(s => s.start)]) {
        expect(restored.plan.sample(t).q).toEqual(recovered.sample(t).q)
        expect(restored.plan.sample(t).cargo).toEqual(recovered.sample(t).cargo)
        expect(restored.impacts!.sample(t)).toEqual(recovery.impacts!.sample(t))
      }
      if (signal !== undefined) {
        // The first body is still moving at withdrawal. Follow it into
        // the rear wall on the real continuation, before the new grip.
        const floor = new FloorCubes()
        const loose = floor.leaveThrow(p)!
        const start = { ...loose }
        expect([loose.x, loose.y, loose.z]).toEqual(p.sample(p.total).cargo)
        expect(floor.moving(loose)).toBeTrue()
        expect(floor.lost(loose)).toBeFalse()
        floor.start(recovered, recovery.impacts)
        let tick = 0
        while (!floor.lost(loose) && tick < recovered.grab * 1000) {
          expect(recovered.sample(tick / 1000).held).toBeFalse()
          expect(floor.moving(loose)).toBeTrue()
          const prior = new Vector3(loose.x, loose.y, loose.z)
          floor.seek(++tick / 1000)
          expect(prior.distanceTo(new Vector3(loose.x, loose.y, loose.z))).toBeLessThan(0.01)
        }
        expect(tick / 1000).toBeLessThan(recovered.grab)
        expect(floor.lost(loose)).toBeTrue()
        expect(floor.moving(loose)).toBeFalse()
        const rear = new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), Math.PI / 2)
        expect(loose.x - support(rear.multiply(rotationOf(loose)), true)).toBeLessThan(HIGH_X - 0.012)
        const terminal = { ...loose }
        floor.seek(0)
        expect(loose).toEqual(start)
        expect(floor.moving(loose)).toBeTrue()
        for (const t of [recovered.grab, recovered.settled]) {
          floor.seek(t)
          expect(loose).toEqual(terminal)
          expect(floor.lost(loose)).toBeTrue()
        }
        expect(floor.dropped.size).toBe(1)
        expect(floor.dropped.get(loose)?.loose).toBe(loose)
      }
      if ('pin' in fixture) {
        // The robot is still being driven along the rail. The player's
        // deliberate delay must not stretch with the chassis clock.
        expect(retry.req.signal).toBeGreaterThan(0)
        expect(recovered.feedStart).toBe(retry.req.signal!)
        const rebound = records[0].reaction!
        const hit = recovered.feedStart + recovered.req.deflection!.hits[0].time
        const elapsed = initial!.camera.elapsed
        const tick = Math.ceil((elapsed + hit + 0.02) / framePeriod - 1e-9)
        const seen = Math.ceil((tick * framePeriod - elapsed) * 180 - 1e-9) / 180
        expect(rebound.seen).toBeCloseTo(seen, 10)
        expect(rebound.time).toBeCloseTo(seen + latency, 10)
        expect(recovered.observedAt!(rebound.time - 1e-6).plan.req.deflection).toBeUndefined()
        expect(recovered.observedAt!(rebound.time).plan.req.deflection!.data).toEqual(rebound.observed)
        expect(recovered.observedAt!(recovered.feedStart).elapsed).toBeLessThan(recovered.feedStart)
        const age = 0.4
        expect(recovered.sample(recovered.feedStart + age).cargo[0]).toBeCloseTo(
          retry.incoming!.at(age).cargo[0],
          9,
        )
        const cut = recovered.feedStart - 0.3
        const moved = redirect(recovered, cut, { ...recovered.c, row: 0 }, 'cycle', true)!
        expect(moved.req.throwSeed).toBe(retry.req.throwSeed)
        expect(moved.feedStart).toBeCloseTo(0.3, 12)
        const switched = switchField(recovered, cut, () => [], false, false, recovery.impacts)
        expect(switched.plan.feedStart).toBe(recovered.feedStart)
        expect(switched.plan.sample(cut).q).toEqual(recovered.sample(cut).q)
        const airborne = recovered.feedStart + age
        const again = switchField(switched.plan, airborne, () => [], false)
        expect(again.plan.feedStart).toBe(recovered.feedStart)
        for (const t of [airborne + 0.1, airborne, recovered.feedStart, cut])
          again.plan.sample(t).cargo.forEach((x, i) => expect(x).toBeCloseTo(recovered.sample(t).cargo[i], 9))
        const floor = new FloorCubes()
        const loose = floor.leaveThrow(p)!
        const start = { ...loose }
        expect([loose.x, loose.y, loose.z]).toEqual(p.sample(p.total).cargo)
        expect(floor.moving(loose)).toBeTrue()
        floor.start(recovered, recovery.impacts)
        floor.seek(recovered.feedStart)
        expect(floor.moving(loose)).toBeTrue()
        expect(loose.x).toBeLessThan(start.x - 1)
        const rolling = { ...loose }
        // The previous pass must coast to rest in bounds. A later bumper
        // can wake it again and drive it along the rail as we score.
        let rest = recovered.feedStart
        while (floor.moving(loose) && rest < recovered.grab) {
          rest += 0.05
          floor.seek(rest)
        }
        expect(rest).toBeLessThan(recovered.grab)
        expect(floor.lost(loose)).toBeFalse()
        expect(floor.moving(loose)).toBeFalse()
        expect(floor.dropped.get(loose)?.loose).toBe(loose)
        const stopped = { ...loose }
        floor.seek(recovered.settled)
        const end = { ...loose }
        expect(floor.lost(loose)).toBeTrue()
        expect(floor.moving(loose)).toBeFalse()
        floor.seek(rest)
        expect(loose).toEqual(stopped)

        // Two different peers reach the old cube after it stops. Check the
        // last resting pose against the measured sweep on the wake tick.
        const probe = cubeBumpers((t) => {
          const { peers, own } = recovery.impacts!.sample(t)!
          return [...peers, own]
        })
        const center = () => new Vector3(loose.x, loose.y + grip('cube'), loose.z)
        const rotation = () => rotationOf(loose)
        function contact(
          probe: ReturnType<typeof cubeBumpers>,
          t: number,
          team: number,
          at = center(),
          q = rotation(),
        ) {
          const hits = new Set<number>()
          const gap = probe(t, at, q, ({ index }) =>
            hits.add(traffic.replay.teams[index]?.team ?? 1414),
          )
          expect(gap).toBeLessThan(0)
          expect([...hits]).toEqual([team])
        }
        function wake(from: number, until: number, team: number) {
          const at = center(),
            q = rotation()
          expect(at.z + support(q, true)).toBeLessThan(FIELD_MAX_Z)
          expect(loose.y).toBe(0)
          let tick = Math.floor(from * 1000)
          while (tick / 1000 < until && !floor.moving(loose)) floor.seek(++tick / 1000)
          expect(tick / 1000).toBeLessThan(until)
          expect(floor.moving(loose)).toBeTrue()
          expect(probe((tick - 1) / 1000, at, q)).toBeGreaterThan(0)
          contact(probe, tick / 1000, team, at, q)
          return tick
        }
        wake(rest, recovered.grab, 125)
        floor.seek(recovered.grab - 0.001)
        expect(floor.moving(loose)).toBeFalse()
        expect(floor.lost(loose)).toBeFalse()
        expect(loose).not.toEqual(stopped)
        expect(recovered.c.loose).not.toBe(loose)
        expect(recovered.sample(recovered.grab - 0.001).held).toBeFalse()
        const atGrip = { ...loose }
        const [x, , z] = recovered.sample(recovered.grab).cargo
        expect(Math.hypot(x - loose.x, z - loose.z)).toBeGreaterThan(2 * Math.SQRT2 * grip('cube'))
        floor.seek(recovered.grab)
        expect(loose).toEqual(atGrip)
        const strike = wake(recovered.grab, recovered.drop, 870)
        // The replacement remains in the rollers as 870 wakes the first
        // cube. Follow every millisecond through the incompatible pin.
        const coast = (strike + 500) / 1000
        let previous = center(), gapToBody = Infinity, step = 0
        let stop = strike
        for (; stop < recovered.drop * 1000; stop++) {
          const t = stop / 1000
          floor.seek(t)
          const c = center(), q = rotation()
          const held = recovered.sample(t)
          expect(held.held).toBeTrue()
          expect(Math.hypot(c.x - held.cargo[0], c.z - held.cargo[2])).toBeGreaterThan(2 * grip('cube'))
          step = Math.max(step, previous.distanceTo(c))
          gapToBody = Math.min(gapToBody, probe(t, c, q))
          const rail = FIELD_MAX_Z - c.z - support(q, true)
          if (floor.lost(loose)) {
            expect(rail).toBeLessThan(-0.012)
            contact(probe, t, 870)
            break
          }
          expect(floor.moving(loose)).toBeTrue()
          expect(rail).toBeGreaterThanOrEqual(t <= coast ? -0.003 : -0.012)
          previous = c
        }
        expect(stop / 1000).toBeLessThan(recovered.drop)
        expect(stop / 1000).toBeGreaterThan(coast)
        expect(step).toBeLessThan(0.01)
        expect(gapToBody).toBeGreaterThan(-0.003)
        expect(floor.lost(loose)).toBeTrue()
        expect(floor.moving(loose)).toBeFalse()
        expect(loose).toEqual(end)
        expect(end.x).toBeLessThan(atGrip.x - 1)
        floor.seek(0)
        expect(loose).toEqual(start)
        floor.seek(recovered.feedStart)
        expect(loose).toEqual(rolling)
        floor.seek(rest)
        expect(floor.lost(loose)).toBeFalse()
        expect(loose).toEqual(stopped)
        for (let t = rest; t < recovered.settled; t += 1 / 60) floor.seek(t)
        floor.seek(recovered.settled)
        expect(floor.lost(loose)).toBeTrue()
        expect(floor.moving(loose)).toBeFalse()
        expect(loose).toEqual(end)

        // Remove traffic mid-shove in an independent replay. The real
        // moving body must coast to an in-bounds stop without 870.
        const clear = new FloorCubes()
        const free = clear.leaveThrow(p)!
        clear.start(restored.plan, restored.impacts)
        clear.seek(coast)
        floor.seek(coast)
        expect(free).toEqual(loose)
        expect(clear.moving(free)).toBeTrue()
        clear.start(restored.plan, undefined, undefined, coast)
        clear.seek(coast + 2)
        expect(clear.moving(free)).toBeFalse()
        expect(clear.lost(free)).toBeFalse()
        expect(free.x).toBeLessThan(loose.x - 0.1)
        expect(free.y).toBe(0)
        expect(free.z + support(rotationOf(free), true)).toBeLessThanOrEqual(FIELD_MAX_Z)
        clear.seek(coast)
        expect(free).toEqual(loose)
        floor.seek(recovered.total)
        expect(loose).toEqual(end)

        // Starting another real delivery must never resurrect the pin.
        const nextBoard = board.projected(recovered)
        const next = nextBoard.auto(nextDelivery(resumeSource(recovered.c)), endBase(recovered))!
        const history = recovered.historyAt!(recovered.total)!
        traffic.sample(recovered.total)
        const issued = traffic.start(next, 0, nextBoard, true, history.camera)
        const continued = observedDrive(
          issued, traffic.world(nextBoard), 0, true, undefined, history, 1,
        )!
        floor.start(continued.plan, continued)
        for (let i = 0; i <= 60; i++) floor.seek(i / 60)
        expect(loose).toEqual(end)
        expect(floor.lost(loose)).toBeTrue()
        expect(floor.moving(loose)).toBeFalse()
        expect(floor.dropped.size).toBe(1)
        expect(floor.dropped.get(loose)?.loose).toBe(loose)
      }
      board.record(recovered)
      expect(board.points).toBe(score + gain)
    } else expect(p.settled).toBeLessThan(30)
    const a = p.sample(0).q,
      b = p.sample(1.5).q
    expect(Math.hypot(b[3] - a[3], b[4] - a[4])).toBeGreaterThan(0.12)
  }, 15000)
}
