import { expect, test } from 'bun:test'
import { Euler, Quaternion } from 'three'
import type { Forecast } from '../src/2023/avoidance'
import { brakeFrom } from '../src/2023/braking'
import { observedDrive, type Continuation } from '../src/2023/contacts'
import { FloorCubes } from '../src/2023/cubeFloor'
import { deflectedThrow, freeThrowClear, restoreDeflection, throwFor } from '../src/2023/cubeThrow'
import { folded, inside, jointTime } from '../src/2023/kinematics'
import { Lookahead } from '../src/2023/lookahead'
import { Match, departure, endBase, idOf, launchTime, nodeInfo, redirect } from '../src/2023/match'
import { BUMPER, GRID, LOW_X, defaults, extent, laneZ, minReach, plan, type Plan, type Pose } from '../src/2023/motion'
import { fieldClear } from '../src/2023/navigation'
import { checkRoute, restoreRun, retryThrow, type Recording, type Run } from '../src/2023/rejoin'
import { switchField } from '../src/2023/switching'
import { cameraRange, framePeriod, latency, visible } from '../src/2023/perception'
import { pendingThrow, reactToThrow, releasedCube } from '../src/2023/throwTraffic'
import { Traffic } from '../src/2023/traffic'
import { packContact, unpackContact, type Reply } from '../src/2023/trafficWorker'
import { draw, nextDelivery } from '../src/2023/variation'
import { zebraMatches } from '../src/2023/zebra'

// Freeze the prior grid, delivery and clock so an unrelated route change
// earlier in the match cannot silently turn a strike into an empty-field test.
function priorDock(
  recording: string,
  seed: number,
  nodes: number[],
  epoch: number,
  piece: 'cone' | 'cube' = 'cone',
) {
  const traffic = new Traffic(
    true,
    zebraMatches.find((m) => m.match === recording)!,
  )
  const board = new Match()
  for (const id of nodes.slice(0, -1)) board.scores.set(id, { ...defaults, ...nodeInfo(id) })
  const node = nodeInfo(nodes.at(-1)!)
  const gap = 0.064 * draw(seed, 4) ** 2
  const prev = plan(
    { ...defaults, ...node, piece, distance: minReach(piece), seed, gap, toss: true },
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
  function run(pinned = false) {
    traffic.now = epoch
    const raw = next.auto(nextDelivery(prev.c), endBase(prev, handoff), departure(prev, handoff))!
    const nominal = traffic.start(raw, 0, next)
    return { nominal, ...checkRoute(nominal, traffic.world(), 0, true, undefined, undefined, pinned ? 'pickup' : next) }
  }
  return { prev, board, handoff, next, traffic, run }
}

function print(p: Plan, t: number) {
  const s = p.sample(t)
  return new Quaternion()
    .setFromEuler(new Euler(0, s.face - s.cargoYaw, 0))
    .multiply(new Quaternion().setFromEuler(new Euler(s.bank, -s.face, s.roll, 'ZXY')))
    .multiply(new Quaternion(...(p.observedAt?.(t).printed ?? p.printFrame!)))
}

// On the real third attempt the first contact continues pushing after
// the first image. The second image changes the landing, not the hit count.
function checkPressure(source: Run, raw: Plan, records: Recording[], field: Forecast) {
  const [first, second] = records.map(r => r.reaction!)
  const before = restoreDeflection(first.observed), after = restoreDeflection(second.observed)
  const at = first.time + second.seen, due = first.time + second.time, cut = 1.29
  expect(at).toBeCloseTo(1.285555556, 8)
  expect(due - at).toBeCloseTo(latency, 12)
  expect(before.hits).toHaveLength(1)
  expect(after.hits).toEqual(before.hits)
  expect(after.landing).not.toEqual(before.landing)
  const packed = structuredClone(records.map(({ contact, ...rest }) =>
    ({ ...rest, contact: contact && packContact(contact) })))
  const restored = restoreRun(raw, packed.map(({ contact, ...rest }) =>
    ({ ...rest, contact: contact && unpackContact(contact) })))
  const empty = () => []
  const away = (t: number) => {
    const u = Math.max(0, Math.min(1, (t - cut) / 0.5))
    const s = u * u * (3 - 2 * u), v = 12 * u * (1 - u)
    const [b] = field(t)
    return [{ ...b, x: b.x - 0.63 * s, z: b.z + 0.1 * s, vx: -0.63 * v, vz: 0.1 * v }]
  }
  const body = (p: Plan, t: number) => releasedCube(p, t, new Quaternion(...p.observedAt!(t).printed!))
  const image = (p: Plan, t: number) => p.observedAt!(t).plan.req.deflection!.data
  function edit(r: Run, t: number, world: Forecast, same: boolean, tape = true) {
    const p = r.plan
    const next = switchField(p, t, world, false, same, tape ? r.impacts : undefined)
    const q = next.plan, a = body(p, t), b = body(q, t)
    expect(a.p.distanceTo(b.p)).toBeLessThan(1e-9)
    expect(a.q.angleTo(b.q)).toBeLessThan(1e-6)
    expect(a.v.distanceTo(b.v)).toBeLessThan(1e-5)
    expect(a.spin.distanceTo(b.spin)).toBeLessThan(1e-5)
    expect(q.sample(t).q).toEqual(p.sample(t).q)
    expect(q.sample(t).held).toBeFalse()
    expect(q.feedStart).toBe(p.feedStart)
    expect(q.historyAt!(t)!.camera.elapsed).toBeCloseTo(p.historyAt!(t)!.camera.elapsed, 12)
    if (t >= at) {
      expect(image(q, due - 1e-7)).toEqual(first.observed)
      expect(image(q, due)).toEqual(second.observed)
    }
    return next
  }
  for (const r of [source, restored]) {
    const p = r.plan, view = r.impacts!.sample(at)!
    const stamp = p.historyAt!(cut)!.camera.frames.find(([tick]) => tick === 94)![1].find(Boolean)!
    expect(cut + stamp.time).toBeCloseTo(at, 12)
    for (const [x, , z] of [p.sample(at).cargo, before.at(at - p.feedStart).cargo])
      expect(visible(view, { x, z }, Math.hypot(x - view.own.x, z - view.own.z))).toBeTrue()
    expect(pendingThrow(p, at - 1e-7)!.exposure).toBeUndefined()
    expect(pendingThrow(p, at)!.exposure!.observed).toEqual(second.observed)

    // While two images are in flight, change to SF5 on a turning drive.
    // A 1 ms secant would change the measured yaw rate at this cut.
    const stage = r.stages[3], notice = records[3].reaction!
    const turn = stage.start + notice.following!.time - latency + 0.005
    const { vx, vz, omega } = r.impacts!.sample(turn)!.own
    const secant = (p.sample(turn).yaw - p.sample(turn - 0.001).yaw) * 1000
    expect(Math.abs(omega)).toBeGreaterThan(0.4)
    expect(Math.abs(omega - secant)).toBeGreaterThan(0.008)
    const sf5 = new Traffic(true, zebraMatches.find(m => m.match.endsWith('sf5m1'))!).world()
    for (const tape of [r.impacts, undefined]) {
      const next = switchField(p, turn, sf5, false, false, tape)
      const own = next.impacts!.sample(turn)!.own
      const read = next.plan.observedAt!(turn, true).twist!
      expect([own.vx, own.vz, own.omega]).toEqual([vx, vz, omega])
      expect([read.vx, read.vz, read.omega]).toEqual([vx, vz, omega])
      for (const packet of [notice, notice.following!]) {
        const time = stage.start + packet.time
        expect(image(next.plan, time - 1e-7)).toEqual(image(p, time - 1e-7))
        expect(image(next.plan, time)).toEqual(packet.observed)
      }
    }

    // Before the frame a lineup change keeps the pose and the earliest
    // eligible camera tick. After it, even a rewind preserves the packet.
    const early = edit(r, first.time + 2 / 180, empty, false, false)
    expect(early.stages[2].start).toBeCloseTo(due, 12)
    let removed = edit(r, at, empty, false)
    for (const t of [cut, 1.32, due - 1e-7, cut]) removed = edit(removed, t, empty, true)
    expect(removed.plan.req.deflection!.hits).toEqual(before.hits)
    const parked = edit(r, cut, field, true, r === source)
    const retreat = edit(r, cut, away, true, r !== source)
    expect(parked.plan.req.deflection!.hits).toEqual(p.req.deflection!.hits)
    expect(parked.plan.req.deflection!.hits).toHaveLength(6)
    expect(retreat.plan.req.deflection!.hits).toEqual(before.hits)
    const drive = (p: Plan, t: number) => {
      const s = p.sample(t), o = p.observedAt!(t)
      return [s.q, s.yaw, s.speed, s.held, o.arm, o.drive, o.intent, image(p, t)]
    }
    for (let i = 0; cut + i / 180 < due; i++) {
      const t = cut + i / 180
      expect(drive(parked.plan, t)).toEqual(drive(retreat.plan, t))
    }
    expect(drive(parked.plan, due - 1e-7)).toEqual(drive(retreat.plan, due - 1e-7))
  }
}

// The elevator moves a few cm between passes and pulls clear for
// the sixth. Every cube leaves the mouth before it is struck.
function blocker(i: number) {
  const stops = [
    [0.5, 4.78], [0.54, 4.7], [0.54, 4.7], [0.54, 4.78], [0.54, 4.78], [0.54, 4.48],
  ]
  const [x, z] = stops[Math.max(i - 1, 0)]
  const dx = stops[i][0] - x, dz = stops[i][1] - z
  return (t: number) => {
    const u = Math.max(0, Math.min(1, t / 0.61))
    const s = u * u * (3 - 2 * u), v = 6 * u * (1 - u) / 0.61
    return [{ x: LOW_X + x + s * dx, z: z + s * dz, vx: v * dx, vz: v * dz, yaw: 0 }]
  }
}

function checkSight({ plan: p, impacts }: Run, at: number, cut: number, tick: number,
  prior: NonNullable<Plan['incoming']>, observed: Float64Array) {
  const view = impacts!.sample(at)!
  const camera = p.historyAt!(cut)!.camera
  const stamp = camera.frames.find(([n]) => n === tick)![1].find(Boolean)!.time
  expect(stamp + cut).toBeCloseTo(at, 12)
  for (const flight of [prior, restoreDeflection(observed)]) {
    const [x, , z] = flight.at(at - p.feedStart).cargo
    expect(visible(view, { x, z }, Math.hypot(x - view.own.x, z - view.own.z))).toBeTrue()
  }
}

// Another strike occurs between two shutters, both before the first delivery.
function checkTransit(run: Run, records: Recording[], start: number, i: 2 | 5) {
  const { plan: p, impacts, stages } = run
  const j = i === 2 ? 3 : 0
  const seen = records[j].reaction!, captured = seen.following!
  expect(captured).toBeDefined()
  const before = restoreDeflection(seen.observed)
  const after = restoreDeflection(captured.observed)
  const strike = p.feedStart + after.hits.at(-1)!.time
  const frame = stages[j].start + seen.seen + framePeriod
  const due = frame + latency
  expect(after.hits).toHaveLength(i === 2 ? 4 : 2)
  expect(after.hits.slice(0, -1)).toEqual(before.hits)
  expect(strike).toBeCloseTo(i === 2 ? 1.642338233 : 0.968757898, 7)
  expect(strike).toBeGreaterThan(frame - framePeriod)
  expect(strike + 0.02).toBeLessThan(frame)
  expect(frame).toBeLessThan(stages[j + 1].start)
  const tick = Math.floor((start + frame) / framePeriod + 1e-9)
  expect(tick).toBe(i === 2 ? 102 : 278)
  const cut = stages[j + 1].start - 1e-6
  const prior = p.observedAt!(cut).plan
  expect(prior.req.deflection?.data).toEqual(records[j - 1]?.reaction?.observed)
  checkSight(run, frame - framePeriod, cut, tick - 1, prior.incoming!, seen.observed)
  checkSight(run, frame, cut, tick, before, captured.observed)
  expect(stages[j + 1].start).toBeCloseTo(frame - framePeriod + latency, 12)
  expect(stages[j].start + captured.time).toBeCloseTo(due, 12)
  expect(pendingThrow(p, frame - 1e-7)!.exposure!.following).toBeUndefined()
  expect(pendingThrow(p, frame)!.exposure!.following!.observed).toEqual(captured.observed)
  const current = stages[j + 1]
  const ref = observedDrive(
    current.command, (t) => blocker(i)(current.start + t), 0, true, undefined,
    records[j + 1].contact!.initial, framePeriod + 1 / 180,
  )!
  for (const t of [0, 1 / 180, framePeriod / 2, framePeriod - 1e-6]) {
    const s = current.start + t
    expect(p.observedAt!(s).plan.req.deflection!.data).toEqual(seen.observed)
    expect(p.sample(s).q).toEqual(ref.plan.sample(s - current.start).q)
    expect(impacts!.sample(s)!.own).toEqual(ref.sample(s - current.start)!.own)
  }
  expect(stages[j + 2].start).toBeCloseTo(due, 12)
  expect(p.observedAt!(stages[j + 2].start).plan.req.deflection!.data).toEqual(captured.observed)
  expect(p.observedAt!(due + 1e-6).plan.req.deflection!.data).toEqual(captured.observed)
}

for (const mode of ['pickup', 'cycle'] as const) {
  test(`${mode} keeps the second own-bumper image in transit until delivery`, () => {
    // Encoder reading at the fifth public grid miss, before the raised approach.
    // Replay the moving start with an empty camera. Both images must be earned.
    const c = { ...defaults, seed: 1414, piece: 'cube' as const, col: 1, toss: false }
    const start = 12.884406027506802, yaw = 1.8070171886515587
    const q: Pose = [105.99989870077684, -156.9999778066725, 142.49986811434957, -9.362582911117984, 3.4722138906344986]
    const vx = -0.6834083933959789, vz = -0.04242353002004151
    const brake = brakeFrom(c, {
      q, yaw, rate: [0, 0, 0, vx, vz], measured: false, vx, vz, omega: 0.15612251394792054,
      speed: Math.hypot(vx, vz), drive: 0.11908241343315218, phaseTime: 0.6234552525809314, folding: undefined,
    }, false)
    const raw = plan(c, { mode, x: q[3], z: q[4], yaw, brake, signal: 0.45, throwSeed: 1611034101 })
    expect(inside(q, c.piece, false)).toBeTrue()
    expect(jointTime(q, folded())).toBeGreaterThan(0)
    expect(jointTime(q, folded())).toBeLessThan(1e-5)
    expect(raw.sample(0).q).toEqual(q)
    const records: Recording[] = []
    const run = checkRoute(raw, blocker(5), 0, true, items => records.push(...items),
      { camera: { seed: c.seed, elapsed: start, frames: [] }, peers: [] }, mode === 'cycle' ? new Match() : undefined)
    const { plan: p } = run, first = records[0].reaction!
    expect(first.seen).toBeCloseTo(174 / 180, 12)
    expect(first.time - first.seen).toBeCloseTo(latency, 12)
    expect(p.observedAt!(first.time - 1e-7).plan.req.deflection).toBeUndefined()
    expect(restoreDeflection(first.observed).hits[0].time).toBeCloseTo(0.452757898, 7)
    checkTransit(run, records, start, 5)
    expect(p.req.deflection!.hits.map(h => h.index)).toEqual([1, 1, 1])
    expect(p.req.deflection!.hits[2].time).toBeCloseTo(0.668757898, 7)
    expect(p.sample(p.grab - 1e-6).held).toBeFalse()
    expect(p.sample(p.grab).held).toBeTrue()
  }, 30000)
}

for (const mode of ['pickup', 'cycle'] as const) for (const near of [true, false]) {
  const origin = near ? 'with the chute in sight' : 'starting at the grid'
  test(`${mode} gives the player time to reload through five real blocks ${origin}`, () => {
    const c = { ...defaults, seed: 1414, piece: 'cube' as const, col: 1, toss: false }
    // Same releases and contacts at the chute. The far robot sees the
    // first miss later and takes a different path to the next five offers.
    let next = plan(c, { mode, x: near ? -6 : GRID - BUMPER, z: 2.1, yaw: 0 })
    const intervals = [2.832287324, 1.511624862, 4.641604953, 2.046666667, 2.302222222]
    const hitAges = [0.018398926, 0.033095681, 0.168618028, 0.057154413, 0.014293253, 0.495236897]
    let minimum = 0
    const board = new Match()
    const floor = new FloorCubes()
    const aims = new Set<number>()
    let start = 0, previous = 0
    let history: Continuation | undefined
    for (let i = 0; i <= 5; i++) {
      const records: Recording[] = []
      const original = checkRoute(
        next, blocker(i), 0, true,
        (items) => records.push(...items), history, mode === 'cycle' ? board : undefined,
      )
      const { plan: p, impacts, stages } = original
      if (!near && i === 2) checkPressure(original, next, records, blocker(i))
      expect(p.req.mode).toBe(mode)
      expect(p.c.source).toBe('low')
      expect(idOf(p.c)).toBe(idOf(c))
      expect(p.c.seed).toBe(c.seed)
      expect(p.feedStart).toBe(next.req.signal ?? 0)
      const release = start + p.feedStart
      if (i) {
        expect(release - previous).toBeGreaterThanOrEqual(1.35)
        expect(release - previous + 1e-9).toBeGreaterThanOrEqual(minimum)
        if (near) expect(release - previous).toBeLessThan(1.7)
        else expect(release - previous).toBeCloseTo(intervals[i - 1], 7)
      }
      previous = release
      const aim = next.req.throwSeed ?? c.seed
      minimum = 1.35 + 0.3 * draw(aim, 89)
      expect(aims.has(aim)).toBeFalse()
      aims.add(aim)
      expect(next.incoming).toBe(throwFor(aim, next.c.pickupVariant === 'railPass'))
      floor.start(p, impacts)
      floor.seek(p.total)
      if (!near) {
        const image = records[0].reaction!
        const body = restoreDeflection(image.physical ?? image.observed)
        const first = body.hits[0]
        expect(first.time).toBeCloseTo(hitAges[i], 7)
        expect(first.time).toBeGreaterThan(0)
        expect(image.time - image.seen).toBeCloseTo(latency, 12)
        expect(!!image.missing).toBe(i === 0)
        expect(p.observedAt!(image.time - 1e-6).plan.req.deflection).toBeUndefined()
        if (i === 0) {
          expect(image.seen).toBeCloseTo(1.6, 10)
          expect(p.observedAt!(image.time).plan.req.deflection).toBeUndefined()
        } else {
          const tick = Math.ceil((start + p.feedStart + first.time + 0.02) / framePeriod - 1e-9)
          const seen = Math.ceil((tick * framePeriod - start) * 180 - 1e-9) / 180
          expect(image.seen).toBeCloseTo(seen, 10)
          expect(p.observedAt!(image.time).plan.req.deflection!.hits[0]).toEqual(first)
        }
        if (i === 2) checkTransit(original, records, start, 2)
        if (i === 5) {
          // With the raised approach our bumper strikes again after the first
          // delivery. Continued pressure at tick 283 is not a third strike.
          expect(image.following).toBeUndefined()
          const hits = p.req.deflection!.hits
          expect(hits.map(h => h.index)).toEqual([1, 1])
          expect(hits[1].time).toBeCloseTo(0.636236897, 7)
          expect(p.feedStart + hits[1].time).toBeGreaterThan(image.time)
          for (const [j, tick] of [277, 280, 283].entries()) {
            const { seen, time, observed } = records[j].reaction!
            const at = stages[j].start + seen, due = stages[j].start + time
            const prior = p.observedAt!(due - 1e-7).plan
            checkSight(original, at, due - 1e-7, tick, prior.incoming!, observed)
            expect(due - at).toBeCloseTo(latency, 12)
            if (j) expect(prior.req.deflection!.data).toEqual(records[j - 1].reaction!.observed)
            expect(stages[j + 1].start).toBe(due)
            expect(p.observedAt!(due).plan.req.deflection!.data).toEqual(observed)
            expect(restoreDeflection(observed).hits).toEqual(j ? hits : [first])
          }
        }
      }
      if (i === 5) {
        expect(p.sample(p.grab - 1e-6).held).toBeFalse()
        expect(p.sample(p.grab).held).toBeTrue()
        expect(board.projected(p).points).toBe(mode === 'cycle' ? 5 : 0)
        expect(floor.dropped.size).toBe(near ? 0 : 3)
        expect([...floor.dropped.keys()]).not.toContain(p.c.loose)
        expect(board.projected(p).scores.size).toBe(mode === 'cycle' ? 1 : 0)
        break
      }
      expect(p.lostThrow).toBeTrue()
      const terminal = near || i < 2
      if (terminal) expect(p.req.deflection?.lost).toBeTrue()
      else expect(p.req.deflection?.lost).not.toBeTrue()
      expect(p.withheld).toBeUndefined()
      const hit = p.req.deflection!.hits[0]
      expect(hit.index).toBe(0)
      expect(hit.time).toBeGreaterThan(0.01)
      if (near) expect(hit.time).toBeLessThan(0.1)
      expect(p.sample(p.total).held).toBeFalse()
      expect(p.grab).toBe(Infinity)
      expect(p.flight.scored).toBeFalse()
      board.record(p)
      expect(board.points).toBe(0)
      const loose = floor.leaveThrow(p)
      if (terminal) {
        expect(loose).toBeUndefined()
        expect(floor.dropped.size).toBe(0)
      } else {
        expect(floor.dropped.size).toBe(i - 1)
        expect(floor.dropped.get(loose!)?.loose).toBe(loose)
        expect(floor.lost(loose)).toBeFalse()
        expect(floor.moving(loose)).toBeFalse()
        expect([loose!.x, loose!.y, loose!.z]).toEqual(p.sample(p.total).cargo)
      }
      const restored = restoreRun(next, structuredClone(records)).plan
      expect(restored.feedStart).toBe(p.feedStart)
      expect(restored.total).toBe(p.total)
      expect(restored.sample(p.total).cargo).toEqual(p.sample(p.total).cargo)
      history = p.historyAt?.(p.total)
      next = retryThrow(p)
      expect(next.sample(0).q).toEqual(p.sample(p.total).q)
      start += p.total
    }
  }, 30000)
}

test('the camera and the collision solver follow the requested rail pass through a strike', () => {
  const seed = 4
  const flight = throwFor(seed, true)
  const peers = () => [{ ...flight.landing, yaw: 0, vx: 0, vz: 0 }]
  expect(freeThrowClear(seed, peers, flight.duration)).toBeTrue()
  expect(freeThrowClear(seed, peers, flight.duration, true)).toBeFalse()
  const physical = deflectedThrow(seed, peers, flight.duration, true, true)!
  expect(physical.landing.x).toBeLessThan(flight.landing.x - 0.5)
  const raw = plan(
    { ...defaults, seed, piece: 'cube', col: 1, toss: true, pickupVariant: 'railPass' },
    { mode: 'cycle', x: -7.5, z: 2.1, yaw: 0 },
  )
  // A half-metre shift along the same approach puts the real rebound
  // behind the parked bumper. The nominal spot is still in view.
  const screened = plan(raw.c, { ...raw.req, x: -7 })
  const hidden = reactToThrow(screened, peers)!
  expect(hidden.record.missing).toBeTrue()
  expect(hidden.record.observed).toHaveLength(0)
  expect(hidden.request.deflection).toBeUndefined()
  expect(restoreDeflection(hidden.record.physical!).hits).toEqual(physical.hits)
  const reaction = reactToThrow(raw, peers)!
  expect(reaction.record.time).toBe(hidden.record.time)
  const saved = restoreDeflection(structuredClone(reaction.record.observed))
  const hit = physical.hits[0].time
  expect(saved.hits).toEqual(physical.hits)
  expect(reaction.record.time - raw.feedStart).toBeGreaterThan(hit)
  for (const t of [0, hit - 0.01, hit, hit + 0.01]) {
    expect(saved.at(t)).toEqual(reaction.request.deflection!.at(t))
    for (const axis of [0, 1, 2])
      expect(saved.at(t).cargo[axis]).toBeCloseTo(physical.at(t).cargo[axis], 7)
  }
})

test('SF8 wakes a resting cube, the worker transfers the rebound and a new goal keeps the same cube', async () => {
  const { prev, board, handoff, next, traffic, run } = priorDock(
    '2023cmptx_sf8m1',
    378650576,
    [8, 6],
    49.103350159768674,
  )
  const worker = new Worker(new URL('../src/2023/trafficWorker.ts', import.meta.url))
  try {
    const ahead = new Lookahead(() => worker)
    const reply = new Promise<Reply>((resolve, reject) => {
      worker.addEventListener('message', (e) => resolve(e.data), { once: true })
      worker.addEventListener('error', reject, { once: true })
    })
    ahead.prefetch(prev, traffic, board, handoff)
    const result = (await reply).result!
    expect(result.recording[0].reaction?.observed).toBeInstanceOf(Float64Array)
    traffic.sample(handoff)
    const raw = ahead.take(prev, traffic, next)!
    const p = ahead.checked(raw, traffic)!.plan
    const { nominal, plan: reference, stages } = run()
    expect(p.c).toEqual(reference.c)
    expect(p.free).toBe(reference.free)
    const flight = p.req.deflection!
    expect(p.c.seed).toBe(203310021)
    expect(flight.data).toEqual(reference.req.deflection!.data)
    expect(flight.hits.length).toBeGreaterThan(0)
    const hit = flight.hits[0]
    expect(traffic.replay.teams[hit.index].team).toBe(6329)
    expect(hit.time).toBeGreaterThan(throwFor(p.c.seed).duration)
    // Steering can delay the cue. Compare the same age of the free
    // flight and require the worker to match the executed release.
    expect(p.feedStart).toBe(stages[0].plan.feedStart)
    expect(p.feedStart).toBe(reference.feedStart)
    expect(p.feedStart).toBeGreaterThanOrEqual(nominal.feedStart)
    const at = p.feedStart + hit.time
    for (const t of [p.feedStart + 0.05, at - 0.01, at + 0.16, p.grab, p.free, at - 0.01]) {
      expect(p.sample(t).cargo).toEqual(reference.sample(t).cargo)
      expect(p.sample(t).q).toEqual(reference.sample(t).q)
      expect(print(p, t)).toEqual(print(reference, t))
      if (t < at) {
        const sameAge = nominal.feedStart + (t - p.feedStart)
        expect(Math.abs(print(p, t).dot(print(nominal, sameAge)))).toBeCloseTo(1, 7)
        p.sample(t).cargo.forEach((v, i) =>
          expect(v).toBeCloseTo(nominal.sample(sameAge).cargo[i], 7),
        )
      }
    }
    const a = nominal.incoming!.landing,
      b = flight.landing
    expect(Math.hypot(a.x - b.x, a.z - b.z)).toBeGreaterThan(0.45)
    // The physical cube is already moving while the driver's old aim
    // remains unchanged. Only the delayed image can prompt a new aim.
    const response = stages[1].start
    expect(response - at).toBeGreaterThan(0.1)
    expect(response - at).toBeLessThan(0.151)
    expect(p.observedAt!(at + 0.075).plan.req.deflection).toBeUndefined()
    expect(p.observedAt!(response - 0.001).plan.req.deflection).toBeUndefined()
    expect(p.sample(at + 0.075).cargo).not.toEqual(nominal.sample(at + 0.075).cargo)
    const t = response + 0.01
    const changed = redirect(p, t, { ...p.c, row: 2 }, 'cycle')!
    expect(changed.incoming).toBe(p.observedAt!(t).plan.req.deflection)
    expect(changed.sample(0).cargo).toEqual(p.sample(t).cargo)
    expect(Math.abs(print(changed, 0).dot(print(p, t)))).toBeCloseTo(1, 8)
    expect(changed.feedStart).toBeCloseTo(p.feedStart - t, 10)
    const completed = p
    expect(completed.grab).toBeLessThan(completed.total)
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
    expect(p.observedAt!(at - 0.03).plan.req.deflection).toBeUndefined()
  } finally {
    worker.terminate()
  }
}, 15000)

test('a crowded SF8 pickup leaves a pinned assignment and next seed intact', () => {
  const { run } = priorDock(
    '2023cmptx_sf8m1',
    3806301230,
    [8, 6, 7, 4, 16, 1, 25, 0, 2, 13, 5, 3, 15, 17, 10, 14],
    205.56946300592912,
  )
  const { nominal, plan: p, impacts } = run(true)
  expect(p.c.seed).toBe(2014508515)
  expect(p.c).toEqual(nominal.c)
  expect(p.req.throwSeed).toBe(nominal.req.throwSeed)
  expect(p.observedAt!(0).plan.req.deflection).toBeUndefined()
  expect(p.sample(0).q).toEqual(nominal.sample(0).q)
  expect(impacts?.aligned).toBeTrue()
  expect(p.sample(p.grab).held).toBeTrue()
  expect(p.flight.scored).toBeTrue()
  expect(nextDelivery(p.c).seed).toBe(nextDelivery(nominal.c).seed)
}, 15000)

// These endgames used to choose a shorter throw by inspecting the entire
// recording. A real driver must keep the original aim through launch.
for (const { recording, seed, piece, epoch, open } of [
  {
    recording: '2023cmptx_sf5m1',
    seed: 1335665992,
    piece: 'cone' as const,
    epoch: 317.6325132785957,
    open: [18, 20],
  },
  {
    recording: '2023cmptx_sf10m1',
    seed: 1897633120,
    piece: 'cube' as const,
    epoch: 289.9998301091931,
    open: [20, 21, 22],
  },
]) {
  test(`${recording} keeps the original cube aim and adjusts to the crossing on approach`, () => {
    const prior = Array.from({ length: 27 }, (_, i) => i).filter(
      (i) => i !== 19 && !open.includes(i),
    )
    const { prev, handoff, next, run } = priorDock(recording, seed, [...prior, 19], epoch, piece)
    const { nominal, plan: p, impacts, stages } = run()
    expect(open).toContain(idOf(p.c))
    expect(p.c.seed).toBe(nextDelivery(prev.c).seed)
    // The loading leg keeps its assignment. Only a later obstruction
    // while carrying the cube can redirect the score.
    for (const t of [0, p.feedStart, p.grab]) {
      expect(idOf(p.observedAt!(t).plan.c)).toBe(idOf(nominal.c))
    }
    expect(p.req.throwSeed).toBeUndefined()
    expect(nominal.req.throwSeed).toBeUndefined()
    const belief = p.observedAt!(0).plan
    expect(belief.incoming!.landing).toEqual(throwFor(p.c.seed).landing)
    expect(belief.req.deflection).toBeUndefined()
    expect(p.observedAt!(p.feedStart).plan.req.deflection).toBeUndefined()
    expect(p.sample(0).q).toEqual(prev.sample(handoff).q)
    expect(p.sample(1.5).speed).toBeGreaterThan(0.2)
    expect(impacts?.aligned).not.toBe(false)
    expect(
      stages.some(({ response }) =>
        response?.intents?.some(
          (i) => i.goal < 1 || i.knots.some((k) => Math.hypot(k.x, k.z) > 0.05),
        ),
      ),
    ).toBeTrue()
    expect(p.sample(p.grab).held).toBeTrue()
    expect(p.total).toBeLessThan(25)
    next.record(p)
    expect(next.scores.size).toBe(28 - open.length)
  }, 15000)
}

test('SF10 must wait for the only open post instead of selecting a feed with future knowledge', () => {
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
  traffic.startPrepared()
  const through = plan(raw.c, { ...raw.req, lanes: { Drive: 2 } })
  const { plan: p, impacts } = checkRoute(through, traffic.world())
  expect(p.req.throwSeed).toBeUndefined()
  expect(p.observedAt!(0).plan.incoming!.landing).toEqual(throwFor(p.c.seed).landing)
  expect(p.c.seed).toBe(3288300944)
  expect(idOf(p.c)).toBe(19)
  expect(p.drop).toBeGreaterThan(through.drop)
  expect(p.sample(through.drop).held).toBeTrue()
  expect(p.sample(p.drop).held).toBeFalse()
  expect(impacts?.aligned).toBeTrue()
  expect(p.total).toBeLessThan(35)
  expect(p.sample(0.5).speed).toBeGreaterThan(0.2)
  expect(p.sample(p.grab).held).toBeTrue()
  expect(p.flight.scored).toBeTrue()
}, 15000)

test('an unseen mouth obstruction cannot change steering before a visible missing cube', () => {
  const parked = { x: LOW_X + 0.22, z: 4.8, yaw: 0, vx: 0, vz: 0 }
  const c = { ...defaults, seed: 1414, piece: 'cube' as const, col: 1, toss: false }
  const cue = 0.405
  const raw = plan(c, { mode: 'cycle', signal: cue, x: GRID - BUMPER, z: 2.1, yaw: 0 })
  const records: Recording[] = []
  const run = checkRoute(raw, () => [parked], 0, true, (r) => records.push(...r))
  const clear = checkRoute(raw, () => [{ ...parked, x: LOW_X + 0.54, z: 4.48 }])
  const p = run.plan
  // The expected cube comes into view before the blocking elevator.
  // Change only the position of that one, still unseen peer.
  let seen = Infinity
  for (let tick = 0; tick * framePeriod < p.total; tick++) {
    const t = tick * framePeriod
    if (t <= cue) continue
    const { own } = run.impacts!.sample(t)!
    const [x, , z] = raw.incoming!.at(t - cue).cargo
    if (Math.hypot(x - own.x, z - own.z) <= cameraRange) {
      seen = t
      break
    }
  }
  const time = seen + latency
  expect(seen).toBeCloseTo(1.6, 10)
  expect(p.withheld!.cue).toBe(cue)
  expect(p.withheld!.time).toBeCloseTo(time, 10)
  expect(run.stages[0].plan.total).toBeCloseTo(time, 10)
  expect(p.feedStart).toBe(Infinity)
  expect(p.grab).toBe(Infinity)
  expect(p.settled).toBe(Infinity)
  expect(p.lostThrow).toBeTrue()
  expect(p.flight.scored).toBeFalse()
  expect(p.req.deflection).toBeUndefined()
  expect(new Match().projected(p).points).toBe(0)
  expect(new FloorCubes().leaveThrow(p)).toBeUndefined()
  for (let i = 0; i / 180 < time; i++) {
    const t = i / 180
    const a = p.sample(t), b = clear.plan.sample(t)
    const issued = p.observedAt!(t)
    expect(run.impacts!.sample(t)!.own).toEqual(clear.impacts!.sample(t)!.own)
    expect([a.q, a.speed, a.yaw, a.held]).toEqual([b.q, b.speed, b.yaw, false])
    expect(issued.intent).toEqual(clear.plan.observedAt!(t).intent)
    expect(issued.plan.withheld).toBeUndefined()
    expect(issued.plan.queuedAt).toBeUndefined()
    expect(p.estimateAt!(t)!.tracks).toEqual([])
    expect(clear.plan.estimateAt!(t)!.tracks).toEqual([])
  }
  const replay = restoreRun(raw, structuredClone(records))
  for (const t of [time, 0, cue, time - 0.001, p.total, cue]) {
    expect(replay.plan.sample(t).q).toEqual(p.sample(t).q)
    expect(replay.plan.sample(t).cargo).toEqual(p.sample(t).cargo)
    expect(replay.impacts!.sample(t)).toEqual(run.impacts!.sample(t))
  }
  const before = cue - 0.01
  expect(redirect(p, before, c, 'cycle')!.feedStart).toBeCloseTo(0.01, 10)
  expect(redirect(p, cue, c, 'cycle')).toBeNull()
  const opened = switchField(p, before, () => [], false, false, run.impacts)
  expect(opened.plan.feedStart).toBe(cue)
  expect(opened.plan.withheld).toBeUndefined()
  expect(opened.plan.sample(opened.plan.grab).held).toBeTrue()
  const released = switchField(clear.plan, cue, () => [parked], false, false, clear.impacts)
  expect(released.plan.withheld).toBeUndefined()
  expect(released.plan.feedStart).toBe(cue)
  const pending = switchField(p, seen + 0.02, () => [], false, false, run.impacts)
  const after = switchField(p, time + 0.01, () => [], false, false, run.impacts)
  for (const { plan: switched } of [pending, after]) {
    expect(switched.feedStart).toBe(Infinity)
    expect(switched.withheld!.time).toBeCloseTo(time, 10)
    expect(switched.flight.scored).toBeFalse()
  }
  const next = retryThrow(p)
  expect(next.c.source).toBe('low')
  expect(next.c.seed).toBe(c.seed)
  expect(idOf(next.c)).toBe(idOf(c))
  expect(next.req.throwSeed).not.toBe(c.seed)
  expect(p.total + next.feedStart - cue).toBeGreaterThanOrEqual(1.35)
}, 15000)


test('a queued pass uses the next player cue through switches, replay and pickup', () => {
  const c = { ...defaults, seed: 1414, piece: 'cube' as const, col: 1, toss: false }
  const raw = plan(c, { mode: 'cycle', signal: 0, x: GRID - BUMPER, z: 2.1, yaw: 0 })
  const crossing = (t: number) => {
    const u = Math.max(0, Math.min(1, (t - 0.2) / 0.95))
    const s = u * u * (3 - 2 * u), v = 6 * u * (1 - u) / 0.95
    return [{ x: LOW_X + 0.22 + 0.32 * s, z: 4.8 - 0.32 * s, vx: 0.32 * v, vz: -0.32 * v, yaw: 0 }]
  }
  const records: Recording[] = []
  const run = checkRoute(raw, crossing, 0, true, (r) => records.push(...r))
  const release = 1.35 + 0.3 * draw(c.seed, 89)
  expect(records[0].release).toBe(release)
  const replay = restoreRun(raw, structuredClone(records))
  const first = switchField(run.plan, 0.08, () => [], false, false, run.impacts)
  const again = switchField(first.plan, 0.15, () => [], true, true, first.impacts)
  const air = switchField(again.plan, release + 0.04, () => [], true, true, again.impacts)
  for (const { plan: p } of [run, replay, first, again, air]) {
    expect(p.queuedAt).toBeCloseTo(0, 10)
    expect(p.feedStart).toBeCloseTo(release, 10)
    expect(p.withheld).toBeUndefined()
    expect(p.c.seed).toBe(c.seed)
    expect(idOf(p.c)).toBe(idOf(c))
    expect(p.req.deflection).toBeUndefined()
    expect(p.grab).toBeGreaterThan(release + raw.incoming!.duration)
    expect(p.sample(p.grab).held).toBeTrue()
    expect(p.flight.scored).toBeTrue()
    for (const dt of [0.1, -0.01, 0.02, 0, 0.4]) {
      const s = p.sample(release + dt)
      expect(s.held).toBeFalse()
      const expected = raw.incoming!.at(Math.max(0, dt)).cargo
      s.cargo.forEach((v, i) => expect(v).toBeCloseTo(expected[i], 9))
    }
  }
  for (const t of [release + 0.3, 0, release, release - 0.01, run.plan.grab]) {
    expect(replay.plan.sample(t).q).toEqual(run.plan.sample(t).q)
    expect(replay.plan.sample(t).cargo).toEqual(run.plan.sample(t).cargo)
    expect(replay.impacts!.sample(t)).toEqual(run.impacts!.sample(t))
  }
}, 15000)

test('SF6 worker and scrub keep the withheld pass separate from the next owned delivery', async () => {
  const traffic = new Traffic(true, zebraMatches.find((m) => m.match === '2023cmptx_sf6m1')!, 6672, true)
  const board = new Match(traffic.agreement)
  const seed = 273, gap = 0.064 * draw(seed, 4) ** 2
  const prev: Plan = plan(
    { ...defaults, ...nodeInfo(8), seed, gap, toss: true, piece: 'cone' },
    { mode: 'score', x: GRID - BUMPER - gap, z: laneZ(1, 2), yaw: 0 },
  )
  prev.agreement = board.agreement
  const handoff = launchTime(prev)
  traffic.now = 38.17697 - handoff
  traffic.startPrepared()
  const next = board.projected(prev)
  const worker = new Worker(new URL('../src/2023/trafficWorker.ts', import.meta.url))
  try {
    const ahead = new Lookahead(() => worker)
    const response = () => new Promise<Reply>((resolve, reject) => {
      worker.addEventListener('message', (e) => resolve(e.data), { once: true })
      worker.addEventListener('error', reject, { once: true })
    })
    const reply = response()
    ahead.prefetch(prev, traffic, board, handoff)
    const result = (await reply).result!
    expect(result.recording[0].reaction?.withheld).toBe(0)
    traffic.sample(handoff)
    const raw = ahead.take(prev, traffic, next)!
    const restored = ahead.checked(raw, traffic)!
    const reference = checkRoute(raw, traffic.world(next), 0, true, undefined, undefined, next)
    const p = restored.plan
    const notice = p.withheld!.time
    expect(p.withheld!.cue).toBe(0)
    expect(notice).toBeCloseTo(1.18, 8)
    expect(p.withheld).toEqual(reference.plan.withheld)
    expect(p.total).toBe(reference.plan.total)
    expect(p.feedStart).toBe(Infinity)
    expect(p.flight.scored).toBeFalse()
    expect(next.projected(p).scores.size).toBe(next.scores.size)
    for (const t of [0, notice, p.total, 0.01, notice - 0.001, p.total]) {
      expect(p.sample(t).q).toEqual(reference.plan.sample(t).q)
      expect(p.sample(t).cargo).toEqual(reference.plan.sample(t).cargo)
      expect(restored.impacts!.sample(t)).toEqual(reference.impacts!.sample(t))
      const seen = p.estimateAt!(t)!.tracks.map((b) => traffic.replay.teams[b.index].team)
      expect(seen).not.toContain(3655)
    }
    const retry = retryThrow(p)
    expect(retry.c.seed).toBe(73793792)
    expect(retry.c.source).toBe('low')
    expect(retry.agreement).toEqual(board.agreement)
    expect(next.canScore(idOf(retry.c))).toBeTrue()
    expect(idOf(retry.c)).toBe(idOf(raw.c))
    expect(retry.req.throwSeed).toBe(retryThrow(reference.plan).req.throwSeed)
    const pending = response()
    const initial = p.historyAt!(p.total)!
    ahead.prefetch(p, traffic, next, p.total, 'both')
    const packet = (await pending).result!
    expect(packet).toBeDefined()
    traffic.sample(p.total)
    next.recordTeammates(p, p.total)
    const replacement = ahead.take(p, traffic, next, 'both')!
    const live = ahead.checked(replacement, traffic)!
    const direct = traffic.start(retry, 0, next, true, initial.camera)
    const checked = checkRoute(direct, traffic.world(next), 0, true, undefined, initial, next)
    expect(replacement.req.throwSeed).toBe(3833431172)
    expect(idOf(replacement.c)).toBe(7)
    // No throw correction on this reference drive. An early brake would
    // otherwise move the camera and change the first possible observation.
    const image = packet.recording[0].reaction!
    const body = restoreDeflection(image.physical!)
    const hit = body.hits[0]
    expect(traffic.replay.teams[hit.index].team).toBe(3655)
    expect(hit.time).toBeCloseTo(0.023137434, 7)
    expect(body.lost).toBeTrue()
    expect(body.duration).toBeCloseTo(0.088137434, 7)
    expect(direct.feedStart).toBe(0)
    const seen = 0.75, delivery = seen + latency
    const ref = observedDrive(direct, traffic.world(next), 0, true, undefined, initial, delivery + 1 / 180)!
    const inView = (t: number, [x, , z]: number[]) => {
      const frame = ref.sample(t)!
      return visible(frame, { x, z }, Math.hypot(x - frame.own.x, z - frame.own.z))
    }
    const elapsed = initial.camera.elapsed
    const first = Math.ceil((elapsed + hit.time + 0.02) / framePeriod - 1e-9)
    expect(first).toBe(35)
    for (let tick = first; tick <= 49; tick++) {
      const t = Math.ceil((tick * framePeriod - elapsed) * 180 - 1e-9) / 180
      if (tick === first) expect(t).toBeCloseTo(0.05, 10)
      if (tick === 49) expect(t).toBeCloseTo(seen, 10)
      if (t < body.duration) expect(inView(t, body.at(t).cargo)).toBeFalse()
      expect(inView(t, direct.incoming!.at(t).cargo)).toBe(tick === 49)
    }
    expect(image.seen).toBeCloseTo(seen, 10)
    expect(image.time).toBeCloseTo(delivery, 10)
    expect(image.missing).toBeTrue()
    expect(image.observed).toHaveLength(0)
    for (const run of [checked, live]) {
      expect(run.stages[0].plan.total).toBeCloseTo(delivery, 10)
      expect(run.plan.sample(0.05).cargo).not.toEqual(ref.plan.sample(0.05).cargo)
      // All 150 physics ticks, then one microsecond before delivery.
      for (let i = 0; i <= 150; i++) {
        const t = i === 150 ? delivery - 1e-6 : i / 180
        const a = run.plan.sample(t), b = ref.plan.sample(t)
        const issued = run.plan.observedAt!(t), original = ref.plan.observedAt!(t)
        const motion = [...a.q, a.yaw, a.speed, a.rollerAngle, issued.elapsed, issued.drive!, issued.arm!]
        const expected = [...b.q, b.yaw, b.speed, b.rollerAngle, original.elapsed, original.drive!, original.arm!]
        expect(Math.max(...motion.map((v, j) => Math.abs(v - expected[j])))).toBeLessThan(1e-9)
        expect(a.held).toBeFalse()
        expect(issued.plan.req.deflection).toBeUndefined()
        expect(issued.intent).toEqual(original.intent)
        expect(run.impacts!.sample(t)!.own).toEqual(ref.sample(t)!.own)
      }
      expect(run.plan.observedAt!(delivery).plan.req.deflection).toBeUndefined()
      expect(run.plan.sample(delivery).phase.name).toBe('Redirect')
    }

    expect(replacement.req.throwSeed).toBe(direct.req.throwSeed)
    expect(replacement.feedStart).toBe(direct.feedStart)
    expect(replacement.prepared.key).toBe(direct.prepared.key)
    expect(live.plan.total).toBe(checked.plan.total)
    expect(live.plan.withheld).toEqual(checked.plan.withheld)
    expect(live.plan.feedStart).toBe(checked.plan.feedStart)
    for (const t of [0, direct.feedStart, live.plan.total, 0.01]) {
      expect(live.plan.sample(t).q).toEqual(checked.plan.sample(t).q)
      expect(live.plan.sample(t).cargo).toEqual(checked.plan.sample(t).cargo)
      expect(live.impacts!.sample(t)).toEqual(checked.impacts!.sample(t))
    }
  } finally {
    worker.terminate()
  }
}, 15000)

test('five covered offers create no floor cubes, then a clear low throw reaches the same target', () => {
  const parked = { x: LOW_X + 0.22, z: 4.8, yaw: 0, vx: 0, vz: 0 }
  const c = { ...defaults, seed: 1414, piece: 'cube' as const, col: 1, toss: false }
  const floor = new FloorCubes()
  const board = new Match()
  let next = plan(c, { mode: 'cycle', signal: 0, x: GRID - BUMPER, z: 2.1, yaw: 0 })
  let history: Continuation | undefined
  for (let i = 0; i < 5; i++) {
    const { plan: p } = checkRoute(next, () => [parked], 0, true, undefined, history, board)
    expect(p.withheld!.cue).toBe(next.feedStart)
    expect(p.feedStart).toBe(Infinity)
    expect(p.grab).toBe(Infinity)
    expect(p.lostThrow).toBeTrue()
    expect(p.sample(p.total).held).toBeFalse()
    expect(floor.leaveThrow(p)).toBeUndefined()
    expect(floor.dropped.size).toBe(0)
    board.record(p)
    expect(board.points).toBe(0)
    history = p.historyAt!(p.total)
    next = retryThrow(p)
    expect(p.total + next.feedStart - p.withheld!.cue).toBeGreaterThanOrEqual(1.35)
    expect(next.req.throwSeed).not.toBe(p.req.throwSeed ?? p.c.seed)
    expect(next.c.source).toBe('low')
    expect(next.c.seed).toBe(c.seed)
    expect(idOf(next.c)).toBe(idOf(c))
  }
  const { plan: scored } = checkRoute(next, () => [], 0, true, undefined, history, board)
  expect(scored.feedStart).toBe(next.feedStart)
  expect(scored.sample(scored.grab).held).toBeTrue()
  expect(board.projected(scored).scores.size).toBe(1)
}, 15000)
