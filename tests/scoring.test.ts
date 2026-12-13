import { expect, test } from 'bun:test'
import { clearance, type Forecast } from '../src/avoidance'
import { idOf, Match, nodeInfo } from '../src/match'
import { BUMPER, defaults, GRID, laneZ, matches, plan, type Plan } from '../src/motion'
import { checkRoute, restoreRun, type Recording } from '../src/rejoin'
import { switchField } from '../src/switching'
import { packContact, unpackContact } from '../src/trafficWorker'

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
