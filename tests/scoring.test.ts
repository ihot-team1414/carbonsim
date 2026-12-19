import { expect, test } from 'bun:test'
import { clearance, type Forecast } from '../src/2023/avoidance'
import { departure, idOf, Match, nodeInfo } from '../src/2023/match'
import {
  BUMPER,
  clamp,
  defaults,
  GRID,
  laneZ,
  matches,
  plan,
  startingBase,
  STEP,
  type Plan,
} from '../src/2023/motion'
import { checkRoute, restoreRun, type Recording } from '../src/2023/rejoin'
import { Scoring } from '../src/2023/scoring'
import { switchField } from '../src/2023/switching'
import { Traffic } from '../src/2023/traffic'
import { packContact, unpackContact } from '../src/2023/trafficWorker'
import { zebraMatches } from '../src/2023/zebra'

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
    { mode: 'cycle', x: GRID - BUMPER, z: laneZ(-1, 0), yaw: 0, signal: 0.9987317919317453 },
  )
  const board = boardWith(6, 8)
  let records!: Recording[]
  const run = checkRoute(raw, parked(raw), 0, true, (d) => (records = d), undefined, board)
  const p = run.plan
  const cut = run.stages.at(-1)!.start
  expect(idOf(p.c)).toBe(7)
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
    [25, [1, 2, 5, 6, 8, 14, 15, 17]],
    [24, [1, 2, 5, 6, 8, 14, 15, 17, 25]],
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

test('a shove toward a partner’s open column cannot transfer its scoring rights', () => {
  const board = new Match([1414, 4607, 1414, 1414, 973, 4607, 973, 4607, 973])
  const raw = plan(first.c, { mode: 'score', x: 0.94, z: laneZ(0, 2), yaw: 0 })
  const crossing: Forecast = (t) => [{
    x: raw.dock[3],
    z: raw.dock[4] + 1.5 * clamp(t - 0.22, 0, 0.66) - 2.2 * clamp(t - 1.8, 0, 1),
    vx: 0,
    vz: t > 0.22 && t < 0.88 ? 1.5 : t > 1.8 && t < 2.8 ? -2.2 : 0,
    yaw: 0,
  }]
  // Keep the identical blocker and camera seed. Without an agreement
  // the close, open column is a legal correction on this same shove.
  const solo = checkRoute(raw, crossing, 0, true, undefined, undefined, new Match())
  expect(board.canScore(idOf(solo.plan.c))).toBeFalse()
  const run = checkRoute(raw, crossing, 0, true, undefined, undefined, board)
  expect(run.impacts!.last).toBeDefined()
  expect(run.impacts!.aligned).toBeTrue()
  for (const stage of run.stages) expect(board.canScore(idOf(stage.command.c))).toBeTrue()
  expect(run.plan.flight.scored).toBeTrue()
  const scored = board.projected(run.plan)
  expect(scored.scores.size).toBe(1)
  expect(scored.scores.has(idOf(solo.plan.c))).toBeFalse()
})

test('a parked bumper across the second bay permits a checked route out of the cable lane', () => {
  // Reproduce the stalled pose directly so an earlier timing change
  // cannot remove the blocked second approach from this regression.
  const board = new Match([1414, 4607, 1414, 1414, 973, 4607, 973, 4607, 973])
  const own = { x: -0.7462, z: -1.8387, yaw: 0, vx: 0, vz: 0 }
  const p = plan({ ...first.c, ...nodeInfo(2) }, { ...own, mode: 'score' })
  const prior = p.sample(0)
  const measured = () => ({ ...p, total: 0, sample: () => prior })
  const stationary = { x: 1.119, z: -1.769, yaw: 0 }
  const peer = { ...stationary, vx: 0, vz: 0, omega: 0, index: 0, seen: 0, uncertainty: 0.01 }
  function search(parked: boolean) {
    const scoring = new Scoring(board, 1)
    for (let i = 0; i <= 30 && !scoring.chosen; i++) {
      const time = i / 10
      const tracks = [{ ...peer, seen: time, stationary: parked ? stationary : undefined }]
      scoring.observe(p, own, { time, tracks, predict: () => tracks }, false, measured)
      if (time < 1.25) expect(scoring.chosen).toBeUndefined()
    }
    return scoring.chosen
  }
  expect(search(false)).toBeUndefined()
  const next = search(true)!
  expect(board.canScore(idOf(next.c))).toBeTrue()
  expect(idOf(next.c)).not.toBe(2)
  expect(next.sample(0).q).toEqual(prior.q)
  expect(next.sample(0).held).toBeTrue()
  expect(next.flight.scored).toBeTrue()
  for (let i = 0; i / 180 < next.drop; i++) {
    const { q, yaw } = next.sample(i / 180)
    expect(clearance({ x: q[3], z: q[4], yaw }, peer)).toBeGreaterThan(0.04)
  }
})

test('a shove and a blocked second approach finish at the adjacent opening without backing out', () => {
  const board = new Match()
  const c = { ...defaults, seed: 37, toss: true }
  const field = new Traffic(true, zebraMatches[7], 870)
  field.now = 79.484
  const first = field.start(board.auto(c, startingBase(c))!, 0, board)
  let records!: Recording[]
  const { plan: p, stages, impacts } = checkRoute(
    first,
    field.world(),
    0,
    true,
    (r) => (records = r),
    undefined,
    board,
  )
  // In SF13 a hit on the second approach closes the carpet lane.
  // After a first target change, the shove forces a new passage
  // to that same bay. The new drive needs a clear exit from the deck
  // before a different high cone column becomes reachable at the grid.
  expect(stages.length).toBe(4)
  expect(impacts!.last!.time).toBeGreaterThan(stages[1].start)
  expect(impacts!.last!.time).toBeLessThan(stages[2].start)
  expect(idOf(stages[2].command.c)).toBe(idOf(stages[1].command.c))
  expect(stages[2].command.req.lanes?.Drive).toBe(4)
  expect(records[1].contact!.strikes!.some((h) => h.impulse > 25)).toBeTrue()
  // A HUD peak can hide a later, smaller strike. Check the physical
  // record on both legs after the passage change as well.
  for (const item of records.slice(2)) expect(item.contact!.strikes).toHaveLength(0)
  const last = stages.at(-1)!,
    prior = stages.at(-2)!
  const z = last.command.req.z!
  expect(last.start - prior.start).toBeGreaterThan(1.5)
  expect(last.command.c.row).toBe(0)
  expect(last.command.c.piece).toBe('cone')
  expect(board.canScore(idOf(last.command.c))).toBeTrue()
  expect(board.projected(p).points - board.points).toBe(5)
  expect(last.command.req.x!).toBeGreaterThan(0)
  expect(Math.abs(z - prior.command.dock[4])).toBeGreaterThan(STEP)
  expect(Math.abs(z - last.command.dock[4])).toBeLessThan(STEP)
  expect(p.sample(last.start).held).toBeTrue()
  for (let t = last.start; t < p.drop; t += 0.01)
    expect(p.sample(t).q[3]).toBeGreaterThan(0)
  expect(p.settled).toBeLessThan(17)
  expect(p.flight.scored).toBeTrue()
  expect(board.projected(p).scores.size).toBe(1)
  const replay = restoreRun(first, structuredClone(records))
  expect(replay.plan.sample(last.start).q).toEqual(p.sample(last.start).q)
  expect(replay.plan.settled).toBe(p.settled)
})

test('a manually selected node stays pinned while the blocker clears', () => {
  const fixed = parked(first)
  const blocked = checkRoute(first, fixed, 0, true, undefined, undefined, boardWith(1, 2))
  // Both drivers see the same blockage through Auto's first correction.
  const leaves = blocked.stages[1].start + 0.1
  const crossing: Forecast = (t) =>
    fixed(t).map((b) => ({
      ...b,
      z: b.z - 2 * clamp(t - leaves, 0, 0.8),
      vz: t > leaves && t < leaves + 0.8 ? -2 : 0,
    }))
  const pinned = checkRoute(first, crossing)
  const auto = checkRoute(first, crossing, 0, true, undefined, undefined, boardWith(1, 2))
  expect(pinned.stages).toHaveLength(1)
  expect(idOf(pinned.plan.c)).toBe(3)
  expect(auto.stages[1].start).toBe(blocked.stages[1].start)
  expect(idOf(auto.plan.c)).not.toBe(3)
  expect(pinned.plan.flight.scored).toBeTrue()
})

test('a second blockage at the grid makes one local correction without backing out', () => {
  const board = new Match()
  for (let id = 0; id < 27; id++) {
    if (![18, 20, 21, 22, 23].includes(id)) board.scores.set(id, { ...defaults, ...nodeInfo(id) })
  }
  const traffic = new Traffic(true, zebraMatches[5], 1678)
  // Advance the recording by three camera frames. Both columns
  // become unavailable on consecutive approaches at this throw cue.
  traffic.now = 407.70085142102465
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
    { ...base, mode: 'cycle', brake, signal: 1.0188194224856773 },
  )
  // Freeze the original release so we encounter both blocked columns.
  const first = traffic.start(raw)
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
