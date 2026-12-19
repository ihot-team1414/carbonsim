import { expect, test } from 'bun:test'
import { clearance, steer } from '../src/2023/avoidance'
import { LiveContact } from '../src/2023/contacts'
import { Driver } from '../src/2023/drive'
import { defaults, DRIVE_SPEED } from '../src/2023/motion'
import { stop } from '../src/2023/physics'
import { Traffic } from '../src/2023/traffic'

const open = { x: -6, z: 1, yaw: 0 }
const forward = { vx: DRIVE_SPEED, vz: 0, omega: 0 }

test('empty or harmless traffic leaves manual input and parked robots alone', () => {
  const d = new Driver()
  d.pose = { ...open }
  const close = Object.freeze({ x: -6.88, z: 1, yaw: 0, vx: 0, vz: 0 })
  expect(d.step(defaults, new Set(), 1 / 60)).toBe(false)
  expect(d.step(defaults, new Set(), 1 / 60, () => [close])).toBe(false)
  expect(d.moved).toBe(false)
  expect(d.pose).toEqual(open)
  const command = { vx: 0.4, vz: 0, omega: 0.45 }
  expect(steer(open, stop, command, () => [])).toEqual(command)
  const far = { ...close, z: 4 }
  expect(steer(open, stop, command, () => [far])).toEqual(command)
})

test('a crossing beyond one second gets an early turn at full speed', () => {
  const at = (t: number) => ({ x: -1.7, z: 5 - 3 * t, yaw: 0, vx: 0, vz: -3 })
  const target = steer(open, stop, forward, (t) => [at(t)])
  expect(target.vz).toBeLessThan(-0.5)
  expect(target.vx).toBeGreaterThan(DRIVE_SPEED * 0.85)
  expect(Math.hypot(target.vx, target.vz)).toBeCloseTo(DRIVE_SPEED)
  const d = new Driver()
  d.pose = { ...open }
  const keys = new Set(['KeyD'])
  let gap = Infinity
  for (let i = 0; i < 100; i++) {
    d.step(defaults, keys, 1 / 60, (t) => [at(i / 60 + t)])
    gap = Math.min(gap, clearance(d.pose, at((i + 1) / 60)))
  }
  expect(gap).toBeGreaterThan(0.05)
  expect(d.pose.x).toBeGreaterThan(-1)
})

test('a short turn accelerates through staggered traffic on either side and straightens out', () => {
  for (const side of [-1, 1]) {
    const d = new Driver()
    d.pose = { x: -8, z: 0, yaw: 0 }
    d.twist = { vx: 3.5, vz: 0, omega: 0 }
    const peers = [
      { x: -4.7, z: side * 0.5, yaw: 0, vx: 0, vz: 0 },
      { x: -2, z: -side * 2.2, yaw: 0, vx: 0, vz: 0 },
    ]
    const target = steer(d.pose, d.twist, forward, () => peers)
    expect(side * target.vz).toBeLessThan(0)
    expect(Math.hypot(target.vx, target.vz)).toBeCloseTo(DRIVE_SPEED)
    const keys = new Set(['KeyD'])
    let gap = Infinity,
      minimum = Infinity
    for (let i = 0; i < 75; i++) {
      d.step(defaults, keys, 1 / 60, () => peers)
      for (const peer of peers) gap = Math.min(gap, clearance(d.pose, peer))
      const speed = Math.hypot(d.twist.vx, d.twist.vz)
      minimum = Math.min(minimum, speed)
      if (i === 14) expect(speed).toBeGreaterThan(4)
    }
    expect(gap).toBeGreaterThan(0.1)
    expect(minimum).toBeGreaterThan(3.45)
    expect(d.pose.x).toBeGreaterThan(-2.5)
    expect(d.twist.vx).toBeGreaterThan(4.8)
    expect(Math.abs(d.twist.vz)).toBeLessThan(0.5)
  }
})

test('a blocked lane still permits a straight stop', () => {
  const d = new Driver()
  d.pose = { x: -7, z: 0, yaw: 0 }
  d.twist = { vx: 3.6, vz: 0, omega: 0 }
  const peers = [-2, -0.45, 1.1, 2.65, 4.2].map((z) => ({ x: -4.4, z, yaw: 0, vx: 0, vz: 0 }))
  const keys = new Set(['KeyD'])
  let gap = Infinity
  for (let i = 0; i < 60; i++) {
    d.step(defaults, keys, 1 / 60, () => peers)
    for (const peer of peers) gap = Math.min(gap, clearance(d.pose, peer))
  }
  expect(gap).toBeGreaterThan(0.1)
  expect(Math.abs(d.pose.z)).toBeLessThan(0.1)
  expect(d.twist).toEqual(stop)
})

test('a detour respects the fine-drive speed limit and manual rotation', () => {
  const command = { vx: 0.4, vz: 0, omega: 0.45 }
  const peer = { x: -5, z: 1.1, yaw: 0, vx: 0, vz: 0 }
  const target = steer(open, stop, command, () => [peer])
  expect(target).not.toEqual(command)
  expect(target.omega).toBe(command.omega)
  expect(Math.hypot(target.vx, target.vz)).toBeLessThanOrEqual(0.4 + 1e-8)
})

test('an idle chassis sidesteps an incoming robot and comes back to rest', () => {
  const at = (t: number) => ({ x: -9 + 2.5 * t, z: 1, yaw: 0, vx: 2.5, vz: 0 })
  const d = new Driver()
  d.pose = { ...open }
  const keys = new Set<string>()
  let gap = Infinity,
    peak = 0
  for (let i = 0; i < 150; i++) {
    d.step(defaults, keys, 1 / 60, (t) => [at(i / 60 + t)])
    gap = Math.min(gap, clearance(d.pose, at((i + 1) / 60)))
    peak = Math.max(peak, Math.hypot(d.twist.vx, d.twist.vz))
  }
  expect(gap).toBeGreaterThan(0)
  expect(peak).toBeLessThan(1.8)
  expect(Math.abs(d.pose.x - open.x)).toBeLessThan(0.2)
  expect(Math.abs(d.pose.z - open.z)).toBeLessThan(1.15)
  expect(d.twist).toEqual(stop)
})

test('Live drive yields to the recorded lineup without changing its clock or positions', () => {
  const d = new Driver(),
    traffic = new Traffic(true)
  d.reset(defaults)
  const keys = new Set(['KeyD'])
  const world = new LiveContact()
  let gap = Infinity
  for (let i = 0; i < 200; i++) {
    const time = traffic.now
    const expected = traffic.replay.at(time + 1 / 60)
    d.step(defaults, keys, 1 / 60, world.prediction(time), (elapsed, dt) =>
      world.advance(d, defaults, traffic.replay.at, time + elapsed, dt),
    )
    expect(traffic.now).toBe(time)
    const peers = traffic.advance(1 / 60)!
    expect(peers).toEqual(expected)
    for (const peer of peers) gap = Math.min(gap, clearance(d.pose, peer))
  }
  expect(gap).toBeGreaterThan(0)
  expect(d.pose.x).toBeGreaterThan(-6)
})
