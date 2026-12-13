import { expect, test } from 'bun:test'
import { Euler, Quaternion } from 'three'
import { contactReplay, observedDrive } from '../src/contacts'
import { deflectedThrow, restoreDeflection } from '../src/cubeThrow'
import { Match } from '../src/match'
import {
  blocked,
  BUMPER,
  defaults,
  DRIVE_ACCEL,
  extent,
  GRID,
  laneZ,
  plan,
  type Plan,
} from '../src/motion'
import { checkRoute } from '../src/rejoin'
import { fieldClear } from '../src/navigation'
import { framePeriod, latency } from '../src/perception'
import { nextDelivery } from '../src/variation'
import { reactToThrow, restoreThrow, type ThrowHistory } from '../src/throwTraffic'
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

for (const [i, w] of witnesses.entries())
  test('delayed first strike on SF8 ' + w.name, () => {
    const { p, peers } = witness(w)
    let last = -Infinity
    const r = reactToThrow(p, (t) => {
      if (t < 0) throw Error('negative lap time')
      last = Math.max(t, last)
      return peers(t)
    })!
    const { interrupted: cut, record, request } = r
    const f = request.deflection!,
      hit = f.hits[0]
    expect(sf8.teams[hit.index + 1].team).toBe([6329, 870, 870, 870, 125][i])
    expect(hit.time).toBeCloseTo([1.974355, 0.32065, 0.99064, 1.51266, 0.072362][i], 4)
    expect(cut.total - p.feedStart - hit.time).toBeGreaterThanOrEqual(latency)
    expect(cut.total - record.seen).toBeCloseTo(latency, 12)
    expect(record.seen / framePeriod).toBeCloseTo(Math.round(record.seen / framePeriod), 10)
    expect(last).toBeLessThanOrEqual(record.time)
    expect(f.hits.length).toBe(1)
    expect(f.hits.every((h) => p.feedStart + h.time <= record.seen)).toBeTrue()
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
    const next = r.resume(plan(p.c, request))
    join(cut, next)
    measure(cut, next)
    expect(next.missed).toBeFalse()
    expect(next.capture?.caught).toBeTrue()
    expect(next.sample(next.grab - 0.00001).held).toBeFalse()
    expect(next.sample(next.grab).held).toBeTrue()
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
    const follow = restored.resume(plan(p.c, restored.request, next.prepared))
    join(restored.interrupted, follow)
    expect(restored.interrupted.sample(record.time).cargo).toEqual(cut.sample(record.time).cargo)
    expect(follow.sample(0.05).q).toEqual(next.sample(0.05).q)
    expect(follow.sample(0.05).cargo).toEqual(next.sample(0.05).cargo)
    expect(follow.printFrame).toEqual(next.printFrame)
  })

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
  const { plan: run } = checkRoute(p, (t) => [
    {
      x: x - 0.41 - 0.121 + 2 * Math.min(0.03, t - hit),
      z,
      yaw: 0,
      vx: t < hit + 0.03 ? 2 : 0,
      vz: 0,
    },
  ])
  expect(run.feedStart).toBe(p.feedStart)
  expect(run.req.deflection!.hits[0].time).toBeCloseTo(hit - p.feedStart, 5)
  for (let t = 0; t < hit; t += 0.01) expect(run.sample(t).cargo).toEqual(p.sample(t).cargo)
  expect(run.req.deflection!.landing.x).toBeGreaterThan(x + 0.6)
  expect(run.grab).toBeGreaterThan(hit)
  expect(run.sample(run.grab).held).toBeTrue()
  expect(run.flight.scored).toBeTrue()
})

for (const index of [0, 1, 3])
  test('follow physical corrections through capture ' + witnesses[index].name, () => {
    const original = witness(witnesses[index])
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
    expect(strikes.length).toBe([2, 3, 0, 1][index])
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
  expect(continued.history.pending).toBeTrue()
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

test('strike during actual roller centering revokes the nominal grip without a jump', () => {
  const field = witness(witnesses[0]).p
  const { x, z } = field.incoming!.landing
  const yaw = field.incoming!.at(Infinity).cargoYaw
  const extent = 0.039 + 0.082 * (Math.abs(Math.cos(yaw)) + Math.abs(Math.sin(yaw)))
  const time = field.grab - 0.035
  const late = reactToThrow(field, (t) => [
    {
      x: x + extent + 0.41 - 2.1 * Math.min(t - time, 0.042),
      z,
      yaw: 0,
      vx: t < time + 0.042 ? -2.1 : 0,
      vz: 0,
    },
  ])!
  const cut = late.interrupted
  const contact = late.newHits[0].time + field.feedStart
  expect(late.record.pocket).toBeDefined()
  expect(gap(cut.sample(contact - 1e-6).cargo, cut.sample(contact + 1e-6).cargo)).toBeLessThan(
    0.00001,
  )
  expect(Math.abs(print(cut, contact - 1e-6).dot(print(cut, contact + 1e-6)))).toBeCloseTo(1, 8)
  expect(cut.sample(contact - 1e-6).cargo).toEqual(field.sample(contact - 1e-6).cargo)
  expect(cut.total).toBeGreaterThan(field.grab)
  expect(field.sample(cut.total).held).toBeTrue()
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
