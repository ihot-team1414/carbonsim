import { expect, test } from 'bun:test'
import { Quaternion } from 'three'
import { cubeBumpers } from '../src/2023/cubeBumpers'
import { brakeReading } from '../src/2023/braking'
import { observedDrive, type Continuation } from '../src/2023/contacts'
import { restoreDeflection } from '../src/2023/cubeThrow'
import { FloorCubes } from '../src/2023/cubeFloor'
import { Match, departure, endBase, idOf, launchTime, nodeInfo, redirect } from '../src/2023/match'
import { BUMPER, defaults, GRID, grip, LOW_X, plan, type Plan } from '../src/2023/motion'
import { latency, Perception, visible, framePeriod } from '../src/2023/perception'
import { nearby } from '../src/2023/playerRelease'
import { replacementCue } from '../src/2023/recovery'
import { checkRoute, restoreRun, retryThrow, type Run, type Recording } from '../src/2023/rejoin'
import { switchField } from '../src/2023/switching'
import { pendingThrow, reactToThrow, releasedCube } from '../src/2023/throwTraffic'
import { Traffic } from '../src/2023/traffic'
import { packContact, unpackContact } from '../src/2023/trafficWorker'
import { draw } from '../src/2023/variation'
import { zebraMatches } from '../src/2023/zebra'

const c = { ...defaults, seed: 1414, piece: 'cube' as const, col: 1, toss: false }
const pass = (signal = 0, x = GRID - BUMPER) =>
  plan(c, { mode: 'cycle', signal, x, z: 2.1, yaw: 0 })
function crossing(x: number, z: number) {
  return (t: number) => {
    const u = Math.max(0, Math.min(1, (t - 0.2) / 0.95))
    const a = u * u * (3 - 2 * u), v = 6 * u * (1 - u) / 0.95
    const dx = x - 0.22, dz = z - 4.8
    return [{ x: LOW_X + 0.22 + a * dx, z: 4.8 + a * dz, vx: v * dx, vz: v * dz, yaw: 0 }]
  }
}
const parked = (x: number, z: number) => () => [{ x: LOW_X + x, z, yaw: 0, vx: 0, vz: 0 }]
const cadence = 1.35 + 0.3 * draw(c.seed, 89)
function recorded(
  raw: Plan, world: ReturnType<typeof crossing>, initial?: Continuation, board?: Match, assist = true,
) {
  const records: Recording[] = []
  const run = checkRoute(raw, world, 0, assist, (r) => records.push(...r), initial, board)
  const packed = structuredClone(records.map(({ contact, ...rest }) =>
    ({ ...rest, contact: contact && packContact(contact) })))
  const replay = restoreRun(raw, packed.map(({ contact, ...rest }) =>
    ({ ...rest, contact: contact && unpackContact(contact) })))
  return { run, replay, records }
}

test('a field edit cannot resurrect a lost pass or erase an empty exposure in flight', () => {
  const { run, replay, records } = recorded(pass(), crossing(0.54, 4.7))
  const { seen, time, missing } = records[0].reaction!
  const p = run.plan, flight = p.req.deflection!
  const lost = p.feedStart + flight.duration
  expect(missing).toBeTrue()
  expect(flight.lost).toBeTrue()
  expect(lost).toBeLessThan(seen)
  expect(time - seen).toBeCloseTo(latency, 12)
  for (const source of [run, replay]) {
    let edited = source
    let delivery = time
    for (const cut of [lost + 0.001, seen + 0.01, time - 0.001]) {
      edited = switchField(edited.plan, cut, () => [], false, false, edited.impacts)
      const q = edited.plan
      expect(q.feedStart).toBe(p.feedStart)
      expect(q.req.deflection!.data).toEqual(flight.data)
      expect(q.req.deflection!.duration).toBe(flight.duration)
      expect(q.grab).toBe(Infinity)
      expect(q.flight.scored).toBeFalse()
      expect(new Match().projected(q).points).toBe(0)
      expect(new FloorCubes().leaveThrow(q)).toBeUndefined()
      expect(idOf(q.c)).toBe(idOf(c))
      expect(q.observedAt!(time - 1e-6).plan.req.deflection).toBeUndefined()
      for (const t of [cut, lost + 1e-6, lost - 1e-6, p.feedStart, cut]) {
        expect(q.sample(t).cargo).toEqual(p.sample(t).cargo)
        expect(q.sample(t).held).toBeFalse()
      }
      // A new integration grid can capture the next image at most one
      // physics step later. A captured frame has an exact delivery time.
      if (cut < seen) {
        delivery = q.passNotice!.time
        expect(delivery).toBeGreaterThanOrEqual(time)
        expect(delivery - time).toBeLessThan(1 / 180)
      } else expect(q.passNotice!.time).toBe(delivery)
    }
  }
}, 15000)

test('a delayed image survives a new field without importing its future or dropping a live body', () => {
  for (const [raw, world, hidden] of [
    [pass(), crossing(0.5, 4.78), true],
    [pass(), crossing(0.54, 4.78), true],
    [pass(0, -6), parked(0.5, 4.78), false],
  ] as const) {
    const { replay, records } = recorded(raw, world)
    const { seen, time, missing, observed } = records[0].reaction!
    const p = replay.plan
    expect(!!missing).toBe(hidden)
    expect(time - seen).toBeCloseTo(latency, 12)
    expect(p.feedStart + p.req.deflection!.duration).toBeGreaterThan(time)
    const cut = seen + latency / 2
    const next = switchField(p, cut, () => [], false, false, replay.impacts)
    const q = next.plan
    expect(q.observedAt!(time - 1e-6).plan.req.deflection).toBeUndefined()
    q.sample(cut).cargo.forEach((v, i) => expect(v).toBeCloseTo(p.sample(cut).cargo[i], 10))
    expect(q.sample(cut).held).toBeFalse()
    expect(q.feedStart).toBe(p.feedStart)
    if (missing) {
      expect(next.stages[2].start).toBeCloseTo(time, 10)
      const floor = new FloorCubes()
      const live = floor.leaveThrow({ ...q, total: time, lostThrow: true })
      expect(floor.moving(live)).toBeTrue()
      expect([live!.x, live!.y, live!.z]).toEqual(q.sample(time).cargo)
      expect(q.observedAt!(time).plan.req.deflection).toBeUndefined()
    } else {
      expect(q.observedAt!(time).plan.req.deflection!.data).toEqual(observed)
    }
  }
}, 15000)

test('a pickup change preserves the private reload deadline without changing the issued cue', () => {
  const cue = 0.45, elapsed = 2.3822873235876516
  const ready = 2 * (1.35 + 0.3 * draw(c.seed, 89)) - elapsed
  const raw = plan(c, {
    mode: 'cycle', x: -4.0021489684, z: 2.5906719596, yaw: 0, signal: cue, throwSeed: 2224079559,
  })
  const parked = { x: raw.pick[3], z: raw.pick[4], yaw: raw.sample(raw.grab).yaw, vx: 0, vz: 0 }
  const camera = new Perception(c.seed).memory(elapsed)
  const initial = { camera, peers: [], cube: { knownHits: 0, pending: false, ready } }
  const records: Recording[] = []
  const run = checkRoute(raw, () => [parked], 0, true, (r) => records.push(...r), initial, new Match())
  const control = checkRoute(raw, () => [parked], 0, true, undefined, initial)
  expect(control.plan.feedStart).toBe(ready)
  expect(records[0].pickup?.pickupVariant).toBe('railPass')
  const copy = structuredClone(records.map(({ contact, ...item }) =>
    ({ ...item, contact: contact && packContact(contact) })))
  const replay = restoreRun(raw, copy.map(({ contact, ...item }) =>
    ({ ...item, contact: contact && unpackContact(contact) })))
  for (const { plan: p, stages } of [run, replay]) {
    const change = stages[1]
    expect(change.start).toBeCloseTo(0.3, 12)
    expect(change.command.req.signal).toBe(cue - change.start)
    expect(change.command.req.throwSeed).toBe(raw.req.throwSeed)
    expect(change.command.queuedAt).toBeUndefined()
    expect(p.queuedAt).toBe(cue)
    expect(p.historyAt!(change.start)!.cube!.ready).toBe(ready - change.start)
    expect(p.c.seed).toBe(c.seed)
    expect(idOf(p.c)).toBe(idOf(c))
    expect(p.feedStart).toBe(ready)
    expect(p.sample(cue).held).toBeFalse()
    expect(p.sample(ready).cargo).toEqual(change.command.incoming!.at(0).cargo)
    for (const t of [ready + 0.01, change.start, cue, ready, 0, ready + 0.01]) {
      expect(p.sample(t).q).toEqual(run.plan.sample(t).q)
      expect(p.sample(t).cargo).toEqual(run.plan.sample(t).cargo)
    }
  }
}, 15000)

function inView(ref: NonNullable<Run['impacts']>, t: number, [x, , z]: number[]) {
  const frame = ref.sample(t)!
  return visible(frame, { x, z }, Math.hypot(x - frame.own.x, z - frame.own.z))
}

// Compare measured state, driver commands and camera tracks independently
// of the actual field cube. The latter can move or vanish before delivery.
function sameDrive(a: Run, b: Run, t: number) {
  const sample = (r: Run) => {
    const s = r.plan.sample(t), command = r.plan.observedAt!(t)
    return {
      own: r.impacts!.sample(t)!.own, q: s.q, yaw: s.yaw, speed: s.speed,
      rollers: s.rollerAngle, held: s.held, intent: command.intent,
      tracks: r.plan.estimateAt!(t)!.tracks,
    }
  }
  expect(sample(a)).toEqual(sample(b))
}

test('an ordinary unseen hit changes the field immediately and the driver only on a delivered absence', () => {
  const raw = pass(), hit = parked(0.5, 4.78)
  const { run, replay, records } = recorded(raw, hit)
  const clear = checkRoute(raw, parked(0.54, 4.48))
  const ref = observedDrive(raw, hit, 0, true)!
  const image = records[0].reaction!
  const body = restoreDeflection(image.physical!)
  expect(body.hits[0].time).toBeCloseTo(0.018398926, 8)
  expect(body.lost).toBeTrue()
  expect(body.duration).toBeLessThan(0.26)
  expect(image.missing).toBeTrue()
  expect(image.observed).toHaveLength(0)
  expect(image.seen).toBeCloseTo(1.6, 10)
  expect(image.time - image.seen).toBeCloseTo(latency, 12)
  for (let tick = 1; tick <= 32; tick++) {
    const t = tick * framePeriod
    const expected = raw.incoming!.at(t).cargo
    expect(inView(ref, t, expected)).toBe(tick === 32)
    if (t < body.duration) expect(inView(ref, t, body.at(t).cargo)).toBeFalse()
  }
  const baseline = { plan: ref.plan, impacts: ref, stages: [] }
  for (const source of [run, replay]) {
    const p = source.plan
    expect(p.feedStart).toBe(0)
    expect(p.sample(0.05).cargo).not.toEqual(raw.sample(0.05).cargo)
    expect(p.sample(0.05).cargo).toEqual(body.at(0.05).cargo)
    for (let i = 0; i / 180 < image.time; i++) {
      sameDrive(source, baseline, i / 180)
      sameDrive(source, clear, i / 180)
    }
    sameDrive(source, baseline, image.time - 1e-6)
    expect(source.stages[1].start).toBe(image.time)
    expect(p.observedAt!(image.time).plan.req.deflection).toBeUndefined()
    expect(p.sample(image.time).phase.name).toBe('Redirect')
    expect(p.grab).toBe(Infinity)
    expect(new FloorCubes().leaveThrow(p)).toBeUndefined()
    expect(new Match().projected(p).points).toBe(0)
  }
}, 20000)

test('the same ordinary hit in view uses the first eligible frame on the inherited camera', () => {
  for (const elapsed of [0, 0.038]) {
    const raw = pass(0, -6), world = parked(0.5, 4.78)
    const initial = { camera: new Perception(c.seed).memory(elapsed), peers: [] }
    const { run, replay, records } = recorded(raw, world, initial)
    const ref = observedDrive(raw, world, 0, true, undefined, initial)!
    const image = records[0].reaction!
    const body = restoreDeflection(image.observed)
    const hit = body.hits[0].time
    expect(hit).toBeCloseTo(0.018398926, 8)
    const tick = Math.ceil((elapsed + hit + 0.02) / framePeriod)
    const seen = Math.ceil((tick * framePeriod - elapsed) * 180 - 1e-9) / 180
    expect(inView(ref, seen, raw.incoming!.at(seen).cargo)).toBeTrue()
    expect(inView(ref, seen, body.at(seen).cargo)).toBeTrue()
    expect(image.seen).toBeCloseTo(seen, 12)
    expect(image.time).toBeCloseTo(seen + latency, 12)
    const frame = ref.plan.historyAt!(image.time)!.camera.frames.find(([i]) => i === tick)!
    expect(frame[1][0]!.time + image.time).toBeCloseTo(seen, 12)
    for (const { plan: p } of [run, replay]) {
      expect(p.observedAt!(image.time - 1e-6).plan.req.deflection).toBeUndefined()
      expect(p.observedAt!(image.time).plan.req.deflection!.data).toEqual(image.observed)
      expect(p.total + retryThrow(p).feedStart).toBeCloseTo(cadence, 10)
    }
  }
}, 15000)

test('a later unseen release cannot cancel an empty image or steer before a distinct sighting', () => {
  for (const [signal, offset, seen] of [[0, 0, 1.6], [0.195, 0, 1.65], [0.1, 0.36, 1.55]]) {
    const raw = pass(signal, GRID - BUMPER - offset)
    const parked = crossing(0.22, 4.8), clearing = crossing(0.54, 4.48)
    const withheld = recorded(raw, parked), late = recorded(raw, clearing)
    const empty = late.records[0].reaction!, found = late.records[1].reaction!
    const release = signal + cadence, delivery = seen + latency
    expect(empty.seen).toBeCloseTo(seen, 12)
    expect(empty.time).toBeCloseTo(delivery, 12)
    expect(empty.missing).toBeTrue()
    expect(empty.observed).toHaveLength(0)
    expect(withheld.records[0].reaction!.time).toBe(empty.time)
    expect(release).toBeLessThan(delivery)
    if (signal) expect(release).toBeGreaterThan(seen)
    else expect(release).toBeLessThan(seen)
    expect(found.found).toBeTrue()
    expect(found.time).toBeCloseTo(found.seen + latency, 12)
    const sight = empty.time + found.seen, notice = empty.time + found.time
    expect(sight).toBeGreaterThan(delivery)
    expect(inView(late.run.impacts!, seen, raw.incoming!.at(seen - signal).cargo)).toBeTrue()
    if (release <= seen) expect(inView(late.run.impacts!, seen, raw.incoming!.at(seen - release).cargo)).toBeFalse()
    expect(inView(late.run.impacts!, sight, raw.incoming!.at(sight - release).cargo)).toBeTrue()
    for (const key of ['run', 'replay'] as const) {
      const a = withheld[key], b = late[key], q = b.plan
      expect(a.plan.feedStart).toBe(Infinity)
      expect(q.feedStart).toBeCloseTo(release, 12)
      expect(q.queuedAt).toBe(signal)
      expect(q.sightedAt).toBeCloseTo(notice, 12)
      expect(q.c.seed).toBe(c.seed)
      expect(idOf(q.c)).toBe(idOf(c))
      expect(q.sample(empty.time).phase.name).toBe('Redirect')
      expect(q.sample(q.grab - 1e-6).held).toBeFalse()
      expect(q.sample(q.grab).held).toBeTrue()
      expect(q.flight.scored).toBeTrue()
      expect(new Match().projected(a.plan).points).toBe(0)
      for (let i = 0; i / 180 < notice; i++) sameDrive(a, b, i / 180)
      sameDrive(a, b, notice - 1e-6)
      expect(q.observedAt!(notice - 1e-6).plan.lostThrow).toBeTrue()
      expect(q.observedAt!(notice).plan.req.throwElapsed).toBeCloseTo(notice - release, 10)
      if (offset) {
        const cut = 1.587
        const edits = [parked, clearing].map((field, i) => {
          const source = i ? b : a
          return switchField(source.plan, cut, field, false, true, source.impacts)
        })
        for (const edit of edits) expect(edit.stages[2].start).toBeCloseTo(delivery, 12)
        sameDrive(edits[0], edits[1], 1.83)
      }
    }
  }
}, 30000)

test('a driver edit keeps the public cue until sight, including after an unseen physical release', () => {
  const dest = { ...c, row: 1 }
  for (const world of [parked(0.54, 4.48), crossing(0.22, 4.8), crossing(0.54, 4.48)]) {
    const { run, replay } = recorded(pass(), world)
    for (const source of [run, replay]) {
      for (const t of [0.4, cadence + 0.04]) {
        const p = source.plan
        const edited = switchField(p, t, world, false, true, source.impacts)
        const issued = edited.plan.observedAt!(t).plan
        expect(issued.feedStart).toBeCloseTo(-t, 12)
        expect(issued.req.throwElapsed).toBeCloseTo(t, 12)
        expect(issued.req.deflection).toBeUndefined()
        expect(issued.queuedAt).toBeUndefined()
        expect(issued.withheld).toBeUndefined()
        for (const q of [p, edited.plan]) {
          expect(q.estimateAt!(t)!.tracks).toHaveLength(0)
          expect(redirect(q, t, dest, 'cycle', false)).toBeNull()
          expect(redirect(q, t, dest, 'cycle', true)).toBeNull()
          expect(q.sample(t).held).toBeFalse()
          expect(q.sample(t).cargo).toEqual(p.sample(t).cargo)
        }
      }
    }
  }
}, 30000)

test('a later strike cannot revoke an earlier sighting or delay a clean image already in transit', () => {
  const raw = pass(0, -6)
  const { x, z } = raw.incoming!.landing
  const move = (visit: boolean) => (t: number) => {
    const u = visit ? Math.max(0, Math.min(1, (t - 0.8) / 1.2)) : 0
    const a = u * u * (3 - 2 * u), v = 6 * u * (1 - u) / 1.2
    return [{ x, z: z - 1.8 * (1 - a), vx: 0, vz: 1.8 * v, yaw: 0 }]
  }
  const clear = recorded(raw, move(false)), later = recorded(raw, move(true))
  expect(clear.run.plan.req.deflection).toBeUndefined()
  expect(later.run.plan.req.deflection!.hits[0].time).toBeGreaterThan(0.8)
  const delivered = framePeriod + latency
  const edit = (p: Plan, t: number) => redirect(p, t, { ...c, row: 1 }, 'cycle', true)
  for (const key of ['run', 'replay'] as const) {
    const a = clear[key], b = later[key]
    for (let i = 0; i / 180 <= 0.8; i++) {
      sameDrive(a, b, i / 180)
      expect(a.plan.sample(i / 180).cargo).toEqual(b.plan.sample(i / 180).cargo)
      expect(a.impacts!.sample(i / 180)).toEqual(b.impacts!.sample(i / 180))
    }
    for (const source of [a, b]) {
      const p = source.plan
      expect(inView(source.impacts!, framePeriod, p.sample(framePeriod).cargo)).toBeTrue()
      expect(p.sightedAt).toBe(delivered)
      expect(edit(p, delivered - 1e-6)).toBeNull()
      expect(idOf(edit(p, 0.4)!.c)).toBe(13)
      for (const cut of [0.058, 0.129]) {
        const q = switchField(p, cut, move(source === b), false, true, source.impacts).plan
        expect(q.sightedAt).toBe(delivered)
        expect(edit(q, delivered - 1e-6)).toBeNull()
        expect(idOf(edit(q, 0.15)!.c)).toBe(13)
      }
    }
  }
}, 30000)

test('the private cooldown survives a hidden loss and a living predecessor without reserving its landing', () => {
  const board = new Match()
  const blocked = recorded(pass(), crossing(0.22, 4.8), undefined, board)
  for (const [x, z, lost] of [[0.5, 4.78, true], [0.7, 4.82, false]] as const) {
    const traffic = new Traffic(true)
    traffic.now = 0
    traffic.startPrepared()
    traffic.replay.at = crossing(x, z)
    const first = recorded(pass(), traffic.world(board), undefined, board)
    const p = first.run.plan
    expect(first.records[0].reaction!.missing).toBeTrue()
    expect(p.lostThrow).toBeTrue()
    expect(p.feedStart).toBe(cadence)
    expect(p.queuedAt).toBe(0)
    expect(!!p.req.deflection!.lost).toBe(lost)
    expect(p.total).toBe(blocked.run.plan.total)
    expect(board.projected(p).points).toBe(0)
    for (let i = 0; i / 180 < 2; i++) sameDrive(first.run, blocked.run, i / 180)
    traffic.sample(p.total)
    const initial = p.historyAt!(p.total)!
    const retry = traffic.start(retryThrow(p), 0, board, true, initial.camera)
    expect(retry.req.throwSeed).toBe(2224079559)
    expect(retry.feedStart).toBe(0.45)
    const second = recorded(retry, traffic.world(board), initial, board)
    for (const key of ['run', 'replay'] as const) {
      const a = first[key].plan, b = second[key].plan
      expect(a.observedAt!(a.total).plan.req.deflection).toBeUndefined()
      const cue = replacementCue(a, brakeReading(a, a.total).speed)
      expect(cue.signal).toBe(0)
      expect(cue.previous).toBeUndefined()
      expect(a.historyAt!(a.total)!.cube!.ready).toBeCloseTo(2 * cadence - a.total, 12)
      expect(b.observedAt!(0).plan.req.signal).toBe(retry.req.signal)
      expect(b.queuedAt).toBe(retry.feedStart)
      expect(a.total + b.feedStart - a.feedStart).toBeCloseTo(cadence, 12)
      expect(b.c.seed).toBe(a.c.seed)
      expect(idOf(b.c)).toBe(idOf(a.c))
      expect(b.sample(0).q).toEqual(a.sample(a.total).q)
      const floor = new FloorCubes()
      const previous = floor.leaveThrow(a)
      expect(floor.dropped.size).toBe(lost ? 0 : 1)
      if (lost) expect(previous).toBeUndefined()
      else {
        const start = { ...previous! }
        expect(floor.moving(previous)).toBeTrue()
        floor.start(b, second[key].impacts)
        floor.seek(0.3)
        expect(floor.moving(previous)).toBeTrue()
        expect(floor.lost(previous)).toBeFalse()
        expect(previous).not.toEqual(start)
        floor.seek(0)
        expect(previous).toEqual(start)
      }
    }
  }
}, 30000)

test('a pass association rejects a one-frame jump of a cube radius, including another loose cube', () => {
  const r = grip('cube')
  const center = [0, 0, 0]
  const edge = [r - 1e-9, 0, 0]
  expect(nearby(center, edge)).toBeTrue()
  expect(nearby(center, [r, 0, 0])).toBeFalse()
  expect(nearby(center, [r + 1e-9, 0, 0])).toBeFalse()
  expect(nearby(center, [0.6 * r, 0.6 * r, 0.6 * r])).toBeFalse()
  // Place the second center as close to the gate as two disjoint
  // inscribed spheres allow, with the observed one at the near edge.
  const other = [edge[0] - 2 * r, 0, 0]
  expect(nearby(center, other)).toBeFalse()
  const flight = pass().incoming!
  expect(nearby(flight.at(framePeriod).cargo, flight.at(2 * framePeriod).cargo)).toBeFalse()
})

function sf4Rebound() {
  const shift = 0.75
  const traffic = new Traffic(true, zebraMatches[1], 2075)
  traffic.now = 296.80892074399117 + shift
  const base = { x: 1.0649611487926707, z: 0.5588, yaw: 0 }
  const prior = plan(
    { ...defaults, ...nodeInfo(23), seed: 891394312, gap: 0.054188851207329414, toss: true },
    { ...base, mode: 'score' },
  )
  const at = launchTime(prior)
  const raw = plan(
    {
      ...defaults,
      ...nodeInfo(22),
      piece: 'cube',
      distance: 0.8,
      gap: 0.024626981546327087,
      seed: 3323190024,
      toss: true,
    },
    { ...endBase(prior, at), mode: 'cycle', brake: departure(prior, at) },
  )
  const board = new Match()
  for (let id = 0; id < 27; id++)
    if (![9, 11, 18, 19, 20, 22, 24, 25, 26].includes(id))
      board.scores.set(id, { ...defaults, ...nodeInfo(id) })
  // Prime the delayed camera with the preceding second at the previous dock.
  const camera = new Perception(1, { seed: 1, elapsed: 291.2596337944337 + shift, frames: [] })
  for (let i = 180; i > 0; i--)
    camera.record(-i / 180, { own: base, peers: traffic.replay.at(traffic.now - i / 180) })
  const initial = { camera: camera.memory(0), peers: [] }
  const first = traffic.start(raw, 0, board, true, initial.camera)
  return { first, world: traffic.world(), initial, board, traffic }
}

test('SF4 keeps a visible rebound as 9312 masks its predicted spot, only with uninterrupted images', () => {
  const { first, world, initial, board, traffic } = sf4Rebound()
  const { run, replay, records } = recorded(first, world, initial, board)
  const image = records[0].reaction!
  const hit = restoreDeflection(image.observed).hits[0]
  expect(traffic.replay.teams[hit.index].team).toBe(9312)
  const elapsed = initial.camera.elapsed
  const tick = Math.ceil((elapsed + first.feedStart + hit.time + 0.02) / framePeriod - 1e-9)
  const seen = Math.ceil((tick * framePeriod - elapsed) * 180 - 1e-9) / 180
  expect(image.seen).toBeCloseTo(seen, 12)
  expect(image.time).toBeCloseTo(seen + latency, 12)
  const ref = observedDrive(first, world, 0, true, undefined, initial, seen + 1)!
  const peers = (t: number) => {
    const frame = ref.sample(t)!
    return [...frame.peers, frame.own]
  }
  const expected = first.incoming!.at(seen - first.feedStart).cargo
  const active = run.plan.sample(seen).cargo
  expect(inView(ref, seen, expected)).toBeFalse()
  expect(inView(ref, seen, active)).toBeTrue()
  for (let i = 1; i <= 14; i++) {
    const t = seen - i * framePeriod
    const measured = run.plan.sample(t).cargo
    expect(inView(ref, t, expected)).toBeTrue()
    expect(inView(ref, t, measured)).toBeTrue()
    expect(nearby(measured, run.plan.sample(t + framePeriod).cargo)).toBeTrue()
  }
  const { own } = ref.sample(seen)!
  const screen = {
    x: (own.x + expected[0]) / 2, z: (own.z + expected[2]) / 2, yaw: 0, vx: 0, vz: 0,
  }
  // The same masked destination without a strike must never trigger a brake.
  expect(reactToThrow(ref.plan, () => [screen])).toBeUndefined()
  expect(reactToThrow(ref.plan, t => peers(t).filter((_, i) => i !== hit.index))).toBeUndefined()
  for (const delta of [-2, -1, 0, 1]) {
    const at = seen + delta * framePeriod
    const masked = reactToThrow(ref.plan, (t) =>
      Math.abs(t - at) < 1e-8 ? [...peers(t), screen] : peers(t),
    )!
    expect(masked.interrupted.req.deflection!.hits[0]).toEqual(hit)
    if (delta <= 0) {
      expect(masked.record.seen).toBeGreaterThan(seen + framePeriod)
      expect(masked.record.missing).toBeTrue()
      expect(masked.record.observed).toHaveLength(0)
      expect(masked.request.deflection).toBeUndefined()
    } else {
      expect(masked.record.seen).toBe(seen)
      expect(masked.record.observed).toEqual(image.observed)
    }
  }
  for (const source of [run, replay]) {
    const p = source.plan
    expect(p.observedAt!(image.time - 1e-6).plan.req.deflection).toBeUndefined()
    expect(p.observedAt!(image.time).plan.req.deflection!.hits[0]).toEqual(hit)
    expect(p.sample(p.grab).held).toBeTrue()
    expect(p.flight.scored).toBeTrue()
    const last = seen - framePeriod
    const track = pendingThrow(p, last + 0.001)!.track!
    expect(track.tick).toBe(tick - 1)
    expect(track.centers).toHaveLength(2)
    for (const [i, center] of track.centers.entries()) {
      const sample = p.sample(last - i * framePeriod).cargo
      center.forEach((v, j) => expect(v).toBeCloseTo(sample[j], 12))
    }
    expect(track.centers[0]).not.toEqual(p.sample(last + 0.001).cargo)
    for (const cut of [last + 0.001, seen - 1e-6, seen + 0.04, image.time - 1e-6]) {
      const edited = switchField(p, cut, world, false, true, source.impacts, undefined, board)
      const q = edited.plan
      const exposure = Math.max(0, Math.ceil((tick * framePeriod - elapsed - cut) * 180 - 1e-9)) / 180
      const due = cut >= seen ? image.time : cut + exposure + latency
      const change = edited.stages[2].start
      expect(change).toBeCloseTo(due, 12)
      expect(q.sample(cut).cargo).toEqual(p.sample(cut).cargo)
      expect(q.observedAt!(change - 1e-6).plan.req.deflection).toBeUndefined()
      expect(q.observedAt!(change).plan.req.deflection!.hits[0]).toEqual(hit)
      if (cut >= seen) expect(q.observedAt!(change).plan.req.deflection!.data).toEqual(image.observed)
    }
  }
}, 60000)

test('a field edit between identical camera frames cannot create a view through a screen', () => {
  const raw = plan({ ...c, seed: 3323190024 }, {
    mode: 'pickup', x: -5, z: 3.1, yaw: 0, throwElapsed: 3,
  })
  const initial = { camera: new Perception(raw.c.seed).memory(0.0002), peers: [] }
  const spot = raw.incoming!.at(3).cargo
  const [x, , z] = spot
  function ray(t: number) {
    const { q } = raw.sample(t)
    const distance = Math.hypot(x - q[3], z - q[4])
    const dx = (x - q[3]) / distance, dz = (z - q[4]) / distance
    const point = (a: number, b: number) => ({ x: x - dx * a - dz * b, z: z - dz * a + dx * b })
    return { dx, dz, point }
  }
  const striker = ray(0.15), screen = ray(0.05)
  const cut = 0.055, seen = 0.155, due = seen + latency
  function trial(sign: number, distance = 0.315) {
    // One bumper hits the resting cube. The masking robot changes its
    // motion smoothly only between two images, from .05 to .10 s.
    const field = (t: number) => {
      const dt = Math.max(0, Math.min(0.35, t - 0.18)), u = 1 - dt / 0.35
      const r = Math.min(t, 0.18) + dt * (1 - dt / 0.7)
      const d = Math.max(0, Math.min(0.05, t - 0.05)), w = 1 - d / 0.05
      const bend = sign * 2 * d * d * w * w
      const speed = 1 + sign * 4 * d * w * (1 - 2 * d / 0.05)
      return [
        {
          ...striker.point(0.558, 0.31 + 1.4 * (0.15 - r)),
          vx: 1.4 * striker.dz * u, vz: -1.4 * striker.dx * u, yaw: 69 * Math.PI / 144,
        },
        {
          ...screen.point(1.85, distance + (r - 0.05) + bend),
          vx: -speed * screen.dz * u, vz: speed * screen.dx * u, yaw: 0,
        },
      ]
    }
    const { run, replay } = recorded(raw, field, initial, undefined, false)
    return [run, replay].map((r) => {
      const edit = (a: Run, t: number) => switchField(a.plan, t, field, false, true, a.impacts)
      const switched = edit(r, cut)
      const camera = switched.plan.historyAt!(due - 1e-7)!.camera
      const reading = (tick: number) => camera.frames.find(([i]) => i === tick)![1].find(Boolean)!
      expect(reading(1).time + due - 1e-7).toBeCloseTo(0.05, 12)
      expect(reading(2).time + due - 1e-7).toBeCloseTo(0.105, 12)
      expect(reading(3).time + due - 1e-7).toBeCloseTo(seen, 12)
      expect(inView(switched.impacts!, 0.105, spot)).toBeTrue()
      expect(inView(switched.impacts!, seen, spot)).toBeFalse()
      expect(inView(switched.impacts!, seen, switched.plan.sample(seen).cargo)).toBeTrue()
      return { switched, camera, edit }
    })
  }
  const open = trial(1), closed = trial(-1), control = trial(1, 0.321)
  for (const i of [0, 1]) {
    const a = open[i].switched, b = closed[i].switched
    expect(open[i].camera).toEqual(closed[i].camera)
    expect(inView(a.impacts!, cut, spot)).toBeTrue()
    expect(inView(b.impacts!, cut, spot)).toBeFalse()
    for (const t of [0, 0.05, 0.105, seen, 0.205]) {
      expect(a.plan.sample(t).cargo).toEqual(b.plan.sample(t).cargo)
      expect(a.impacts!.sample(t)!.peers).toEqual(b.impacts!.sample(t)!.peers)
    }
    for (let j = 0; j / 180 < due; j++) sameDrive(a, b, j / 180)
    sameDrive(a, b, due - 1e-7)
    for (const pair of [open, closed, control]) {
      const { switched, edit } = pair[i]
      const acquired = pair === control
      expect(inView(switched.impacts!, 0.05, spot)).toBe(acquired)
      expect(switched.plan.observedAt!(due - 1e-7).plan.req.deflection).toBeUndefined()
      expect(!!switched.plan.observedAt!(due).plan.req.deflection).toBe(acquired)
      // Recut once after frame 2 and again during frame 3's latency.
      const twice = edit(switched, 0.106)
      const again = edit(twice, 0.195)
      const frame = again.plan.historyAt!(0.2)!.camera.frames.find(([k]) => k === 3)!
      const delivery = 0.2 + frame[1].find(Boolean)!.time + latency
      for (const r of [twice, again]) {
        expect(r.plan.observedAt!(delivery - 1e-7).plan.req.deflection).toBeUndefined()
        expect(!!r.plan.observedAt!(delivery + 1e-7).plan.req.deflection).toBe(acquired)
      }
    }
  }
}, 90000)

test('a known SF4 hit survives both a recording edit and an assist change before a second contact', () => {
  const { first, world, initial, board } = sf4Rebound()
  const { run, replay } = recorded(first, world, initial, board)
  for (const source of [run, replay]) {
    const p = source.plan
    expect(p.sample(p.grab).held).toBeTrue()
    const hits = p.req.deflection!.hits
    expect(hits.map(h => h.index)).toEqual([1, 0, 0])
    expect(hits[0].time).toBeCloseTo(7.13476428, 7)
    for (const [t, assist, prior] of [[8.85, true, true], [8.8, false, true], [8.85, true, false]] as const) {
      const memory = pendingThrow(p, t)!
      expect(memory.knownHits).toBe(1)
      expect(memory.pending).toBeFalse()
      expect(memory.track!.centers).toHaveLength(2)
      const edited = switchField(p, t, world, assist, true, prior ? source.impacts : undefined, undefined, board)
      const q = edited.plan
      const next = q.req.deflection!.hits
      expect(next.map(h => h.index)).toEqual([1, 0, 0])
      expect(next[0]).toEqual(hits[0])
      expect(Math.abs(next[1].time - hits[1].time)).toBeLessThan(0.00001)
      expect(Math.abs(next[2].time - hits[2].time)).toBeLessThan(0.002)
      expect(q.historyAt!(t)!.camera).toEqual(p.historyAt!(t)!.camera)
      if (prior) expect(edited.impacts!.sample(t)!.own).toEqual(source.impacts!.sample(t)!.own)
      const probe = cubeBumpers((at) => {
        const view = edited.impacts!.sample(at)!
        return [...view.peers, view.own]
      })
      let least = Infinity
      for (const at of [t, t + 4e-15, t + 1 / 180, 8.859, 8.86, 8.89, 8.91, 8.96, t]) {
        const current = q.sample(at)
        const delta = Math.hypot(...p.sample(at).cargo.map((v, i) => current.cargo[i] - v))
        expect(delta).toBeLessThan(at < next[1].time ? 1e-9 : 0.002)
        const printed = new Quaternion(...q.observedAt!(at).printed!)
        const body = releasedCube(q, at, printed)
        least = Math.min(least, probe(at, body.p, body.q))
        expect(q.observedAt!(at).plan.req.deflection!.hits).toEqual([hits[0]])
        expect(current.held).toBeFalse()
      }
      expect(least).toBeGreaterThan(0)
      const due = edited.stages[2].start
      expect(due).toBeGreaterThan(next[1].time + latency)
      expect(q.observedAt!(due - 1e-6).plan.req.deflection!.hits).toHaveLength(1)
      expect(q.observedAt!(due + 1e-6).plan.req.deflection!.hits).toHaveLength(2)
      expect(q.req.deflection!.lost).not.toBeTrue()
      expect(q.sample(q.grab - 1e-6).held).toBeFalse()
      expect(q.sample(q.grab).held).toBeTrue()
      expect(q.flight.scored).toBeTrue()
      expect(board.projected(q).points).toBeGreaterThan(board.points)
    }
  }
}, 90000)

test('the fourth real re-offer replays the first impact without importing a future second hit', () => {
  const traffic = new Traffic(true)
  traffic.now = 0
  traffic.replay.at = crossing(0.7, 4.82)
  const board = new Match()
  let next = traffic.start(pass()), initial: Continuation | undefined
  for (let i = 0; i < 3; i++) {
    const p = checkRoute(next, traffic.world(board), 0, true, undefined, initial, board).plan
    expect(p.lostThrow).toBeTrue()
    expect(p.sample(p.total).held).toBeFalse()
    traffic.sample(p.total)
    initial = p.historyAt!(p.total)!
    next = traffic.start(retryThrow(p), 0, board, true, initial.camera)
  }
  const field = traffic.world(board)
  const { run, replay } = recorded(next, field, initial, board)
  const cut = 0.88
  for (const r of [run, replay]) {
    const p = r.plan, hits = p.req.deflection!.hits
    expect(hits).toHaveLength(2)
    expect(p.feedStart + hits[1].time).toBeCloseTo(0.897779088, 7)
    expect(pendingThrow(p, cut)!.knownHits).toBe(1)
    const q = switchField(p, cut, field, true, true, r.impacts, undefined, board).plan
    const off = switchField(p, cut, () => [], false, false, r.impacts).plan
    expect(q.req.deflection!.hits).toEqual(hits)
    expect(q.total).toBeCloseTo(p.total, 12)
    expect(q.grab).toBe(Infinity)
    expect(q.flight.scored).toBeFalse()
    expect(off.req.deflection!.hits.filter(h => h.time + off.feedStart <= 1)).toEqual([hits[0]])
    for (const t of [0.88, 0.881, 0.9, 0.95, 1, 0.88, p.total]) {
      const before = p.sample(t).cargo
      q.sample(t).cargo.forEach((v, j) => expect(v).toBeCloseTo(before[j], 10))
    }
    const floor = new FloorCubes()
    const old = floor.leaveThrow(q)
    expect(old).toBeDefined()
    expect(floor.moving(old)).toBeFalse()
    expect(floor.lost(old)).toBeFalse()
    expect([old!.x, old!.y, old!.z]).toEqual(q.sample(q.total).cargo)
  }
}, 60000)
