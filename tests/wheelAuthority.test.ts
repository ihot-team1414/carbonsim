import { expect, test } from 'bun:test'
import { otherHalf } from '../src/2023/avoidance'
import { collide } from '../src/2023/bumperContact'
import { BUMPER, defaults, DRIVE_ACCEL } from '../src/2023/motion'
import { driveDemand, driveMotor, stop, swerve, weights } from '../src/2023/physics'

const dt = 1 / 180

function recover(ballast: number, massScale: number, vx = -3, vz = 3) {
  const mass = weights({ ...defaults, ballast, massScale, piece: 'cube' }, true).reduce(
    (a, b) => a + b,
  )
  const own = { x: 0, z: 0, yaw: 0, vx: 3.5, vz: -1.5, omega: -2, mass, half: BUMPER }
  const peer = {
    x: -0.7,
    z: -(BUMPER + otherHalf),
    yaw: 0,
    vx,
    vz,
    omega: 0,
    mass: 54,
    half: otherHalf,
  }
  for (const b of [own, peer]) expect(swerve(b, b.yaw).every((w) => w.usage < 1)).toBeTrue()
  expect(collide(own, peer)!.impulse).toBeGreaterThan(40)
  const before = swerve(own, own.yaw)
  const accel = Math.min(DRIVE_ACCEL, 324 / mass)
  const { twist, motors } = driveDemand(own, stop, own.yaw, dt, mass, accel)
  const ax = (twist.vx - own.vx) / dt
  const az = (twist.vz - own.vz) / dt
  const alpha = (twist.omega - own.omega) / dt
  const linear = Math.hypot(ax, az)
  expect(linear).toBeLessThanOrEqual(accel + 1e-9)
  expect(Math.abs(alpha)).toBeLessThanOrEqual(8 + 1e-9)
  // Rebuild the electrical load from the actual change of twist. The
  // corner impact still back-drives a module during bounded braking.
  const actual = swerve(twist, own.yaw, ax, az, mass, alpha)
  for (const [i, wheel] of actual.entries()) {
    expect(wheel.current).toBeCloseTo(motors[i].current, 9)
    expect(wheel.volts).toBeCloseTo(motors[i].volts, 9)
    expect(wheel.rpm).toBeCloseTo(motors[i].rpm, 9)
    expect(wheel.rpm).toBeLessThan(before[i].rpm)
  }
  const fastest = actual.reduce((a, b) => (a.rpm > b.rpm ? a : b))
  expect(fastest.rpm).toBeGreaterThan(driveMotor.rpm)
  expect(fastest.current).toBeLessThan(0)
  expect(fastest.usage).toBeCloseTo(fastest.rpm / driveMotor.rpm, 9)
  const amps = Math.max(...actual.map((w) => Math.abs(w.current)))
  const volts = Math.max(...actual.map((w) => Math.abs(w.volts)))
  return { own, twist, linear, alpha, amps, volts }
}

test('combined braking on a heavy chassis uses the available module current', () => {
  for (const scale of [1, 1.6]) {
    const { amps, volts } = recover(58, scale)
    expect(amps).toBeCloseTo(50, 8)
    expect(volts).toBeLessThan(11.5)
  }
})

test('a light chassis uses just enough extra braking to stay within the bus voltage', () => {
  const { linear, alpha, amps, volts } = recover(20, 0.65)
  expect(volts).toBeLessThanOrEqual(11.5)
  expect(volts).toBeGreaterThan(11.499)
  expect(amps).toBeLessThan(50)
  expect(alpha).toBeCloseTo(8, 9)
  expect(linear).toBeLessThan(DRIVE_ACCEL)
})

test('electrically legal proportional braking preserves the original twist exactly', () => {
  for (const ballast of [20, 32, 44, 56]) {
    const { own, twist, amps, volts } = recover(ballast, 1)
    expect(amps).toBeLessThan(50)
    expect(volts).toBeLessThan(11.5)
    const factor = 1 - (8 * dt) / Math.abs(own.omega)
    expect(twist).toEqual({ vx: own.vx * factor, vz: own.vz * factor, omega: own.omega * factor })
  }
})

test('an unavoidable back-EMF spike stays visible even at both acceleration limits', () => {
  const { linear, alpha, amps, volts } = recover(20, 0.65, 0, 4.95)
  expect(linear).toBeCloseTo(DRIVE_ACCEL, 9)
  expect(alpha).toBeCloseTo(8, 9)
  expect(amps).toBeLessThan(50)
  expect(volts).toBeGreaterThan(11.9)
})
