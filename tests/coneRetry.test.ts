import { expect, test } from 'bun:test'
import { clearance, otherHalf } from '../src/2023/avoidance'
import { coneFootprint } from '../src/2023/coneClearance'
import { FIELD_MAX_Z } from '../src/2023/fieldLayout'
import { Match, endBase, idOf } from '../src/2023/match'
import {
  BUMPER,
  CONE_HEIGHT,
  RAD,
  ROLLER_HALF_SPACING,
  ROLLER_HALF_WIDTH,
  ROLLER_RADIUS,
  WRIST_HALF_WIDTH,
  blocked,
  defaults,
  extent,
  floorClear,
  plan,
  startingBase,
  type Config,
  type Plan,
} from '../src/2023/motion'
import { fieldClear } from '../src/2023/navigation'
import { latency, Perception } from '../src/2023/perception'
import { recoverPiece, resumeSource, retryCone } from '../src/2023/recovery'
import { checkRoute, restoreRun } from '../src/2023/rejoin'
import { Traffic } from '../src/2023/traffic'
import { solve, unpackContact } from '../src/2023/trafficWorker'
import { nextDelivery } from '../src/2023/variation'
import { zebraMatches } from '../src/2023/zebra'

function miss(feedError: number, change: Partial<Config> = {}) {
  const c = { ...defaults, seed: 1414, feedError, ...change }
  const p = plan(c, { mode: 'cycle', ...startingBase(c) })
  expect(p.missed).toBeTrue()
  expect(p.capture!.caught).toBeFalse()
  expect(p.sample(p.total).held).toBeFalse()
  expect(p.drop).toBe(Infinity)
  expect(p.free).toBe(Infinity)
  expect(p.settled).toBe(Infinity)
  return p
}

test('a recovery cannot inspect a future landing or use another cone at the handoff', () => {
  const p = miss(0.32)
  const early = { ...p, total: p.capture!.impact }
  expect(() => retryCone(early)).toThrow('not settled')
  expect(() => retryCone(early, recoverPiece(p))).toThrow('not settled')
  const floor = miss(0.32, { source: 'floor' })
  expect(() => retryCone({ ...floor, total: floor.grab })).toThrow('withdrawal')
  expect(() => retryCone(p, recoverPiece(miss(-0.32)))).toThrow('settled cone')
  const saved = recoverPiece(p)
  const next = retryCone(p, { ...saved, row: 2, seed: 0, feedError: -0.32, passage: 'auto' })
  expect(next.c.loose).toBe(saved.loose)
  expect(next.c.passage).toBe('auto')
  expect(next.c.seed).toBe(p.c.seed)
  expect(next.c.feedError).toBe(0)
  expect(idOf(next.c)).toBe(idOf(p.c))
  expect(() => retryCone(next)).toThrow('No missed feed')
})

test('either edge of the chute allows a short, clear approach to the actual fallen tip', () => {
  for (const sign of [-1, 1]) {
    const p = miss(sign * 0.32)
    const fallen = recoverPiece(p)
    const { cargo, cargoYaw, roll, q, yaw } = p.sample(p.total)
    expect(roll).toBeGreaterThan(Math.PI / 2)
    const next = retryCone(p, fallen)
    expect(next.c.loose).toBe(fallen.loose)
    expect(next.c.seed).toBe(p.c.seed)
    expect(idOf(next.c)).toBe(idOf(p.c))
    expect(next.sample(0).q).toEqual(q)
    expect(next.sample(0).yaw).toBe(yaw)
    expect(next.grab).toBeLessThan(1.6)
    expect(next.sample(next.grab).held).toBeTrue()
    expect(next.sample(next.grab).yaw).toBeCloseTo(cargoYaw, 8)
    for (let t = 0; t < next.grab; t += 0.005) {
      const s = next.sample(t)
      expect(fieldClear(s.q[3], s.q[4], extent(s.yaw))).toBeTrue()
      expect(blocked(s.q, next.c, false)).toBe('')
      const tip = s.cargo[2] - CONE_HEIGHT * Math.sin(s.roll) - 0.019 * Math.abs(Math.cos(s.roll))
      expect(tip - s.q[4] - BUMPER).toBeGreaterThan(0)
      expect(s.cargo[2] + 0.1064 * Math.abs(Math.cos(s.roll))).toBeLessThan(FIELD_MAX_Z)
      if (t < next.intakeStart) {
        expect(s.cargo).toEqual(cargo)
        expect(s.roll).toBe(roll)
        expect(s.cargoYaw).toBe(cargoYaw)
      }
    }
    expect(nextDelivery(resumeSource(next.c))).toEqual(nextDelivery(p.c))
  }
})

// Opposite extremes of the lateral and angular feed draws. Both clear
// the roller ends and land with the square rim close to panel FE-00010.
test('seeded misses line up on the actual cone axis and lift clear of the side panel', () => {
  for (const seed of [3388595317, 1485675228]) {
    const c = { ...defaults, seed }
    const p = plan(c, { mode: 'cycle', ...startingBase(c) })
    expect(p.missed).toBeTrue()
    const landing = p.sample(p.total)
    expect(Math.abs(landing.cargoYaw - landing.yaw)).toBeGreaterThan(0.3)
    const next = retryCone(p)
    expect(next.c.loose).toBeDefined()
    expect(next.grab).toBeLessThan(2)
    expect(next.sample(next.grab).held).toBeTrue()
    expect(next.sample(next.grab).yaw).toBeCloseTo(landing.cargoYaw, 8)
    for (const t of [0, next.intakeStart]) {
      const s = next.sample(t)
      expect(s.cargo).toEqual(landing.cargo)
      expect(s.cargoYaw).toBe(landing.cargoYaw)
      expect(s.roll).toBe(landing.roll)
    }
    const { abs, sin, cos, min } = Math
    let gap = Infinity,
      bumper = Infinity
    for (let t = 0; t < next.phases.find((ph) => ph.name === 'Tuck')!.end; t += 0.002) {
      const { cargo, roll, cargoYaw, q, f, yaw } = next.sample(t)
      const rim = cargo[2] + 0.1064 * (abs(cos(cargoYaw)) + abs(sin(cargoYaw) * cos(roll)))
      const wrist = q[4] + (f.wx - q[3]) * sin(yaw) + WRIST_HALF_WIDTH * abs(cos(yaw)) + 0.081
      const roller =
        q[4] +
        (f.mx - q[3] + ROLLER_HALF_SPACING * abs(sin(RAD * f.pitch))) * sin(yaw) +
        ROLLER_HALF_WIDTH * abs(cos(yaw)) +
        ROLLER_RADIUS
      gap = min(gap, FIELD_MAX_Z - Math.max(rim, wrist, roller))
      if (t >= next.grab) continue
      const dx = cargo[0] - q[3] - CONE_HEIGHT * sin(roll) * cos(cargoYaw)
      const dz = cargo[2] - q[4] - CONE_HEIGHT * sin(roll) * sin(cargoYaw)
      bumper = min(bumper, dx * cos(yaw) + dz * sin(yaw) - BUMPER - 0.019)
    }
    expect(gap).toBeGreaterThan(0)
    expect(bumper).toBeGreaterThan(0)
  }
})

test('a parked robot closes both pickup stops, leaving the missed cone for a later driver', () => {
  const p = miss(0.32, { preferredPickup: { source: 'floor', toss: true }, toss: true })
  const board = new Match()
  const b = { x: p.sample(p.total).cargo[0], z: 3.35, yaw: 0, vx: 0, vz: 0 }
  const first = checkRoute(p, () => [b], 0, true, undefined, undefined, board)
  expect(first.impacts!.aligned).toBeTrue()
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
  expect(next.sample(0).q).toEqual(measured.sample(measured.total).q)
  expect(next.sample(0).held).toBeFalse()
  expect(nextDelivery(next.c).source).toBe('floor')
  expect(board.projected(measured).points).toBe(0)
  const initial = measured.historyAt!(measured.total)
  const after = checkRoute(next, () => [b], 0, true, undefined, initial, board)
  expect(after.impacts!.aligned).toBeTrue()
  expect(after.impacts!.first).toBeUndefined()
  expect(after.plan.sample(after.plan.grab).held).toBeTrue()
  board.record(after.plan)
  board.record(after.plan)
  expect(board.points).toBe(5)
})

test('a close stationary bumper permits a separating exit along the rail', () => {
  const p = miss(0.32)
  const base = startingBase(p.c)
  const distance = BUMPER + otherHalf + 0.012
  for (const [dx, dz] of [
    [0, -distance],
    [distance, 0],
  ]) {
    const b = { x: base.x + dx, z: base.z + dz, yaw: 0, vx: 0, vz: 0 }
    // Run without steering corrections to check the planned geometry.
    const first = checkRoute(p, () => [b], 0, false).plan
    const parked = first.estimateAt!(first.total)!.tracks[0].stationary!
    expect(clearance(base, parked)).toBeLessThan(0.02)
    const fallen = recoverPiece(first)
    const body = coneFootprint(fallen.loose!)
    const next = retryCone(first, fallen)
    const after = checkRoute(next, () => [b], 0, false, undefined, first.historyAt!(first.total))
    expect(after.impacts!.first).toBeUndefined()
    expect(after.impacts!.aligned).toBeTrue()
    expect(next.c.loose).toBeUndefined()
    expect(after.plan.sample(after.plan.grab).held).toBeTrue()
    let gap = Infinity,
      tip = Infinity
    for (let t = 0; t < after.plan.total; t += 0.002) {
      const { q, yaw } = after.plan.sample(t)
      gap = Math.min(gap, clearance({ x: q[3], z: q[4], yaw }, b))
      tip = Math.min(tip, body.gap(q[3], q[4], yaw))
    }
    expect(gap).toBeGreaterThan(0.0119)
    expect(tip).toBeGreaterThan(0)
  }
})

// The next deliveries from these jobs are the two skewed drops above.
// At the SF6 opening a crossing closes only the near-side floor approach.
for (const [side, seed, source] of [
  ['far', 1605354145, 'floor'],
  ['near', 1596878777, 'low'],
] as const)
  test(`the worker restores the ${side}-side empty chute attempt and its Zebra camera history`, () => {
    const tape = zebraMatches.find((m) => m.match === '2023cmptx_sf6m1')!
    const field = new Traffic(true, tape)
    const board = new Match()
    const config = { ...defaults, seed }
    const base = startingBase(config)
    const job = {
      id: 1,
      config,
      base,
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
    for (const t of [
      restored.total,
      restored.capture!.settled,
      restored.capture!.impact,
      restored.grab,
      0,
    ]) {
      const s = restored.sample(t)
      expect(s.held).toBeFalse()
      expect(s.cargo).toEqual(direct.sample(t).cargo)
      expect(s.q).toEqual(direct.sample(t).q)
    }
    const fallen = recoverPiece(restored)
    const next = retryCone(restored, fallen)
    expect(next.c.source).toBe(source)
    expect(next.c.seed).toBe(restored.c.seed)
    expect(idOf(next.c)).toBe(idOf(restored.c))
    expect(next.prepared.key).toBe(retryCone(direct).prepared.key)
    if (source === 'floor') {
      expect(next.c.loose).toBe(fallen.loose)
      expect(next.sample(0).cargo).toEqual(restored.sample(restored.total).cargo)
    } else {
      expect(next.c.loose).toBeUndefined()
      expect(next.c.feedError).toBe(0)
    }
    field.sample(restored.total)
    const memory = restored.historyAt!(restored.total)!
    const retry = field.start(next, 0, next.c.loose ? undefined : board, true, memory.camera)
    const after = checkRoute(retry, field.world(), 0, true, undefined, memory, board)
    expect(after.impacts!.first?.time ?? Infinity).toBeGreaterThan(after.plan.grab)
    expect(after.plan.grab).toBeLessThan(source === 'floor' ? 2 : 1)
    expect(after.impacts!.aligned).toBeTrue()
    expect(after.plan.sample(after.plan.grab).held).toBeTrue()
    expect(after.plan.historyAt!(0)!.camera.elapsed).toBeCloseTo(memory.camera.elapsed, 8)
    expect(board.projected(after.plan).points).toBe(5)
  }, 15000)

test('a second failed floor grip clears the fallen cone before turning for a player feed', () => {
  const p = miss(0.32, { source: 'floor' })
  const goal = recoverPiece(p)
  const second = plan({ ...goal, feedError: 0.32 }, { mode: 'cycle', ...endBase(p) })
  expect(second.missed).toBeTrue()
  const fallen = recoverPiece(second)
  const next = retryCone(second, fallen)
  expect(next.c.source).not.toBe('floor')
  expect(next.c.loose).toBeUndefined()
  expect(nextDelivery(next.c).source).toBe('floor')
  expect(next.sample(0).q).toEqual(second.sample(second.total).q)
  expect(next.sample(0).yaw).toBe(second.sample(second.total).yaw)
  for (let t = 0; t < next.grab; t += 0.01) {
    const { q, yaw } = next.sample(t)
    expect(fieldClear(q[3], q[4], extent(yaw))).toBeTrue()
    expect(floorClear(fallen, q[3], q[4], yaw)).toBeTrue()
    expect(next.forces(t).usage).toBeLessThanOrEqual(1)
  }
  expect(next.sample(next.grab).held).toBeTrue()
  const board = new Match()
  board.record(p)
  board.record(second)
  expect(board.points).toBe(0)
  board.record(next)
  expect(board.points).toBe(5)
})

test('an SF5 side strike leaves room to clear the taper and ask for a fresh cone', () => {
  const field = new Traffic(
    true,
    zebraMatches.find((m) => m.match === '2023cmptx_sf5m1')!,
    59,
  )
  field.now = 41.09656706433878
  const board = new Match()
  const c = { ...defaults, seed: 612, toss: true }
  const raw = field.start(board.auto(c, startingBase(c))!, 0, board)
  const { plan: p, impacts } = checkRoute(raw, field.world(), 0, true, undefined, undefined, board)
  expect(raw.missed).toBeFalse()
  expect(p.missed).toBeTrue()
  expect(impacts!.first!.time).toBeGreaterThan(p.feedStart)
  expect(board.projected(p).points).toBe(0)
  const fallen = recoverPiece(p)
  const body = coneFootprint(fallen.loose!)
  const next = retryCone(p, fallen)
  expect(next.c.loose).toBeUndefined()
  expect(next.c.seed).toBe(c.seed)
  expect(idOf(next.c)).toBe(idOf(p.c))
  expect(next.sample(0).q).toEqual(p.sample(p.total).q)
  const history = p.historyAt!(p.total)!
  field.sample(p.total)
  const retry = field.start(next, 0, board, true, history.camera)
  const after = checkRoute(retry, field.world(), 0, true, undefined, history, board).plan
  for (const route of [next, after]) {
    expect(route.grab).toBeLessThan(3)
    let clear = false
    for (let t = 0; t < route.grab; t += 0.002) {
      const { q, yaw } = route.sample(t)
      const gap = body.gap(q[3], q[4], yaw)
      if (!t) expect(gap).toBeLessThan(0)
      if (clear || t > 0.4) expect(gap).toBeGreaterThan(0)
      clear ||= gap > 0
    }
  }
  expect(after.sample(after.grab).held).toBeTrue()
  expect(board.projected(after).points).toBe(5)
}, 15000)

function lateCrossing(p: Plan, vx: number, vz: number) {
  const start = startingBase(p.c)
  return (t: number) => {
    const dt = t - p.total + 0.04 - (BUMPER + otherHalf) / 3
    return [{ x: start.x + vx * dt, z: start.z + vz * dt, vx, vz, yaw: 0 }]
  }
}

test('the loading divider stops a rear crossing without displacing the missed cone', () => {
  const p = miss(0.32, { seed: 0 })
  const start = startingBase(p.c)
  const world = lateCrossing(p, 0, 3)
  const { plan: stopped, impacts } = checkRoute(p, world, 0, false)
  // The tape would cross the divider and drive into 1414. The physical
  // peer must instead stop with its front face against the near edge.
  expect(clearance(start, world(p.total)[0])).toBeLessThan(0)
  expect(impacts!.first).toBeUndefined()
  const end = stopped.sample(stopped.total)
  const peer = impacts!.sample(stopped.total)!.peers[0]
  const stop = 2.739 - otherHalf
  for (let i = 0; i / 180 < stopped.total; i++) {
    const t = i / 180
    expect(impacts!.sample(t)!.peers[0].z).toBeCloseTo(Math.min(stop, world(t)[0].z), 9)
  }
  expect(peer.z).toBeCloseTo(stop, 9)
  expect(peer.vz).toBe(0)
  expect(end.q).toEqual(p.sample(p.total).q)
  expect(end.speed).toBe(0)
  const fallen = recoverPiece(stopped)
  const next = retryCone(stopped, fallen)
  expect(next.c.loose).toBe(fallen.loose)
  expect(next.req.brake).toBeUndefined()
  expect(next.sample(0).q).toEqual(end.q)
  expect(next.sample(0).cargo).toEqual(end.cargo)
  const board = new Match()
  const retry = checkRoute(
    next,
    () => [peer],
    0,
    true,
    undefined,
    stopped.historyAt!(stopped.total),
    board,
  )
  expect(retry.impacts!.first).toBeUndefined()
  expect(retry.plan.sample(retry.plan.grab).held).toBeTrue()
  expect(board.projected(stopped).points).toBe(0)
  expect(board.projected(retry.plan).points).toBe(5)
})

test('a late bumper strike preserves the measured brake and invalidates a displaced tip', () => {
  const p = miss(0.32, { seed: 0 })
  const start = startingBase(p.c)
  for (const [vx, vz] of [
    [-3, 0],
    [0, 3],
  ]) {
    // The rear robot starts on the chute side of the divider. Start its
    // camera at the same tick, without extrapolating through the wall.
    const from = vz ? Math.ceil((p.capture!.settled - latency) * 180) / 180 : 0
    const memory = vz ? { camera: new Perception(p.c.seed).memory(0), peers: [] } : undefined
    const crossing = lateCrossing(p, vx, vz)
    const world = (t: number) => {
      const peers = crossing(t)
      expect(fieldClear(peers[0].x, peers[0].z, otherHalf)).toBeTrue()
      return peers
    }
    const { plan: hit, impacts } = checkRoute(p, world, from, false, undefined, memory)
    // Contact after settlement, on the first physics tick in the final 40 ms of Tuck.
    const impact = impacts!.first!
    expect(impact).toBeDefined()
    expect(impact.time).toBeGreaterThan(hit.capture!.settled)
    expect(impact.time).toBeCloseTo(Math.ceil((p.total - 0.04) * 180) / 180, 9)
    expect(impact.closing).toBeCloseTo(3, 9)
    const end = hit.sample(hit.total)
    const fallen = recoverPiece(hit)
    const body = coneFootprint(fallen.loose!)
    const next = retryCone(hit)
    const initial = next.sample(0)
    expect(initial.q).toEqual(end.q)
    expect(initial.yaw).toBe(end.yaw)
    expect(initial.speed).toBeGreaterThan(1)
    expect(Math.abs(initial.speed - end.speed)).toBeLessThan(0.03)
    expect(initial.held).toBeFalse()
    expect(next.sample(next.grab).held).toBeTrue()
    expect(next.c.seed).toBe(p.c.seed)
    expect(idOf(next.c)).toBe(idOf(p.c))
    const brake = next.req.brake!
    const gap = body.gap(brake.final[3], brake.final[4], brake.phase.yaw(brake.phase.end))
    if (vx) {
      expect(gap).toBeGreaterThan(0)
      expect(next.c.loose).toEqual(fallen.loose)
      expect(initial.cargo).toEqual(end.cargo)
    } else {
      expect(gap).toBeLessThan(0)
      expect(next.c.loose).toBeUndefined()
      expect(next.c.source).toBe('low')
      // After runout, every step backs out of the overlap.
      let z = brake.final[4]
      for (let t = brake.phase.end; t < next.grab; t += 0.005) {
        const current = next.sample(t).q[4]
        expect(current).toBeLessThanOrEqual(z + 1e-7)
        z = current
      }
      expect(z).toBeCloseTo(start.z, 5)
    }
    const board = new Match()
    board.record(hit)
    expect(board.points).toBe(0)
    board.record(next)
    expect(board.points).toBe(5)
  }
})
