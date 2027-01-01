import { expect, test } from 'bun:test'
import { ContactEscape, DockTracker } from '../src/2023/contactTracking'
import { FIELD_MAX_Z, FIELD_MIN_Z, stations } from '../src/2023/fieldLayout'
import { BumperRoll } from '../src/2023/glance'
import { BUMPER, PATH_ACCEL } from '../src/2023/kinematics'
import { defaults, plan } from '../src/2023/motion'
import { interval, Passing, type Intent } from '../src/2023/passing'
import { decisionPeriod } from '../src/2023/perception'

const dt = 1 / 180
const chassis = { half: BUMPER, mass: 52.6, yaw: 0, omega: 0 }

test('a sustained shove can warrant rail braking even on a slide, but separate taps cannot', () => {
  for (const side of [-1, 1]) {
    const rail = side < 0 ? FIELD_MIN_Z : FIELD_MAX_Z
    const own = { ...chassis, x: -4.02, z: rail - side * 1.95, vx: 3.32, vz: side * 3.1 }
    const pulse = { x: BUMPER, z: 0, yaw: 0, vx: 1, vz: own.vz, impulse: 2, dx: 0.04, dz: 0 }
    const roll = new BumperRoll()
    const held = new ContactEscape(),
      taps = new ContactEscape()
    for (let i = 0; i <= 18; i++) {
      held.record(i * dt, pulse)
      taps.record(i * dt, i % 9 === 0 ? pulse : undefined)
    }
    const now = 7 * decisionPeriod
    expect(taps.guide(now, own, dt, roll)).toBe(roll)
    expect(held.guide(now, { ...own, z: own.z - side }, dt, roll)).toBe(roll)
    expect(held.guide(now, { ...own, vz: side }, dt, roll)).toBe(roll)
    const guide = held.guide(now, own, dt, roll)!
    const wanted = { vx: 3.5, vz: side * 3.5 }
    const motor = guide.steer(own, wanted)
    expect(side * (motor.vz - own.vz)).toBeLessThan(0)
    expect(Math.hypot(motor.vx - own.vx, motor.vz - own.vz)).toBeLessThanOrEqual(
      PATH_ACCEL * dt + 1e-9,
    )
    expect(guide.steer(own, wanted)).toEqual(motor)
    expect(guide.steer(own, { vx: own.vx, vz: -side }).vz).toBe(-side)
    expect(held.guide(now + dt, undefined, dt, roll)).toBe(roll)
  }
})

test('a blocked offset may reuse a clear turn only when measured motion alone misses the guard', () => {
  const escape = new ContactEscape(),
    tracker = new DockTracker()
  const s = stations[0],
    now = 5 * decisionPeriod
  const own = { ...chassis, x: -2.205, z: 0.628, vx: 3.5, vz: 0.075 }
  const drift = { ...own, x: -2.553, z: 1.264, vx: 1.705, vz: 2.5 }
  const via = { x: 0.303, z: 0.643 }
  expect(escape.blockedReturn(now, own, drift, via)).toBeTrue()
  expect(escape.blockedReturn(now, own, { ...drift, vz: 0 }, via)).toBeFalse()
  const guard = { x: s.x, z: s.z + s.halfWidth }
  expect(escape.blockedReturn(now, own, drift, guard)).toBeFalse()
  const closing = { ...own, x: s.x - s.guardHalfLength - BUMPER - 0.02, z: guard.z - 0.26, vx: 2.3 }
  const back = { x: closing.x - 0.13, z: via.z }
  expect(escape.blockedReturn(now, closing, drift, back)).toBeFalse()
  tracker.resume(now, via)
  expect(tracker.steer(now + decisionPeriod / 2, own, [], drift)).toBe(via)
  tracker.resume(now, guard)
  expect(tracker.steer(now, own, [], drift)).not.toBe(guard)
})

test('a paused detour keeps its fresh tail and records a single cancellation when abandoned', () => {
  const pilot = new Passing(plan(defaults), 0)
  const time = 10 * decisionPeriod
  const knot = { x: -1.63, z: -0.86, vx: 1.7, vz: 2.5, t: 0, rate: 0 }
  const knots = Array.from({ length: 4 + Math.ceil(decisionPeriod / interval) }, () => knot)
  // Restore the unexpired tail left by the last successful planning decision.
  const intent: Intent = { time, progress: 0, goal: 0, knots }
  Object.assign(pilot, { current: intent })
  pilot.intents.push(intent)
  expect(pilot.abandonOffset(time + decisionPeriod, 0)).toBeFalse()
  const now = time + decisionPeriod + interval
  expect(pilot.offset(now).vz).toBe(knot.vz)
  expect(pilot.abandonOffset(now, 0)).toBeTrue()
  expect(pilot.offset(now)).toEqual({ x: 0, z: 0, vx: 0, vz: 0 })
  expect(pilot.rateAt(now)).toBeUndefined()
  expect(pilot.abandonOffset(now + dt, 0)).toBeFalse()
  expect(pilot.intents).toEqual([intent, { time: now, progress: 0, goal: 1, knots: [] }])
})
