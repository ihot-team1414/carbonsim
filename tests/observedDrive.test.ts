import { expect, test } from 'bun:test'
import { clearance, type Forecast } from '../src/2023/avoidance'
import { observedDrive, restoreContact, type ContactData } from '../src/2023/contacts'
import { DRIVE_ACCEL, defaults, extent, plan } from '../src/2023/motion'
import { fieldClear } from '../src/2023/navigation'
import { framePeriod, latency } from '../src/2023/perception'
import { onSlice, slice } from '../src/2023/physics'
import { packContact, unpackContact } from '../src/2023/trafficWorker'
import { Traffic } from '../src/2023/traffic'
import { Match } from '../src/2023/match'
import { courseAt } from '../src/2023/course'
import { switchField } from '../src/2023/switching'
import { expectNear } from './soloDrive'

const p = plan(
  { ...defaults, seed: 1414, row: 0, section: 1, col: 2 },
  { mode: 'score', x: -8.4, z: 2.13, yaw: 0 },
)
const turn = 0.48
const { q } = p.sample(turn + 1.05)
function crossing(side: number, lie = 0): Forecast {
  return (t) => {
    const u = Math.min(1, Math.max(0, t - turn))
    return [{ x: q[3], z: q[4] + side * 2.35 * u * u, yaw: 0, vx: lie, vz: side * 4.7 * u }]
  }
}

test('Auto cannot change its command until the first post-turn camera frame arrives', () => {
  const a = observedDrive(p, crossing(1))!
  const b = observedDrive(p, crossing(-1))!
  const observed = Math.ceil(turn / framePeriod) * framePeriod + latency
  for (let i = 0; i / 180 <= observed; i++) {
    expect(a.sample(i / 180)!.own).toEqual(b.sample(i / 180)!.own)
    expect(a.clock(i / 180)).toBe(b.clock(i / 180))
  }
  const past = (r: typeof a) => r.intents!.filter((v) => v.time < observed)
  expect(past(a)).toEqual(past(b))
  expect(a.intents).not.toEqual(b.intents)
  const projected = (r: typeof a, now: number) => {
    const line = courseAt(r.plan, now)!
    return Array.from({ length: 71 }, (_, i) => line.at((line.duration * i) / 70))
  }
  expect(projected(a, observed - 0.001)).toEqual(projected(b, observed - 0.001))
  expect(projected(a, observed + 0.35)).not.toEqual(projected(b, observed + 0.35))
  expect(projected(a, observed - 0.001)).toEqual(projected(b, observed - 0.001))
  let divergence = 0
  for (let t = observed; t < 2.5; t += 0.05) {
    const a1 = a.sample(t)!.own,
      b1 = b.sample(t)!.own
    divergence = Math.max(divergence, Math.hypot(a1.x - b1.x, a1.z - b1.z))
  }
  expect(divergence).toBeGreaterThan(0.08)
  for (const r of [a, b]) expect(r.aligned).toBeTrue()
})

test('a physically stationary blocker changes the driven line and the driver rejoins at the dock', () => {
  const world = crossing(0)
  let data!: ContactData
  const run = observedDrive(p, world, 0, true, (d) => (data = d))!
  const nominal = p.sample(turn + 1.05)
  expect(
    clearance({ x: nominal.q[3], z: nominal.q[4], yaw: nominal.yaw }, world(0)[0]),
  ).toBeLessThan(-0.7)
  let gap = Infinity,
    acc = 0,
    bend = 0
  for (let i = 1; i < data.frames.length; i++) {
    const a = data.frames[i - 1].own,
      b = data.frames[i].own
    const base = p.sample(data.times[i])
    gap = Math.min(gap, clearance(b, world(0)[0]))
    bend = Math.max(bend, Math.hypot(b.x - base.q[3], b.z - base.q[4]))
    acc = Math.max(acc, Math.hypot(b.vx - a.vx, b.vz - a.vz) / slice)
    if (!fieldClear(b.x, b.z, extent(b.yaw) - 0.03)) throw Error('field crossing at ' + i * slice)
  }
  expect(gap).toBeGreaterThan(0.015)
  // Tyres on carpet, with the ripple of their own contact.
  expect(acc).toBeLessThan(1.5 * DRIVE_ACCEL)
  expect(bend).toBeGreaterThan(1)
  expect(run.last).toBeUndefined()
  expectNear(run.plan.sample(run.plan.drop).q, p.robot(p.drop).q)
  expect(run.plan.flight.scored).toBeTrue()
  expect(run.plan.total).toBeLessThan(p.total + 4.5)
  const restored = restoreContact(p, unpackContact(structuredClone(packContact(data))))
  for (let t = run.plan.total; t > 0; t -= 0.066) {
    expect(restored.sample(t)).toEqual(run.sample(t))
    expect(restored.plan.sample(t).q).toEqual(run.plan.sample(t).q)
  }
})

test('the recording derivative is unavailable to the driver even when it contradicts the observed pose', () => {
  const a = observedDrive(p, crossing(1))!
  const b = observedDrive(p, crossing(1, -4.5))!
  expect(a.last).toBeUndefined()
  expect(b.last).toBeUndefined()
  expect(a.intents).toEqual(b.intents)
  expect(a.plan.total).toEqual(b.plan.total)
})

test('departure choice reads only historical exposures even for a mid-match start', () => {
  const tr = new Traffic(true)
  tr.now = 148.113
  const epochs: number[] = []
  const actual = tr.replay.at
  tr.replay.at = (time) => {
    if (time > tr.now - latency + 1e-9) throw Error('read future recording ' + time)
    epochs.push(time)
    return actual(time)
  }
  const route = tr.start(p, 0, new Match())
  expect(route.c).toEqual(p.c)
  expect(epochs.length).toBeGreaterThan(4)
  expect(Math.max(...epochs)).toBeLessThanOrEqual(tr.now - latency + 1e-9)
  expect(route.req.predict).toBeUndefined()
})

test('changing traffic keeps the driven prefix and wheel velocities, while dropping the old prediction', () => {
  const first = observedDrive(p, crossing(0))!
  const t = onSlice(1.28)
  const before = first.plan.sample(t)
  const switched = switchField(first.plan, t, () => [], false, false, first)
  const after = switched.plan.sample(t)
  for (let u = 0; u < t; u += 0.025) {
    expect(switched.plan.sample(u).q).toEqual(first.plan.sample(u).q)
    expect(switched.plan.sample(u).cargo).toEqual(first.plan.sample(u).cargo)
  }
  expect(after.q).toEqual(before.q)
  expect(after.yaw).toBe(before.yaw)
  expect(after.speed).toBe(before.speed)
  expect(switched.impacts?.sample(t)?.peers).toEqual([])
  expect(switched.plan.observedAt!(t + 0.1).intent).toBeUndefined()
  expect(switched.plan.sample(t + 0.5).q).not.toEqual(first.plan.sample(t + 0.5).q)
  expect(switched.plan.flight.scored).toBeTrue()
  expect(switched.plan.sample(switched.plan.free).held).toBeFalse()
  const next = switchField(switched.plan, t + 0.13, crossing(1), true, false, switched.impacts)
  expect(next.plan.sample(t + 0.13).q).toEqual(switched.plan.sample(t + 0.13).q)
  expect(next.plan.observedAt!(t + 0.14).intent).toBeUndefined()
  expect(next.plan.historyAt!(t + 0.14)!.camera.frames.length).toBeLessThan(3)
})
