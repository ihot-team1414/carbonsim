import { checkRoute } from '../src/2023/rejoin'
import { expect, test } from 'bun:test'
import { throwFor } from '../src/2023/rollouts'
import { nextDelivery, offset } from '../src/2023/variation'
import { defaults, plan, sourcePoint, laneZ, GRID, BUMPER, type Config } from '../src/2023/motion'
import { endBase, redirect, Match, departure, nodeInfo, idOf } from '../src/2023/match'
import { retryMiss } from '../src/2023/recovery'
import { Traffic, pathGap } from '../src/2023/traffic'
import { zebraMatches } from '../src/2023/zebra'
import { solve } from '../src/2023/trafficWorker'

const c: Config = { ...defaults, piece: 'cube', seed: 1414, toss: true, section: 1, col: 1 }
const start = { mode: 'cycle', x: GRID - BUMPER, z: laneZ(1, 2), yaw: 0 } as const

test('the planner waits for the throw even when the wrist starts deployed', () => {
  for (const req of [
    start,
    { mode: 'cycle', roundTrip: true } as const,
    { mode: 'pickup' } as const,
  ]) {
    const p = plan(c, req)
    expect(p.missed).toBe(false)
    expect(p.intakeStart - p.feedStart).toBeGreaterThan(p.incoming!.duration)
    expect(p.sample(p.intakeStart).held).toBe(false)
    const before = p.sample(p.grab - 0.000001),
      after = p.sample(p.grab)
    expect(p.sample(p.driveStart).held).toBe(true)
    for (let i = 0; i < 3; i++) expect(after.cargo[i]).toBeCloseTo(before.cargo[i], 4)
    expect(Math.cos(before.cargoYaw - after.cargoYaw)).toBeCloseTo(1, 7)
  }
})
test('new throws vary, a replan preserves the active one and a measured miss is recoverable', () => {
  let config = c
  const landings = new Set<string>()
  for (let i = 0; i < 12; i++) {
    const p = plan(config, start)
    const { landing } = throwFor(config.seed)
    expect(sourcePoint(config)).toEqual([landing.x, 0, landing.z])
    landings.add(landing.x.toFixed(3))
    const t = p.feedStart + 0.17
    const changed = redirect(p, t, { ...config, row: 1 }, 'cycle')!
    expect(changed.sample(0).cargo).toEqual(p.sample(t).cargo)
    expect(changed.sample(0.28).cargo[0]).toBeCloseTo(p.sample(t + 0.28).cargo[0], 8)
    expect(redirect(p, t, { ...config, source: 'high' }, 'cycle')).toBeNull()
    const wide = plan({ ...config, feedError: i % 2 ? 0.32 : -0.32 }, start)
    const { plan: miss } = checkRoute(wide, () => [], 0, true)
    expect(miss.missed).toBe(true)
    const command = retryMiss(miss)
    const memory = miss.historyAt!(miss.total)
    const pickup = checkRoute(command, () => [], 0, true, undefined, memory).plan
    // The very cube that got away, from where it lies now.
    expect(command.incoming).toBeUndefined()
    expect(pickup.pieces!.piece.id).toBe(miss.pieces!.piece.id)
    expect(pickup.sample(0).cargo).toEqual(miss.sample(miss.total).cargo)
    expect(pickup.missed).toBe(false)
    expect(pickup.flight.scored).toBe(true)
    config = nextDelivery(config)
  }
  expect(landings.size).toBeGreaterThan(10)
  expect(nextDelivery({ ...c, seed: 0 }).seed).toBe(0)
  expect(offset({ ...c, feedError: 0 })).toBe(0)
})
test('the next worker solve and the synchronous path use the same delivery', () => {
  const match = new Match(),
    traffic = new Traffic(true)
  const p = traffic.start(
    match.auto(
      { ...defaults, toss: true, seed: 1414 },
      { x: -11.2781, z: 4.4102, yaw: Math.PI / 2 },
    )!,
    0,
    match,
  )
  match.record(p)
  traffic.sample(p.settled)
  const base = endBase(p),
    brake = departure(p, p.settled)
  const job = solve({
    id: 1,
    config: p.c,
    base,
    traffic: false,
    retract: brake?.phase.end,
    scores: match.scores,
    recording: traffic.replay.match.match,
    replace: traffic.replay.replace,
    epoch: traffic.now,
  })!
  const direct = traffic.start(match.auto(nextDelivery(p.c), base, brake)!, 0, match)
  expect(job.config).toEqual(direct.c)
  expect(job.settled).toBe(direct.settled)
  expect(job.config.seed).not.toBe(p.c.seed)
})
test('later traffic cannot change the departure assignment at the SF5 chute', () => {
  const tr = new Traffic(
    true,
    zebraMatches.find((m) => m.match === '2023cmptx_sf5m1')!,
  )
  tr.now = 268.7837781458991
  const m = new Match()
  for (const id of [8, 7, 6, 4, 16, 25, 26, 24, 1, 13, 23, 22, 21, 3, 5, 14, 15, 2, 17])
    m.scores.set(id, { ...defaults, ...nodeInfo(id) })
  const base = { x: 1.111065779672655, z: laneZ(1, 2), yaw: 0 }
  const previous = plan(
    { ...defaults, ...nodeInfo(17), gap: GRID - BUMPER - base.x },
    { mode: 'score', ...base },
  )
  const req = {
    ...defaults,
    ...nodeInfo(0),
    gap: 0.005527897005429988,
    seed: 1758722961,
    toss: true,
  }
  const p = tr.start(
    plan(req, { mode: 'cycle', ...base, brake: departure(previous, previous.settled) }),
    0,
    m,
  )
  expect(m.scores.has(idOf(p.c))).toBe(false)
  expect(p.c).toEqual(req)
  const run = checkRoute(p, tr.world())
  expect(run.impacts?.aligned).toBeTrue()
  expect(run.plan.flight.scored).toBeTrue()
  expect(run.plan.sample(run.plan.driveStart).held).toBeTrue()
}, 15000)

test('with only cone nodes left Auto reacts to traffic on the requested route', () => {
  const tr = new Traffic(
    true,
    zebraMatches.find((m) => m.match === '2023cmptx_sf5m1')!,
  )
  tr.now = 352.0059498808481
  const m = new Match()
  for (let id = 0; id < 27; id++)
    if (id !== 9 && id !== 11) m.scores.set(id, { ...defaults, ...nodeInfo(id) })
  const base = { x: 1.1100302325216624, z: laneZ(-1, 0), yaw: 0 }
  const req = {
    ...defaults,
    ...nodeInfo(9),
    gap: 0.010615449408713718,
    seed: 2202777209,
    toss: true,
  }
  const p = tr.start(plan(req, { mode: 'cycle', ...base }), 0, m)
  expect(m.scores.has(idOf(p.c))).toBe(false)
  expect(p.c.piece).toBe('cone')
  expect(p.c.source).toBe(req.source)
  expect(nextDelivery(p.c).source).toBe('low')
  const { plan: delivered, impacts } = checkRoute(p, tr.world())
  expect(impacts?.aligned).toBeTrue()
  expect(delivered.flight.scored).toBeTrue()
  const [done, asked] = [delivered.sample(delivered.drop).q, p.robot(p.drop).q]
  for (let i = 0; i < 3; i++) expect(Math.abs(done[i] - asked[i])).toBeLessThan(2)
  expect(Math.abs(done[3] - asked[3])).toBeLessThan(0.03)
  // A cone that ends up to one side of the hand is let go to the other side.
  expect(Math.abs(done[4] - asked[4])).toBeLessThan(0.06)
}, 20000)
