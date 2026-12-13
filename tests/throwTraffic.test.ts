import { expect, test } from 'bun:test'
import { routeTraffic } from '../src/avoidance'
import { Euler, Quaternion } from 'three'
import { deflectedThrow, freeThrowClear, throwFor } from '../src/cubeThrow'
import { Lookahead } from '../src/lookahead'
import { Match, departure, endBase, idOf, launchTime, nodeInfo, redirect } from '../src/match'
import { BUMPER, GRID, defaults, extent, laneZ, plan, type Plan } from '../src/motion'
import { fieldClear } from '../src/navigation'
import { checkRoute } from '../src/rejoin'
import { RollingPlan } from '../src/rolling'
import { Traffic } from '../src/traffic'
import type { Reply } from '../src/trafficWorker'
import { draw, nextDelivery } from '../src/variation'
import { zebraMatches } from '../src/zebra'

// Freeze the prior grid, delivery and clock so an unrelated route change
// earlier in SF8 cannot silently turn a strike into an empty-field test.
function sf8(seed: number, nodes: number[], epoch: number) {
  const traffic = new Traffic(
    true,
    zebraMatches.find((m) => m.match === '2023cmptx_sf8m1')!,
  )
  const board = new Match()
  for (const id of nodes.slice(0, -1)) board.scores.set(id, { ...defaults, ...nodeInfo(id) })
  const node = nodeInfo(nodes.at(-1)!)
  const gap = 0.064 * draw(seed, 4) ** 2
  const prev = plan(
    { ...defaults, ...node, seed, gap, toss: true },
    {
      mode: 'score',
      x: GRID - BUMPER - gap,
      z: laneZ(node.section, node.col),
      yaw: 0,
    },
  )
  const handoff = launchTime(prev)
  traffic.now = epoch - handoff
  traffic.startPrepared()
  const next = board.projected(prev)
  function run() {
    traffic.now = epoch
    const raw = next.auto(nextDelivery(prev.c), endBase(prev), departure(prev, handoff))!
    const nominal = traffic.start(raw, 0, next)
    return { nominal, ...checkRoute(nominal, traffic.predict, 0, next) }
  }
  return { prev, board, handoff, next, traffic, run }
}

function print(p: Plan, t: number) {
  const s = p.sample(t)
  return new Quaternion()
    .setFromEuler(new Euler(0, s.face - s.cargoYaw, 0))
    .multiply(new Quaternion().setFromEuler(new Euler(s.bank, -s.face, s.roll, 'ZXY')))
    .multiply(new Quaternion(...p.printFrame!))
}

test('SF8 wakes a resting cube, the worker transfers the rebound and a new goal keeps the same cube', async () => {
  const { prev, board, handoff, next, traffic, run } = sf8(378650576, [8, 6], 49.103350159768674)
  const worker = new Worker(new URL('../src/trafficWorker.ts', import.meta.url))
  try {
    const ahead = new Lookahead(() => worker)
    const reply = new Promise<Reply>((resolve, reject) => {
      worker.addEventListener('message', (e) => resolve(e.data), { once: true })
      worker.addEventListener('error', reject, { once: true })
    })
    ahead.prefetch(prev, traffic, board, handoff)
    const result = (await reply).result!
    expect(result.deflection).toBeInstanceOf(Float64Array)
    traffic.sample(handoff)
    const raw = ahead.take(prev, traffic, next)!
    const p = ahead.checked(raw, traffic)!.plan
    const { nominal, plan: reference } = run()
    const flight = p.req.deflection!
    expect(p.c.seed).toBe(203310021)
    expect(flight.data).toEqual(reference.req.deflection!.data)
    expect(flight.hits.length).toBeGreaterThan(0)
    const hit = flight.hits[0]
    expect(traffic.replay.teams[hit.index].team).toBe(6329)
    expect(hit.time).toBeGreaterThan(throwFor(p.c.seed).duration)
    expect(p.feedStart).toBe(nominal.feedStart)
    const at = p.feedStart + hit.time
    for (const t of [p.feedStart + 0.05, at - 0.01, at + 0.16, p.grab, p.free, at - 0.01]) {
      expect(p.sample(t).cargo).toEqual(reference.sample(t).cargo)
      expect(p.sample(t).q).toEqual(reference.sample(t).q)
      expect(print(p, t)).toEqual(print(reference, t))
      if (t < at) {
        expect(Math.abs(print(p, t).dot(print(nominal, t)))).toBeCloseTo(1, 7)
        p.sample(t).cargo.forEach((v, i) => expect(v).toBeCloseTo(nominal.sample(t).cargo[i], 7))
      }
    }
    const a = nominal.incoming!.landing,
      b = flight.landing
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(0.45)
    const driver = new RollingPlan(p, traffic.predict)
    const t = at + 0.075
    const observed = driver.at(t).plan
    const changed = redirect(observed, t, { ...p.c, row: 2 }, 'cycle')!
    expect(changed.incoming).toBe(flight)
    expect(changed.sample(0).cargo).toEqual(observed.sample(t).cargo)
    expect(Math.abs(print(changed, 0).dot(print(p, t)))).toBeCloseTo(1, 8)
    expect(changed.feedStart).toBeCloseTo(-hit.time - 0.075, 10)
    const completed = driver.at(p.total).plan
    for (let i = 0; i < completed.grab * 500; i++) {
      const { q, yaw } = completed.sample(i / 500)
      if (!fieldClear(q[3], q[4], extent(yaw))) throw Error('Guard contact at ' + i / 500)
    }
    const grab = completed.sample(p.grab)
    expect(grab.held).toBeTrue()
    expect(Math.hypot(grab.cargo[0] - b.x, grab.cargo[2] - b.z)).toBeLessThan(0.035)
    expect(next.scores.has(idOf(p.c))).toBeFalse()
    next.record(completed)
    expect(next.scores.get(idOf(p.c))!.landing!.printFrame).toEqual(p.printFrame)
    expect(driver.at(at - 0.03).plan.sample(at - 0.03).cargo).toEqual(p.sample(at - 0.03).cargo)
  } finally {
    worker.terminate()
  }
}, 15000)

test('a crowded SF8 portal gets a viable feed before launch, with no change to the next seed', () => {
  const { traffic, run } = sf8(
    3806301230,
    [8, 6, 7, 4, 16, 1, 25, 0, 2, 13, 5, 3, 15, 17, 10, 14],
    205.56946300592912,
  )
  const { nominal, plan: p, impacts } = run()
  expect(
    freeThrowClear(
      nominal.c.seed!,
      (t) => traffic.predict(t + nominal.feedStart),
      nominal.grab - nominal.feedStart,
    ),
  ).toBeFalse()
  expect(p.c.seed).toBe(2014508515)
  expect(p.incoming).toBeDefined()
  expect(p.sample(0).q).toEqual(nominal.sample(0).q)
  const flight = deflectedThrow(
    p.req.throwSeed ?? p.c.seed!,
    (age) => {
      const t = p.feedStart + age
      return impacts?.sample(t)?.peers ?? traffic.predict(t)
    },
    p.grab - p.feedStart,
  )
  expect(flight).not.toBeNull()
  expect(flight?.data).toEqual(p.req.deflection?.data)
  expect(p.total).toBeLessThan(nominal.total + 2)
  expect(p.sample(p.grab).held).toBeTrue()
  expect(p.flight.scored).toBeTrue()
  expect(nextDelivery(p.c).seed).toBe(nextDelivery(nominal.c).seed)
  const t = p.feedStart + 0.25
  const changed = redirect(p, t, { ...p.c, col: 1 }, 'cycle')!
  expect(changed.req.throwSeed).toBe(p.req.throwSeed)
  expect(changed.sample(0).cargo).toEqual(p.sample(t).cargo)
}, 15000)

test('an earlier SF10 catch beats a blocked last dock without waiting for a long bumper recovery', () => {
  const traffic = new Traffic(
    true,
    zebraMatches.find((m) => m.match === '2023cmptx_sf10m1')!,
  )
  traffic.now = 280.28705523710494
  const board = new Match()
  for (let i = 0; i < 27; i++) if (i !== 19) board.scores.set(i, { ...defaults, ...nodeInfo(i) })
  const seed = 3418254471,
    gap = 0.064 * draw(seed, 4) ** 2
  const prev = plan(
    { ...defaults, piece: 'cube', toss: true, ...nodeInfo(20), distance: 0.8, seed, gap },
    {
      mode: 'score',
      x: GRID - BUMPER - gap,
      z: laneZ(-1, 2),
      yaw: 0,
    },
  )
  const raw = board.auto(nextDelivery(prev.c), endBase(prev), departure(prev, launchTime(prev)))!
  // This explicit through lane used to finish in 28.43 s after a 4.17 m displacement.
  const through = plan(raw.c, {
    ...raw.req,
    lanes: { Drive: 2 },
    predict: traffic.predict,
    coordinate: routeTraffic(traffic.predict, 0, 0, Infinity, 1.08),
  })
  const { plan: p, impacts } = checkRoute(through, traffic.predict, 0, board)
  expect(p.c.seed).toBe(3288300944)
  expect(idOf(p.c)).toBe(19)
  expect(p.total).toBeLessThan(12)
  expect(impacts?.maxOffset ?? 0).toBeLessThan(0.2)
  expect(p.sample(0.5).speed).toBeGreaterThan(0.2)
  expect(p.sample(p.grab).held).toBeTrue()
  expect(p.flight.scored).toBeTrue()
}, 15000)
