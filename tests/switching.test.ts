import { expect, test } from 'bun:test'
import { Euler, Quaternion } from 'three'
import { defaults, GRID, BUMPER, LOW_X, plan, startingBase, type Plan } from '../src/2023/motion'
import { observedDrive, type Continuation } from '../src/2023/contacts'
import { FloorCubes } from '../src/2023/cubeFloor'
import { framePeriod, latency, Perception, visible } from '../src/2023/perception'
import { draw } from '../src/2023/variation'
import { Match, idOf, redirect } from '../src/2023/match'
import { checkRoute, restoreRun, type Recording, type Run } from '../src/2023/rejoin'
import { packContact, unpackContact } from '../src/2023/trafficWorker'
import { switchField } from '../src/2023/switching'
import { Traffic } from '../src/2023/traffic'
import { witness, witnesses } from './throwFixtures'

function rotation(p: Plan, t: number) {
  const s = p.sample(t)
  return new Quaternion()
    .setFromEuler(new Euler(0, s.face - s.cargoYaw, 0))
    .multiply(new Quaternion().setFromEuler(new Euler(s.bank, -s.face, s.roll, 'ZXY')))
    .multiply(new Quaternion(...(p.observedAt?.(t).printed ?? p.printFrame!)))
}

// Use the worker wire format. Copies of both throw buffers keep the live
// recording available as an independent reference after transfer.
function recorded(raw: Plan, peers: Parameters<typeof checkRoute>[1], initial?: Continuation) {
  let data!: Recording[]
  const run = checkRoute(raw, peers, 0, true, (list) => {
    const packed = list.map(({ contact, reaction, ...rest }) => ({
      ...rest,
      contact: contact && packContact(contact),
      reaction: reaction && {
        ...reaction,
        observed: reaction.observed.slice(),
        physical: reaction.physical?.slice(),
      },
    }))
    const transfer: ArrayBuffer[] = []
    for (const { contact, reaction } of packed) {
      if (contact) transfer.push(contact.samples.buffer)
      if (contact?.steering) transfer.push(contact.steering.buffer)
      if (reaction) transfer.push(reaction.observed.buffer)
      if (reaction?.physical) transfer.push(reaction.physical.buffer)
    }
    const copy = structuredClone(packed, { transfer })
    data = copy.map(({ contact, ...rest }) => ({
      ...rest,
      contact: contact && unpackContact(contact),
    }))
  }, initial)
  return { run, data, replay: restoreRun(raw, data) }
}

function inView(run: Run, t: number, [x, , z]: number[]) {
  const frame = run.impacts!.sample(t)!
  return visible(frame, { x, z }, Math.hypot(x - frame.own.x, z - frame.own.z))
}

function sameMotion(a: Plan, b: Plan, t: number) {
  const read = (p: Plan) => {
    const { q, speed, yaw, held, rollerAngle, phase } = p.sample(t)
    const { arm, drive, elapsed, twist, intent } = p.observedAt!(t, true)
    return { q, speed, yaw, held, rollerAngle, phase: phase.name, arm, drive, elapsed, twist, intent }
  }
  expect(read(b)).toEqual(read(a))
}

function unchangedAtCut(before: Run, after: Run, t: number) {
  const p = before.plan, q = after.plan
  expect(q.sample(t).q).toEqual(p.sample(t).q)
  expect(q.sample(t).cargo).toEqual(p.sample(t).cargo)
  expect(Math.abs(rotation(q, t).dot(rotation(p, t)))).toBeCloseTo(1, 10)
  expect(after.impacts!.sample(t)!.own).toEqual(before.impacts!.sample(t)!.own)
  expect(q.historyAt!(t)!.camera.elapsed).toBeCloseTo(p.historyAt!(t)!.camera.elapsed, 12)
  expect(q.sample(t).held).toBeFalse()
}

test('a field switch while a collision image is in transit preserves the moving cube and the old command', () => {
  const { p, peers } = witness(witnesses[0])
  const { run, data, replay } = recorded(p, peers)
  const { seen, time, observed } = data[0].reaction!
  const cut = time - latency / 2
  expect(inView(run, seen, run.plan.sample(seen).cargo)).toBeTrue()
  expect(time - seen).toBeCloseTo(latency, 12)
  expect(run.plan.estimateAt!(cut)!.tracks.length).toBeGreaterThan(0)
  const [first, later] = run.plan.req.deflection!.hits
  expect(first.time + p.feedStart).toBeLessThan(seen)
  expect(later.time + p.feedStart).toBeGreaterThan(time)
  for (const source of [run, replay]) {
    const edited = switchField(source.plan, cut, () => [], false, false, source.impacts)
    const next = edited.plan
    unchangedAtCut(source, edited, cut)
    expect(next.sample(time).cargo).not.toEqual(source.plan.sample(cut).cargo)
    // The cube image survives dropping the peer tracks. A new exposure
    // must not be substituted for the one that was already on its way.
    expect(next.observedAt!(time - 1e-6).plan.req.deflection).toBeUndefined()
    expect(next.observedAt!(time).plan.req.deflection!.data).toEqual(observed)
    expect(next.observedAt!(cut + 0.14).plan.req.deflection?.hits).toHaveLength(1)
    expect(next.req.deflection!.hits).toEqual([first])
    for (const t of [next.grab, time, cut, later.time + p.feedStart, cut]) {
      expect(next.estimateAt!(t)!.tracks).toBeEmpty()
      expect(edited.impacts!.sample(t)!.peers).toBeEmpty()
    }
    expect(next.estimateAt!(cut - 1e-6)!.tracks).toEqual(run.plan.estimateAt!(cut - 1e-6)!.tracks)
    expect(next.sample(next.grab).held).toBeTrue()
    expect(next.flight.scored).toBeTrue()
    expect(next.feedStart).toBe(run.plan.feedStart)
  }
}, 15000)

const config = { ...defaults, seed: 1414, piece: 'cube' as const, col: 1, toss: false }
const pass = (x: number, signal = 0) => plan(config, { mode: 'cycle', signal, x, z: 2.1, yaw: 0 })
const bumper = () => [{ x: LOW_X + 0.5, z: 4.78, yaw: 0, vx: 0, vz: 0 }]

test('a cut before exposure keeps the inherited camera phase, a cut after keeps the image', () => {
  const p = pass(-6)
  const prior = { camera: new Perception(config.seed).memory(0.038), peers: [] }
  const { run, replay, data } = recorded(p, bumper, prior)
  const nominal = observedDrive(p, bumper, 0, true, undefined, prior)!.plan
  // Tick 1 is before impact. The 100 ms tick is due 62 ms into this
  // drive and the first physics sample covering it is at 12/180.
  const seen = 12 / 180, time = seen + latency
  const hit = run.plan.req.deflection!.hits[0].time
  expect(hit).toBeGreaterThan(3 / 180)
  expect(hit + 0.02).toBeLessThan(0.04)
  expect(data[0].reaction!.seen).toBe(seen)
  expect(data[0].reaction!.time).toBe(time)
  expect(run.plan.sample(seen).cargo).not.toEqual(nominal.sample(seen).cargo)
  expect(inView(run, seen, p.incoming!.at(seen).cargo)).toBeTrue()
  expect(inView(run, seen, run.plan.sample(seen).cargo)).toBeTrue()
  for (const source of [run, replay]) {
    const camera = source.plan.historyAt!(time)!.camera
    for (const [i, tick] of [[1, 3], [2, 12], [3, 21]]) {
      const reading = camera.frames.find(([n]) => n === i)![1][0]!
      expect(reading.time + time).toBeCloseTo(tick / 180, 12)
    }
    for (let i = 0; i / 180 < time; i++) sameMotion(nominal, source.plan, i / 180)
    expect(source.plan.observedAt!(time - 1e-6).plan.req.deflection).toBeUndefined()
    expect(source.plan.observedAt!(time).plan.req.deflection!.data).toEqual(data[0].reaction!.observed)

    // Changing assist at 40 ms moves the physics grid. Tick 2 is now
    // captured four steps later. A new 50 ms cycle would be too late.
    const before = 0.04
    const shifted = switchField(source.plan, before, bumper, false, true, source.impacts)
    unchangedAtCut(source, shifted, before)
    const exposed = before + 4 / 180, due = exposed + latency
    const frames = shifted.plan.historyAt!(due)!.camera.frames
    expect(frames.find(([n]) => n === 2)![1][0]!.time + due).toBeCloseTo(exposed, 12)
    expect(shifted.plan.observedAt!(due - 1e-6).plan.req.deflection).toBeUndefined()
    expect(shifted.plan.observedAt!(due).plan.req.deflection!.hits[0].time).toBe(hit)

    // A different lineup at 106 ms cannot re-time the 66.7 ms image.
    const after = 0.106
    const edited = switchField(source.plan, after, () => [], false, false, source.impacts)
    unchangedAtCut(source, edited, after)
    const q = edited.plan
    expect(q.observedAt!(time - 1e-6).plan.req.deflection).toBeUndefined()
    expect(q.observedAt!(time).plan.req.deflection!.data).toEqual(data[0].reaction!.observed)
    expect(q.estimateAt!(time)!.tracks).toBeEmpty()
  }
}, 15000)

test('an out-of-range strike leaves the command alone and a lost cube stays lost across switches', () => {
  const p = pass(GRID - BUMPER)
  const { run, replay, data } = recorded(p, bumper)
  const nominal = observedDrive(p, bumper)!.plan
  const seen = 32 * framePeriod, time = seen + latency
  const f = run.plan.req.deflection!
  expect(f.lost).toBeTrue()
  expect(f.duration).toBeLessThan(seen)
  expect(data[0].reaction).toMatchObject({ seen, time, missing: true })
  expect(data[0].reaction!.observed).toBeEmpty()
  // The camera can only report an empty expected spot. Check every
  // prior image on the original trajectory before trusting the cutoff.
  for (let i = 1; i <= 32; i++) {
    const t = i * framePeriod
    expect(inView(run, t, p.incoming!.at(t).cargo)).toBe(t === seen)
    if (t < f.duration) expect(inView(run, t, f.at(t).cargo)).toBeFalse()
  }
  for (let i = 0; i / 180 < time; i++) sameMotion(nominal, run.plan, i / 180)
  for (const source of [run, replay]) {
    for (const cut of [1.57, 1.637]) {
      const edited = switchField(source.plan, cut, () => [], false, false, source.impacts)
      const q = edited.plan
      unchangedAtCut(source, edited, cut)
      // A 1.57 s edit puts the next tick six physics samples away.
      // A 1.637 s edit cannot change the already captured empty image.
      const due = cut < seen ? cut + 6 / 180 + latency : time
      expect(edited.stages[2].start).toBeCloseTo(due, 12)
      expect(q.observedAt!(due - 1e-6).plan.lostThrow).not.toBeTrue()
      expect(q.observedAt!(due).plan.lostThrow).toBeTrue()
      expect(q.req.deflection!.data).toEqual(f.data)
      expect(q.feedStart).toBe(p.feedStart)
      expect(q.grab).toBe(Infinity)
      expect(q.flight.scored).toBeFalse()
      expect(new Match().projected(q).points).toBe(0)
      expect(new FloorCubes().leaveThrow(q)).toBeUndefined()
      for (const t of [q.total, due, f.duration - 1e-6, 0, f.duration + 1e-6, cut]) {
        expect(q.sample(t).held).toBeFalse()
        expect(q.sample(t).cargo).toEqual(run.plan.sample(t).cargo)
        expect(q.observedAt!(t).plan.req.deflection).toBeUndefined()
      }
    }
  }
}, 15000)

test('a pass released during camera latency is private until a later image arrives', () => {
  const p = pass(GRID - BUMPER - 0.36, 0.1)
  const gate = (open: boolean) => (t: number) => {
    const u = open ? Math.max(0, Math.min(1, (t - 0.2) / 0.95)) : 0
    const d = 0.32 * u * u * (3 - 2 * u), v = 0.32 * 6 * u * (1 - u) / 0.95
    return [{ x: LOW_X + 0.22 + d, z: 4.8 - d, vx: v, vz: -v, yaw: 0 }]
  }
  const held = recorded(p, gate(false)), late = recorded(p, gate(true))
  const seen = 31 * framePeriod, empty = seen + latency
  const release = p.feedStart + 1.35 + 0.3 * draw(config.seed, 89)
  const cut = 1.587
  expect(seen).toBeLessThan(release)
  expect(release).toBeLessThan(cut)
  expect(cut).toBeLessThan(empty)
  expect(held.run.plan.feedStart).toBe(Infinity)
  expect(late.run.plan.feedStart).toBeCloseTo(release, 12)
  expect(late.data[0].reaction).toMatchObject({ seen, time: empty, missing: true })
  expect(held.data[0].reaction).toMatchObject({ seen, time: empty, withheld: p.feedStart })
  // The brake starts between physics samples. Its fifth camera tick
  // after 1.63 s lands on step 40, not on a restarted 20 Hz clock.
  const found = empty + 40 / 180, due = found + latency
  expect(late.data[1].reaction!.found).toBeTrue()
  expect(late.data[1].reaction!.seen + empty).toBeCloseTo(found, 12)
  expect(inView(late.run, seen, p.incoming!.at(seen - p.feedStart).cargo)).toBeTrue()
  for (const i of [4, 13, 22, 31, 40]) {
    const t = empty + i / 180
    expect(inView(late.run, t, late.run.plan.sample(t).cargo)).toBe(i === 40)
  }
  for (const key of ['run', 'replay'] as const) {
    const stop = held[key], fly = late[key]
    const edit = (a: Run) => switchField(a.plan, cut, () => [], false, false, a.impacts)
    const a = edit(stop), b = edit(fly)
    unchangedAtCut(stop, a, cut)
    unchangedAtCut(fly, b, cut)
    expect(a.plan.sample(cut).cargo).not.toEqual(b.plan.sample(cut).cargo)
    for (const r of [a, b]) {
      const issued = r.plan.observedAt!(cut).plan
      expect(issued.feedStart).toBeCloseTo(p.feedStart - cut, 12)
      expect(issued.req.throwElapsed).toBeCloseTo(cut - p.feedStart, 12)
      expect(issued.queuedAt).toBeUndefined()
      expect(issued.withheld).toBeUndefined()
      expect(r.plan.observedAt!(empty - 1e-6).plan.lostThrow).not.toBeTrue()
      expect(r.plan.observedAt!(empty).plan.lostThrow).toBeTrue()
    }
    for (const t of [due - 1e-6, empty, cut, release, seen, 0, found]) {
      sameMotion(a.plan, b.plan, t)
      sameMotion(fly.plan, late.run.plan, t)
    }
    expect(a.plan.feedStart).toBe(Infinity)
    expect(new FloorCubes().leaveThrow(a.plan)).toBeUndefined()
    expect(new Match().projected(a.plan).points).toBe(0)
    // Switch during the second image's journey, now mid-brake.
    const again = switchField(fly.plan, 1.87, () => [], false, false, fly.impacts)
    unchangedAtCut(fly, again, 1.87)
    for (const { plan: q } of [fly, b, again]) {
      expect(q.feedStart).toBeCloseTo(release, 12)
      expect(q.observedAt!(due - 1e-6).plan.feedStart).toBe(Infinity)
      expect(q.observedAt!(due).plan.req.throwElapsed).toBeCloseTo(due - release, 12)
      expect(q.sample(q.grab).held).toBeTrue()
      expect(q.flight.scored).toBeTrue()
      expect(new Match().projected(q).scores.has(idOf(p.c))).toBeTrue()
    }
  }
}, 20000)

test('a switch before release uses the feed time of the executed approach', () => {
  const { p, peers } = witness(witnesses[0])
  const run = checkRoute(p, peers)
  const cut = 0.2
  const changed = switchField(run.plan, cut, peers, true, true, run.impacts)
  const approach = changed.stages[1]
  expect(changed.stages.length).toBeGreaterThan(2)
  expect(run.plan.feedStart).toBeGreaterThan(cut)
  expect(changed.plan.feedStart).toBe(cut + approach.plan.feedStart)
  expect(changed.plan.sample(cut).q).toEqual(run.plan.sample(cut).q)
  expect(changed.plan.sample(changed.plan.grab).held).toBeTrue()
}, 30000)

test('an assist switch after impact keeps the measured hit and discards later shoves', () => {
  const tr = new Traffic(true)
  const raw = new Match().auto(defaults, startingBase(defaults))!
  const previous = checkRoute(raw, tr.world(), 0, false)
  const hit = previous.impacts!.first!
  const cut = hit.time + 0.125
  const run = switchField(previous.plan, cut, tr.world(), true, true, previous.impacts)
  expect(previous.impacts!.last!.time).toBeGreaterThan(cut)
  expect(run.impacts!.sample(hit.time - 0.001)!.last).toBeUndefined()
  expect(run.impacts!.sample(cut)!.last).toEqual(hit)
  expect(run.impacts!.sample(cut + 0.02)!.last).toEqual(hit)
  expect(run.impacts!.offsetAt(cut - 0.001)).toBe(previous.impacts!.offsetAt(cut - 0.001))
  // A fresh command can have a different tracking error at the exact
  // instant the driver switches it on, even with identical odometry.
  expect(run.impacts!.offsetAt(cut)).toBe(
    Math.max(previous.impacts!.offsetAt(cut), run.stages[1].response!.offsetAt(0)),
  )
  expect(run.impacts!.maxOffset).toBeLessThan(previous.impacts!.maxOffset)
})

test('restoring traffic beside a moving bumper keeps odometry until the next physics tick', () => {
  const tr = new Traffic(true)
  const raw = new Match().auto(defaults, startingBase(defaults))!
  const before = checkRoute(raw, tr.world(), 0, false)
  const t = before.impacts!.first!.time + 0.125
  const empty = new Traffic(false)
  empty.now = tr.timeAt(t)
  empty.start(before.plan, t)
  expect(empty.timeAt(t + 0.25)).toBeCloseTo(tr.timeAt(t + 0.25), 10)
  expect(empty.sample(t)).toBeUndefined()
  const clear = switchField(before.plan, t, () => [], false, false, before.impacts)
  const restored = switchField(clear.plan, t, tr.world(), false, false, clear.impacts)
  const atCut = restored.impacts!.sample(t)!
  expect(atCut.own).toEqual(before.impacts!.sample(t)!.own)
  expect(atCut.last).toBeUndefined()
  expect(restored.impacts!.first!.time).toBeCloseTo(t + 1 / 180, 10)
})

test('switching after a delayed chute call keeps the gravity feed moving', () => {
  const tr = new Traffic(true)
  const raw = plan(defaults, { mode: 'cycle', x: GRID - BUMPER, z: 0, yaw: 0 })
  const current = checkRoute(raw, tr.world())
  const feed = current.plan.feedStart,
    t = feed + 0.12
  const { plan: after } = switchField(current.plan, t, () => [], false, false, current.impacts)
  expect(after.feedStart).toBe(feed)
  expect(after.sample(t).q).toEqual(current.plan.sample(t).q)
  for (let i = t; i < current.plan.grab; i += 0.025) {
    current.plan
      .sample(i)
      .cargo.forEach((x, j) => expect(after.sample(i).cargo[j]).toBeCloseTo(x, 7))
  }
  expect(after.sample(after.grab).held).toBeTrue()
  expect(after.flight.scored).toBeTrue()
})

test('an ordinary pass stays editable from its first delivered image even if a later hit was planned', () => {
  const p = pass(-6)
  const { x, z } = p.incoming!.landing
  const destination = { ...config, row: 1 }
  // The recordings are identical through 0.8 s. In just one, the peer
  // then crosses the landing spot and strikes the resting cube.
  const roll = (crosses: boolean) => recorded(p, (t) => {
    const u = crosses ? Math.max(0, Math.min(1, (t - 0.8) / 1.2)) : 0
    const d = 1.8 * u * u * (3 - 2 * u), vz = 9 * u * (1 - u)
    return [{ x, z: z - 1.8 + d, vx: 0, vz, yaw: 0 }]
  })
  const clear = roll(false), struck = roll(true)
  expect(clear.run.plan.req.deflection).toBeUndefined()
  expect(struck.run.plan.req.deflection!.hits[0].time).toBeGreaterThan(0.8)
  const due = framePeriod + latency
  for (const source of [clear.run, struck.run, struck.replay]) {
    expect(inView(source, framePeriod, p.sample(framePeriod).cargo)).toBeTrue()
    const cut = 0.058
    const edited = switchField(source.plan, cut, () => [], false, false, source.impacts)
    expect(edited.plan.req.deflection).toBeUndefined()
    for (const q of [source.plan, edited.plan]) {
      expect(redirect(q, due - 1e-6, destination, 'cycle', true)).toBeNull()
      const change = redirect(q, due, destination, 'cycle', true)!
      expect(change.req.throwElapsed).toBeCloseTo(due, 12)
      expect(change.req.deflection).toBeUndefined()
    }
  }
}, 15000)

test('a hidden SF8 rebound remains on the field without leaking later hits into a new lineup', () => {
  const { p, peers } = witness(witnesses[1])
  const { run, data, replay } = recorded(p, peers)
  const { seen, time, missing, observed } = data[0].reaction!
  expect(missing).toBeTrue()
  expect(observed).toBeEmpty()
  expect(seen).toBe(43 / 20)
  expect(time).toBe(seen + latency)
  expect(inView(run, seen - framePeriod, p.incoming!.at(seen - framePeriod - p.feedStart).cargo)).toBeFalse()
  expect(inView(run, seen, p.incoming!.at(seen - p.feedStart).cargo)).toBeTrue()
  expect(inView(run, seen, run.plan.sample(seen).cargo)).toBeFalse()
  const [played, later] = run.plan.req.deflection!.hits
  expect(played.time + p.feedStart).toBeLessThan(seen)
  expect(later.time + p.feedStart).toBeGreaterThan(time)
  for (const source of [run, replay]) {
    const cut = seen + latency / 2
    const edited = switchField(source.plan, cut, () => [], false, false, source.impacts)
    unchangedAtCut(source, edited, cut)
    expect(edited.plan.req.deflection!.hits).toEqual([played])
    expect(edited.plan.sample(time + 0.2).cargo).not.toEqual(source.plan.sample(time + 0.2).cargo)
    for (const { plan: q } of [source, edited]) {
      expect(q.observedAt!(time - 1e-6).plan.lostThrow).not.toBeTrue()
      expect(q.observedAt!(time).plan.lostThrow).toBeTrue()
      expect(q.observedAt!(q.total).plan.req.deflection).toBeUndefined()
      expect(q.grab).toBe(Infinity)
      expect(q.flight.scored).toBeFalse()
      expect(new Match().projected(q).points).toBe(0)
    }
    const floor = new FloorCubes()
    expect(floor.moving(floor.leaveThrow(source.plan))).toBeTrue()
    expect(floor.dropped.size).toBe(1)
    for (const t of [source.plan.total, time, 0, cut, later.time + p.feedStart, seen]) {
      sameMotion(run.plan, source.plan, t)
      expect(source.plan.sample(t).cargo).toEqual(run.plan.sample(t).cargo)
      expect(source.impacts!.sample(t)).toEqual(run.impacts!.sample(t))
    }
  }
}, 20000)

test('a repeated deflection survives transfer with no tape, stale grip, or erased segment', () => {
  // Same throw, signal and SF8 epoch as the hidden rebound above. Start
  // near the player so 1414 can actually see the successive impacts.
  const { p: grid, peers } = witness(witnesses[1])
  const p = plan(grid.c, { ...grid.req, x: LOW_X, z: 2.1 })
  const { run, data, replay } = recorded(p, peers)
  const hits = replay.plan.req.deflection!.hits
  let known = 0
  for (const [i, record] of data.entries()) {
    if (!record.reaction) continue
    const { knownHits, seen, time, observed } = record.reaction
    const stage = replay.stages[i]
    const exposure = stage.start + seen
    const due = replay.stages[i + 1].start
    expect(time - seen).toBeCloseTo(latency, 12)
    expect(due).toBeCloseTo(exposure + latency, 12)
    expect(inView(replay, exposure, replay.plan.sample(exposure).cargo)).toBeTrue()
    const before = replay.plan.observedAt!(due - 1e-6).plan.req.deflection
    const after = replay.plan.observedAt!(due).plan.req.deflection!
    expect(knownHits).toBe(known)
    expect(before?.hits.length ?? 0).toBe(known)
    expect(after.data).toEqual(observed)
    // A rolling contact can update the landing without a new impact.
    // Count each distinct impulse once, only after its own exposure.
    for (const hit of after.hits.slice(known)) {
      expect(hit.time + p.feedStart).toBeLessThanOrEqual(exposure)
      expect(hit.time).toBeGreaterThan(hits[known - 1]?.time ?? 0)
      expect(hit).toEqual(hits[known++])
    }
  }
  expect(known).toBe(4)
  expect(data.length).toBeGreaterThan(3)
  expect(replay.impacts!.maxOffset).toBe(run.impacts!.maxOffset)
  expect(replay.impacts!.last).toEqual(run.impacts!.last)
  expect(replay.plan.req.deflection!.hits.length).toBeGreaterThan(1)
  for (const [i, s] of replay.stages.entries()) {
    expect(s.start).toBe(run.stages[i].start)
    expect(s.response!.maxOffset).toBe(run.stages[i].response!.maxOffset)
    expect(s.response!.offsetAt(s.plan.total)).toBe(s.response!.maxOffset)
    expect(s.response!.intents).toEqual(run.stages[i].response!.intents)
    if (i) {
      const previous = replay.stages[i - 1].plan
      expect(previous.flight.scored).toBeFalse()
      expect(previous.grab).toBe(Infinity)
      const begin = s.plan.sample(0),
        end = previous.sample(previous.total)
      expect(begin.held).toBeFalse()
      end.q.forEach((x, j) => expect(begin.q[j]).toBeCloseTo(x, 7))
      // The contact solver coalesces steady sliding over up to 6 ms.
      // Reintegrating across a new camera cutoff must stay within 0.02 mm.
      expect(Math.hypot(...end.cargo.map((x, j) => begin.cargo[j] - x))).toBeLessThan(0.00002)
      expect(
        Math.abs(rotation(replay.plan, s.start).dot(rotation(replay.plan, s.start - 0.000001))),
      ).toBeCloseTo(1, 6)
    }
  }
  for (let t = 0; t < run.plan.total; t += 0.025) {
    const a = run.plan.sample(t),
      b = replay.plan.sample(t)
    expect([a.q, a.cargo, a.roll, a.speed, a.held]).toEqual([b.q, b.cargo, b.roll, b.speed, b.held])
  }
  expect(replay.plan.flight.scored).toBeTrue()
  expect(replay.plan.sample(replay.plan.grab).held).toBeTrue()
}, 45000)
