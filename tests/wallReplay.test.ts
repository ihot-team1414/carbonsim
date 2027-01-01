import { expect, test } from 'bun:test'
import { clearance, otherHalf, type Forecast } from '../src/2023/avoidance'
import { measuredBrake } from '../src/2023/braking'
import { lineup, observedDrive, restoreContact, type ContactData } from '../src/2023/contacts'
import { startAtContact } from '../src/2023/contactTracking'
import { constrainField } from '../src/2023/fieldContact'
import { FIELD_CENTER_X, GRID, HIGH_X } from '../src/2023/fieldLayout'
import { BUMPER, defaults, extent, folded, plan, type Plan } from '../src/2023/motion'
import { slice } from '../src/2023/physics'
import { replay } from '../src/2023/traffic'
import { packContact, unpackContact } from '../src/2023/trafficWorker'
import { zebraMatches } from '../src/2023/zebra'
import { moved } from './moved'

const mirror = (x: number) => 2 * FIELD_CENTER_X - x
const rear = mirror(HIGH_X)

/** Where the others get to while Carbon is busy elsewhere, the same for a worker. */
function capture(at: Forecast, seconds: number) {
  const p = plan(defaults, { mode: 'score', x: -5, z: 0, yaw: 0 })
  let data!: ContactData
  const run = observedDrive(p, at, 0, false, (d) => (data = d), undefined, seconds)
  const worker = restoreContact(p, unpackContact(structuredClone(packContact(data))))
  return (t: number) => {
    const frame = run.sample(t)!
    expect(worker.sample(t)).toEqual(frame)
    return frame.peers
  }
}

test('SF13 team 870 drives its loading-lane track in either recording orientation', () => {
  const tape = zebraMatches.find((m) => m.match.endsWith('_sf13m1'))!
  for (const replace of [148, 5460]) {
    const recording = replay(tape, replace)
    const index = recording.teams.findIndex((r) => r.team === 870)
    const at = (t: number) => [recording.at(30.750879984445656 + t)[index]]
    const sample = capture(at, 1.9)
    let farthest = 0
    for (let t = 0; t < 1.85; t += slice) {
      const [p] = sample(t)
      const [raw] = at(t)
      // It follows with wheels, and a box is not quite as small as 870 was.
      expect(Math.hypot(p.x - raw.x, p.z - raw.z)).toBeLessThan(0.25)
      farthest = Math.max(farthest, recording.mirror ? p.x : mirror(p.x))
    }
    expect(farthest).toBeGreaterThan(1.95)
  }
}, 30000)

test('a robot shoved from behind in either loading lane ends up against the rear wall', () => {
  for (const side of [1, -1]) {
    const x = (u: number) => (side === 1 ? u : mirror(u))
    const at = (t: number) => [
      { x: x(1.6 + 0.7 * Math.min(t, 0.6)), z: 4, vx: side * (t < 0.6 ? 0.7 : 0), vz: 0, yaw: 0 },
      { x: x(0.3 + 3 * t), z: 4, vx: side * 3, vz: 0, yaw: 0 },
    ]
    const sample = capture(at, 1.2)
    let previous = 1.6,
      peak = 0
    for (let t = 0; t < 1.19; t += slice) {
      const [a, b] = sample(t)
      const u = x(a.x)
      expect(Math.abs(u - previous)).toBeLessThan(0.08)
      // Bumpers give a little, on the wall and between the two.
      expect(u + otherHalf).toBeLessThan(rear + 0.05)
      expect(clearance(a, b, otherHalf)).toBeGreaterThan(-0.05)
      previous = u
      peak = Math.max(peak, side * a.vx)
    }
    expect(peak).toBeGreaterThan(1)
    expect(previous + otherHalf).toBeGreaterThan(rear - 0.1)
    const own = { ...at(0)[0], x: x(GRID - BUMPER), half: BUMPER, omega: 0, mass: 52 }
    const introduced = { ...at(0)[0], half: otherHalf, omega: 0, mass: 54 }
    startAtContact(own, introduced)
    expect(x(introduced.x)).toBeCloseTo(GRID + otherHalf, 9)
  }
}, 30000)

test('only somebody who stands where we do is moved aside before a run starts', () => {
  const own = { x: 1.1, z: 0, yaw: 0, vx: 0, vz: 0, omega: 0, half: BUMPER, mass: 52 }
  const at: Forecast = (t) => [
    { x: 0.6, z: 0.3, yaw: 0, vx: 0, vz: 0 },
    { x: -2 + t, z: 2, yaw: 0.4, vx: 1, vz: 0 },
  ]
  const [near, far] = lineup(at, 0, own)!
  expect(clearance(own, { ...near.at }, BUMPER)).toBeGreaterThan(-1e-9)
  expect(Math.hypot(near.at.x - 0.6, near.at.z - 0.3)).toBeLessThan(0.5)
  expect([far.at.x, far.at.z, far.at.yaw]).toEqual([-2, 2, 0.4])
  expect(far.at.vx).toBeCloseTo(1, 9)
})

test('a rolling corner keeps spin and tangential motion on a flat face at fractional ticks', () => {
  const yaw = 0.23,
    step = slice
  const a = { x: GRID - extent(yaw), z: 0.4, yaw }
  const velocity = { vx: 1, vz: -1.4, omega: 2.62 }
  const b = {
    x: a.x + step,
    z: a.z + step * velocity.vz,
    yaw: yaw + step * velocity.omega,
    ...velocity,
    half: BUMPER,
  }
  constrainField(b, a, false, 'own')
  expect(b.x + extent(b.yaw)).toBeCloseTo(GRID, 10)
  expect([b.vx, b.vz, b.omega]).toEqual([0, velocity.vz, velocity.omega])
  const solved = { ...b }
  constrainField(b, a, false, 'own')
  expect(b).toEqual(solved)
})

test('a moving retry retains the measured twist and a redirect can supply real history', () => {
  const x = -6.682685061313452,
    z = 3.8249792811039343,
    yaw = -2.1225544138797816
  const vx = -2.24437255441412,
    vz = 0.5552729871705075,
    omega = -0.688172960021296
  const req = { mode: 'pickup' as const, x, z, yaw }
  function history(p: Plan): Plan {
    return moved(p, (t) => {
      const s = p.sample(t)
      return t < 0 ? { ...s, q: folded(x + vx * t, z + vz * t), yaw: yaw + omega * t } : s
    })
  }
  const brake = measuredBrake(history(plan(defaults, req)), 0, false)
  const retry = plan(defaults, { ...req, brake })
  const at = () => [{ x: 0, z: 4, yaw: 0, vx: 0, vz: 0 }]
  const initial = (p: Plan) =>
    observedDrive(p, at, 0, false, undefined, undefined, 0.1)!.sample(0)!.own
  const first = initial(retry)
  expect(first.vx).toBeCloseTo(brake.vx, 1)
  expect(first.vz).toBeCloseTo(brake.vz, 1)
  expect(first.omega).toBeCloseTo(brake.omega, 1)
  const resumed = history(retry)
  const command = initial(resumed)
  expect(command.vx).toBeCloseTo(vx, 1)
  expect(command.vz).toBeCloseTo(vz, 1)
  expect(command.omega).toBeCloseTo(omega, 1)
})
