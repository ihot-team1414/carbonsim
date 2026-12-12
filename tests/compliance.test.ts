import { expect, test } from 'bun:test'
import { Compliance } from '../src/compliance'
import { type Pose, blocked, defaults, folded, inside, plan, smooth } from '../src/motion'
import { stations } from '../src/terrain'

const reach: Pose = [100, -84, -26, -4, 0]
const error = (a: Pose, q: Pose) => Math.max(...a.map((v, i) => Math.abs(v - q[i])))

function stroke(hz: number) {
  const response = new Compliance()
  const samples = []
  for (let i = 0; i <= hz; i++) {
    const q: Pose = [...reach]
    q[0] -= 15 * smooth(Math.min(1, i / (0.4 * hz)))
    const a = response.step(q, 0, true, defaults, 1 / hz)
    if (i % (hz / 15) === 0) samples.push(a[0] - q[0])
  }
  return samples
}

test('acceleration, braking, rebound and settling agree in simulation time', () => {
  const ref = stroke(240)
  expect(ref[2]).toBeGreaterThan(0.7)
  expect(ref[5]).toBeLessThan(-0.7)
  expect(ref[7]).toBeGreaterThan(0.15)
  expect(Math.abs(ref[12] - ref[15])).toBeLessThan(0.01)
  for (const hz of [30, 60, 120]) {
    const run = stroke(hz)
    for (const [i, v] of run.entries()) expect(Math.abs(v - ref[i])).toBeLessThan(0.12)
  }
})

test('static sag tracks payload and gear play remembers the direction of approach', () => {
  function settle(held: boolean, direction: number) {
    const response = new Compliance()
    let actual = reach
    for (let i = 0; i <= 150; i++) {
      const q: Pose = [...reach]
      q[0] -= direction * (1 - smooth(Math.min(i / 30, 1)))
      actual = response.step(q, 0, held, defaults, 1 / 60)
    }
    return actual
  }
  const loaded = settle(true, 1)
  expect(loaded[2]).toBeLessThan(settle(false, 1)[2] - 0.008)
  expect(settle(true, -1)[0] - loaded[0]).toBeCloseTo(0.13, 2)
})

test('uneven frames, pauses and a zero-time handoff do not inject an impulse', () => {
  const response = new Compliance()
  let x = -6
  let prior = 0
  for (let i = 0; i < 100; i++) {
    const dt = i % 2 ? 1 / 30 : 1 / 144
    x += dt
    const q = folded(x, -2)
    const a = response.step(q, 0, true, defaults, dt)
    expect(response.step([...q], 0, true, defaults, 0)).toEqual(a)
    if (i > 60) expect(a[1]).toBeCloseTo(prior, 5)
    prior = a[1]
  }
  response.reset()
  expect(response.step(reach, 0, false, defaults, 0)).toEqual(reach)
})

test('a real cable crossing excites the folded arm and stays inside the bumper', () => {
  for (const piece of ['cube', 'cone'] as const) {
    const response = new Compliance()
    const c = { ...defaults, piece }
    let peak = 0
    for (let i = 0; i <= 120; i++) {
      const q = folded(stations[0].x - 1 + i / 60, -2)
      const a = response.step(q, 0, true, c, 1 / 120)
      expect(inside(a, piece, true)).toBe(true)
      peak = Math.max(peak, error(a, q))
    }
    expect(peak).toBeGreaterThan(0.4)
    expect(peak).toBeLessThanOrEqual(1.40001)
  }
})

test('floor cycles preserve the command, clearance and contact poses', () => {
  for (const piece of ['cone', 'cube'] as const) {
    const c = {
      ...defaults,
      piece,
      source: 'floor' as const,
      col: piece === 'cone' ? 2 : 1,
      distance: 0.9,
    }
    const cycle = plan(c)
    const response = new Compliance()
    let peak = 0
    for (let t = 0; t < cycle.total; t += 1 / 60) {
      const { q, yaw, held, phase } = cycle.sample(t)
      const original: Pose = [...q]
      const contact = ['Intake', 'Grip', 'Place', 'Release'].includes(phase.name)
      const a = response.step(q, yaw, held, c, 1 / 60, contact ? 0 : 1)
      expect(q).toEqual(original)
      expect(a.slice(3)).toEqual(q.slice(3))
      if (contact) expect(a).toEqual(q)
      expect(blocked(a, c, held)).toBe('')
      peak = Math.max(peak, error(a, q))
    }
    expect(peak).toBeGreaterThan(0.4)
    expect(peak).toBeLessThanOrEqual(1.40001)
  }
})

test('contact gain hides deflection while the same springs keep moving', () => {
  const free = new Compliance(),
    contact = new Compliance()
  for (let i = 0; i <= 12; i++) {
    const q: Pose = [...reach]
    q[0] -= 0.01 * i ** 2
    const actual = free.step(q, 0, true, defaults, 1 / 60)
    expect(contact.step(q, 0, true, defaults, 1 / 60, 0)).toEqual(q)
    if (i === 12) {
      expect(error(actual, q)).toBeGreaterThan(0.15)
      expect(contact.step(q, 0, true, defaults, 0)).toEqual(actual)
    }
  }
})

test('a seated floor piece keeps its ground clearance even with residual motion', () => {
  for (const piece of ['cone', 'cube'] as const) {
    const c = {
      ...defaults,
      piece,
      source: 'floor' as const,
      col: piece === 'cone' ? 2 : 1,
      distance: 0.9,
    }
    const p = plan(c)
    const s = new Compliance()
    for (let t = 0; t < p.grab; t += 1 / 60) {
      const { q, yaw } = p.sample(t)
      s.step(q, yaw, false, c, 1 / 60)
    }
    const { q, yaw } = p.sample(p.grab)
    expect(s.step(q, yaw, true, c, 1 / 60)).toEqual(q)
  }
})

test('chassis acceleration loads the arm in its own plane', () => {
  function deflection(yaw: number) {
    const response = new Compliance()
    let delta = 0
    for (let i = 0; i <= 30; i++) {
      const q = folded(-5 + 2 * (i / 60) ** 2, 0) // 4 m/s² along field X
      delta = response.step(q, yaw, true, defaults, 1 / 60)[0] - q[0]
    }
    return delta
  }
  expect(deflection(0)).toBeGreaterThan(0.15)
  expect(deflection(Math.PI)).toBeLessThan(-0.15)
  expect(Math.abs(deflection(Math.PI / 2))).toBeLessThan(0.01)
})
