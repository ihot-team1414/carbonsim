import { expect, test } from 'bun:test'
import { FIELD_CENTER_X as cx, FIELD_CENTER_Z as cz, stations } from '../src/2023/fieldLayout'
import { wheelbase as w } from '../src/2023/physics'
import { roadInput } from '../src/2023/roadInput'

const flat = { height: 0, pitch: 0, roll: 0 }

test('the same carpet patch survives pauses, seeks and changes of seed', () => {
  const at = (seed: number) => roadInput(-6.3, 2.7, 0.38, seed)
  const initial = at(1414)
  expect(at(1414)).toEqual(initial)
  expect(at(7821)).not.toEqual(initial)
  for (let i = 0; i < 100; i++) roadInput(-8 + i / 20, 3, i, i)
  expect(at(1414)).toEqual(initial)
  expect(at(0)).toEqual(flat)
  expect(roadInput(cx - w, cz, 0, 0)).toEqual(flat)
})

test('each axle reads the same centreline ridge, with the terrain pitch and roll signs', () => {
  const front = roadInput(cx - w, cz, 0, 1414)
  const rear = roadInput(cx + w, cz, 0, 1414)
  const side = roadInput(cx - w, cz, Math.PI / 2, 1414)
  expect(front.pitch).toBeGreaterThan(0.0005)
  expect(rear.pitch).toBeLessThan(-0.0005)
  expect(side.roll).toBeCloseTo(front.pitch, 12)
  expect(side.pitch).toBeCloseTo(-front.roll, 12)
  expect(side.height).toBeCloseTo(front.height, 12)
})

test('a shared pair of wheel contacts gives the same average height from either side', () => {
  for (const yaw of [0, 0.37, -1.8, Math.PI]) {
    const c = Math.cos(yaw),
      s = Math.sin(yaw)
    const at = (a: number, b: number) => roadInput(cx + c * a - s * b, 2 + s * a + c * b, yaw, 19)
    const front = at(-w, 0),
      rear = at(w, 0)
    const left = at(0, -w),
      right = at(0, w)
    expect(front.height + w * front.pitch).toBeCloseTo(rear.height - w * rear.pitch, 12)
    expect(left.height - w * left.roll).toBeCloseTo(right.height + w * right.roll, 12)
  }
})

test('the deck and cable cover mask only the wheels on the rigid surface', () => {
  for (const { x, z } of stations) {
    expect(roadInput(x, z, 0.45, 1414)).toEqual(flat)
    const axle = roadInput(x - w, -2, 0, 1414)
    expect(axle.height + w * axle.pitch).toBeCloseTo(0, 12)
    expect(Math.abs(axle.height - w * axle.pitch)).toBeGreaterThan(1e-6)
  }
})

test('open carpet has sub-millimetre variation correlated over nearby positions', () => {
  const height = (x: number) => roadInput(x, 2.5, 0, 1414).height
  let energy = 0,
    near = 0,
    far = 0
  for (let i = 0; i < 100; i++) {
    const x = -8.9 + i * 0.025
    const h = height(x)
    energy += h * h
    near += (height(x + 0.025) - h) ** 2
    far += (height(x + 0.3) - h) ** 2
  }
  const rms = Math.sqrt(energy / 100)
  expect(rms).toBeGreaterThan(0.00005)
  expect(rms).toBeLessThan(0.00025)
  expect(near).toBeLessThan(far / 10)
})

test('seams give bounded kicks at 4.5 m/s and 180 Hz, including during a spin', () => {
  const hz = 180,
    step = 4.5 / hz
  for (const sample of [
    (d: number) => roadInput(-6.4 + d, -2, 0, 1414),
    (d: number) => roadInput(-6.4 + d, 0, 0, 19),
    (d: number) => roadInput(-6, -2 + d, 0, 7821),
    (d: number) => roadInput(cx, 2, (d / Math.hypot(w, w)) % (2 * Math.PI), 1414),
  ]) {
    let a = sample(0),
      b = sample(step)
    let heave = 0,
      angular = 0
    for (let i = 2; i <= 240; i++) {
      const p = sample(i * step)
      const acceleration = (k: keyof typeof p) => Math.abs(p[k] - 2 * b[k] + a[k]) * hz ** 2
      heave = Math.max(heave, acceleration('height'))
      angular = Math.max(angular, acceleration('pitch'), acceleration('roll'))
      a = b
      b = p
    }
    expect(heave).toBeGreaterThan(1)
    expect(heave).toBeLessThan(5)
    expect(angular).toBeLessThan(15)
  }
})
