import { expect, test } from 'bun:test'
import { Spring } from '../../shared/physics/rigid/spring'
import { bearingContact, type Bearing } from '../../shared/physics/rigid/treadMount'
import { press, pressTogether, type Shaft, type Pressed } from '../../shared/physics/rigid/wheels'
import type { Vec3 } from '../../shared/robot'

const zero: Vec3 = [0, 0, 0]
const dt = 1 / 240
function mount(mass = 0.4): Bearing {
  return {
    spring: new Spring(mass, 0, 0, 1),
    position: zero,
    velocity: zero,
    bias: zero,
    project: (_, f) => f,
  }
}
const wheel = (b: Bearing): Shaft => ({
  center: zero,
  velocity: zero,
  axisVelocity: zero,
  axis: [0, 0, 1],
  radius: 0.02,
  width: 0.01,
  wheels: [0],
  stiffness: 20000,
  friction: 1,
  speed: 0,
  target: 0,
  pull: 0,
  bearings: [b],
})
function block(speed = 0): Pressed {
  return {
    center: [0.018, 0, 0],
    velocity: [-speed, 0, 0],
    spin: zero,
    inverseMass: 1,
    inverseInertia: [0, 0, 0, 0, 0, 0],
    parts: [
      {
        surface: (x, y, z, out) => {
          out.x = -1
          out.y = 0
          out.z = 0
          out.d = 0.018 - x
        },
        skin: { stiffness: 20000, firm: Infinity, relaxation: 0 },
      },
    ],
  }
}
test('a wheel and a piece recoil under the same spring impulse', () => {
  const bearing = mount()
  const shaft = wheel(bearing)
  for (const speed of [0, 1, 3]) {
    const result = press([shaft], [], [], block(speed), dt, 0)!
    const j = ((0.002 + dt * speed) * 10000 * dt) / (1 + dt ** 2 * 10000 * (1 + 1 / 0.4))
    expect(result.impulse[0]).toBeCloseTo(j, 10)
    expect(result.force).toBeCloseTo(j / dt, 10)
  }
  expect(bearing.position).toEqual(zero)
  expect(bearing.velocity).toEqual(zero)
})

test('two patches share one support within the solve, retries start unloaded', () => {
  const shaft = wheel(mount())
  for (let retry = 0; retry < 2; retry++) {
    const loads = [block(), block()].map((body) => ({ body, supports: [], braces: [] }))
    const results = pressTogether([shaft], loads, dt, 0)
    const j = (0.002 * 10000 * dt) / (1 + dt ** 2 * 10000 * (1 + 2 / 0.4))
    expect(results[0]!.impulse[0]).toBeCloseTo(j, 9)
    expect(results[1]!.impulse[0]).toBeCloseTo(j, 9)
  }
})

test('a preloaded hinge only yields to the excess load and cannot move beyond its stop', () => {
  const hinge: Bearing = {
    ...mount(),
    spring: new Spring(0.02, 0, 0, 0.03, { axis: 2, opens: 1, preload: 5 }),
    project: ([x], f) => [0, 0, x * f[1]],
  }
  const states = new Map()
  const left = bearingContact([hinge], states, [-0.2, 0, 0], dt)
  const right = bearingContact([hinge], states, [0.2, 0, 0], dt)
  expect(left.inverse(0, 1, 0)).toBeCloseTo(2, 12)
  left.push(0, -20 * dt, 0)
  expect(left.velocity()).toEqual(zero)
  right.push(0, 10 * dt, 0)
  expect(right.velocity()[1]).toBeCloseTo((0.2 * dt) / 0.02, 12)
  expect(left.velocity()[1]).toBeCloseTo(-right.velocity()[1], 12)
  right.push(0, 10, 0)
  expect(right.velocity()[1]).toBeCloseTo((0.2 * 0.03) / dt, 12)
  right.push(0, -20, 0)
  expect(right.velocity()).toEqual(zero)
})

test('a supported load at equilibrium never receives a second kick', () => {
  const contact = bearingContact(
    [{ ...mount(), position: [0.002, 0, 0], spring: new Spring(0.6, 3, 20000, 0.02) }],
    new Map(),
    zero,
    dt,
  )
  contact.push(40 * dt, 0, 0)
  expect(contact.velocity()[0]).toBeCloseTo(0, 12)
})
