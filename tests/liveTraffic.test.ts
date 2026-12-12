import { expect, test } from 'bun:test'
import { clearance, steer } from '../src/avoidance'
import { Driver } from '../src/drive'
import { defaults, DRIVE_SPEED } from '../src/motion'
import { stop } from '../src/physics'
import { Traffic } from '../src/traffic'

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
  let gap = Infinity
  for (let i = 0; i < 200; i++) {
    const time = traffic.now
    const expected = traffic.replay.at(time + 1 / 60)
    d.step(defaults, keys, 1 / 60, traffic.predict)
    expect(traffic.now).toBe(time)
    const peers = traffic.advance(1 / 60)!
    expect(peers).toEqual(expected)
    for (const peer of peers) gap = Math.min(gap, clearance(d.pose, peer))
  }
  expect(gap).toBeGreaterThan(0)
  expect(d.pose.x).toBeGreaterThan(-6)
})
