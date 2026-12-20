import { expect, test } from 'bun:test'
import { Euler, Quaternion } from 'three'
import type { Forecast } from '../src/2023/avoidance'
import { contactReplay, observedDrive } from '../src/2023/contacts'
import { deflectedThrow, restoreDeflection } from '../src/2023/cubeThrow'
import { Match } from '../src/2023/match'
import {
  blocked,
  BUMPER,
  defaults,
  DRIVE_ACCEL,
  extent,
  FLOOR_X,
  GRID,
  laneZ,
  LOW_X,
  plan,
  type Plan,
} from '../src/2023/motion'
import { checkRoute, restoreRun, type Recording } from '../src/2023/rejoin'
import { fieldClear } from '../src/2023/navigation'
import { cameraRange, framePeriod, latency, visible } from '../src/2023/perception'
import { nextDelivery } from '../src/2023/variation'
import { reactToThrow, restoreThrow, trackCube, type ThrowHistory } from '../src/2023/throwTraffic'
import { packContact, unpackContact } from '../src/2023/trafficWorker'
import { sf8, witness, witnesses } from './throwFixtures'

function print(p: Plan, t: number) {
  const { bank, face, cargoYaw, roll } = p.sample(t)
  return new Quaternion()
    .setFromEuler(new Euler(0, face - cargoYaw, 0))
    .multiply(new Quaternion().setFromEuler(new Euler(bank, -face, roll, 'ZXY')))
    .multiply(new Quaternion(...p.printFrame!))
}

const gap = (a: number[], b: number[]) => Math.max(...a.map((v, i) => Math.abs(v - b[i])))
const velocity = (p: Plan, t: number, h: number) => {
  const a = p.sample(t),
    b = p.sample(t + h)
  return [...a.q.map((v, i) => (b.q[i] - v) / h), (b.yaw - a.yaw) / h]
}

function join(cut: Plan, next: Plan) {
  const t = cut.total
  const end = cut.sample(t),
    start = next.sample(0)
  expect(gap(end.q, start.q)).toBeLessThan(1e-7)
  expect(Math.abs(end.yaw - start.yaw)).toBeLessThan(1e-9)
  expect(Math.abs(end.rollerAngle - start.rollerAngle)).toBeLessThan(1e-8)
  expect(gap(velocity(cut, t, -1e-6), velocity(next, 0, 1e-6))).toBeLessThan(0.002)
  expect(gap(end.cargo, start.cargo)).toBeLessThan(1e-7)
  expect(Math.abs(print(cut, t).dot(print(next, 0)))).toBeCloseTo(1, 10)
  expect(start.held).toBeFalse()
  expect(next.feedStart).toBeCloseTo(cut.feedStart - cut.total, 11)
  expect(nextDelivery(next.c).seed).toBe(nextDelivery(cut.c).seed)
}
function measure(cut: Plan, next: Plan) {
  let peak = 0,
    accel = 0
  for (let i = 0; i * 0.005 < Math.min(next.total, next.grab); i++) {
    const t = 0.005 * i
    const s = next.sample(t),
      q = s.q
    if (blocked(q, next.c, false) || !fieldClear(q[3], q[4], extent(s.yaw)))
      throw Error('obstruction at ' + t)
    const dt = 0.001
    const a = t === 0 ? cut.sample(cut.total - dt).q : next.sample(t - dt).q
    const b = next.sample(t + dt).q
    accel = Math.max(accel, Math.hypot(a[3] + b[3] - 2 * q[3], a[4] + b[4] - 2 * q[4]) / (dt * dt))
    peak = Math.max(peak, next.forces(t).usage)
  }
  expect(accel).toBeLessThan(DRIVE_ACCEL + 0.001)
  expect(peak).toBeLessThan(1)
}

function inView(p: Plan, peers: Forecast, t: number, [x, , z]: number[]) {
  const { q, yaw } = p.sample(t)
  const own = { x: q[3], z: q[4], yaw }
  const range = Math.hypot(x - own.x, z - own.z)
  return { range, seen: visible({ own, peers: peers(t) }, { x, z }, range) }
}

// Keep all five original starts. Move only the chassis in the additional
// controls, preserving the release, peer clock and printed cube.
const rail = { x: FLOOR_X, z: 4.8 }
const station = { x: LOW_X, z: 2.1 }
function approach(index: number, base?: { x: number; z: number }) {
  const { p, peers } = witness(witnesses[index])
  return { p: base ? plan(p.c, { ...p.req, ...base }) : p, peers }
}

for (const [i, tick, missing, base] of [
  [0, 44, false], [1, 36, true], [2, 29, true], [3, 31, false], [4, 31, true],
  [1, 12, true, { x: -7, z: 4.8 }], // In range, but masked by 870.
  [1, 12, false, station], [2, 29, false, rail], [4, 7, false, rail],
] as const) {
  const w = witnesses[i]
  const view = base ? 'nearby' : 'from the grid'
  test(`SF8 ${w.name} ${view} sees a ${missing ? 'missing cube' : 'rebound'}`, () => {
    const { p, peers } = approach(i, base)
    expect(p.feedStart).toBe(w.signal)
    let last = -Infinity
    const r = reactToThrow(p, (t) => {
      if (t < 0) throw Error('negative lap time')
      last = Math.max(t, last)
      return peers(t)
    })!
    const { interrupted: cut, record, request } = r
    const f = restoreDeflection(record.physical ?? record.observed)
    const hit = f.hits[0]
    expect(sf8.teams[hit.index + 1].team).toBe([6329, 870, 870, 870, 125][i])
    expect(hit.time).toBeCloseTo([1.974355, 0.32065, 0.99064, 1.51266, 0.072362][i], 4)
    expect(cut.total - p.feedStart - hit.time).toBeGreaterThanOrEqual(latency)
    expect(cut.total - record.seen).toBeCloseTo(latency, 12)
    expect(record.seen / framePeriod).toBeCloseTo(Math.round(record.seen / framePeriod), 10)
    expect(last).toBeLessThanOrEqual(record.time)
    expect(record.seen).toBeCloseTo(tick * framePeriod, 12)
    expect(record.withheld).toBeUndefined()
    expect(record.knownHits).toBe(0)
    expect(cut.phases.at(-1)!.end).toBe(cut.total)
    expect(cut.grab).toBe(Infinity)
    expect(cut.settled).toBe(Infinity)
    expect(cut.flight.scored).toBeFalse()
    expect(cut.capture).toBeUndefined()
    const board = new Match()
    board.record(cut)
    expect(board.scores.size).toBe(0)
    expect(cut.feedStart).toBe(p.feedStart)
    expect(request.throwSeed).toBe(p.req.throwSeed)
    expect(request.predict).toBeUndefined()
    // Independently solve the actual contact for verification only.
    const actual = deflectedThrow(w.seed, (age) => peers(p.feedStart + age), p.grab - p.feedStart)!
    expect(f.hits).toEqual(actual.hits.filter((h) => p.feedStart + h.time <= cut.total))
    if (i === 1 && !base) expect(actual.hits).toHaveLength(3)
    const first = Math.ceil((p.feedStart + hit.time + 0.02) / framePeriod)
    for (let j = first; j <= tick; j++) {
      const t = j * framePeriod
      const expected = inView(p, peers, t, p.incoming!.at(t - p.feedStart).cargo)
      const body = inView(p, peers, t, actual.at(t - p.feedStart).cargo)
      expect(expected.seen).toBe(j === tick)
      expect(body.seen).toBe(j === tick && !missing)
      if (base) expect(body.range).toBeLessThan(cameraRange)
    }
    if (missing) {
      expect(record.missing).toBeTrue()
      expect(record.observed).toHaveLength(0)
      expect(record.physical).toBeInstanceOf(Float64Array)
      expect(request.deflection).toBeUndefined()
      expect(r.newHits).toEqual([])
    } else {
      expect(record.missing).toBeUndefined()
      expect(request.deflection!.hits).toEqual([hit])
      expect(p.feedStart + hit.time).toBeLessThanOrEqual(record.seen)
      expect(r.newHits).toEqual([hit])
    }
    const actualQ = new Quaternion(...actual.printFrame(0))
    for (const t of [
      0,
      cut.total,
      p.feedStart + hit.time - 0.005,
      p.feedStart + hit.time,
      p.feedStart + hit.time + 0.01,
      cut.total - 0.02,
      0,
    ]) {
      const a = p.sample(t),
        b = cut.sample(t)
      expect(b.q).toEqual(a.q)
      expect(b.yaw).toBe(a.yaw)
      expect(b.rollerAngle).toBe(a.rollerAngle)
      expect(b.held).toBeFalse()
      const real = actual.at(t - p.feedStart)
      expect(gap(b.cargo, real.cargo)).toBeLessThan(1e-6)
      const orient = new Quaternion(...real.quaternion).multiply(actualQ)
      expect(Math.abs(orient.dot(print(cut, t)))).toBeCloseTo(1, 8)
      if (t < p.feedStart + hit.time) expect(b.cargo).toEqual(a.cargo)
    }
    // Attempts to read any newer world point, command or route fail the test.
    const guarded: Plan = {
      ...p,
      req: {
        ...p.req,
        predict: () => {
          throw Error('old prediction')
        },
      },
      sample(t) {
        if (t > record.time) throw Error('future physical command')
        return p.sample(t)
      },
    }
    const again = reactToThrow(guarded, (t) => {
      if (t > record.time) throw Error('future peer')
      return peers(t)
    })!
    expect(again.record).toEqual(record)
    const buffers = [again.record.observed.buffer]
    if (again.record.physical) buffers.push(again.record.physical.buffer)
    const packet = structuredClone(again.record, { transfer: buffers })
    const restored = restoreThrow(guarded, packet)
    expect(restored.interrupted.sample(record.time).cargo).toEqual(cut.sample(record.time).cargo)
    expect(restored.newHits).toEqual(r.newHits)
    if (missing) {
      expect(restored.request.deflection).toBeUndefined()
      expect(restored.interrupted.req.deflection!.hits).toEqual(f.hits)
      return
    }
    const next = r.resume(plan(p.c, request))
    join(cut, next)
    measure(cut, next)
    expect(next.missed).toBeFalse()
    expect(next.capture?.caught).toBeTrue()
    expect(next.sample(next.grab - 0.00001).held).toBeFalse()
    expect(next.sample(next.grab).held).toBeTrue()
    const follow = restored.resume(plan(p.c, restored.request, next.prepared))
    join(restored.interrupted, follow)
    expect(follow.sample(0.05).q).toEqual(next.sample(0.05).q)
    expect(follow.sample(0.05).cargo).toEqual(next.sample(0.05).cargo)
    expect(follow.printFrame).toEqual(next.printFrame)
  })
}

test('worker-restored world resumes at the next, distinct strike', () => {
  const { p, peers } = witness(witnesses[0])
  const first = reactToThrow(p, peers)!
  const packet = structuredClone(first.record, { transfer: [first.record.observed.buffer] })
  const restored = restoreThrow(p, packet, (t) => {
    if (t > packet.time) throw Error('old lap read past detection')
    return peers(t)
  })
  const run = restored.resume(plan(p.c, restored.request))
  const later = reactToThrow(run, (t) => peers(packet.time + t), restored.history)!
  expect(later.request.deflection!.hits.length).toBe(2)
  expect(later.request.deflection!.hits[1].time).toBeCloseTo(2.168355, 5)
  expect(reactToThrow(run, () => [], restored.history)).toBeUndefined()
  expect(reactToThrow(run, () => [])).toBeUndefined()
  const dt = 1 / 360
  expect(gap(run.sample(-dt).q, restored.interrupted.sample(packet.time - dt).q)).toBeLessThan(
    1e-10,
  )
  const v = velocity(run, -dt, 2 * dt)
  expect(Math.abs(Math.hypot(v[3], v[4]) - run.sample(0).speed)).toBeLessThan(0.025)
})

test('a strike at the end of tracking keeps physics running through camera latency', () => {
  trackingStrike(1)
})

test('the same late strike from the far side exposes the rebound for redirection', () => {
  trackingStrike(-1)
})

function trackingStrike(side: 1 | -1) {
  const { p, peers } = witness(witnesses[0])
  const first = reactToThrow(p, peers)!
  const waiting = first.resume(trackCube(p, first.request))
  // A second bumper reaches the resting cube 35 ms before the empty
  // withdrawal would end. It keeps moving while the image is in transit.
  const hit = waiting.total - 0.035
  const { cargo: [x], cargoYaw: yaw } = waiting.sample(hit)
  const width = 0.039 + 0.082 * (Math.abs(Math.cos(yaw)) + Math.abs(Math.sin(yaw)))
  const crossing = (t: number) => [{
    x: x + side * (width + 0.41 - 2 * Math.min(t - hit, 0.2)),
    z: 4.8, vx: t < hit + 0.2 ? -2 * side : 0, vz: 0, yaw: 0,
  }]
  const records: Recording[] = []
  const run = checkRoute(waiting, crossing, 0, true, (items) => records.push(...items))
  const [cut, next] = run.stages
  const seen = Math.ceil((hit + 0.02) / framePeriod) * framePeriod
  const time = seen + latency
  expect(time).toBeGreaterThan(waiting.total)
  const reaction = records[0].reaction!
  expect(seen).toBe(0.75)
  expect(time).toBe(0.83)
  expect(reaction.seen).toBe(seen)
  expect(reaction.time).toBe(time)
  expect(cut.plan.total).toBe(time)
  expect(cut.plan.phases.at(-1)!.end).toBe(time)
  expect(records[0].contact!.frames).toHaveLength(Math.ceil(time * 180) + 1)
  expect(cut.response!.sample(time)!.peers[0].x).toBeCloseTo(crossing(time)[0].x, 10)
  const body = cut.plan.req.deflection!
  expect(body.hits).toHaveLength(2)
  expect(body.hits[0]).toEqual(first.newHits[0])
  expect(body.hits[1].time + waiting.feedStart).toBeCloseTo(hit, 5)
  const expected = inView(cut.plan, crossing, seen, waiting.sample(seen).cargo)
  const actual = inView(cut.plan, crossing, seen, cut.plan.sample(seen).cargo)
  expect(expected.seen).toBeTrue()
  expect(actual.range).toBeLessThan(cameraRange)
  expect(actual.seen).toBe(side === -1)
  expect(side * (cut.plan.sample(time).cargo[0] - cut.plan.sample(seen).cargo[0])).toBeLessThan(0)
  expect(run.plan.observedAt!(time - 1e-6).plan.req.deflection!.hits).toHaveLength(1)
  expect(next.start).toBe(time)
  expect(next.response!.sample(0)!.peers).toEqual(cut.response!.sample(time)!.peers)
  join(cut.plan, next.plan)
  const issued = run.plan.observedAt!(time).plan
  if (side === 1) {
    expect(reaction.missing).toBeTrue()
    expect(reaction.observed).toHaveLength(0)
    expect(body.data).toEqual(reaction.physical!)
    expect(issued.req.deflection).toBeUndefined()
    expect(run.plan.lostThrow).toBeTrue()
    expect(run.plan.flight.scored).toBeFalse()
  } else {
    expect(reaction.missing).toBeUndefined()
    expect(issued.req.deflection!.hits).toEqual(body.hits)
  }

  const packet = structuredClone(records.map(({ contact, ...r }) => ({
    ...r, contact: contact && packContact(contact),
  })))
  const replay = restoreRun(waiting, packet.map(({ contact, ...r }) => ({
    ...r, contact: contact && unpackContact(contact),
  })))
  for (const t of [time, hit, waiting.total, time - 0.001, time + 0.001, hit]) {
    expect(replay.plan.sample(t).cargo).toEqual(run.plan.sample(t).cargo)
    expect(replay.plan.sample(t).q).toEqual(run.plan.sample(t).q)
    expect(replay.impacts!.sample(t)).toEqual(run.impacts!.sample(t))
  }
}

test('a clear throw leaves the command alone and an absent piece skips collision checks', () => {
  const { p } = witness(witnesses[0])
  const sample = p.sample
  expect(
    reactToThrow(p, (t) => {
      if (t < p.feedStart || t > p.grab + 1e-10) throw Error('outside exposure')
      return []
    }),
  ).toBeUndefined()
  expect(p.sample).toBe(sample)
  const noPeers = () => {
    throw Error('no exposure for this delivery')
  }
  expect(reactToThrow({ ...p, incoming: undefined }, noPeers)).toBeUndefined()
})

test('the fixed overhead arc stays calibrated until a bumper wakes the resting cube', () => {
  const p = plan(
    { ...defaults, seed: 0, toss: true, piece: 'cube', distance: 0.8, col: 1, section: 1 },
    { mode: 'cycle', x: GRID - BUMPER, z: laneZ(1, 2), yaw: 0 },
  )
  expect(reactToThrow(p, () => [])).toBeUndefined()
  const {
    duration,
    landing: { x, z },
  } = p.incoming!
  const hit = p.feedStart + duration + 0.07
  const contactX = x - 0.41 - 0.121
  const { plan: run } = checkRoute(p, (t) => {
    // Start inside the rear wall, even during camera pre-roll. Accelerate
    // at 4 m/s² for half a second, then cruise at 2 m/s for the last 4 m.
    if (t < hit - 2) {
      const dt = Math.max(0, t - (hit - 2.5))
      return [{ x: contactX - 4.5 + 2 * dt ** 2, z, yaw: 0, vx: 4 * dt, vz: 0 }]
    }
    const offset = 2 * Math.min(0.03, t - hit)
    return [{ x: contactX + offset, z, yaw: 0, vx: t < hit + 0.03 ? 2 : 0, vz: 0 }]
  })
  expect(run.feedStart).toBe(p.feedStart)
  expect(run.req.deflection!.hits[0].time).toBeCloseTo(hit - p.feedStart, 5)
  for (let t = 0; t < hit; t += 0.01) expect(run.sample(t).cargo).toEqual(p.sample(t).cargo)
  expect(run.req.deflection!.landing.x).toBeGreaterThan(x + 0.6)
  expect(run.grab).toBeGreaterThan(hit)
  expect(run.sample(run.grab).held).toBeTrue()
  expect(run.flight.scored).toBeTrue()
})

// The grid view of 1416/17 sees only an absence. The near pulley
// control gives four distinct, visible impacts on a single throw.
for (const [index, count, base] of [[0, 2], [4, 4, rail], [3, 1]] as const)
  test('follow physical corrections through capture ' + witnesses[index].name, () => {
    const original = approach(index, base)
    let p = original.p
    let history: ThrowHistory | undefined
    let elapsed = 0
    const strikes: number[] = []
    let seen = 0
    for (let i = 0; i < 12; i++) {
      const start = elapsed
      let open = true
      const r = reactToThrow(
        p,
        (t) => {
          if (t < 0 || !open) throw Error('re-reading an old replay')
          return original.peers(t + start)
        },
        history,
      )
      open = false
      if (!r) break
      const flight = r.request.deflection!
      expect(flight.hits.length).toBeGreaterThanOrEqual(seen)
      expect(r.newHits).toEqual(flight.hits.slice(seen))
      for (const h of r.newHits) {
        expect(h.time).toBeGreaterThan(strikes.at(-1) ?? 0)
        strikes.push(h.time)
      }
      seen = flight.hits.length
      history = r.history
      const next = r.resume(plan(p.c, r.request))
      join(r.interrupted, next)
      if (!history) throw Error('A visible strike must retain its history.')
      if (history.pending) {
        // A hit still in transit changes the rendered cube, not the
        // currently requested grip, route clock or intended target.
        const believed = plan(p.c, r.request)
        expect(next.grab).toBe(believed.grab)
        expect(next.total).toBe(believed.total)
        expect(next.req.deflection).toBe(r.request.deflection)
        expect(next.sample(latency + framePeriod).held).toBeFalse()
      }
      elapsed += r.record.time
      p = next
    }
    expect(strikes).toHaveLength(count)
    expect(p.capture?.caught).toBeTrue()
    expect(p.sample(p.grab).held).toBeTrue()
    const full = deflectedThrow(
      p.c.seed!,
      (age) => original.peers(original.p.feedStart + age),
      elapsed + p.grab - original.p.feedStart,
    )!
    expect(gap(p.incoming!.at(Infinity).cargo, full.at(Infinity).cargo)).toBeLessThan(0.00001)
    expect(p.req.deflection!.hits.length).toBe(full.hits.length)
    expect(p.feedStart + elapsed).toBeCloseTo(original.p.feedStart, 10)
    expect(p.flight.scored).toBeTrue()
  })

test('SF8 1416/17 near the station delivers four visible 870 strikes on one camera clock', () => {
  const { p, peers } = approach(1, station)
  const records: Recording[] = []
  const { plan: run, stages } = checkRoute(p, peers, 0, true, (r) => records.push(...r))
  const times = [0.545205, 2.270555, 2.465555, 3.498555]
  let known = 0
  for (const [i, { reaction }] of records.entries()) {
    if (!reaction) continue
    const { start, plan: cut, command, response } = stages[i]
    const { seen, time } = reaction
    const tick = Math.floor((start + seen) / framePeriod + 1e-9)
    expect(seen).toBeCloseTo(Math.ceil((tick * framePeriod - start) * 180 - 1e-9) / 180, 11)
    expect(time - seen).toBeCloseTo(latency, 12)
    const at: Forecast = (t) => response!.sample(t)!.peers
    expect(inView(cut, at, seen, command.incoming!.at(seen - cut.feedStart).cargo).seen).toBeTrue()
    expect(inView(cut, at, seen, cut.sample(seen).cargo).seen).toBeTrue()
    expect(reaction.missing).toBeUndefined()
    expect(reaction.knownHits).toBe(known)
    const hits = restoreDeflection(reaction.observed).hits
    const before = run.observedAt!(start + time - 1e-6).plan
    expect(before.req.deflection?.hits.length ?? 0).toBe(known)
    for (const hit of hits.slice(known)) {
      expect(sf8.teams[hit.index + 1].team).toBe(870)
      expect(p.feedStart + hit.time).toBeCloseTo(times[known], 5)
      expect(p.feedStart + hit.time).toBeLessThanOrEqual(start + seen)
      known++
    }
    expect(run.observedAt!(start + time).plan.req.deflection!.hits).toEqual(hits)
  }
  expect(known).toBe(times.length)
  expect(run.feedStart).toBe(p.feedStart)
  expect(run.sample(run.grab - 1e-6).held).toBeFalse()
  expect(run.sample(run.grab).held).toBeTrue()
  expect(run.flight.scored).toBeTrue()
}, 45000)

test('world truth during latency is visible in playback only', () => {
  const { p } = witness(witnesses[0])
  const { x, z } = p.incoming!.landing
  const yaw = p.incoming!.at(Infinity).cargoYaw
  const extent = 0.039 + 0.082 * (Math.abs(Math.cos(yaw)) + Math.abs(Math.sin(yaw)))
  const at = p.feedStart + 2.01
  const peers = (until: number) => (time: number) => [
    {
      x: x + extent + 0.41 - 2.1 * Math.min(time - at, until - at),
      z,
      yaw: 0,
      vx: time < until ? -2.1 : 0,
      vz: 0,
    },
  ]
  const continued = reactToThrow(p, peers(at + 0.4))!
  const stop = reactToThrow(p, peers(continued.record.seen + 0.001))!
  expect(continued.record.observed).toEqual(stop.record.observed)
  expect(continued.record.time).toBe(stop.record.time)
  expect(continued.request.brake!.final).toEqual(stop.request.brake!.final)
  const a = plan(p.c, continued.request),
    b = plan(p.c, stop.request)
  expect(a.prepared.key).toBe(b.prepared.key)
  expect(continued.history?.pending).toBeTrue()
  expect(continued.record.physical).toBeDefined()
  expect(continued.interrupted.sample(continued.record.time).cargo).not.toEqual(
    stop.interrupted.sample(stop.record.time).cargo,
  )
  const packet = structuredClone(continued.record)
  const restored = restoreThrow(p, packet)
  join(restored.interrupted, restored.resume(a))
  const real = restoreDeflection(packet.physical!)
  expect(restoreDeflection(packet.observed).hits.length).toBe(1)
  expect(real.hits.length).toBe(2)
  expect(real.hits[1].time + p.feedStart).toBeGreaterThan(packet.seen)
  expect(real.hits[1].time + p.feedStart).toBeLessThanOrEqual(packet.time)
})

test('uses the solved bumper frames', () => {
  const { p, peers } = witness(witnesses[3])
  const impacts = contactReplay(p, peers)!
  expect(impacts).toBeTruthy()
  const r = reactToThrow(impacts.plan, (t) => impacts.sample(t)?.peers ?? peers(t))!
  expect(r.interrupted.sample(r.record.time).q).toEqual(impacts.plan.sample(r.record.time).q)
  join(r.interrupted, r.resume(plan(p.c, r.request)))
})

test('a strike just before first touch cancels the grip, while a secured cube keeps centering', () => {
  const field = witness(witnesses[0]).p
  const { x, z } = field.incoming!.landing
  const yaw = field.incoming!.at(Infinity).cargoYaw
  const extent = 0.039 + 0.082 * (Math.abs(Math.cos(yaw)) + Math.abs(Math.sin(yaw)))
  const touch = field.capture!.contact
  expect(touch).toBeGreaterThan(field.intakeStart)
  expect(touch).toBeLessThan(field.grab - 0.1)
  const strike = (time: number) => reactToThrow(field, (t) => [
    {
      x: x + extent + 0.41 - 2.1 * Math.min(t - time, 0.042),
      z,
      yaw: 0,
      vx: t < time + 0.042 ? -2.1 : 0,
      vz: 0,
    },
  ])
  expect(strike(touch + 0.025)).toBeUndefined()
  expect(field.sample(field.grab).held).toBeTrue()
  const late = strike(touch - 0.012)!
  const cut = late.interrupted
  const contact = late.newHits[0].time + field.feedStart
  expect(late.record.pocket).toBeDefined()
  expect(gap(cut.sample(contact - 1e-6).cargo, cut.sample(contact + 1e-6).cargo)).toBeLessThan(
    0.00001,
  )
  expect(Math.abs(print(cut, contact - 1e-6).dot(print(cut, contact + 1e-6)))).toBeCloseTo(1, 8)
  expect(cut.sample(contact - 1e-6).cargo).toEqual(field.sample(contact - 1e-6).cargo)
  expect(contact).toBeLessThan(touch)
  expect(cut.total).toBeGreaterThan(touch)
  expect(cut.total).toBeGreaterThanOrEqual(contact + latency)
  expect(cut.sample(cut.total).held).toBeFalse()
  expect(cut.grab).toBe(Infinity)
  join(cut, late.resume(plan(field.c, late.request)))
})

test('measured drive keeps its speed across the first physical derivative', () => {
  const { p, peers } = witness(witnesses[3])
  const before = observedDrive(p, peers)
  const physical = before?.plan ?? p
  const r = reactToThrow(physical, (t) => before?.sample(t)?.peers ?? peers(t))!
  const next = r.resume(plan(p.c, r.request))
  join(r.interrupted, next)
  const after = observedDrive(next, (t) => peers(r.record.time + t))
  const speed = (after?.plan ?? next).sample(0).speed
  expect(speed).toBeGreaterThan(1)
  expect(Math.abs(speed - next.sample(0).speed)).toBeLessThan(0.025)
})
