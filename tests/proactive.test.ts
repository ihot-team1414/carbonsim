import { expect, test } from 'bun:test'
import { community, loading } from '../src/approach'
import { Match } from '../src/match'
import {
  BUMPER_EXIT_SPEED,
  DRIVE_ACCEL,
  EXTEND_SPEED,
  blocked,
  defaults,
  folded,
  inside,
  plan,
  startingBase,
  type Plan,
} from '../src/motion'
import { terrainPose } from '../src/terrain'

function checkReach(p: Plan, name: 'Deploy' | 'Approach') {
  const phase = p.phases.find((ph) => ph.name === name)!
  const { distance, stop } = phase.approach!
  const initial = p.sample(phase.start)
  expect(initial.q.slice(0, 3)).toEqual(folded().slice(0, 3))
  expect(p.sample(stop).speed).toBe(0)
  expect(stop).toBeLessThanOrEqual(phase.end)
  const zone = name === 'Deploy' ? community : loading
  const dt = 0.0025
  let length = 0
  for (let t = phase.start; t < stop; t += dt) {
    const { q, yaw, speed, held } = p.sample(t)
    const a = p.sample(t - dt).q,
      b = p.sample(t + dt).q
    length += Math.hypot(b[3] - q[3], b[4] - q[4])
    expect(
      Math.hypot(a[3] + b[3] - 2 * q[3], a[4] + b[4] - 2 * q[4]) / dt ** 2,
    ).toBeLessThanOrEqual(DRIVE_ACCEL)
    expect(zone(q[3], q[4])).toBeTrue()
    expect(terrainPose(q[3], q[4], yaw).surface).toBe('carpet')
    expect(blocked(q, p.c, held)).toBe('')
    expect(speed).toBeLessThanOrEqual(EXTEND_SPEED)
    if (speed > BUMPER_EXIT_SPEED || Math.abs(yaw - phase.yaw(stop)) > 1e-8)
      expect(inside(q, p.c.piece, held)).toBeTrue()
    const load = p.forces(t)
    expect(load.usage).toBeLessThanOrEqual(1)
    expect(load.tip).toBeGreaterThan(0.028)
  }
  expect(length).toBeCloseTo(distance, 4)
}

test('Auto opens inside the bumpers before reaching the old brake threshold', () => {
  const p = new Match().auto(defaults, startingBase(defaults))!
  const start = p.sample(p.deploy)
  expect(start.speed).toBeGreaterThan(3)
  expect(start.phase.approach!.distance).toBeGreaterThan(1.2)
  expect(p.sample(p.deploy + 0.08).speed).toBeGreaterThan(2.75)
  expect(p.sample(p.deploy + 0.08).q[0]).toBeLessThan(folded()[0] - 0.1)
  expect(p.settled).toBeLessThan(6.55)
  checkReach(p, 'Deploy')
})

test('bump and station crossings stay tucked until clear, then overlap both reaches', () => {
  for (const passage of ['bump', 'station'] as const) {
    const p = plan({ ...defaults, section: 1, passage }, { mode: 'cycle', roundTrip: true })
    checkReach(p, 'Deploy')
    checkReach(p, 'Approach')
  }
})

test('a crossing robot delays the arm without slowing the drive', () => {
  const config = { ...defaults, section: 1 }
  const p = plan(config)
  const stop = p.sample(p.deploy).phase.approach!.stop
  const delayed = plan(config, {
    mode: 'cycle',
    predict: (t) => {
      if (t < stop - 0.52 || t > stop - 0.45) return []
      const { q } = p.sample(t)
      return [{ x: q[3] + 1.03, z: q[4], yaw: 0 }]
    },
  })
  expect(delayed.deploy).toBeGreaterThan(p.deploy + 0.1)
  for (let t = p.driveStart; t <= stop; t += 0.005) {
    const a = p.sample(t),
      b = delayed.sample(t)
    expect(a.q.slice(3)).toEqual(b.q.slice(3))
    expect(a.speed).toEqual(b.speed)
    expect(a.yaw).toEqual(b.yaw)
  }
})
