import { expect, test } from 'bun:test'
import { clearance } from './approachGeometry'
import { cleanDrive } from '../tools/armTiming'
import { toolFront } from '../src/2023/approach'
import { createCapture, MAX_FEED_ERROR } from '../src/2023/capture'
import { Compliance } from '../src/2023/compliance'
import { observedDrive, restoreContact, type ContactData } from '../src/2023/contacts'
import { gripFrame, rollerContact } from '../src/2023/intake'
import { BUMPER, jointTime, type Pose } from '../src/2023/motion'
import { Passing } from '../src/2023/passing'
import { dynamics } from '../src/2023/physics'
import { ReachGuard } from '../src/2023/reachGuard'
import { checkRoute } from '../src/2023/rejoin'
import { packContact, unpackContact } from '../src/2023/trafficWorker'

const seed = 1
const { prior, handoff, next } = cleanDrive(seed, 0, true, true)

test('the extended wrist clears the cube until the powered inward bite', () => {
  const p = checkRoute(next, () => []).plan
  const flex = new Compliance(seed)
  flex.at(prior, handoff)
  flex.handoff(prior, handoff, p)
  const start = p.phases.find((ph) => ph.name === 'Approach')!.start
  const end = p.intakeStart
  const bite = p.capture!.contact
  const entry = p.sample(end)
  const parked = p.incoming!.at(p.incoming!.duration).cargo
  expect(p.feedStart + p.incoming!.duration).toBeLessThan(start)
  let closest = Infinity, contacts = 0, peak = 0, rate = 0
  // Original 180 Hz clock plus half-ticks. Bounds include the final
  // fraction of a tick, where the assist clock can differ from the plan.
  const hz = 360
  let before = p.sample(start)
  for (let i = Math.floor(start * hz) + 1; i <= Math.ceil(end * hz); i++) {
    const t = Math.min(end, i / hz), s = p.sample(t)
    expect(s.held).toBeFalse()
    expect(s.rollerAngle).toBe(0)
    expect(s.drawForce).toBe(0)
    expect(s.cargo).toEqual(parked)
    expect(Math.abs(s.roll) + Math.abs(s.bank)).toBeLessThan(1e-9)
    closest = Math.min(closest, clearance(p, t, flex))
    if (rollerContact('cube', s.q, s.yaw, s)) contacts++
    if (t >= end - 0.6) {
      const front = toolFront(s.q, p.c, false) - BUMPER
      expect(front).toBeGreaterThan(0.9 * (toolFront(entry.q, p.c, false) - BUMPER))
    }
    if (t >= end - 0.37) {
      expect(s.f.mx - s.q[3]).toBeCloseTo(entry.f.mx - entry.q[3], 7)
      expect(s.f.pitch).toBeCloseTo(entry.f.pitch, 7)
    }
    for (const [j, max] of [78, 290, 510].entries())
      rate = Math.max(rate, (hz * Math.abs(s.q[j] - before.q[j])) / max)
    peak = Math.max(peak, p.forces(t).usage)
    before = s
  }
  expect(closest).toBeGreaterThan(0)
  expect(contacts).toBe(0)
  expect(rate).toBeLessThanOrEqual(1)
  expect(peak).toBeLessThanOrEqual(1)
  expect(p.sample(end - 0.3).speed).toBeGreaterThan(0.5)
  expect(p.grab - end).toBeCloseTo(0.23, 8)
  expect(bite).toBeGreaterThan(end)
  expect(bite - end).toBeLessThan(0.04)
  const free = p.sample(bite - 1e-6)
  expect(free.cargo).toEqual(parked)
  expect(rollerContact('cube', free.q, free.yaw, free)).toBeUndefined()
  const first = p.sample(bite)
  expect(first.rollerAngle).toBeGreaterThan(0)
  expect(rollerContact('cube', first.q, first.yaw, first)).toBeDefined()
  expect(p.sample(bite + 0.001).drawForce).toBeGreaterThan(0)
  expect(p.sample(bite + 0.06).cargo[1]).toBeGreaterThan(0)
  expect(p.sample(p.grab - 1e-7).held).toBeFalse()
  expect(p.sample(p.grab).held).toBeTrue()
  expect(p.flight.scored).toBeTrue()
})

test('a warning during the cube descent reverses and rejoins without skipping a moving wrist', () => {
  const phase = next.phases.find((ph) => ph.name === 'Approach')!
  const end = next.intakeStart, from = end - 0.115, dt = 1 / 180
  const pilot = new Passing(next, from), guard = new ReachGuard()
  const free = next.sample(from).cargo
  let before = next.sample(from - 2 * dt), prev = next.sample(from - dt)
  let progress = from, lastDrive = from - dt, low = Infinity, retreat = 0
  // Refresh the impact warning for 120 ms, then let the guard rejoin.
  // Drive, arm and delivery can be at three different points of the plan.
  for (let i = 0; i * dt < 2; i++) {
    const now = from + i * dt, drive = guard.clocks?.drive ?? progress
    const hand = next.sample(guard.clocks?.arm ?? progress)
    const base = next.sample(drive), feed = next.sample(progress)
    const [a, b, w] = hand.q, [, , , x, z] = base.q
    const q: Pose = [a, b, w, x, z]
    const own = { x, z, yaw: base.yaw, vx: (x - prev.q[3]) / dt, vz: (z - prev.q[4]) / dt }
    expect(jointTime(prev.q, q)).toBeLessThanOrEqual(dt)
    expect(dynamics(
      next.c, false, before.q, prev.q, q, dt, prev.yaw,
      (base.yaw - before.yaw) / (2 * dt), (base.yaw + before.yaw - 2 * prev.yaw) / dt ** 2,
    ).usage).toBeLessThanOrEqual(1)
    expect(drive - lastDrive).toBeGreaterThanOrEqual(-1e-10)
    expect(drive - lastDrive).toBeLessThanOrEqual(dt + 1e-10)
    expect(progress).toBeLessThanOrEqual(drive + 1e-10)
    expect(feed.held).toBeFalse()
    expect(feed.rollerAngle).toBe(0)
    expect(feed.drawForce).toBe(0)
    expect(feed.cargo).toEqual(free)
    expect(rollerContact('cube', q, base.yaw, feed)).toBeUndefined()
    low = Math.min(low, hand.f.y)
    retreat = Math.max(retreat, hand.f.y - low)
    if (!guard.clocks && progress >= end - 1e-10) {
      expect(retreat).toBeGreaterThan(0.005)
      expect(now).toBeGreaterThan(from + 0.12)
      expect(q).toEqual(next.sample(end).q)
      return
    }
    expect(progress).toBeLessThan(end)
    const advance = guard.advance(
      next, phase, now, dt, progress, Math.min(end, drive + dt), 1, own, pilot,
      () => ({ time: now, tracks: [], predict: () => [] }), false, Math.min(now, from + 0.12),
    )
    // Catch-up can be faster than real time, but delivery cannot jump to the dock.
    expect(advance).toBeGreaterThanOrEqual(progress - 1e-10)
    expect(advance - progress).toBeLessThanOrEqual(2.5 * dt)
    expect(advance).toBeLessThanOrEqual(end)
    before = prev
    prev = { ...base, q }
    lastDrive = drive
    progress = advance
  }
  throw Error('The guarded reach did not rejoin at intake')
})

test('the approach leaves time for a one-sided draw but cannot promote an unreachable cube', () => {
  const flight = next.incoming!
  const face = next.sample(next.intakeStart).face
  const supply = {
    settled: next.feedStart + flight.duration,
    at(t: number) {
      const free = flight.at(t - next.feedStart)
      return { ...free, cargoYaw: free.cargoYaw + face, face }
    },
  }
  const draw = (offset: number, run = true) =>
    createCapture(next.c, next.sample, next.grab, offset, supply, run)
  // Subtract the real throw's residual transverse error. The test is
  // for +/-200 mm at the tool, not another 200 mm on top of that.
  const start = next.sample(next.intakeStart)
  const residual = gripFrame('cube', start.q, start.yaw, start).across
  for (const sign of [-1, 1]) {
    const capture = draw(sign * 0.2 - residual)
    expect(capture.caught).toBeTrue()
    const first = capture.at(capture.contact)
    const frame = next.sample(capture.contact)
    expect(gripFrame('cube', frame.q, frame.yaw, first).across).toBeCloseTo(sign * 0.2, 8)
    expect(capture.at(capture.contact - 1e-6).cargo).toEqual(first.cargo)
    expect(capture.at(next.grab).cargo).toEqual(next.sample(next.grab).cargo)
    const miss = draw(sign * MAX_FEED_ERROR)
    expect(miss.caught).toBeFalse()
    expect(miss.contact).toBe(Infinity)
    expect(miss.at(next.grab).cargo).toEqual(miss.at(next.intakeStart).cargo)
  }
  expect(draw(0, false).caught).toBeFalse()
})

test('a rear bump moves a drawing cube only after real contact, with identical worker replay', () => {
  const bite = next.capture!.contact, { yaw } = next.sample(next.grab)
  const u = Math.cos(yaw), v = Math.sin(yaw)
  for (const offset of [-0.06, 0.05]) {
    const at = bite + offset, from = at - 0.08
    const peer = (t: number) => {
      const d = BUMPER + 0.41 - 1.1 * Math.min(t - at, 0.045)
      const speed = t - at > 0.045 ? 0 : 1.1
      return [{ x: next.pick[3] - d * u, z: next.pick[4] - d * v, yaw, vx: speed * u, vz: speed * v }]
    }
    let tape!: ContactData
    const run = observedDrive(next, peer, from, false, d => (tape = d), undefined, next.grab + 0.15)!
    const p = run.plan
    const replay = restoreContact(next, unpackContact(structuredClone(packContact(tape)))).plan
    expect(run.first!.impulse).toBeGreaterThan(30)
    const free = next.incoming!.at(next.incoming!.duration).cargo
    for (let i = 0; from + i / 360 < p.total; i++) {
      const t = from + i / 360, s = p.sample(t)
      expect(replay.sample(t).cargo).toEqual(s.cargo)
      if (t < p.grab) expect(s.held).toBeFalse()
      if (t < p.capture!.contact) {
        expect(s.cargo).toEqual(free)
        expect(s.drawForce).toBe(0)
      } else if (t < p.grab) {
        expect(rollerContact('cube', s.q, s.yaw, s)).toBeDefined()
      }
    }
    if (offset < 0) {
      expect(run.first!.time).toBeLessThan(bite)
      expect(p.capture!.contact).toBe(Infinity)
      expect(p.grab).toBe(Infinity)
    } else {
      expect(run.first!.time).toBeGreaterThan(bite)
      expect(p.grab).toBeCloseTo(next.grab, 8)
      const s = p.sample(p.grab)
      expect(s.held).toBeTrue()
      expect(Math.hypot(s.q[3] - next.pick[3], s.q[4] - next.pick[4])).toBeGreaterThan(0.04)
      expect(Math.abs(gripFrame('cube', s.q, s.yaw, s).across)).toBeLessThan(1e-8)
    }
  }
})
