import { expect, test } from 'bun:test'
import { Euler, Quaternion, Vector3 } from 'three'
import { cubeTumble, support } from '../src/2023/cubeTumble'
import { FIELD_MAX_Z } from '../src/2023/fieldLayout'
import { grip } from '../src/2023/kinematics'

const half = grip('cube')
const flat = {
  p: new Vector3(0, 0.92, 4.6),
  q: new Quaternion(),
  v: new Vector3(),
  spin: new Vector3(),
  restitution: 0.4,
}

test('a centered face drop shares one rebound between its four contacts', () => {
  const f = cubeTumble(flat)!
  const hit = f.frames[1]
  const falling = Math.sqrt(2 * 9.80665 * (flat.p.y - half))
  expect(f.impact).toBeCloseTo(falling / 9.80665, 2)
  expect(hit.v.y).toBeCloseTo(flat.restitution * falling, 2)
  expect(hit.spin.length()).toBeLessThan(0.01)
  const end = f.frames.at(-1)!
  expect(Math.hypot(end.p.x, end.p.z - flat.p.z)).toBeLessThan(0.001)
  expect(support(end.q)).toBeCloseTo(half, 4)
  expect(flat.v.length() + flat.spin.length()).toBe(0)
})

test('an inclined corner transfers momentum laterally and starts both rocking axes', () => {
  const q = new Quaternion().setFromEuler(new Euler(0.2, 0.4, -0.55, 'YZX'))
  const f = cubeTumble({ ...flat, q })!
  const hit = f.frames[1]
  expect(Math.abs(hit.v.x)).toBeGreaterThan(0.2)
  expect(Math.abs(hit.v.z)).toBeGreaterThan(0.2)
  expect(Math.abs(hit.spin.x)).toBeGreaterThan(1)
  expect(Math.abs(hit.spin.z)).toBeGreaterThan(1)
  let previous = Infinity
  for (const { p, v, spin } of f.frames) {
    const energy = 9.80665 * p.y + v.lengthSq() / 2 + (5 / 9) * half ** 2 * spin.lengthSq()
    // Sub-millimetre correction for compressed contacts can add a little
    // potential energy while restoring the surface of the shell.
    expect(energy).toBeLessThan(previous + 0.001)
    previous = energy
  }
  expect(previous).toBeCloseTo(9.80665 * half, 3)
})

test('a glancing rail strike redirects speed and spin below the top edge only', () => {
  const towardRail = {
    ...flat,
    p: new Vector3(0, 0.3, 5.02),
    v: new Vector3(1, -0.1, 1.4),
    q: new Quaternion().setFromEuler(new Euler(0.2, 0.3, 0.2, 'YZX')),
  }
  const f = cubeTumble(towardRail)!
  const hit = f.frames[1]
  expect(hit.time).toBeLessThan(f.impact)
  expect(hit.p.z + support(hit.q, true)).toBeCloseTo(FIELD_MAX_Z, 2)
  expect(hit.v.z).toBeLessThan(0)
  expect(hit.v.x).toBeWithin(0, towardRail.v.x)
  expect(Math.abs(hit.spin.y)).toBeGreaterThan(1)
  expect(f.at(f.impact).center.z).toBeLessThan(hit.p.z)
  expect(cubeTumble({ ...towardRail, p: new Vector3(0, 0.9, 5.02) })).toBeUndefined()
})
