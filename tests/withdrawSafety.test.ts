import { expect, test } from 'bun:test'
import { cleanDrive } from '../tools/armTiming'
import { rollerGap } from './approachGeometry'
import { toolFront } from '../src/2023/approach'
import { clearance } from '../src/2023/avoidance'
import { BUMPER, inside, jointTime, type Pose } from '../src/2023/motion'
import { Passing } from '../src/2023/passing'
import { Perception } from '../src/2023/perception'
import { dynamics } from '../src/2023/physics'
import { ReachGuard } from '../src/2023/reachGuard'
import { switchField } from '../src/2023/switching'

const { next } = cleanDrive(1, 0, true, true)
const dt = 1 / 180

test('a field switch keeps the clock of the reach, and a warning retraces it from there', () => {
  // Cut inside Approach. Its local start clips to zero, so working the
  // stop out from start + the uncut span would give the wrong epoch.
  const cut = next.intakeStart - 1
  const shifted = switchField(next, cut, () => [], false).stages[1].command
  const phase = shifted.phases.find((ph) => ph.name === 'Approach')!
  const original = next.phases.find((ph) => ph.name === 'Approach')!
  expect(phase.start).toBe(0)
  expect(phase.approach!.stop).toBeCloseTo(original.approach!.stop - cut, 10)
  expect(phase.end).toBeCloseTo(next.intakeStart - cut, 10)
  for (const lead of [0.3, 0.115]) {
    const steps = [next, shifted].map((p) => {
      const phase = p.phases.find((ph) => ph.name === 'Approach')!
      const start = p.intakeStart - lead
      const guard = new ReachGuard(),
        pilot = new Passing(p, start)
      let progress = start,
        previous = p.sample(start)
      const arms = [start]
      // Struck, so the hand has to come back. A moving wrist brakes first.
      for (let now = start; now < start + 0.35; now += dt) {
        const s = p.sample(guard.clocks?.drive ?? progress),
          before = p.sample((guard.clocks?.drive ?? progress) - dt)
        const vx = (s.q[3] - before.q[3]) / dt,
          vz = (s.q[4] - before.q[4]) / dt
        const own = { x: s.q[3], z: s.q[4], yaw: s.yaw, vx, vz }
        const clear = () => ({ time: now, tracks: [], predict: () => [] })
        progress = guard.advance(
          p,
          phase,
          now,
          dt,
          progress,
          Math.min(p.intakeStart, progress + dt),
          1,
          own,
          pilot,
          clear,
          false,
          now,
        )
        expect(progress).toBeGreaterThanOrEqual(start)
        const arm = p.sample(guard.clocks!.arm)
        expect(
          jointTime(previous.q, [arm.q[0], arm.q[1], arm.q[2], previous.q[3], previous.q[4]]),
        ).toBeLessThanOrEqual(dt)
        previous = arm
        arms.push(guard.clocks!.arm)
      }
      const furthest = arms.indexOf(Math.max(...arms))
      expect(furthest * dt).toBeWithin(0.05, 0.3)
      expect(arms.at(-1)!).toBeLessThan(arms[furthest] - 0.03)
      expect(progress).toBeLessThan(p.intakeStart)
      return arms.map((t) => t - start)
    })
    steps[1].forEach((t, i) => expect(t).toBeCloseTo(steps[0][i], 8))
  }
})

test('a late closing track lets the wrist brake above the cube without touching it', () => {
  const phase = next.phases.find((ph) => ph.name === 'Approach')!
  const stop = next.intakeStart,
    from = stop - 0.1
  const base = next.sample(stop)
  const [, , , x, z] = base.q,
    yaw = base.yaw
  const own = { x, z, yaw, vx: 0, vz: 0 }
  const camera = new Perception(1)
  const guard = new ReachGuard(),
    pilot = new Passing(next, from)
  // The drive has already docked. The wrist is about to settle above the
  // cube when delayed poses first show another robot accelerating in.
  guard.clocks = { drive: stop, arm: from }
  function joints(t: number): Pose {
    const [a, b, w] = next.sample(t).q
    return [a, b, w, x, z]
  }
  let progress = from,
    a = joints(from - 2 * dt),
    b = joints(from - dt)
  let closest = Infinity,
    near = false
  for (let i = -90; i <= 180; i++) {
    const t = i * dt,
      now = from + t,
      d = 4.2 - 2 * t - 1.5 * t * t
    const peer = { x: x - d, z, yaw: 0 }
    camera.record(now, { own, peers: [peer] })
    if (i < 0) continue
    expect(guard.clocks).toBeDefined()
    const arm = guard.clocks!.arm,
      q = joints(arm)
    const feed = next.sample(progress)
    expect(guard.clocks!.drive).toBe(stop)
    expect(jointTime(b, q)).toBeLessThanOrEqual(dt)
    expect(dynamics(next.c, false, a, b, q, dt, yaw).usage).toBeLessThanOrEqual(1)
    expect(progress).toBeLessThan(stop)
    expect(feed.held).toBeFalse()
    expect(rollerGap(q, yaw, base)).toBeGreaterThan(0)
    for (let j = 0; j < 3; j++) expect(feed.cargo[j]).toBeCloseTo(base.cargo[j], 5)
    if (i === 0) expect(toolFront(q, next.c, false) - BUMPER).toBeGreaterThan(0.7)
    closest = Math.min(closest, stop - arm)
    if (clearance(own, peer) < 0.4) {
      expect(inside(q, 'cube', false)).toBeTrue()
      near = true
      break
    }
    const advance = guard.advance(
      next,
      phase,
      now,
      dt,
      progress,
      stop,
      1,
      own,
      pilot,
      () => camera.snapshot(now),
      false,
    )
    expect(advance).toBeGreaterThanOrEqual(progress)
    progress = advance
    a = b
    b = q
  }
  // It came most of the rest of the way before it could stop.
  expect(closest).toBeWithin(0.02, 0.09)
  expect(near).toBeTrue()
})
