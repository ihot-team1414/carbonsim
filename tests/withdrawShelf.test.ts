import { expect, test } from 'bun:test'
import { rollerGap } from './approachGeometry'
import { departure, endBase, launchTime, nodeInfo } from '../src/2023/match'
import {
  BUMPER,
  GRID,
  defaults,
  jointTime,
  laneZ,
  minReach,
  plan,
  type Pose,
} from '../src/2023/motion'
import { Passing } from '../src/2023/passing'
import { dynamics } from '../src/2023/physics'
import { ReachGuard } from '../src/2023/reachGuard'

test('the heavy shelf wrist stays within its motor budget throughout an urgent return', () => {
  const config = { ...defaults, massScale: 1.6, seed: 8, moveArmWhileDriving: true, toss: true }
  const prior = plan(
    { ...config, ...nodeInfo(0) },
    { mode: 'score', x: GRID - BUMPER, z: laneZ(-1, 0), yaw: 0 },
  )
  const handoff = launchTime(prior)
  const p = plan(
    { ...config, piece: 'cube', source: 'high', row: 1, col: 1, distance: minReach('cube') },
    { mode: 'cycle', ...endBase(prior, handoff), brake: departure(prior, handoff) },
  )
  const phase = p.phases.find((ph) => ph.name === 'Approach')!
  const dt = 1 / 180,
    stop = p.intakeStart,
    from = stop - 0.014
  const entry = p.sample(stop),
    [, , , x, z] = entry.q
  const own = { x, z, yaw: entry.yaw, vx: 0, vz: 0 }
  const guard = new ReachGuard(),
    pilot = new Passing(p, from)
  // Stress the actuator with the guard's strongest existing warning.
  // This is a controller state, independent of shelf traffic detection.
  Object.assign(guard, { start: phase.start, withdrawUntil: from + 0.65 })
  guard.clocks = { drive: stop, arm: from }
  function joints(t: number): Pose {
    const [a, b, w] = p.sample(t).q
    return [a, b, w, x, z]
  }
  let a = joints(from - 2 * dt),
    b = joints(from - dt),
    progress = from
  let furthest = 0,
    rise = 0,
    peak = 0,
    amps = 0,
    rate = 0
  for (let i = 0; i * dt < 3; i++) {
    const now = from + i * dt,
      arm = guard.clocks?.arm ?? progress
    const q = joints(arm),
      feed = p.sample(progress)
    const load = dynamics(p.c, false, a, b, q, dt, own.yaw)
    rate = Math.max(rate, jointTime(b, q) / dt)
    peak = Math.max(peak, load.usage)
    amps = Math.max(amps, Math.abs(load.arm[2].current))
    furthest = Math.max(furthest, stop - arm)
    const hand = p.sample(arm)
    rise = Math.max(rise, hand.f.my - entry.f.my)
    expect(feed.held).toBeFalse()
    expect(rollerGap(q, own.yaw, entry)).toBeGreaterThan(0)
    for (let j = 0; j < 3; j++) expect(feed.cargo[j]).toBeCloseTo(entry.cargo[j], 5)
    if (!guard.clocks && progress === stop) {
      expect(furthest).toBeGreaterThan(0.5)
      expect(rise).toBeGreaterThan(0.03)
      expect(rate).toBeLessThanOrEqual(1)
      expect(amps).toBeLessThanOrEqual(32)
      expect(peak).toBeLessThanOrEqual(1)
      q.forEach((v, j) => expect(v).toBeCloseTo(entry.q[j], 8))
      return
    }
    expect(progress).toBeLessThan(stop)
    expect(guard.clocks!.drive).toBe(stop)
    const advance = guard.advance(
      p,
      phase,
      now,
      dt,
      progress,
      stop,
      1,
      own,
      pilot,
      () => ({ time: now, tracks: [], predict: () => [] }),
      false,
      Math.min(now, from + 0.45),
    )
    expect(advance).toBeGreaterThanOrEqual(progress)
    expect(advance - progress).toBeLessThanOrEqual(2.5 * dt)
    a = b
    b = q
    progress = advance
  }
  throw Error('The heavy shelf guard did not rejoin at entry')
})
