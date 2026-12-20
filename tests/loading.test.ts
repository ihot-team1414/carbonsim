import { expect, test } from 'bun:test'
import { clearance, type Forecast } from '../src/2023/avoidance'
import { FloorCubes } from '../src/2023/cubeFloor'
import { throwFor } from '../src/2023/cubeThrow'
import { choosePickup, Loading } from '../src/2023/loading'
import { autoPickup, departure, idOf, launchTime, Match, nodeInfo, redirect } from '../src/2023/match'
import { BUMPER, defaults, extent, GRID, inside, plan, type Config, type Plan } from '../src/2023/motion'
import { fieldClear } from '../src/2023/navigation'
import { latency, Perception } from '../src/2023/perception'
import { checkRoute, restoreRun, retryThrow, type Recording } from '../src/2023/rejoin'
import { switchField } from '../src/2023/switching'
import { Traffic } from '../src/2023/traffic'
import { packContact, solve, unpackContact } from '../src/2023/trafficWorker'
import { alternatePickups, nextDelivery, preferredPickup } from '../src/2023/variation'
import { zebraMatches } from '../src/2023/zebra'

const base = { mode: 'cycle', x: 1, z: 2.1, yaw: 0 } as const
const config = { ...defaults, seed: 1414, toss: true }
const chute = plan(config, base)
function blocker(p: Plan) {
  return { x: p.pick[3], z: p.pick[4], yaw: p.sample(p.grab).yaw, vx: 0, vz: 0 }
}
function route(raw: Plan, at: Forecast, assist = true) {
  const board = new Match()
  const field = new Traffic(true)
  field.replay.at = at
  field.now = 0
  const first = field.start(raw, 0, board, assist)
  let records!: Recording[]
  const run = checkRoute(first, field.world(), 0, assist, (r) => (records = r), undefined, board)
  return { ...run, first, records }
}

test('a seeded low cube is waiting on the carpet before arrival for every saved toss flag', () => {
  for (const toss of [undefined, false, true]) {
    const c = { ...config, piece: 'cube' as const, col: 1, toss }
    const p = plan(c, base)
    const incoming = throwFor(c.seed)
    expect(p.feedStart).toBe(0)
    expect(p.incoming).toBe(incoming)
    expect(p.sample(0).cargo).toEqual(incoming.at(0).cargo)
    expect(p.sample(0.2).cargo).toEqual(incoming.at(0.2).cargo)
    expect(p.intakeStart).toBeGreaterThan(incoming.duration + 0.5)
    for (const t of [incoming.duration, p.intakeStart - 0.1]) {
      expect(p.sample(t).cargo).toEqual(incoming.at(incoming.duration).cargo)
      expect(p.sample(t).held).toBeFalse()
    }
    expect(p.sample(p.grab).held).toBeTrue()
    const delayed = plan(c, { ...base, signal: 3.5 }, p.prepared)
    expect(delayed.prepared.key).not.toBe(p.prepared.key)
    expect(delayed.feedStart).toBe(3.5)
    expect(delayed.intakeStart).toBeGreaterThanOrEqual(3.5 + incoming.duration)
    expect(delayed.sample(delayed.grab).held).toBeTrue()
  }
})

test('Auto sees a blocked chute partway across the field, changes stations and keeps the same assignment', () => {
  const b = blocker(chute)
  const { stages, plan: p, first, impacts, records } = route(chute, () => [b])
  expect(first).toBe(chute)
  expect(stages).toHaveLength(2)
  const [approach, change] = stages
  const cut = change.start
  expect(cut).toBeGreaterThan(1)
  expect(approach.plan.feedStart).toBe(Infinity)
  expect(p.feedStart).toBeGreaterThan(cut)
  expect(p.observedAt!(cut - 0.001).plan.c.source).toBe('low')
  expect(p.observedAt!(cut).plan.c.source).toBe('high')
  expect(inside(p.sample(cut).q, config.piece, false)).toBeTrue()
  const a = approach.response!.sample(cut)!.own
  expect(Math.hypot(a.vx, a.vz)).toBeGreaterThan(1)
  expect(change.response!.sample(0)!.own).toEqual(a)
  expect(approach.plan.sample(cut).q).toEqual(change.plan.sample(0).q)
  expect(p.c.source).toBe('high')
  expect(preferredPickup(p.c)).toEqual(chute.c)
  expect(nextDelivery(p.c)).toEqual(nextDelivery(chute.c))
  expect(p.sample(p.grab).held).toBeTrue()
  expect(p.flight.scored).toBeTrue()
  expect(impacts!.last).toBeUndefined()
  for (let t = 0; t < p.grab; t += 1 / 60)
    expect(clearance(impacts!.sample(t)!.own, b)).toBeGreaterThan(0.1)

  // Worker reconstruction has the decisions and telemetry, but no tape.
  const wire = structuredClone(
    records.map(({ contact, ...r }) => ({ ...r, contact: contact && packContact(contact) })),
  )
  const replay = restoreRun(
    first,
    wire.map(({ contact, ...r }) => ({ ...r, contact: contact && unpackContact(contact) })),
  )
  expect(replay.plan.c).toEqual(p.c)
  expect(replay.plan.settled).toBe(p.settled)
  for (const t of [p.free, p.grab, cut, cut - 0.01, cut + 0.01, p.feedStart, 0]) {
    expect(replay.plan.sample(t).q).toEqual(p.sample(t).q)
    expect(replay.plan.sample(t).cargo).toEqual(p.sample(t).cargo)
    expect(replay.impacts!.sample(t)).toEqual(impacts!.sample(t))
    expect(replay.plan.observedAt!(t).plan.c.source).toBe(p.observedAt!(t).plan.c.source)
  }
  for (const t of [cut - 0.12, cut + 0.05]) {
    const edited = switchField(p, t, () => [], true, false, impacts, undefined, new Match())
    expect(edited.plan.c.source).toBe(t < cut ? 'low' : 'high')
    expect(edited.plan.sample(t).q).toEqual(p.sample(t).q)
    expect(edited.plan.sample(edited.plan.grab).held).toBeTrue()
  }
})

test('a covered shelf or blocked floor pickup can use a free substation', () => {
  for (const [source, toss] of [
    ['high', true],
    ['floor', false],
  ] as const) {
    const c = { ...config, source, toss, piece: 'cube' as const, col: 1 }
    const raw = plan(c, base)
    const b = blocker(raw)
    const { plan: p, impacts, stages } = route(raw, () => [b])
    expect(p.c.preferredPickup).toEqual({ source, toss })
    expect(p.c.source).not.toBe('floor')
    expect(idOf(p.c)).toBe(idOf(c))
    expect(p.c.seed).toBe(c.seed)
    expect(p.sample(p.grab).held).toBeTrue()
    expect(p.flight.scored).toBeTrue()
    expect(impacts!.last).toBeUndefined()
    expect(nextDelivery(p.c)).toEqual(nextDelivery(c))
    expect(stages.filter((s) => s.command.c.preferredPickup)).toHaveLength(1)
  }
}, 30000)

test('a short crossing leaves the preference alone and changes nothing before its first exposure', () => {
  const b = blocker(chute)
  const hidden = { ...b, x: -12.5, z: -2 }
  const clear = route(chute, () => [hidden])
  const reveal = 1.96
  const transient = route(chute, (t) => [t < reveal || t >= reveal + 0.14 ? hidden : b])
  expect(transient.plan.c).toEqual(config)
  expect(transient.stages).toHaveLength(1)
  for (let t = 0; t < reveal + latency; t += 0.05)
    expect(transient.plan.sample(t).q).toEqual(clear.plan.sample(t).q)
  expect(transient.plan.flight.scored).toBeTrue()
})

for (const mode of ['pickup', 'cycle'] as const) {
  test(`${mode} replaces a blocked, released cube with another low pass even with an open shelf`, () => {
    const c = { ...config, piece: 'cube' as const, col: 1, toss: mode === 'cycle' }
    const raw = plan(c, { ...base, mode })
    expect(raw.feedStart).toBe(0)
    const parked = blocker(raw)
    const board = new Match()
    const auto = mode === 'cycle' ? board : undefined
    // No camera at the far end can tell the player to hold this pass.
    const world = () => [parked]
    let records!: Recording[]
    const { plan: miss, impacts } = checkRoute(raw, world, 0, true, r => (records = r), undefined, auto)
    expect(miss.feedStart).toBe(0)
    expect(miss.incoming).toBe(raw.incoming)
    expect(miss.c.source).toBe('low')
    expect(miss.total).toBeGreaterThan(raw.incoming!.duration + latency)
    expect(miss.total).toBeLessThan(raw.grab)
    expect(miss.lostThrow).toBeTrue()
    expect(miss.sample(miss.total).held).toBeFalse()
    expect(miss.capture).toBeUndefined()
    expect(miss.grab).toBe(Infinity)
    expect(miss.flight.scored).toBeFalse()
    expect(board.projected(miss).points).toBe(0)
    expect(impacts?.last).toBeUndefined()
    const replay = restoreRun(raw, structuredClone(records)).plan
    expect(replay.lostThrow).toBeTrue()
    expect(replay.sample(miss.total).cargo).toEqual(miss.sample(miss.total).cargo)
    expect(replay.sample(miss.total).held).toBeFalse()

    const next = retryThrow(miss)
    expect(plan({ ...c, source: 'high' }, next.req).missed).toBeFalse()
    expect(next.c.source).toBe('low')
    expect(next.req.mode).toBe(mode)
    expect(next.req.throwSeed).toBeDefined()
    expect(next.req.throwSeed).not.toBe(c.seed)
    expect(next.incoming!.landing).not.toEqual(miss.incoming!.landing)
    expect(next.c.seed).toBe(c.seed)
    expect(idOf(next.c)).toBe(idOf(c))
    expect(nextDelivery(next.c)).toEqual(nextDelivery(c))
    expect(next.sample(0).q).toEqual(miss.sample(miss.total).q)
    const history = miss.historyAt!(miss.total)
    const result = checkRoute(next, world, 0, true, undefined, history, auto)
    const caught = result.plan
    expect(caught.sample(caught.grab).held).toBeTrue()
    expect(caught.grab).toBeLessThan(6)
    expect(board.projected(caught).scores.size).toBe(mode === 'cycle' ? 1 : 0)
    const field = new FloorCubes()
    const old = field.leaveThrow(replay)!
    expect([old.x, old.y, old.z]).toEqual(miss.sample(miss.total).cargo)
    expect(field.moving(old)).toBeFalse()
    field.start(caught, result.impacts)
    field.seek(caught.grab)
    expect(field.dropped.get(old)?.loose).toBe(old)
    expect(field.lost(old)).toBeFalse()
    expect([old.x, old.y, old.z]).not.toEqual(caught.sample(caught.grab).cargo)
  }, 15000)
}

test('an unreachable low pickup keeps the pinned cube assignment and tries another pass', () => {
  const c = { ...config, ...nodeInfo(1), seed: 11, piece: 'cube' as const }
  const start = { ...base, x: -10, z: 4.2 }
  expect(() => plan(c, start)).toThrow('No clear route to the piece')
  // Live and already committed feeds must keep their original source.
  expect(() => autoPickup(c, { ...start, mode: 'pickup' })).toThrow()
  expect(() => autoPickup(c, { ...start, throwElapsed: 0.1 })).toThrow()
  const board = new Match()
  for (let i = 0; i < 27; i++) if (i !== 1) board.scores.set(i, { ...defaults, ...nodeInfo(i) })
  for (const p of [autoPickup(c, start), board.auto({ ...c, piece: 'cone' }, start)!]) {
    expect(p.c.preferredPickup).toEqual({ source: 'low', toss: true })
    expect(p.c.source).toBe('low')
    expect(p.c.pickupVariant).toBe('railPass')
    expect(p.incoming).toBe(throwFor(c.seed, true))
    expect(p.feedStart).toBe(0)
    expect(idOf(p.c)).toBe(1)
    expect(p.c.seed).toBe(c.seed)
    expect(p.c.piece).toBe('cube')
    expect(p.flight.scored).toBeTrue()
    expect(nextDelivery(p.c).source).toBe('low')
  }
})

test('a parked robot visible at departure can change the pickup before a throw is called', () => {
  const raw = plan({ ...config, piece: 'cube', col: 1 }, { ...base, x: -7 })
  const field = new Traffic(true)
  field.replay.at = () => [blocker(raw)]
  const choice = field.start(raw, 0, 'pickup')
  expect(choice.incoming).toBe(throwFor(choice.req.throwSeed ?? raw.c.seed, true))
  expect(choice.incoming!.landing).not.toEqual(raw.incoming!.landing)
  expect(choice.feedStart).toBe(0)
  expect(choice.c.source).toBe('low')
  expect(choice.c.pickupVariant).toBe('railPass')
  expect(choice.c.preferredPickup).toEqual({ source: 'low', toss: true })
  expect(preferredPickup(choice.c)).toEqual(raw.c)
  expect(choice.sample(0).q).toEqual(raw.sample(0).q)
  const run = checkRoute(choice, field.world(), 0, true, undefined, undefined, 'pickup')
  expect(run.plan.grab).toBeLessThan(4)
  expect(run.plan.flight.scored).toBeTrue()
  expect(run.impacts!.last).toBeUndefined()
  expect(field.start(raw, 0, 'pickup', false)).toBe(raw)
  field.replay.at = () => []
  expect(field.start(raw, 0, 'pickup').c).toEqual(raw.c)
})

test('an unreachable rear floor cube can be replaced from a substation without credit for the loss', () => {
  const traffic = new Traffic(true, zebraMatches[6], 2075)
  traffic.now = 74.33310524171603
  const base = { x: 1.1187049616039255, z: -2.2352, yaw: -2 * Math.PI }
  const prior = plan(
    { ...config, ...nodeInfo(0), gap: GRID - BUMPER - base.x },
    { ...base, mode: 'score' },
  )
  const brake = departure(prior, launchTime(prior))!
  const raw = plan(
    {
      ...config,
      ...nodeInfo(1),
      source: 'floor',
      piece: 'cube',
      distance: 0.8,
      gap: 0.010687439212305905,
      seed: 3104452962,
    },
    { ...base, mode: 'cycle', brake },
  )
  const board = new Match()
  for (const id of [3, 8, 7, 6, 0]) board.scores.set(id, { ...defaults, ...nodeInfo(id) })
  const initial = { camera: { seed: 1414, elapsed: 56.72471552768681, frames: [] }, peers: [] }
  const first = traffic.start(raw, 0, board, true, initial.camera)
  const { plan: miss } = checkRoute(first, traffic.world(), 0, true, undefined, initial, board)
  expect(miss.lostThrow).toBeTrue()
  expect(miss.sample(miss.total).held).toBeFalse()
  expect(board.projected(miss).points).toBe(board.points)
  const retry = retryThrow(miss)
  expect(retry.c.source).not.toBe('floor')
  expect(retry.c.preferredPickup).toEqual({ source: 'floor', toss: true })
  expect(retry.c.seed).toBe(raw.c.seed)
  expect(idOf(retry.c)).toBe(idOf(raw.c))
  const end = miss.sample(miss.total)
  const start = retry.sample(0)
  expect([retry.req.x, retry.req.z, retry.req.yaw]).toEqual([end.q[3], end.q[4], end.yaw])
  expect(start.q.slice(0, 3)).toEqual(end.q.slice(0, 3))
  // The brake projects the measured bumper back onto the guard at t = 0.
  expect(start.q[3]).toBeCloseTo(end.q[3], 8)
  expect(start.q[4]).toBeCloseTo(end.q[4], 8)
  expect(nextDelivery(retry.c)).toEqual(nextDelivery(raw.c))
  traffic.sample(miss.total)
  const history = miss.historyAt!(miss.total)!
  const next = traffic.start(retry, 0, board, true, history.camera)
  const result = checkRoute(next, traffic.world(), 0, true, undefined, history, board).plan
  expect(result.sample(result.grab).held).toBeTrue()
  expect(result.flight.scored).toBeTrue()
  expect(board.projected(result).scores.size).toBe(board.scores.size + 1)
}, 30000)

test('a shove beside a station guard still leaves a route to the original front floor cube', () => {
  const traffic = new Traffic(true, zebraMatches[7], 5460)
  traffic.now = 103.48152905680175
  const board = new Match()
  for (const id of [7, 6, 8, 3, 0, 5]) board.scores.set(id, { ...defaults, ...nodeInfo(id) })
  const raw = plan(
    {
      ...config,
      ...nodeInfo(4),
      source: 'floor',
      side: 1,
      piece: 'cube',
      distance: 0.8,
      gap: 0.05205874628942933,
      seed: 1141398493,
    },
    { mode: 'cycle', x: 0.9379063919134684, z: 0.671911696151171, yaw: 0.6539010063877413 },
  )
  const initial = { camera: { seed: 2023, elapsed: 65.05551089754694, frames: [] }, peers: [] }
  const first = traffic.start(raw, 0, board, true, initial.camera)
  const { plan: p } = checkRoute(first, traffic.world(), 0, true, undefined, initial, board)
  expect(p.c.preferredPickup).toBeUndefined()
  expect(p.req.deflection!.hits.length).toBeGreaterThanOrEqual(2)
  expect(p.sample(p.grab).held).toBeTrue()
  expect(p.flight.scored).toBeTrue()
  for (let i = 0; i / 180 < p.grab; i++) {
    const { q, yaw } = p.sample(i / 180)
    expect(fieldClear(q[3], q[4], extent(yaw))).toBeTrue()
  }
}, 15000)

test('a low pass can change aim at departure or on the final camera update before release', () => {
  for (const [seed, x, signal] of [
    [8, -9, 0],
    [4, 1, 1.65],
    [8, 1, 1.58],
  ]) {
    const raw = plan({ ...config, seed, piece: 'cube', col: 1 }, { ...base, x, signal })
    const b = blocker(raw)
    const { first, plan: p, impacts, records, stages } = route(raw, () => [b])
    if (x < 0) {
      expect(first.c.source).toBe('low')
      expect(first.req.parked).toHaveLength(1)
    } else {
      expect(first.incoming).toBeDefined()
      expect(first.feedStart).toBe(raw.feedStart)
      const cut = stages[1].start
      expect(cut).toBeLessThan(first.feedStart)
      expect(cut).toBeGreaterThan(first.feedStart - 0.1)
      expect(p.observedAt!(cut - 0.01).plan.c.source).toBe('low')
      const chosen = p.observedAt!(cut).plan
      expect(chosen.c.source).toBe('low')
      expect(chosen.req.throwSeed).toBe(records[0].throwSeed)
    }
    expect(p.c.preferredPickup).toEqual({ source: 'low', toss: true })
    expect(p.feedStart).toBeCloseTo(signal, 12)
    expect(p.incoming).toBeDefined()
    expect(p.incoming!.landing).not.toEqual(raw.incoming!.landing)
    expect(p.sample(p.grab).held).toBeTrue()
    expect(p.flight.scored).toBeTrue()
    expect(impacts!.last).toBeUndefined()
    const replay = restoreRun(first, structuredClone(records)).plan
    expect(replay.settled).toBe(p.settled)
    for (const t of [p.grab, p.feedStart, first.feedStart, 0])
      expect(replay.sample(t).cargo).toEqual(p.sample(t).cargo)
  }
}, 15000)

test('a sealed entrance can change the pass before release without changing the delivery', () => {
  const raw = plan({ ...config, seed: 4, piece: 'cube', col: 1 }, { ...base, signal: 2.3 })
  const b = blocker(raw)
  const { first, stages, plan: p, records, impacts } = route(raw, () => [b])
  expect(stages).toHaveLength(2)
  const cut = stages[1].start
  expect(cut).toBeLessThan(first.feedStart)
  expect(stages[0].plan.feedStart).toBe(Infinity)
  expect(p.feedStart).toBeGreaterThanOrEqual(first.feedStart)
  expect(p.feedStart - first.feedStart).toBeLessThan(0.05)
  expect(p.observedAt!(cut - 0.001).plan.c.pickupVariant).toBeUndefined()
  expect(p.observedAt!(cut).plan.c.pickupVariant).toBe('railPass')
  expect(p.c.seed).toBe(4)
  expect(idOf(p.c)).toBe(idOf(raw.c))
  expect(preferredPickup(p.c)).toEqual(raw.c)
  expect(nextDelivery(p.c)).toEqual(nextDelivery(raw.c))
  expect(p.incoming).toBe(throwFor(4, true))
  expect(p.incoming!.landing).not.toEqual(raw.incoming!.landing)
  expect(p.sample(p.grab).held).toBeTrue()
  expect(p.flight.scored).toBeTrue()
  expect(impacts!.last).toBeUndefined()
  const replay = restoreRun(first, structuredClone(records)).plan
  for (const t of [p.grab, first.feedStart, cut + 0.01, cut, cut - 0.01, 0]) {
    expect(replay.sample(t).cargo).toEqual(p.sample(t).cargo)
    expect(replay.sample(t).q).toEqual(p.sample(t).q)
  }
  // A manual grid edit during flight still has to intercept the same cube.
  const t = p.feedStart + 0.5
  expect(redirect(p, t, raw.c, 'cycle', true)).toBeNull()
  const moved = redirect(p, t, { ...p.c, row: 2 }, 'cycle', true)!
  expect(moved.incoming).toBe(p.incoming)
  expect(moved.sample(0).cargo).toEqual(p.sample(t).cargo)
  expect(moved.flight.scored).toBeTrue()
})

test('rounding a parked bumper keeps the approach, grip and loaded exit clear on worker replay', () => {
  for (const [seed, x] of [
    [4, -9],
    [1414, -10],
    [8, -10],
  ]) {
    const raw = plan({ ...config, seed, piece: 'cube', col: 1, toss: false }, { ...base, x })
    const b = blocker(raw)
    const { first, plan: p, impacts, records, stages } = route(raw, () => [b])
    const detour = stages.find((s) => s.command.req.parked)!.command
    expect(detour.c.source).toBe('low')
    expect(detour.c.pickupVariant).toBe('railPass')
    expect(detour.incoming).toBe(throwFor(detour.req.throwSeed ?? seed, true))
    expect(detour.req.parked).toHaveLength(1)
    if (detour !== first) expect(records.some((r) => r.parked?.length === 1)).toBeTrue()
    expect(p.sample(p.grab).held).toBeTrue()
    expect(p.settled).toBeLessThan(16)
    expect(p.flight.scored).toBeTrue()
    expect(impacts!.last).toBeUndefined()
    let minGap = Infinity
    for (let i = 0; i / 180 < p.grab; i++)
      minGap = Math.min(minGap, clearance(impacts!.sample(i / 180)!.own, b))
    expect(minGap).toBeGreaterThan(0.08)
    const saved = structuredClone(detour.prepared)
    const restored = plan(
      detour.c,
      { ...detour.req, parked: structuredClone(detour.req.parked) },
      saved,
    )
    expect(restored.prepared.key).toBe(saved.key)
    expect(plan(detour.c, { ...detour.req, parked: undefined }, saved).prepared.key).not.toBe(
      saved.key,
    )
    const replay = restoreRun(first, structuredClone(records)).plan
    expect(replay.settled).toBe(p.settled)
    for (const t of [p.driveStart + 0.55, p.grab, p.grab - 1, 0])
      expect(replay.sample(t).q).toEqual(p.sample(t).q)
  }
}, 15000)

test('a noisy parked estimate does not lure a cone delivery into a blocked shelf turn', () => {
  const raw = plan(config, { ...base, x: -7 })
  const b = blocker(raw)
  const { plan: p, impacts } = route(raw, () => [b])
  expect(p.c.source).toBe('high')
  expect(p.c.piece).toBe('cone')
  expect(p.settled).toBeLessThan(16)
  expect(p.flight.scored).toBeTrue()
  expect(impacts!.last).toBeUndefined()
})

test('SF9 keeps the preferred chute if a shelf would close on the loaded turn out', () => {
  const base = { x: 1.0914338113954913, z: -1.6764, yaw: 0 }
  const previous = {
    ...config,
    ...nodeInfo(1),
    piece: 'cube' as const,
    distance: 0.8,
    seed: 1712960839,
    gap: 0.02771618860450882,
  }
  const traffic = new Traffic(true, zebraMatches[4], 2075)
  traffic.now = 89.38867358418385
  const board = new Match()
  for (const id of [6, 7, 8, 4, 13, 1]) board.scores.set(id, { ...defaults, ...nodeInfo(id) })
  const initial = { camera: { seed: 11, elapsed: 71.17293508279188, frames: [] }, peers: [] }
  const prior = plan(previous, { ...base, mode: 'score' })
  const brake = departure(prior, launchTime(prior))!
  const raw = board.auto(nextDelivery(previous), base, brake)!
  const first = traffic.start(raw, 0, board, true, initial.camera)
  const {
    plan: p,
    stages,
    impacts,
  } = checkRoute(first, traffic.world(), 0, true, undefined, initial, board)
  expect(stages).toHaveLength(1)
  expect(p.c.source).toBe('low')
  expect(p.c.preferredPickup).toBeUndefined()
  expect(impacts!.last).toBeUndefined()
  expect(p.settled).toBeLessThan(16)
  expect(p.flight.scored).toBeTrue()
})

test('SF8 changes bays with a pinned node and replays both decisions when the grid is automatic', () => {
  // Start from the seventh score, including the shelf used on that
  // delivery, the partially folded wrist and the running camera clock.
  const base = { x: 1.1083276180983215, z: 2.2352, yaw: 0 }
  const previous: Config = {
    ...config,
    ...nodeInfo(8),
    piece: 'cone',
    distance: 0.62,
    seed: 2928673183,
    gap: 0.01082238190167861,
    source: 'high',
    preferredPickup: { source: 'low', toss: true },
  }
  const traffic = new Traffic(true, zebraMatches[3], 148)
  traffic.now = 127.39897910605119
  const board = new Match()
  for (const id of [6, 7, 5, 1, 24, 4, 8]) board.scores.set(id, { ...defaults, ...nodeInfo(id) })
  const initial = { camera: { seed: 317, elapsed: 112.1935588387423, frames: [] }, peers: [] }
  const prior = plan(previous, { ...base, mode: 'score' })
  const retract = 0.48
  const brake = departure(prior, prior.stowed - retract)!
  brake.phase.end = retract
  const raw = board.auto(nextDelivery(previous), base, brake)!
  expect(raw.c.source).toBe('low')
  const first = traffic.start(raw, 0, 'pickup', true, initial.camera)
  const pinned = checkRoute(first, traffic.world(), 0, true, undefined, initial, 'pickup')
  expect(pinned.plan.c.source).toBe('high')
  expect(idOf(pinned.plan.c)).toBe(idOf(first.c))
  expect(pinned.plan.flight.scored).toBeTrue()

  const automatic = checkRoute(first, traffic.world(), 0, true, undefined, initial, board)
  const { plan: p, stages } = automatic
  expect(stages).toHaveLength(3)
  const change = stages[1].start,
    retarget = stages[2].start
  expect(change).toBeLessThan(p.feedStart)
  expect(retarget).toBeGreaterThan(p.grab)
  expect(p.c.source).toBe('high')
  expect(stages[1].command.req.parked).toHaveLength(1)
  expect(idOf(p.c)).not.toBe(idOf(first.c))
  expect(automatic.impacts!.last).toBeUndefined()
  expect(p.flight.scored).toBeTrue()
  expect(nextDelivery(p.c).source).toBe('low')
  const result = structuredClone(
    solve({
      id: 1,
      config: previous,
      base,
      retract,
      scores: board.scores,
      recording: traffic.replay.match.match,
      replace: traffic.replay.replace,
      epoch: traffic.now,
      initial,
    })!,
  )
  const replay = restoreRun(
    first,
    result.recording.map(({ contact, ...r }) => ({
      ...r,
      contact: contact && unpackContact(contact),
    })),
  )
  expect(replay.plan.settled).toBe(p.settled)
  for (const t of [p.free, retarget, retarget - 0.01, p.grab, change, change - 0.01, 0]) {
    expect(replay.plan.observedAt!(t).plan.c).toEqual(p.observedAt!(t).plan.c)
    expect(replay.plan.sample(t).cargo).toEqual(p.sample(t).cargo)
    expect(replay.impacts!.sample(t)).toEqual(automatic.impacts!.sample(t))
    if (t < retarget) expect(pinned.plan.sample(t).q).toEqual(p.sample(t).q)
  }
}, 15000)

test('a committed throw, a loose recovery, a manual command and an occupied alternative stay pinned', () => {
  const c: Config = { ...config, piece: 'cube', col: 1 }
  const raw = plan(c, { ...base, x: -7 })
  const b = blocker(raw)
  const view = new Perception(c.seed).snapshot(0, () => ({ own: { ...base, x: -7 }, peers: [b] }))
  const launched = plan(c, { ...raw.req, throwElapsed: 0.05 })
  expect(choosePickup(launched, view)).toBe(launched)
  expect(
    alternatePickups({
      ...c,
      source: 'floor',
      loose: { origin: 'low', x: -7, y: 0, z: 0, yaw: 0, roll: 0 },
    }),
  ).toHaveLength(0)
  const field = new Traffic(true)
  field.replay.at = () => [b]
  expect(field.start(raw)).toBe(raw)
  expect(field.start(raw, 0, new Match(), false)).toBe(raw)
  const sites = [raw, ...alternatePickups(c).map((candidate) => plan(candidate, raw.req))]
  const closed = sites.map(blocker)
  const full = {
    time: 0,
    tracks: closed.map((r, index) => ({ ...r, index, seen: -0.1, omega: 0, uncertainty: 0.05 })),
    predict: () => closed,
  }
  expect(choosePickup(raw, full)).toBe(raw)
  const loading = new Loading()
  for (let i = 0; i < 8; i++)
    expect(
      loading.observe(launched, b, { ...view, time: i / 10 }, () => {
        throw Error('Cannot replace an airborne cube')
      }),
    ).toBeFalse()
  const zero = { ...defaults, seed: 0 }
  expect(nextDelivery(alternatePickups(zero)[0])).toEqual(zero)
})
