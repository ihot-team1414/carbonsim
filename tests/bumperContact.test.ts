import { expect, test } from 'bun:test'
import { clearance, otherHalf } from '../src/2023/avoidance'
import { collide, type Body } from '../src/2023/bumperContact'
import { BUMPER } from '../src/2023/kinematics'

function robot(values: Partial<Body> = {}): Body {
  return { x: 0, z: 0, yaw: 0, vx: 0, vz: 0, omega: 0, mass: 52, half: otherHalf, ...values }
}

const inertia = (a: Body) => (2 * a.mass * a.half ** 2) / 3
const energy = (a: Body) => (a.mass * (a.vx ** 2 + a.vz ** 2) + inertia(a) * a.omega ** 2) / 2
const angularMomentum = (a: Body) => a.mass * (a.x * a.vz - a.z * a.vx) + inertia(a) * a.omega

test('the rotated robot can supply the separating axis or the contact normal', () => {
  const a = robot({ vx: 1, vz: 1 })
  // Just clear of each other: a corner of one against the middle of a face of the other.
  const apart = (otherHalf * (1 + Math.SQRT2)) / Math.SQRT2
  const b = robot({ x: apart + 0.01, z: apart + 0.01, yaw: Math.PI / 4 })
  const before = [{ ...a }, { ...b }]
  expect(collide(a, b)).toBeUndefined()
  expect([a, b]).toEqual(before)
  b.x = b.z = apart - 0.02
  const reverse = collide({ ...b }, { ...a })!
  const hit = collide(a, b)!
  expect(hit.nx).toBeCloseTo(Math.SQRT1_2, 10)
  expect(hit.nz).toBeCloseTo(Math.SQRT1_2, 10)
  expect(reverse.nx).toBeCloseTo(-hit.nx, 10)
  expect(reverse.nz).toBeCloseTo(-hit.nz, 10)
  expect(hit.closing).toBeCloseTo(Math.SQRT2, 10)
  expect(hit.x).toBeCloseTo(hit.z, 10)
  expect(clearance(a, b, a.half)).toBeCloseTo(0, 10)
  expect(b.vx).toBeGreaterThan(0)
  expect(b.vx).toBeCloseTo(b.vz, 10)
  expect(a.omega).toBeCloseTo(0, 10)
  expect(b.omega).toBeCloseTo(0, 10)
})

test('separating overlap corrects position by inverse mass without a kick or friction', () => {
  const a = robot({ mass: 48, half: BUMPER, vx: -1, vz: 2 })
  const b = robot({ mass: 60, x: BUMPER + otherHalf - 0.018, vx: 1 })
  const before = [{ ...a }, { ...b }]
  const hit = collide(a, b)!
  expect(hit.impulse).toBe(0)
  expect(hit.closing).toBe(0)
  expect(a.x).toBeCloseTo(-0.01, 10)
  expect(b.x).toBeCloseTo(before[1].x + 0.008, 10)
  expect([a, b]).toEqual([
    { ...before[0], x: a.x },
    { ...before[1], x: b.x },
  ])
})

test('centered impacts rebound once, conserve momentum and never introduce yaw', () => {
  for (const yaw of [0, Math.PI / 2, -2.03]) {
    const c = Math.cos(yaw),
      s = Math.sin(yaw)
    const distance = BUMPER + otherHalf - 0.01
    const a = robot({ yaw, half: BUMPER, vx: 3 * c, vz: 3 * s })
    const b = robot({ x: c * distance, z: s * distance, yaw: yaw + Math.PI, mass: 60 })
    const hit = collide(a, b)!
    expect(hit.closing).toBeCloseTo(3, 10)
    expect(hit.impulse).toBeCloseTo((3 * 1.15) / (1 / a.mass + 1 / b.mass), 10)
    for (let i = 0; i < 5; i++) expect(collide(a, b)!.impulse).toBe(0)
    expect(a.mass * a.vx + b.mass * b.vx).toBeCloseTo(3 * a.mass * c, 10)
    expect(a.mass * a.vz + b.mass * b.vz).toBeCloseTo(3 * a.mass * s, 10)
    expect((b.vx - a.vx) * c + (b.vz - a.vz) * s).toBeCloseTo(0.45, 10)
    expect(a.omega).toBeCloseTo(0, 10)
    expect(b.omega).toBeCloseTo(0, 10)
  }
})

test('a slow push settles without rebound and steady contact adds no energy', () => {
  const a = robot({ vx: 0.2 })
  const b = robot({ x: 2 * a.half })
  collide(a, b)
  expect(a.vx).toBeCloseTo(0.1, 10)
  expect(b.vx).toBeCloseTo(0.1, 10)
  const rest = robot()
  const overlap = robot({ x: 0.3, z: 0.2, yaw: 0.4 })
  expect(collide(rest, overlap)!.impulse).toBe(0)
  expect(clearance(rest, overlap, rest.half)).toBeCloseTo(0, 10)
  expect(energy(rest) + energy(overlap)).toBe(0)
})

test('an offset strike turns both chassis and conserves angular momentum about the field origin', () => {
  const a = robot({ vx: 3 })
  const b = robot({ x: 2 * a.half, z: 0.32 })
  const before = angularMomentum(a) + angularMomentum(b)
  const hit = collide(a, b)!
  expect(hit.x).toBeCloseTo(a.half, 10)
  expect(hit.z).toBeCloseTo(0.16, 10)
  expect(a.omega).toBeGreaterThan(0)
  expect(a.omega).toBeCloseTo(b.omega, 10)
  expect(angularMomentum(a) + angularMomentum(b)).toBeCloseTo(before, 10)
})

test('one end of a spinning face can strike even with stationary centers', () => {
  const a = robot({ omega: 2 })
  const b = robot({ x: 2 * a.half })
  const before = energy(a)
  const hit = collide(a, b)!
  expect(hit.z).toBeCloseTo(-a.half, 10)
  expect(hit.closing).toBeCloseTo(2 * a.half, 10)
  expect(a.omega).toBeLessThan(2)
  expect(b.vx).toBeGreaterThan(0)
  expect(energy(a) + energy(b)).toBeLessThan(before)
})

test('friction stops small slip at the contact and saturates on a fast slide', () => {
  for (const vz of [0.25, 5]) {
    const a = robot({ vx: 1, vz })
    const b = robot({ x: 2 * a.half })
    const hit = collide(a, b)!
    const slip = a.vz - b.vz + a.half * a.omega + b.half * b.omega
    expect(b.vz).toBeGreaterThan(0)
    expect(a.omega).toBeLessThan(0)
    if (vz === 5) {
      expect(b.mass * b.vz).toBeCloseTo(0.4 * hit.impulse, 10)
      expect(slip).toBeGreaterThan(0)
    } else expect(slip).toBeCloseTo(0, 10)
  }
})

test('spinning impacts dissipate energy on every pass in either body order', () => {
  for (const yaw of [-0.6, -0.15, -0.001, 0, 0.001, 0.15, 0.6]) {
    for (const omega of [-3, 0, 3]) {
      const a = robot({ half: BUMPER, vx: 2, vz: 3, omega })
      const b = robot({ x: 0.84, z: 0.08, mass: 61, yaw, vx: -1, vz: -1, omega: 1.5 })
      const copyA = { ...a },
        copyB = { ...b }
      for (let pass = 0; pass < 4; pass++) {
        const before = energy(a) + energy(b)
        const hit = collide(a, b)!
        const reversed = collide(copyB, copyA)!
        expect(hit.impulse).toBeCloseTo(reversed.impulse, 9)
        expect(energy(a) + energy(b)).toBeLessThanOrEqual(before + 1e-10)
        expect(clearance(a, b)).toBeCloseTo(0, 10)
      }
      for (const key of ['vx', 'vz', 'omega'] as const) {
        expect(a[key]).toBeCloseTo(copyA[key], 9)
        expect(b[key]).toBeCloseTo(copyB[key], 9)
      }
    }
  }
})

test('a glancing strike stays separated and converges as the substep is halved', () => {
  function run(hz: number) {
    const a = robot({ x: -1.5, z: -0.1, vx: 3.6, vz: 0.4, yaw: 0.2, half: BUMPER })
    const b = robot({ z: 0.25, vx: -0.3, vz: -0.15, yaw: -0.48, mass: 58 })
    let hits = 0,
      minGap = Infinity
    for (let i = 0; i < hz; i++) {
      for (const body of [a, b]) {
        body.x += body.vx / hz
        body.z += body.vz / hz
        body.yaw += body.omega / hz
      }
      for (let pass = 0; pass < 4; pass++) {
        const before = energy(a) + energy(b)
        const hit = collide(a, b)
        if (!hit) break
        if (hit.impulse) hits++
        expect(energy(a) + energy(b)).toBeLessThanOrEqual(before + 1e-10)
      }
      minGap = Math.min(minGap, clearance(a, b))
    }
    expect(minGap).toBeGreaterThan(-1e-10)
    expect(hits).toBe(1)
    return [a, b]
  }
  const coarse = run(180)
  const fine = run(360)
  for (const i of [0, 1]) {
    expect(Math.abs(coarse[i].yaw - fine[i].yaw)).toBeLessThan(0.04)
    expect(Math.abs(coarse[i].vx - fine[i].vx)).toBeLessThan(0.04)
    expect(Math.abs(coarse[i].vz - fine[i].vz)).toBeLessThan(0.04)
  }
})
