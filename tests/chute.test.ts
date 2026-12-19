import { expect, test } from 'bun:test'
import { endBase } from '../src/2023/match'
import {
  blocked,
  BUMPER,
  CHUTE_PITCH,
  CONE_HEIGHT,
  defaults,
  FEED,
  feedPoint,
  HAND,
  LOW_Z,
  plan,
  RAD,
  REAR_ROLLER,
  ROLLER_RADIUS,
  startingBase,
  type Plan,
} from '../src/2023/motion'
import { recoverPiece } from '../src/2023/recovery'
import { rollerMotor } from '../src/2023/physics'

// Lower corner of the beveled rim against the rounded blue strip in scene.ts.
function trimGap({ cargo, roll }: ReturnType<Plan['sample']>) {
  const x = LOW_Z - cargo[2] + 0.1064 * Math.cos(roll)
  const y = cargo[1] - 0.1064 * Math.sin(roll)
  const dx = Math.max(0, Math.abs(x - 0.02) - 0.0115)
  const dy = Math.max(0, Math.abs(y - 0.683) - 0.006)
  return Math.hypot(dx, dy) - 0.006
}

test('the low cone starts under gravity before the short reach and seats at roller speed', () => {
  const p = plan(defaults, { mode: 'pickup', ...startingBase(defaults) })
  const start = p.sample(0),
    end = p.sample(p.grab)
  expect(start.cargo).toEqual(feedPoint(defaults, 1))
  expect(start.rollerAngle).toBe(0)
  const dt = 0.01
  const distance = (t: number) => Math.hypot(...p.sample(t).cargo.map((x, i) => x - start.cargo[i]))
  const t = p.intakeStart - 0.04
  const accel = (distance(t + dt) - 2 * distance(t) + distance(t - dt)) / dt ** 2
  expect(accel).toBeCloseTo(9.80665 * Math.sin(CHUTE_PITCH * RAD), 5)
  expect(p.sample(t).insertion).toBe(0)

  let previous = start,
    travel = 0,
    reach = 0,
    peak = 0,
    gap = Infinity
  for (let time = 0.001; time < p.total; time += 0.001) {
    const s = p.sample(time)
    for (let i = 0; i < 3; i++) travel += Math.abs(s.q[i] - previous.q[i])
    reach = Math.max(reach, s.f.mx - s.q[3])
    peak = Math.max(peak, p.forces(time).usage)
    gap = Math.min(gap, trimGap(s))
    expect(blocked(s.q, defaults, s.held)).toBe('')
    if (time < p.grab && s.insertion > 0) {
      const remaining = Math.hypot(...s.cargo.map((x, i) => x - end.cargo[i]))
      if (remaining < HAND - REAR_ROLLER)
        expect(s.rollerAngle * ROLLER_RADIUS).toBeCloseTo(FEED - remaining, 7)
    }
    previous = s
  }
  expect(end.held).toBeTrue()
  expect(p.grab).toBeLessThan(0.86)
  expect(p.total).toBeLessThan(1.36)
  expect(travel).toBeLessThan(125)
  expect(reach).toBeLessThan(0.71)
  expect(gap).toBeGreaterThan(0.001)
  expect(peak).toBeLessThanOrEqual(1)
})

test('a prepositioned wrist still receives the full slide from rest', () => {
  const p = plan(defaults, { mode: 'cycle', roundTrip: true })
  expect(p.intakeStart).toBe(0)
  expect(p.sample(0).cargo).toEqual(feedPoint(defaults, 1))
  expect(p.sample(0).rollerAngle).toBe(0)
  expect(p.sample(p.grab).held).toBeTrue()
})

test('a different push changes the arrival speed while the rollers match the tip', () => {
  const req = { mode: 'pickup' as const, ...startingBase(defaults) }
  const reference = plan(defaults, req)
  const speeds: number[] = []
  const cues: number[] = []
  // Include the fastest arrival from a million simulated deliveries.
  for (const seed of [625, 773, 1065, 1163, 1330, 1414, 2488, 736359]) {
    const c = { ...defaults, seed, feedError: 0 }
    const p = plan(c, req)
    expect(p.grab).toBeLessThan(reference.grab - 0.035)
    expect(p.capture!.contact).toBeGreaterThan(p.intakeStart)
    expect(p.sample(p.grab).held).toBeTrue()
    expect(p.sample(p.feedStart).cargo).toEqual(feedPoint(c, 1))
    expect(p.sample(p.feedStart).rollerAngle).toBe(0)
    const end = p.sample(p.grab).cargo
    const left = (t: number) => Math.hypot(...p.sample(t).cargo.map((x, i) => x - end[i]))
    const angle = (t: number) => p.sample(t).rollerAngle
    let a = p.intakeStart,
      b = p.grab
    for (let i = 0; i < 36; i++) {
      const t = (a + b) / 2
      if (left(t) > HAND - REAR_ROLLER) a = t
      else b = t
    }
    expect(a - p.intakeStart).toBeGreaterThanOrEqual(0.017)
    expect(a - p.intakeStart).toBeLessThanOrEqual(0.055)
    const dt = 0.00001
    const speed = (left(a - dt) - left(a)) / dt
    const tread = (ROLLER_RADIUS * (angle(a) - angle(a - dt))) / dt
    expect(tread).toBeCloseTo(speed, 2)
    expect((left(a) - left(a + dt)) / dt).toBeCloseTo(speed, 3)
    // A 10 ms display sample averages the last part of spin-up with
    // braking. Check the loaded motor immediately before first contact.
    const peak = rollerMotor(angle(a - 2 * dt), angle(a - dt), angle(a), dt, 'cone')
    expect(peak.usage).toBeLessThan(1)
    let gap = Infinity
    for (let t = p.feedStart; t < p.grab; t += 0.001) gap = Math.min(gap, trimGap(p.sample(t)))
    expect(gap).toBeGreaterThan(0.001)
    cues.push(p.feedStart)
    speeds.push(speed)
    const repeat = plan(c, req, structuredClone(p.prepared))
    expect(repeat.feedStart).toBe(p.feedStart)
    expect(repeat.sample(a).cargo).toEqual(p.sample(a).cargo)
    expect(repeat.sample(a).rollerAngle).toBe(angle(a))
  }
  expect(Math.max(...speeds) - Math.min(...speeds)).toBeGreaterThan(0.65)
  expect(Math.max(...cues) - Math.min(...cues)).toBeGreaterThan(0.14)
})

test('a strong push still drops a missed cone and leaves it for recovery', () => {
  const c = { ...defaults, seed: 736359, feedError: 0.32 }
  const p = plan(c, { mode: 'pickup', ...startingBase(c) })
  expect(p.missed).toBeTrue()
  expect(p.sample(p.grab).held).toBeFalse()
  const loose = p.sample(p.total)
  const r = plan(recoverPiece(p), { mode: 'pickup', ...endBase(p) })
  expect(r.sample(0).cargo).toEqual(loose.cargo)
  expect(r.sample(0).roll).toBe(loose.roll)
  expect(r.sample(r.grab).held).toBeTrue()
})

test('off-center cones clear the trim and bumper, then resume at their actual landing pose', () => {
  for (const sign of [-1, 1]) {
    const c = { ...defaults, feedError: sign * 0.32 }
    const p = plan(c, { mode: 'pickup', ...startingBase(c) })
    expect(p.missed).toBeTrue()
    for (let t = p.intakeStart; t < p.total; t += 0.001) {
      const s = p.sample(t)
      expect(trimGap(s)).toBeGreaterThan(0.001)
      const tip = s.cargo[2] - CONE_HEIGHT * Math.sin(s.roll) - 0.019 * Math.abs(Math.cos(s.roll))
      expect(tip - s.q[4] - BUMPER).toBeGreaterThan(0.015)
    }
    const r = plan(recoverPiece(p), { mode: 'pickup', ...endBase(p) })
    expect(r.sample(0).cargo).toEqual(p.sample(p.total).cargo)
    expect(r.sample(0).roll).toBe(p.sample(p.total).roll)
    expect(r.sample(r.grab).held).toBeTrue()
    const aligned = plan({ ...c, feedError: sign * 0.16 }, { mode: 'pickup', ...startingBase(c) })
    expect(aligned.sample(aligned.grab).held).toBeTrue()
  }
})
