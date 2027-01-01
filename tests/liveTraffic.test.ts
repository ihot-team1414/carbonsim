import { afterEach, expect, test } from 'bun:test'
import { clearance, steer } from '../src/2023/avoidance'
import { defaults, DRIVE_SPEED, startingBase } from '../src/2023/motion'
import { stop } from '../src/2023/physics'
import { Traffic } from '../src/2023/traffic'
import type { AllianceWorld } from '../src/2023/alliance'
import { live, release } from './soloDrive'

afterEach(release)

const open = { x: -6, z: 1, yaw: 0 }
const forward = { vx: DRIVE_SPEED, vz: 0, omega: 0 }

test('empty or harmless traffic leaves manual input and parked robots alone', () => {
  const close = Object.freeze({ x: -7.1, z: 1, yaw: 0, vx: 0, vz: 0 })
  for (const at of [() => [], () => [close]]) {
    const { driver, hold } = live(open, at, { forecast: ahead(at) })
    hold([], 0.5)
    expect(driver.moved).toBe(false)
    // It sinks into its springs and stays where it is.
    expect(Math.hypot(driver.pose.x - open.x, driver.pose.z - open.z)).toBeLessThan(0.002)
  }
  const command = { vx: 0.4, vz: 0, omega: 0.45 }
  expect(steer(open, stop, command, () => [])).toEqual(command)
  const far = { ...close, z: 4 }
  expect(steer(open, stop, command, () => [far])).toEqual(command)
})

/** What a driver would see who knew where everybody is going. */
const ahead = (at: AllianceWorld) => (now: number) => (t: number) => at(now + t)
// Carbon's drive is limited to 4.8 m/s, a little less than the planner's figure.
const topSpeed = 4.8

test('a crossing beyond one second gets an early turn at full speed', () => {
  const at = (t: number) => [{ x: -1.7, z: 4.8 - 3 * t, yaw: 0, vx: 0, vz: -3 }]
  const target = steer(open, stop, forward, at)
  expect(Math.abs(target.vz)).toBeGreaterThan(0.5)
  expect(target.vx).toBeGreaterThan(DRIVE_SPEED * 0.85)
  expect(Math.hypot(target.vx, target.vz)).toBeCloseTo(DRIVE_SPEED)
  const { driver, eyes, hold } = live(open, at, { forecast: ahead(at) })
  let gap = Infinity
  hold(['KeyD'], 1.5, () => (gap = Math.min(gap, clearance(driver.pose, eyes.peers![0]))))
  // At full speed the wheels answer a moment late. A brush of the bumpers is all it is.
  expect(gap).toBeGreaterThan(-0.05)
  expect(eyes.last?.impulse ?? 0).toBeLessThan(25)
  expect(driver.pose.x).toBeGreaterThan(-1.5)
})

test('a short turn accelerates through staggered traffic on either side and straightens out', () => {
  for (const side of [-1, 1]) {
    const start = { x: -8, z: 0, yaw: 0, vx: 3.5, vz: 0, omega: 0 }
    const peers = [
      { x: -4.7, z: side * 0.5, yaw: 0, vx: 0, vz: 0 },
      { x: -2.5, z: -side * 2.1, yaw: 0, vx: 0, vz: 0 },
    ]
    const at = () => peers
    const target = steer(start, start, forward, at)
    expect(side * target.vz).toBeLessThan(0)
    expect(Math.hypot(target.vx, target.vz)).toBeCloseTo(DRIVE_SPEED)
    const { driver, eyes, hold } = live(start, at, { forecast: ahead(at) })
    let gap = Infinity,
      minimum = Infinity
    hold(['KeyD'], 1.15, (t) => {
      for (const peer of eyes.peers!) gap = Math.min(gap, clearance(driver.pose, peer))
      const speed = Math.hypot(driver.twist.vx, driver.twist.vz)
      minimum = Math.min(minimum, speed)
      if (t > 0.5) expect(speed).toBeGreaterThan(3.8)
    })
    expect(gap).toBeGreaterThan(0.05)
    expect(eyes.last).toBeUndefined()
    expect(minimum).toBeGreaterThan(2.6)
    expect(driver.pose.x).toBeGreaterThan(-3.4)
    expect(driver.twist.vx).toBeGreaterThan(topSpeed - 0.4)
    expect(Math.abs(driver.twist.vz)).toBeLessThan(1)
  }
})

test('a blocked lane still permits a straight stop', () => {
  const start = { x: -7.4, z: 0, yaw: 0, vx: 3.6, vz: 0, omega: 0 }
  const peers = [-2, -0.45, 1.1, 2.65, 4.2].map((z) => ({ x: -4.4, z, yaw: 0, vx: 0, vz: 0 }))
  const at = () => peers
  const { driver, eyes, hold } = live(start, at, { forecast: ahead(at) })
  let gap = Infinity
  hold(['KeyD'], 2, () => {
    for (const peer of eyes.peers!) gap = Math.min(gap, clearance(driver.pose, peer))
  })
  expect(gap).toBeGreaterThan(0.05)
  expect(eyes.last).toBeUndefined()
  expect(driver.pose.x).toBeLessThan(-5.2)
  expect(Math.hypot(driver.twist.vx, driver.twist.vz)).toBeLessThan(0.1)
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
  const spot = { x: -5.6, z: 2.4, yaw: 0 }
  const at = (t: number) => [{ x: -8.4 + 2.5 * t, z: 2.4, yaw: 0, vx: 2.5, vz: 0 }]
  const { driver, eyes, hold } = live(spot, at, { forecast: ahead(at) })
  let gap = Infinity,
    peak = 0
  hold([], 2.5, () => {
    gap = Math.min(gap, clearance(driver.pose, eyes.peers![0]))
    peak = Math.max(peak, Math.hypot(driver.twist.vx, driver.twist.vz))
  })
  expect(gap).toBeGreaterThan(-0.01)
  expect(peak).toBeLessThan(2.2)
  expect(Math.abs(driver.pose.x - spot.x)).toBeLessThan(0.25)
  expect(Math.abs(driver.pose.z - spot.z)).toBeLessThan(1.3)
  expect(driver.twist).toEqual(stop)
})

test('Live drive yields to the recorded lineup without changing its clock or positions', () => {
  const traffic = new Traffic(true)
  const at: AllianceWorld = (t) => traffic.replay.at(traffic.now + t)
  at.robots = traffic.robots
  const now = traffic.now
  const expected = at(2)
  const { driver, eyes, hold } = live(startingBase(defaults), at, { assist: true })
  let gap = Infinity
  hold(['KeyD'], 3.3, () => {
    for (const peer of eyes.peers!) gap = Math.min(gap, clearance(driver.pose, peer))
  })
  expect(traffic.now).toBe(now)
  expect(at(2)).toEqual(expected)
  expect(gap).toBeGreaterThan(-0.02)
  expect(driver.pose.x).toBeGreaterThan(-6)
})
