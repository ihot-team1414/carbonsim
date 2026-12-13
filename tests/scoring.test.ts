import { expect, test } from 'bun:test'
import { clearance, type Forecast } from '../src/avoidance'
import { departure, idOf, Match, nodeInfo } from '../src/match'
import { BUMPER, defaults, GRID, laneZ, matches, plan, STEP, type Plan } from '../src/motion'
import { checkRoute, restoreRun, type Recording } from '../src/rejoin'
import { switchField } from '../src/switching'
import { Traffic } from '../src/traffic'
import { packContact, unpackContact } from '../src/trafficWorker'
import { zebraMatches } from '../src/zebra'

function boardWith(...nodes: number[]) {
  const board = new Match()
  for (const id of nodes) board.scores.set(id, { ...defaults, ...nodeInfo(id) })
  return board
}

function parked(p: Plan): Forecast {
  return () => [{ x: p.dock[3], z: p.dock[4], yaw: 0, vx: 0, vz: 0 }]
}

const first = plan(
  { ...defaults, ...nodeInfo(3), seed: 1414 },
  { mode: 'score', x: -6.1, z: laneZ(0, 0), yaw: 0 },
)

test('a blocked scoring lane changes to the open link from the current drive', () => {
  const board = boardWith(1, 2)
  let record!: Recording[]
  const run = checkRoute(first, parked(first), 0, true, (d) => (record = d), undefined, board)
  const p = run.plan
  expect(run.stages).toHaveLength(2)
  const cut = run.stages[1].start
  expect(record[0].target).toBe(0)
  expect(cut).toBeLessThan(first.deploy)
  expect(p.sample(cut).speed).toBeGreaterThan(0.2)
  expect(idOf(p.observedAt!(cut - 1e-6).plan.c)).toBe(3)
  expect(idOf(p.observedAt!(cut).plan.c)).toBe(0)
  expect(idOf(p.c)).toBe(0)
  expect(p.c.piece).toBe(first.c.piece)
  expect(p.c.seed).toBe(first.c.seed)
  expect(p.flight.scored).toBeTrue()
  expect(run.impacts!.last).toBeUndefined()
  expect(run.impacts!.aligned).toBeTrue()
  expect(board.scores.size).toBe(2)
  expect(board.projected(run.stages[0].plan).points).toBe(board.points)
  const next = board.projected(p)
  expect(next.points - board.points).toBe(10)
  expect(next.scores.has(0)).toBeTrue()
  expect(next.scores.has(3)).toBeFalse()
  expect(next.links).toBe(1)
  expect(idOf(restoreRun(first, structuredClone(record)).plan.c)).toBe(0)
})

test('an automatic detour keeps the real throw, grip, print frame and worker history', () => {
  const raw = plan(
    { ...defaults, piece: 'cube', ...nodeInfo(4), seed: 1414, toss: true },
    { mode: 'cycle', x: GRID - BUMPER, z: laneZ(-1, 0), yaw: 0 },
  )
  const board = boardWith(0, 2)
  let records!: Recording[]
  const run = checkRoute(raw, parked(raw), 0, true, (d) => (records = d), undefined, board)
  const p = run.plan
  const cut = run.stages.at(-1)!.start
  expect(idOf(p.c)).toBe(1)
  expect(cut).toBeGreaterThan(p.grab)
  expect(p.grab).toBeGreaterThan(p.feedStart)
  expect(p.incoming).toBeDefined()
  expect(p.pick).toEqual(run.stages[0].plan.pick)
  expect(p.sample(p.grab - 1e-6).held).toBeFalse()
  expect(p.sample(p.grab).held).toBeTrue()
  expect(p.sample(cut).held).toBeTrue()
  expect(p.sample(cut).cargo).toEqual(run.stages[0].plan.sample(cut).cargo)
  expect(p.printFrame).toEqual(run.stages[0].plan.printFrame)
  expect(p.sample(p.drop).held).toBeFalse()
  expect(p.flight.scored).toBeTrue()
  expect(p.settled).toBeGreaterThan(p.free)
  expect(p.settled).toBeLessThanOrEqual(p.total)
  expect(board.gain(p.c).bonus).toBe(5)
  const packed = records.map(({ contact, ...item }) => ({
    ...item,
    contact: contact && packContact(contact),
  }))
  const restored = restoreRun(
    raw,
    structuredClone(packed).map(({ contact, ...item }) => ({
      ...item,
      contact: contact && unpackContact(contact),
    })),
  )
  let minGap = Infinity
  for (let t = p.total; t >= 0; t -= 0.037) {
    const a = p.sample(t),
      b = restored.plan.sample(t)
    expect(b.q).toEqual(a.q)
    expect(b.held).toBe(a.held)
    expect(b.cargo).toEqual(a.cargo)
    expect(b.roll).toBe(a.roll)
    const { own, peers } = run.impacts!.sample(t)!
    minGap = Math.min(minGap, clearance(own, peers[0]))
  }
  expect(minGap).toBeGreaterThan(0.05)
  for (const t of [p.grab, cut - 0.01, cut, cut + 0.2, p.free]) {
    expect(restored.plan.historyAt!(t)).toEqual(p.historyAt!(t))
    expect(restored.plan.estimateAt!(t)).toMatchObject({ tracks: p.estimateAt!(t)!.tracks })
  }
})

test('a traffic change before the decision discards the unplayed scoring change', () => {
  const board = boardWith(1, 2)
  const run = checkRoute(first, parked(first), 0, true, undefined, undefined, board)
  const cut = run.stages[1].start
  const before = switchField(
    run.plan,
    cut - 0.1,
    () => [],
    true,
    false,
    run.impacts,
    undefined,
    board,
  )
  const after = switchField(
    run.plan,
    cut + 0.1,
    () => [],
    true,
    false,
    run.impacts,
    undefined,
    board,
  )
  expect(idOf(before.plan.c)).toBe(idOf(first.c))
  expect(idOf(after.plan.c)).toBe(idOf(run.plan.c))
  expect(after.plan.sample(cut).q).toEqual(run.plan.sample(cut).q)
  expect(after.plan.sample(cut + 0.1).cargo).toEqual(run.plan.sample(cut + 0.1).cargo)
  expect(before.plan.flight.scored && after.plan.flight.scored).toBeTrue()
})

test('only a sustained blockage justifies leaving the high row, and only for a legal open node', () => {
  const raw = plan(
    { ...defaults, piece: 'cube', ...nodeInfo(4), seed: 1414 },
    { mode: 'score', x: -6.1, z: 0, yaw: 0 },
  )
  const board = boardWith(1, 7)
  const fixed = parked(raw)
  const brief: Forecast = (t) => (t < 1.25 ? fixed(t) : [])
  const clear = checkRoute(raw, brief, 0, true, undefined, undefined, board)
  expect(idOf(clear.plan.c)).toBe(4)
  const alternate = checkRoute(raw, fixed, 0, true, undefined, undefined, board)
  const c = alternate.plan.c
  expect(c.row).toBe(1)
  expect(c.piece).toBe('cube')
  expect(matches(c.piece, c.row, c.col)).toBeTrue()
  expect(board.scores.has(idOf(c))).toBeFalse()
  expect(alternate.plan.flight.scored).toBeTrue()
  expect(alternate.impacts?.aligned).toBeTrue()
})

test('at the grid a blocked link takes one short step to the nearest compatible opening', () => {
  // The desired cone would link with columns 1 and 2. Column 0 would
  // complete the same link, but would send us across a parked robot.
  const p = plan(first.c, { mode: 'score', x: 0.94, z: laneZ(1, 1), yaw: 0 })
  for (const [id, filled] of [
    [6, [1, 2]],
    [15, [1, 2, 5, 6, 8]],
    [24, [1, 2, 5, 6, 8, 14, 15, 17]],
  ] as const) {
    const board = boardWith(...filled)
    expect(board.gain(nodeInfo(0)).bonus).toBe(5)
    const run = checkRoute(p, parked(p), 0, true, undefined, undefined, board)
    expect(run.stages.map((s) => idOf(s.plan.c))).toEqual([3, id])
    expect(run.impacts?.last).toBeUndefined()
    expect(run.plan.flight.scored).toBeTrue()
    let distance = 0
    for (let t = 0; t < run.plan.drop; t += 0.01) distance += run.plan.sample(t).speed * 0.01
    expect(distance).toBeLessThan(0.75)
    expect(run.plan.free).toBeLessThan(2.6)
    expect(board.projected(run.plan).scores.has(id)).toBeTrue()
  }
})

test('a manually selected node stays pinned while the blocker clears', () => {
  const fixed = parked(first)
  const crossing: Forecast = (t) =>
    fixed(t).map((b) => ({
      ...b,
      z: b.z - 2 * Math.max(0, t - 1.4),
      vz: t > 1.4 ? -2 : 0,
    }))
  const pinned = checkRoute(first, crossing)
  const auto = checkRoute(first, crossing, 0, true, undefined, undefined, boardWith(1, 2))
  expect(pinned.stages).toHaveLength(1)
  expect(idOf(pinned.plan.c)).toBe(3)
  expect(idOf(auto.plan.c)).not.toBe(3)
  expect(pinned.plan.flight.scored).toBeTrue()
})

test('a second blockage at the grid makes one local correction without backing out', () => {
  const board = new Match()
  for (let id = 0; id < 27; id++) {
    if (![18, 20, 21, 22, 23].includes(id)) board.scores.set(id, { ...defaults, ...nodeInfo(id) })
  }
  const traffic = new Traffic(true, zebraMatches[5], 1678)
  traffic.now = 407.5508514210247
  const initial = { camera: { seed: 8, elapsed: 389.77253408516617, frames: [] }, peers: [] }
  const c = { ...defaults, piece: 'cube' as const, distance: 0.8, toss: true }
  const base = { x: 1.113248861964651, z: -1.6764, yaw: 0 }
  const prior = plan(
    { ...c, ...nodeInfo(19), seed: 1652186263, gap: 0.005901138035349005 },
    { ...base, mode: 'score' },
  )
  const brake = departure(prior, prior.stowed - 0.2690226384772103)
  const raw = plan(
    { ...c, ...nodeInfo(23), seed: 352166915, gap: 0.012573172000740934 },
    { ...base, mode: 'cycle', brake },
  )
  const first = traffic.start(raw, 0, board, true, initial.camera)
  let records!: Recording[]
  const run = checkRoute(first, traffic.world(), 0, true, (r) => (records = r), initial, board)
  const p = run.plan
  expect(run.stages.map((s) => idOf(s.plan.c))).toEqual([23, 21, 23])
  const cut = run.stages[2].start
  const s = p.sample(cut)
  expect(s.held).toBeTrue()
  expect(Math.abs(s.q[4] - p.dock[4])).toBeLessThanOrEqual(STEP)
  expect(p.free - cut).toBeLessThan(2.5)
  expect(run.impacts?.last).toBeUndefined()
  expect(p.flight.scored).toBeTrue()
  expect(board.projected(p).scores.size).toBe(board.scores.size + 1)
  const restored = restoreRun(first, structuredClone(records)).plan
  for (const stage of run.stages.slice(1).reverse()) {
    for (const time of [stage.start + 0.01, stage.start, stage.start - 0.01]) {
      expect(restored.sample(time).q).toEqual(p.sample(time).q)
      expect(restored.sample(time).cargo).toEqual(p.sample(time).cargo)
      expect(idOf(restored.observedAt!(time).plan.c)).toBe(idOf(p.observedAt!(time).plan.c))
    }
  }
})
