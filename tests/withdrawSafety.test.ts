import { expect, test } from 'bun:test'
import { cleanDrive } from '../tools/armTiming'
import { toolFront } from '../src/2023/approach'
import { clearance } from '../src/2023/avoidance'
import { rollerContact } from '../src/2023/intake'
import { BUMPER, inside, jointTime, type Pose } from '../src/2023/motion'
import { Passing } from '../src/2023/passing'
import { Perception } from '../src/2023/perception'
import { dynamics } from '../src/2023/physics'
import { ReachGuard } from '../src/2023/reachGuard'
import { switchField } from '../src/2023/switching'

const { next } = cleanDrive(1, 0, true, true)
const dt = 1 / 180

test('a field switch preserves both the level pause and the moving descent', () => {
  // Cut inside Approach. Its local start clips to zero, so reconstructing
  // the pause from start + the uncut span would give the wrong epoch.
  const cut = next.intakeStart - 1
  const shifted = switchField(next, cut, () => [], false).stages[1].command
  const phase = shifted.phases.find((ph) => ph.name === 'Approach')!
  expect(phase.start).toBe(0)
  expect(phase.approach!.stop).toBeCloseTo(next.intakeStart - cut, 10)
  for (const lead of [0.3, 0.115]) {
    const steps = [next, shifted].map(p => {
      const phase = p.phases.find((ph) => ph.name === 'Approach')!
      const now = p.intakeStart - lead, s = p.sample(now), before = p.sample(now - dt)
      const guard = new ReachGuard(), pilot = new Passing(p, now)
      const own = {
        x: s.q[3], z: s.q[4], yaw: s.yaw,
        vx: (s.q[3] - before.q[3]) / dt, vz: (s.q[4] - before.q[4]) / dt,
      }
      const progress = guard.advance(
        p, phase, now, dt, now, now + dt, 1, own, pilot,
        () => ({ time: now, tracks: [], predict: () => [] }), false, now,
      )
      expect(progress).toBeGreaterThanOrEqual(now)
      expect(guard.clocks!.drive).toBeCloseTo(now + dt, 10)
      const a = p.sample(guard.clocks!.arm)
      expect(jointTime(s.q, a.q)).toBeLessThanOrEqual(dt)
      if (lead === 0.3) {
        expect(s.f.my).toBeCloseTo(before.f.my, 9)
        expect(s.f.my).toBeGreaterThan(p.sample(p.intakeStart).f.my)
        expect(a.f.my).toBeGreaterThan(s.f.my)
        expect(toolFront(a.q, p.c, false)).toBeLessThan(toolFront(s.q, p.c, false))
      } else {
        // A moving wrist must brake before reversing.
        expect(s.f.my).toBeLessThan(before.f.my)
        expect(a.f.my).toBeLessThan(s.f.my)
      }
      return guard.clocks!.arm - now
    })
    expect(steps[1]).toBeCloseTo(steps[0], 10)
  }
})

test('a late closing track lets the wrist brake at entry without starting the rollers', () => {
  const phase = next.phases.find((ph) => ph.name === 'Approach')!
  const stop = next.intakeStart, from = stop - 0.02
  const base = next.sample(stop)
  const [, , , x, z] = base.q, yaw = base.yaw
  const own = { x, z, yaw, vx: 0, vz: 0 }
  const camera = new Perception(1)
  const guard = new ReachGuard(), pilot = new Passing(next, from)
  // The drive has already docked. The wrist is finishing the vertical
  // stroke when delayed poses first show another robot accelerating in.
  guard.clocks = { drive: stop, arm: from }
  function joints(t: number): Pose {
    const [a, b, w] = next.sample(t).q
    return [a, b, w, x, z]
  }
  let progress = from, a = joints(from - 2 * dt), b = joints(from - dt)
  let bottom = false, near = false
  for (let i = -90; i <= 180; i++) {
    const t = i * dt, now = from + t, d = 4.2 - 2 * t - 1.5 * t * t
    const peer = { x: x - d, z, yaw: 0 }
    camera.record(now, { own, peers: [peer] })
    if (i < 0) continue
    expect(guard.clocks).toBeDefined()
    const arm = guard.clocks!.arm, q = joints(arm)
    const feed = next.sample(progress)
    expect(guard.clocks!.drive).toBe(stop)
    expect(jointTime(b, q)).toBeLessThanOrEqual(dt)
    expect(dynamics(next.c, false, a, b, q, dt, yaw).usage).toBeLessThanOrEqual(1)
    expect(progress).toBeLessThan(stop)
    expect(feed.held).toBeFalse()
    expect(feed.rollerAngle).toBe(0)
    expect(feed.drawForce).toBe(0)
    expect(rollerContact('cube', q, yaw, feed)).toBeUndefined()
    if (i === 0) expect(toolFront(q, next.c, false) - BUMPER).toBeGreaterThan(0.7)
    if (arm === stop) bottom = true
    if (clearance(own, peer) < 0.4) {
      expect(inside(q, 'cube', false)).toBeTrue()
      near = true
      break
    }
    const advance = guard.advance(
      next, phase, now, dt, progress, stop, 1, own, pilot, () => camera.snapshot(now), false,
    )
    expect(advance).toBeGreaterThanOrEqual(progress)
    progress = advance
    a = b
    b = q
  }
  expect(bottom).toBeTrue()
  expect(near).toBeTrue()
})
