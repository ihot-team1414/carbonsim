import { expect, test } from 'bun:test'
import { clearance, otherHalf } from '../src/2023/avoidance'
import { coneFootprint } from '../src/2023/coneClearance'
import { Match, endBase, idOf } from '../src/2023/match'
import {
  BUMPER,
  bodyOf,
  defaults,
  extent,
  floorClear,
  plan,
  startingBase,
  type Config,
  type Plan,
} from '../src/2023/motion'
import { fieldClear } from '../src/2023/navigation'
import { lying, recoverPiece, resumeSource, retryCone } from '../src/2023/recovery'
import { checkRoute, restoreRun } from '../src/2023/rejoin'
import { Traffic } from '../src/2023/traffic'
import { solve, unpackContact } from '../src/2023/trafficWorker'
import { nextDelivery } from '../src/2023/variation'
import { zebraMatches } from '../src/2023/zebra'

type World = Parameters<typeof checkRoute>[1]
const alone: World = () => []
/** Drive a pickup that stops to one side of the cone, until that is over. */
function miss(feedError: number, change: Partial<Config> = {}, world = alone, assist = true) {
  const c = { ...defaults, seed: 1414, feedError, ...change }
  const run = checkRoute(plan(c, { mode: 'cycle', ...startingBase(c) }), world, 0, assist)
  const p = run.plan
  expect(p.missed).toBeTrue()
  expect(p.sample(p.total).held).toBeFalse()
  expect(p.grab).toBe(Infinity)
  expect(p.drop).toBe(Infinity)
  expect(p.free).toBe(Infinity)
  expect(p.settled).toBe(Infinity)
  return run
}
/** Drive the retry from where the miss ended, with the same pieces about. */
function follow(p: Plan, next: Plan, world = alone, assist = true, board?: Match) {
  const memory = p.historyAt!(p.total)
  return checkRoute(next, world, 0, assist, undefined, memory, board)
}

test('a recovery cannot inspect a future landing or use another cone at the handoff', () => {
  const p = miss(0.32).plan
  const { tape, piece } = p.pieces!
  // First the player lets go of it, then the chute.
  const gone = tape.events.filter((e) => e.type === 'released').at(-1)!.time - piece.origin
  // Cut off while the cone still slides, it knows where the cone is, no more.
  const early = { ...p, total: gone + 0.3 }
  const seen = recoverPiece(early).loose!
  const { cargo } = p.sample(early.total)
  expect([seen.x, seen.z]).toEqual([cargo[0], cargo[2]])
  const saved = recoverPiece(p)
  expect(Math.hypot(seen.x - saved.loose!.x, seen.z - saved.loose!.z)).toBeGreaterThan(0.05)
  expect(() => retryCone(early, saved)).toThrow('settled cone')
  expect(() => retryCone(p, recoverPiece(miss(-0.32).plan))).toThrow('settled cone')
  const floor = miss(0.32, { source: 'floor' }).plan
  const lying = recoverPiece(floor)
  const next = retryCone(floor, { ...lying, row: 2, seed: 0, feedError: -0.32, passage: 'auto' })
  expect(next.c.loose).toBe(lying.loose)
  expect(next.c.passage).toBe('auto')
  expect(next.c.seed).toBe(floor.c.seed)
  expect(next.c.feedError).toBe(0)
  expect(idOf(next.c)).toBe(idOf(floor.c))
  expect(() => retryCone(next)).toThrow('No missed feed')
  const caught = follow(floor, next).plan
  expect(() => retryCone(caught)).toThrow('No missed feed')
  expect(() => retryCone({ ...caught, missed: true, total: caught.driveStart })).toThrow('held')
})

test('a cone that falls beside either edge of the chute is picked up, left there or nudged aside', () => {
  for (const sign of [-1, 1]) {
    const p = miss(sign * 0.32).plan
    const fallen = recoverPiece(p)
    // It tipped off the end of the slide, and lies on the carpet or leans on our bumper.
    const { cargo } = p.sample(p.total)
    expect(cargo[1]).toBeLessThan(0.2)
    const { q, yaw } = p.robot(p.total)
    const next = retryCone(p, fallen)
    expect(next.c.seed).toBe(p.c.seed)
    expect(idOf(next.c)).toBe(idOf(p.c))
    expect(next.robot(0).q).toEqual(q)
    expect(next.robot(0).yaw).toBe(yaw)
    expect(next.grab).toBeLessThan(4)
    for (let t = 0; t < next.grab; t += 0.005) {
      const s = next.robot(t)
      expect(fieldClear(s.q[3], s.q[4], extent(s.yaw))).toBeTrue()
    }
    const after = follow(p, next).plan
    expect(after.sample(after.driveStart).held).toBeTrue()
    expect(after.landed).toBe(idOf(p.c))
    const { tape, piece } = after.pieces!
    if (next.c.loose) expect(piece.id).toBe(fallen.loose!.id)
    else {
      // The player's next cone is another one, and this one is still about.
      expect(piece.id).not.toBe(fallen.loose!.id)
      const { position } = tape.track.piece(fallen.loose!.id!, piece.origin + after.total)!
      expect(Math.hypot(position[0] - cargo[0], position[2] - cargo[2])).toBeLessThan(1)
      expect(position[1]).toBeLessThan(0.2)
    }
    expect(nextDelivery(resumeSource(next.c))).toEqual(nextDelivery(p.c))
  }
})

test('a cone on its side is taken along its own axis, tip first', () => {
  for (const [x, z, heading, from] of [
    [-6.01, 1.87, 2.31, -2],
    [-6.13, 2.01, 0.75, 2],
    [-6.0, 2.13, -0.8, -2],
    [-5.86, 1.99, -2.33, 2],
  ]) {
    // A cone that has fallen over: base first, tip towards the robot to come.
    const tilt = Math.PI / 2 + 0.268
    const [c, s] = [Math.cos(heading / 2), Math.sin(heading / 2)]
    const [d, e] = [Math.cos(tilt / 2), Math.sin(tilt / 2)]
    const rotation = [-s * e, -s * d, c * e, c * d] as [number, number, number, number]
    const cargo = [x, 0.106, z]
    const body = { ...bodyOf('cone', { position: [x, 0.106, z], rotation }), cargo }
    expect(body.roll).toBeCloseTo(tilt, 6)
    expect(Math.cos(body.cargoYaw - heading)).toBeCloseTo(1, 6)
    const goal = lying({ ...defaults, seed: 3 }, body, 0)
    goal.loose!.id = undefined as never
    const next = plan(goal, { mode: 'cycle', x: x + from, z: 1, yaw: heading })
    const grip = next.robot(next.grab)
    expect(Math.cos(grip.yaw - heading)).toBeCloseTo(1, 6)
    // Straight behind the tip, with the bumper clear of it all the way.
    const u = Math.cos(grip.yaw),
      v = Math.sin(grip.yaw)
    expect(Math.abs((z - grip.q[4]) * u - (x - grip.q[3]) * v)).toBeLessThan(0.02)
    const print = coneFootprint(goal.loose!)
    for (let t = 0; t < next.grab; t += 0.005) {
      const { q, yaw } = next.robot(t)
      expect(print.gap(q[3], q[4], yaw)).toBeGreaterThan(0)
    }
    const { plan: taken, stages } = checkRoute(next, alone, 0, true)
    expect(stages).toHaveLength(1)
    expect(taken.sample(taken.driveStart).held).toBeTrue()
    expect(taken.landed).toBe(idOf(next.c))
  }
})

test('a parked robot closes both pickup stops, leaving the missed cone for a later driver', () => {
  const change = { preferredPickup: { source: 'floor', toss: true } as const, toss: true }
  const p = miss(0.28, change).plan
  const board = new Match()
  const b = { x: p.sample(p.total).cargo[0], z: 3.35, yaw: 0, vx: 0, vz: 0 }
  const first = miss(0.28, change, () => [b])
  expect(first.impacts.aligned).toBeTrue()
  const measured = first.plan
  const fallen = recoverPiece(measured)
  const saved = structuredClone(fallen)
  const next = retryCone(measured, fallen)
  expect(fallen).toEqual(saved)
  expect(next.c.loose).toBeUndefined()
  expect(next.c.source).toBe('low')
  expect(next.c.seed).toBe(p.c.seed)
  expect(next.c.feedError).toBe(0)
  expect(idOf(next.c)).toBe(idOf(p.c))
  expect(next.robot(0).q).toEqual(measured.robot(measured.total).q)
  expect(next.sample(0).held).toBeFalse()
  expect(nextDelivery(next.c).source).toBe('floor')
  expect(board.projected(measured).points).toBe(0)
  const after = follow(measured, next, () => [b], true, board)
  expect(after.impacts.aligned).toBeTrue()
  expect(after.impacts.first).toBeUndefined()
  expect(after.plan.sample(after.plan.driveStart).held).toBeTrue()
  board.record(after.plan)
  board.record(after.plan)
  expect([...board.scores.keys()]).toEqual([idOf(p.c)])
})

test('a close stationary bumper permits a separating exit along the rail', () => {
  const p = miss(0.32).plan
  const { q, yaw } = p.sample(p.total)
  const base = { x: q[3], z: q[4], yaw }
  // Room for the hand to push us back off the edge of the chute, once more.
  const distance = BUMPER + otherHalf + 0.13
  for (const [dx, dz] of [
    [0, -distance],
    [distance, 0],
  ]) {
    const b = { x: base.x + dx, z: base.z + dz, yaw: 0, vx: 0, vz: 0 }
    // Run without steering corrections to check the planned geometry.
    const first = miss(0.32, {}, () => [b], false).plan
    const parked = first.estimateAt!(first.total)!.tracks[0].stationary!
    expect(clearance(base, parked)).toBeLessThan(0.15)
    const next = retryCone(first, recoverPiece(first))
    const after = follow(first, next, () => [b], false)
    expect(after.impacts!.first).toBeUndefined()
    expect(after.impacts!.aligned).toBeTrue()
    expect(next.c.loose).toBeUndefined()
    expect(after.plan.sample(after.plan.driveStart).held).toBeTrue()
    let gap = Infinity
    for (let t = 0; t < after.plan.total; t += 0.002) {
      const { q, yaw } = after.plan.sample(t)
      gap = Math.min(gap, clearance({ x: q[3], z: q[4], yaw }, b))
    }
    expect(gap).toBeGreaterThan(0.0119)
  }
})

test('a second failed floor grip clears the fallen cone before turning for a player feed', () => {
  const p = miss(0.32, { source: 'floor' }).plan
  const again = plan({ ...recoverPiece(p), feedError: 0.32 }, { mode: 'cycle', ...endBase(p) })
  const second = follow(p, again).plan
  expect(second.missed).toBeTrue()
  const fallen = recoverPiece(second)
  const next = retryCone(second, fallen)
  expect(next.c.source).not.toBe('floor')
  expect(next.c.loose).toBeUndefined()
  expect(nextDelivery(next.c).source).toBe('floor')
  expect(next.robot(0).q).toEqual(second.robot(second.total).q)
  expect(next.robot(0).yaw).toBe(second.robot(second.total).yaw)
  for (let t = 0; t < next.grab; t += 0.01) {
    const { q, yaw } = next.robot(t)
    expect(fieldClear(q[3], q[4], extent(yaw))).toBeTrue()
    expect(floorClear(fallen, q[3], q[4], yaw)).toBeTrue()
    if (t > 0.015) expect(next.forces(t).usage).toBeLessThanOrEqual(1.001)
  }
  const board = new Match()
  board.record(p)
  board.record(second)
  expect(board.points).toBe(0)
  const after = follow(second, next).plan
  expect(after.sample(after.driveStart).held).toBeTrue()
  board.record(after)
  expect([...board.scores.keys()]).toEqual([idOf(p.c)])
})

/** A robot that comes past at 3 m/s and gets to where ours stands just before
 *  the run ends. Its motors need a moment to get it there. */
function lateCrossing(p: Plan, vx: number, vz: number) {
  const { q } = p.sample(p.total)
  return (t: number) => {
    // It waits its turn inside the field.
    const due = Math.min(0.2, t - p.total + 0.3 - (BUMPER + otherHalf) / 3)
    const dt = Math.max(vx ? -0.5 : -1.2, due)
    const moving = dt === due ? 1 : 0
    const at = { x: q[3] + vx * dt, z: q[4] + vz * dt, yaw: 0 }
    return [{ ...at, vx: moving * vx, vz: moving * vz }]
  }
}

test('the loading divider stops a rear crossing without displacing the missed cone', () => {
  const p = miss(0.32, { seed: 0 }, alone, false).plan
  const { q, yaw } = p.sample(p.total)
  const world = lateCrossing(p, 0, 3)
  const { plan: stopped, impacts } = miss(0.32, { seed: 0 }, world, false)
  // The tape would cross the divider and drive into 1414. The physical
  // peer must instead stop with its front face against the near edge.
  expect(clearance({ x: q[3], z: q[4], yaw }, world(p.total)[0])).toBeLessThan(0)
  expect(impacts.first).toBeUndefined()
  const end = stopped.sample(stopped.total)
  const peer = impacts.sample(stopped.total)!.peers[0]
  const stop = 2.739 - otherHalf
  for (let i = 0; i / 180 < stopped.total; i++) {
    const t = i / 180
    expect(impacts.sample(t)!.peers[0].z).toBeLessThan(stop + 0.03)
  }
  // It leans on the divider with the foam of its bumper.
  expect(peer.z).toBeGreaterThan(stop - 0.1)
  const undisturbed = p.sample(p.total)
  end.q.forEach((v, i) => expect(v).toBeCloseTo(undisturbed.q[i], i < 3 ? 0 : 2))
  end.cargo.forEach((v, i) => expect(v).toBeCloseTo(undisturbed.cargo[i], 1))
  expect(end.speed).toBeLessThan(0.05)
  const next = retryCone(stopped)
  expect(next.req.brake).toBeUndefined()
  expect(next.robot(0).q).toEqual(stopped.robot(stopped.total).q)
  const board = new Match()
  const retry = follow(stopped, next, () => [peer], true, board)
  expect(retry.impacts.first).toBeUndefined()
  expect(retry.plan.sample(retry.plan.driveStart).held).toBeTrue()
  expect(board.projected(stopped).points).toBe(0)
  expect(board.projected(retry.plan).points).toBe(5)
})

test('a late bumper strike keeps the measured brake and looks at where the cone lies then', () => {
  const calm = miss(0.32, { seed: 0 }, alone, false).plan
  // From the other side it would run into the cone first.
  for (const vx of [-3, -2.5]) {
    const crossing = lateCrossing(calm, vx, 0)
    const world = (t: number) => {
      const peers = crossing(t)
      expect(fieldClear(peers[0].x, peers[0].z, otherHalf)).toBeTrue()
      return peers
    }
    const { plan: hit, impacts } = miss(0.32, { seed: 0 }, world, false)
    // Contact once the cone is on the carpet, about as the run ends.
    const impact = impacts.first!
    expect(impact).toBeDefined()
    expect(impact.time).toBeWithin(calm.total - 0.2, hit.total)
    expect(impact.closing).toBeGreaterThan(1)
    const end = hit.sample(hit.total)
    const fallen = recoverPiece(hit)
    expect([fallen.loose!.x, fallen.loose!.z]).toEqual([end.cargo[0], end.cargo[2]])
    const next = retryCone(hit)
    const initial = next.robot(0)
    const last = hit.robot(hit.total)
    expect(initial.q).toEqual(last.q)
    expect(initial.yaw).toBe(last.yaw)
    expect(end.speed).toBeGreaterThan(1)
    expect(Math.abs(initial.speed - last.speed)).toBeLessThan(0.03)
    expect(next.req.brake).toBeDefined()
    expect(next.c.seed).toBe(calm.c.seed)
    expect(idOf(next.c)).toBe(idOf(calm.c))
    const after = follow(hit, next, alone).plan
    expect(after.sample(0).held).toBeFalse()
    expect(after.sample(after.driveStart).held).toBeTrue()
    const board = new Match()
    board.record(hit)
    expect(board.points).toBe(0)
    board.record(after)
    expect([...board.scores.keys()]).toEqual([idOf(calm.c)])
  }
})

// A robot shakes the cone out of the hand, or shoves ours away from the chute. The next
// delivery of each of these jobs is the one that loses it.
for (const { match, team, now, seed, source } of [
  { match: '2023cmptx_sf8m1', team: 818, now: 76.66, seed: 424693442, source: 'low' },
  { match: '2023cmptx_sf5m1', team: 972, now: 104.69, seed: 243803138, source: 'high' },
] as const)
  test(`the worker restores a cone lost to team ${team}'s opponents and its Zebra camera history`, () => {
    const tape = zebraMatches.find((m) => m.match === match)!
    const field = new Traffic(true, tape, team)
    field.now = now
    const board = new Match()
    const config = { ...defaults, seed, toss: true }
    const base = startingBase(config)
    const job = {
      id: 1,
      config,
      base,
      traffic: true,
      recording: tape.match,
      replace: field.replay.replace,
      epoch: field.now,
      scores: board.scores,
    }
    const result = structuredClone(solve(job)!)
    const raw = field.start(board.auto(nextDelivery(config), base)!, 0, board)
    const direct = checkRoute(raw, field.world(), 0, true, undefined, undefined, board).plan
    const prepared = plan(
      result.config,
      {
        mode: 'cycle',
        ...base,
        lanes: result.lanes,
        parked: result.parked,
        signal: result.signal,
      },
      result.prepared,
    )
    const restored = restoreRun(
      prepared,
      result.recording.map(({ contact, ...rest }) => ({
        ...rest,
        contact: contact && unpackContact(contact),
      })),
    ).plan
    expect(restored.missed).toBeTrue()
    expect(restored.total).toBe(direct.total)
    expect(restored.settled).toBe(Infinity)
    expect(board.projected(restored).points).toBe(0)
    for (const t of [restored.total, restored.total - 0.5, restored.feedStart, 0]) {
      const s = restored.sample(t)
      expect(s.held).toBe(direct.sample(t).held)
      expect(s.cargo).toEqual(direct.sample(t).cargo)
      expect(s.q).toEqual(direct.sample(t).q)
    }
    const fallen = recoverPiece(restored)
    const next = retryCone(restored, fallen)
    expect(next.c.source).toBe(source)
    expect(next.c.seed).toBe(restored.c.seed)
    expect(idOf(next.c)).toBe(idOf(restored.c))
    expect(next.prepared.key).toBe(retryCone(direct).prepared.key)
    expect(next.c.loose).toBeUndefined()
    expect(next.c.feedError).toBe(0)
    field.sample(restored.total)
    const memory = restored.historyAt!(restored.total)!
    const retry = field.start(next, 0, board, true, memory.camera)
    const after = checkRoute(retry, field.world(), 0, true, undefined, memory, board)
    expect(after.impacts!.aligned).toBeTrue()
    expect(after.plan.grab).toBeLessThan(8)
    expect(after.plan.sample(after.plan.driveStart).held).toBeTrue()
    expect(after.plan.historyAt!(0)!.camera.elapsed).toBeCloseTo(memory.camera.elapsed, 8)
    expect(board.projected(after.plan).points).toBeGreaterThanOrEqual(5)
  }, 120_000)

test('an SF4 strike leaves room to clear the fallen cone and ask for a fresh one', () => {
  const tape = zebraMatches.find((m) => m.match === '2023cmptx_sf4m1')!
  const field = new Traffic(true, tape, 973)
  field.now = 65.8
  const board = new Match()
  const previous = { ...defaults, seed: 354640876, toss: true }
  const raw = field.start(board.auto(nextDelivery(previous), startingBase(previous))!, 0, board)
  const { plan: p, impacts } = checkRoute(raw, field.world(), 0, true, undefined, undefined, board)
  expect(p.missed).toBeTrue()
  expect(impacts.first!.time).toBeLessThan(p.total)
  expect(board.projected(p).points).toBe(0)
  const fallen = recoverPiece(p)
  const body = coneFootprint(fallen.loose!)
  const next = retryCone(p, fallen)
  expect(next.c.loose).toBeUndefined()
  expect(next.c.seed).toBe(raw.c.seed)
  expect(idOf(next.c)).toBe(idOf(p.c))
  expect(next.robot(0).q).toEqual(p.robot(p.total).q)
  const history = p.historyAt!(p.total)!
  field.sample(p.total)
  const retry = field.start(next, 0, board, true, history.camera)
  const after = checkRoute(retry, field.world(), 0, true, undefined, history, board).plan
  for (const route of [next, after]) {
    expect(route.grab).toBeLessThan(6)
    let clear = false
    for (let t = 0; t < route.grab; t += 0.002) {
      const { q, yaw } = route.robot(t)
      const gap = body.gap(q[3], q[4], yaw)
      // It may lean on our bumper to begin with.
      if (clear || t > 0.6) expect(gap).toBeGreaterThan(0)
      clear ||= gap > 0
    }
  }
  expect(after.sample(after.driveStart).held).toBeTrue()
  expect(board.projected(after).points).toBeGreaterThanOrEqual(5)
}, 120_000)
