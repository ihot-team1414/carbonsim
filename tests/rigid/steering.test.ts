import { expect, test } from 'bun:test'
import { defaultLimits, DriveWorld, stop } from '../../shared/physics'
import { forecast, STEP_SECONDS } from '../../shared/sim'
import { atan2, cos, decayFraction, hypot, sin } from '../../shared/physics/rigid/math'

test('steering preserves quadrants, signed zero and precision near octant boundaries', () => {
  for (const x of [0, -0, -1, 1, Infinity, -Infinity])
    for (const y of [0, -0, -1, 1, Infinity, -Infinity]) {
      expect(atan2(y, x)).toBe(Math.atan2(y, x))
      expect(hypot(x, y)).toBe(Math.hypot(x, y))
    }
  const ratios = [1e-300, 1e-18, 0.01, Math.SQRT2 - 1, 0.5, 0.99999, 1, 1e8, 1e300]
  for (const r of ratios)
    for (const a of [-1, 1])
      for (const b of [-1, 1])
        for (const [x, y] of [
          [a * r, b],
          [b, a * r],
        ]) {
          const angle = Math.atan2(y, x)
          const distance = Math.hypot(x, y)
          expect(Math.abs(atan2(y, x) - angle)).toBeLessThan(1e-15 * Math.abs(angle))
          expect(Math.abs(hypot(x, y) - distance)).toBeLessThan(1e-15 * distance)
        }
})

test('large unwrapped headings retain the direction of the field axes', () => {
  for (const yaw of [2 ** 19, 2 ** 19 + 1e-10, 1e30, 3.4e38, Number.MAX_VALUE])
    for (const angle of [yaw, -yaw]) {
      expect(Math.abs(sin(angle) - Math.sin(angle))).toBeLessThan(2e-15)
      expect(Math.abs(cos(angle) - Math.cos(angle))).toBeLessThan(2e-15)
    }
})

test('powered treads preserve the exponential response from rest through saturation', () => {
  for (const x of [0, Number.MIN_VALUE, 1e-40, 1e-12, 0.125, 0.5, 1, 2, 8, 37, 38, 1e20]) {
    const fraction = decayFraction(x)
    expect(fraction).toBeGreaterThanOrEqual(0)
    expect(fraction).toBeLessThanOrEqual(1)
    const expected = -Math.expm1(-x)
    expect(Math.abs(fraction - expected)).toBeLessThanOrEqual(8e-16 * expected)
  }
})

test('interleaved worlds and forecasts retain their own arithmetic', () => {
  const bounds = [0, 6, -2, 2] as const
  const native = new DriveWorld({ bounds })
  const portable = new DriveWorld({ bounds, portableMath: true })
  // Starting from rest, the acceleration limit scales both axes by the same fraction.
  const command = { vx: 2, vz: 3, omega: 0 }
  const start = (world: DriveWorld) => {
    const body = { ...stop, x: 3, z: 0, yaw: 0, mass: 52, half: 0.41 }
    world.step([body], [command], STEP_SECONDS)
    return body.vx
  }
  const first = (speed: number) =>
    command.vx * ((defaultLimits.acceleration * STEP_SECONDS) / speed)
  expect(start(native)).toBe(first(Math.hypot(command.vx, command.vz)))
  expect(start(portable)).toBe(first(hypot(command.vx, command.vz)))

  const wall = (world: DriveWorld, yaw: number) => {
    const body = { ...stop, x: 0, z: 0, yaw, mass: 52, half: 0.41, halfLength: 0.53 }
    world.step([body], [stop], 1 / 120)
    return body.x
  }
  // The angled rectangle should be projected out to its exact support radius.
  for (const yaw of [0.24, 0.36, 0.4, 0.68, 1.12]) {
    expect(wall(portable, yaw)).toBe(0.53 * cos(yaw) + 0.41 * sin(yaw))
    expect(wall(native, yaw)).toBe(0.53 * Math.cos(yaw) + 0.41 * Math.sin(yaw))
  }

  const track = { ...stop, x: 0, z: 0, yaw: 0, omega: 2, index: 0, seen: 0, uncertainty: 0 }
  const legacy = forecast([track])
  const replay = forecast([track], 0, { portableMath: true })
  // At tiny offsets the native subtraction rounds to zero before integration.
  for (const t of [1e-20, 0.123, 0.83]) {
    expect(replay(t)[0].yaw).toBe(decayFraction(2 * t))
    expect(legacy(t)[0].yaw).toBe(1 - Math.exp(-2 * t))
  }
})
