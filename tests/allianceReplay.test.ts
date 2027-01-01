import { afterEach, expect, test } from 'bun:test'
import { Alliance, type AllianceWorld } from '../src/2023/alliance'
import { Match, departure, endBase, idOf, launchTime, nodeInfo, redirect } from '../src/2023/match'
import { BUMPER, GRID, defaults, laneZ, plan, startingBase } from '../src/2023/motion'
import { Perception } from '../src/2023/perception'
import { onSlice, slice } from '../src/2023/physics'
import { checkRoute, restoreRun, type Recording } from '../src/2023/rejoin'
import { switchField } from '../src/2023/switching'
import { Traffic } from '../src/2023/traffic'
import { packContact, unpackContact } from '../src/2023/trafficWorker'
import { zebraMatches } from '../src/2023/zebra'
import { live, release } from './soloDrive'
import { sf8 } from './throwFixtures'

afterEach(release)
const sf12 = zebraMatches.find((m) => m.match.endsWith('sf12m1'))!

// Partner 973 has reached the grid after a measured shelf pickup. The
// delivery still needs a slow stop, which a collision can interrupt.
function approach(t: number) {
  const u = Math.max(0, Math.min(1, (t - 0.5) / 4))
  return [{ x: -12.45 + 13.51 * u, z: 3.3 * (1 - u), vx: 0, vz: 0, yaw: 0 }]
}
function incoming(until = 4.5) {
  const traffic = new Traffic(true, sf12, 2075, true)
  const board = new Match(traffic.agreement)
  const observer = new Alliance(traffic.roster!)
  for (let i = 0; i / 20 <= until; i++) observer.observe(i / 20, approach(i / 20))
  const initial = { camera: new Perception().memory(0), peers: [], allies: observer.memory(until) }
  const parked = () => [{ x: 1.06, z: 0, vx: 0, vz: 0, yaw: 0 }]
  const world: AllianceWorld = () => parked()
  world.alliance = { roster: traffic.roster!, agreement: traffic.agreement, board }
  return { traffic, board, initial, parked, world }
}

test('Live uses post-contact poses and never resurrects a pickup across an off/on switch', () => {
  for (const mode of ['clear', 'blocked', 'toggle']) {
    const { traffic, board, initial, parked } = incoming()
    const solo = new Traffic(true, sf12, 2075)
    const own = mode === 'blocked' ? { x: GRID - BUMPER, z: 0, yaw: 0 } : startingBase(defaults)
    const { eyes, hold } = live(own, parked, { initial })
    expect(eyes.alliesAt(0)![0].pickup?.source).toBe('shelf-left')
    hold([], 1, (t) => {
      const off = mode === 'toggle' && Math.round(t / slice) === 3
      eyes.observeTeammates(off ? solo : traffic, t, board)
      if (t < 0.49) expect(board.scores.size).toBe(0)
    })
    if (mode === 'blocked') expect(eyes.peers![0].x).toBeLessThan(parked()[0].x - 0.4)
    expect([...board.scores.keys()]).toEqual(mode === 'clear' ? [4] : [])
    expect(eyes.alliesAt(1)).toEqual(eyes.historyAt(1)!.allies!.robots)
  }
})

test('an unseen pickup cannot change steering and still scores during a failed 1414 attempt', () => {
  const { board, initial, world } = incoming()
  const raw = plan(
    { ...defaults, ...nodeInfo(8), seed: 1414, feedError: 0.32 },
    { mode: 'cycle', ...startingBase(defaults) },
  )
  const { plan: carrying } = checkRoute(raw, world, 0, true, undefined, initial, board)
  const { plan: empty } = checkRoute(
    raw,
    world,
    0,
    true,
    undefined,
    { ...initial, allies: undefined },
    board,
  )
  expect(carrying.missed).toBeTrue()
  expect(carrying.teammateScores).toHaveLength(1)
  expect(empty.teammateScores).toBeEmpty()
  const { time } = carrying.teammateScores![0]
  for (const t of [0, 0.2, time - 1e-6, time, carrying.total]) {
    expect(carrying.estimateAt!(t)!.tracks).toBeEmpty()
    // Same orders. One more piece on the field shifts the last digits of the solver.
    expect(carrying.robot(t).q.slice(0, 3)).toEqual(empty.robot(t).q.slice(0, 3))
    const other = empty.sample(t).q
    carrying.sample(t).q.forEach((v, i) => expect(v).toBeCloseTo(other[i], 2))
    expect(carrying.observedAt!(t).plan.c).toEqual(empty.observedAt!(t).plan.c)
  }
  expect(board.withTeammates(carrying, time - 1e-6).scores.size).toBe(0)
  expect(board.withTeammates(carrying, time).scores.size).toBe(1)
  expect(board.scores.size).toBe(0)
})

test('a Live pickup command has no scoring reservation until the driver chooses a legal node', () => {
  const { initial, world } = incoming()
  const c = { ...defaults, ...nodeInfo(4), piece: 'cube' as const, source: 'high' as const }
  const raw = plan(c, { mode: 'pickup', ...startingBase(c) })
  const { plan: pickup } = checkRoute(raw, world, 0, false, undefined, initial)
  expect(pickup.teammateScores!.map((s) => idOf(s.placement))).toEqual([4])
  expect(pickup.sample(pickup.total).held).toBeTrue()
  expect(pickup.settled).toBe(Infinity)
})

test('switching before and after a stop preserves the played prefix and defers the new assignment', () => {
  const { traffic, board, initial, parked, world } = incoming()
  const raw = plan({ ...defaults, ...nodeInfo(8) }, { mode: 'cycle', ...startingBase(defaults) })
  const run = checkRoute(raw, world, 0, false, undefined, initial)
  const p = run.plan
  const event = p.teammateScores![0]
  const cut = onSlice(event.time - 0.2)
  const same = switchField(p, cut, world, false, true, run.impacts)
  expect(same.plan.teammateScores).toHaveLength(1)
  expect(same.plan.teammateScores![0].placement).toEqual(event.placement)
  expect(same.plan.alliesAt!(cut)![0].pickup).toBeDefined()
  const off = switchField(p, cut, parked, false, true, run.impacts)
  expect(off.plan.teammateScores).toBeEmpty()
  expect(off.plan.alliesAt!(cut)).toBeUndefined()
  const restored = switchField(off.plan, cut + 0.05, world, false, true, off.impacts)
  expect(restored.plan.teammateScores).toBeEmpty()

  const other = new Traffic(true, sf12, 973, true)
  const changed: AllianceWorld = () => parked()
  changed.alliance = { roster: other.roster!, board, agreement: other.agreement }
  const nextBoard = new Match(other.agreement)
  expect(nextBoard.canScore(idOf(p.c))).toBeFalse()
  for (const t of [cut, event.time, onSlice(p.free + 0.01)]) {
    const { plan: q } = switchField(p, t, changed, false, false, run.impacts, undefined, board)
    expect(q.sample(t - 1e-6).q).toEqual(p.sample(t - 1e-6).q)
    expect(q.teammateScores).toEqual(t < event.time ? [] : [event])
    expect(q.agreement).toEqual(traffic.agreement)
    expect(q.alliesAt!(t)).toBeUndefined()
    expect(idOf(q.c)).toBe(idOf(p.c))
    const committed = board.projected(q, q.total)
    expect(committed.scores.has(idOf(q.c))).toBeTrue()
    committed.agreement = other.agreement
    expect(committed.canScore(idOf(q.c))).toBeFalse()
    expect(committed.canScore(idOf(committed.next(q.c)!))).toBeTrue()
  }
  const solo = checkRoute(raw, parked, 0, false)
  const enabled = switchField(
    solo.plan,
    cut,
    changed,
    false,
    true,
    solo.impacts,
    undefined,
    nextBoard,
  )
  expect(enabled.plan.agreement).toBeUndefined()
  expect(enabled.plan.teammateScores).toBeUndefined()
  expect(enabled.plan.alliesAt!(cut)).toBeUndefined()
  const empty = switchField(p, cut, () => [], false, false, run.impacts)
  const again = switchField(empty.plan, cut + 0.1, changed, false, false, empty.impacts)
  for (const t of [0, cut - 1e-6]) {
    expect(again.impacts!.sample(t)).toEqual(run.impacts!.sample(t))
    expect(again.impacts!.clock(t)).toBe(run.impacts!.clock(t))
    expect(again.impacts!.offsetAt(t)).toBe(run.impacts!.offsetAt(t))
  }
  expect(again.impacts!.sample(cut)!.peers).toBeEmpty()
  expect(again.impacts!.sample(cut + 0.1 + slice)!.peers).toHaveLength(1)
}, 15000)

function transfer(recording: Recording[]) {
  const packed = recording.map(({ contact, ...rest }) => ({
    ...rest,
    contact: contact && packContact(contact),
  }))
  const received = structuredClone(packed, {
    transfer: packed.flatMap(({ contact }) => (contact ? [contact.samples.buffer] : [])),
  })
  return received.map(({ contact, ...rest }) => ({
    ...rest,
    contact: contact && unpackContact(contact),
  }))
}

test('a reserved rebound adds link value only after it settles, across a handoff and switch', () => {
  const raw = plan(
    { ...defaults, ...nodeInfo(15) },
    { mode: 'score', x: GRID - BUMPER, z: laneZ(1, 0), yaw: 0 },
  )
  // The cone takes about 0.8 s to come to rest on the post. In the second
  // case team 973 is still a quarter second from stopping as it is let go.
  for (const dwell of [0.35, -0.25]) {
    // Team 973 can earn 5 at node 4 or 3 at node 13. The middle row
    // becomes worth 8 only once 1414's node 15 joins the seated node 14.
    const epoch = 4.5 + dwell - launchTime(raw)
    const { traffic, board, initial, world } = incoming(epoch)
    board.recordDelivery({ team: 973, source: 'shelf-left', x: -12.45, z: 3.3 }, laneZ(0, 2), 5)
    const before: AllianceWorld = (t) => approach(epoch + t)
    before.alliance = world.alliance
    const prev = checkRoute(raw, before, 0, false, undefined, initial).plan
    const h = launchTime(prev)
    const projected = board.projected(prev, h)
    // The robot goes by the usual flight, because nobody can know yet when
    // this piece will come to rest. The real one rocks on its post for a while.
    const { rebound, elapsed } = prev.historyAt!(h)!.allies!
    const remaining = rebound!.settles - elapsed
    expect(Math.abs(remaining - (prev.settled - h))).toBeLessThan(0.3)
    expect(prev.historyAt!(prev.free - 1e-6)!.allies!.rebound).toBeUndefined()
    expect(prev.historyAt!(prev.settled)!.allies!.rebound).toBeUndefined()
    const next = projected.auto(defaults, endBase(prev, h), departure(prev, h))!
    expect(idOf(next.c)).not.toBe(15)
    world.alliance!.board = projected
    const memory = prev.historyAt!(h)!
    let data!: Recording[]
    const run = checkRoute(next, world, 0, false, (r) => (data = transfer(r)), memory)
    const restored = restoreRun(next, data)
    const switched = switchField(restored.plan, 0.1, world, false, true, restored.impacts)
    const early = dwell === 0.35
    for (const { plan: p } of [run, restored, switched]) {
      expect(p.teammateScores).toHaveLength(1)
      const { time, placement } = p.teammateScores![0]
      expect(time < remaining).toBe(early)
      expect(idOf(placement)).toBe(early ? 4 : 13)
      expect(placement.teammate!.team).toBe(973)
      expect(p.historyAt!(remaining)!.allies!.rebound).toBeUndefined()
      expect(p.historyAt!(remaining - 1e-6)!.allies!.rebound?.node).toBe(15)
    }
    // From where its own wheels had taken it at the handoff, which may be on the deck.
    const [partner] = memory.peers
    const arriving = (t: number) => {
      const u = Math.max(0, 1 - Math.max(0, t) / 0.3)
      const [x, z] = [1.06 + (partner.x - 1.06) * u, partner.z * u]
      return [{ x, z, vx: 0, vz: 0, yaw: 0 }]
    }
    const { eyes, hold } = live(startingBase(defaults), arriving, { initial: memory })
    const liveBoard = projected.copy()
    hold([], 4, (t) => void eyes.observeTeammates(traffic, t, liveBoard))
    expect([...liveBoard.scores.keys()]).toEqual([14, 15, early ? 4 : 13])
    expect([...projected.scores.keys()]).toEqual([14, 15])
    expect([...board.scores.keys()]).toEqual([14])
  }
})

test('a parked robot can force a diversion only within the frozen agreement, even after transfer', () => {
  const traffic = new Traffic(true, sf12, 973, true)
  const board = new Match(traffic.agreement)
  const raw = plan(
    { ...defaults, ...nodeInfo(3), seed: 1414 },
    { mode: 'score', x: -6.1, z: laneZ(0, 0), yaw: 0 },
  )
  const first = traffic.start(raw, 0, board)
  const world: AllianceWorld = () => [{ x: first.dock[3], z: first.dock[4], yaw: 0, vx: 0, vz: 0 }]
  world.alliance = { roster: traffic.roster!, board, agreement: traffic.agreement }
  let data!: Recording[]
  const run = checkRoute(first, world, 0, true, (r) => (data = transfer(r)), undefined, board)
  const forbidden = { ...first.c, ...nodeInfo(0) }
  expect(board.canScore(0)).toBeFalse()
  expect(run.stages.length).toBeGreaterThan(1)
  expect(idOf(run.plan.c)).toBe(5)
  const restored = restoreRun(first, data)
  expect(restored.stages.map((s) => s.start)).toEqual(run.stages.map((s) => s.start))
  for (const { plan, stages } of [run, restored]) {
    for (const p of [plan, ...stages.flatMap((s) => [s.command, s.plan])]) {
      expect(p.agreement).toEqual(traffic.agreement)
      expect(Object.isFrozen(p.agreement)).toBeTrue()
      expect(Reflect.set(p.agreement!, 0, 1414)).toBeFalse()
      expect(board.canScore(idOf(p.c))).toBeTrue()
    }
    for (let t = 0; t < plan.total; t += 0.1) {
      const visible = plan.observedAt!(t).plan
      expect(board.canScore(idOf(visible.c))).toBeTrue()
      expect(visible.agreement).toEqual(traffic.agreement)
      expect(Object.isFrozen(visible.agreement)).toBeTrue()
      expect(redirect(plan, t, forbidden, 'score')).toBeNull()
    }
  }
  const wrong = plan(forbidden, raw.req)
  expect(() => checkRoute(wrong, world)).toThrow('column')
  expect(() => restoreRun(wrong, data)).toThrow('column')
  expect(board.canScore(idOf(traffic.start(wrong, 0, board).c))).toBeTrue()
  const altered = [...traffic.agreement!]
  altered[0] = 1414
  data.at(-1)!.contact!.agreement = altered
  expect(() => restoreRun(first, data)).toThrow('assignment')
}, 15000)

// A cube called from in front of a grid lane, thrown into this moment of SF8.
function pass({ seed, team, now, lane }: (typeof passes)[keyof typeof passes]) {
  const traffic = new Traffic(true, sf8, team, true)
  traffic.now = now
  traffic.startPrepared()
  const board = new Match(traffic.agreement)
  const c = { ...defaults, seed, toss: true }
  const from = { x: GRID - BUMPER, z: laneZ(...lane), yaw: 0 }
  const p = traffic.start(board.auto(c, from)!, 0, board)
  expect(p.c).toMatchObject({ piece: 'cube', toss: true })
  let data!: Recording[]
  const run = checkRoute(
    p,
    traffic.world(board),
    0,
    true,
    (r) => (data = transfer(r)),
    undefined,
    board,
  )
  return { traffic, board, data, run, restored: restoreRun(p, data) }
}
const passes = {
  // Another robot bats the cube away before 1414's camera has it.
  hidden: { seed: 1730, team: 870, now: 56.98, lane: [1, 2] },
  // The cube is hidden, seen again and chased, while both partners deliver.
  chased: { seed: 3, team: 870, now: 54.34, lane: [1, 2] },
  again: { seed: 7, team: 870, now: 59.1, lane: [1, 1] },
} satisfies Record<string, { seed: number; team: number; now: number; lane: [number, number] }>

test('a hidden throw ends before either later SF8 delivery can reach the board', () => {
  const { traffic, board, run, restored, data } = pass(passes.hidden)
  expect(data[0].missing).toBeTrue()
  expect(data[0].seen).toBeUndefined()
  // Both partners do deliver, after the attempt is over.
  const { total } = run.plan
  const later = new Alliance(traffic.roster!, run.plan.historyAt!(total)!.allies)
  const world = traffic.world(board)
  const watched = board.copy()
  for (let t = 0; t < 20; t += 0.05) later.observe(t, world(total + t), watched)
  expect(new Set([...watched.scores.values()].map((s) => s.teammate!.team)).size).toBe(2)
  for (const { plan, stages } of [run, restored]) {
    expect(plan.lostThrow).toBeTrue()
    expect(plan.teammateScores).toBeEmpty()
    expect(board.projected(plan).scores.size).toBe(0)
    for (const s of stages) {
      expect(s.command.agreement).toEqual(traffic.agreement)
      expect(Object.isFrozen(s.command.agreement)).toBeTrue()
      expect(s.plan.teammateScores).toBeEmpty()
    }
    for (const t of [plan.total, 0, stages[1].start, plan.total]) {
      expect(plan.alliesAt!(t)).toEqual(run.plan.alliesAt!(t))
      expect(board.withTeammates(plan, t).scores.size).toBe(0)
    }
  }
  expect(board.scores.size).toBe(0)
}, 20000)

test('throw interruptions keep only played partner deliveries, including when seeking backwards', () => {
  // Motors decide how each pass goes, so take the first that is still interrupted.
  let found = pass(passes.chased)
  const teams = ({ run }: typeof found) => run.plan.teammateScores!.length
  if (found.run.stages.length < 3 || teams(found) < 2) found = pass(passes.again)
  const { traffic, board, run, restored } = found
  expect(run.stages.length).toBeGreaterThan(2)
  expect(restored.plan.teammateScores).toEqual(run.plan.teammateScores)
  expect(board.scores.size).toBe(0)
  for (const { plan, stages } of [run, restored]) {
    for (const s of stages) {
      expect(s.command.agreement).toEqual(traffic.agreement)
      expect(Object.isFrozen(s.command.agreement)).toBeTrue()
      for (const event of s.plan.teammateScores ?? [])
        expect(event.time).toBeLessThanOrEqual(s.plan.total)
    }
    const events = plan.teammateScores!
    expect(new Set(events.map((e) => e.placement.teammate!.team)).size).toBe(2)
    for (const { time, placement } of events.toReversed()) {
      const team = placement.teammate!.team
      expect(board.canScore(idOf(placement), team)).toBeTrue()
      const holding = (t: number) => plan.alliesAt!(t)!.find((r) => r.team === team)!.pickup
      expect(holding(time)).toBeUndefined()
      expect(holding(time - 1e-6)).toMatchObject(placement.teammate!)
      expect(plan.alliesAt!(time)).toEqual(plan.historyAt!(time)!.allies!.robots)
      expect(board.withTeammates(plan, time - 1e-6).scores.has(idOf(placement))).toBeFalse()
      expect(board.withTeammates(plan, time).scores.has(idOf(placement))).toBeTrue()
    }
  }
  // Removing the lineup either side of the first stop must never
  // import the second delivery from the discarded recording.
  const [first] = restored.plan.teammateScores!
  for (const cut of [first.time - slice, first.time]) {
    const { plan: edited } = switchField(
      restored.plan,
      cut,
      () => [],
      false,
      false,
      restored.impacts,
    )
    expect(edited.teammateScores).toEqual(cut < first.time ? [] : [first])
    // The switch falls on a whole slice.
    const at = onSlice(cut)
    expect(edited.alliesAt!(at + 1e-6)).toBeUndefined()
    expect(edited.alliesAt!(at - 1e-6)).toEqual(run.plan.alliesAt!(at - 1e-6))
    expect(board.withTeammates(edited, edited.total).scores.size).toBe(cut < first.time ? 0 : 1)
  }
  board.recordTeammates(restored.plan, restored.plan.total)
  board.recordTeammates(run.plan, run.plan.total)
  expect(board.scores.size).toBe(2)
}, 45000)
