import { expect, test } from 'bun:test'
import { clearance, otherHalf, type Forecast } from '../src/2023/avoidance'
import { measuredBrake } from '../src/2023/braking'
import { LiveContact, observedDrive, restoreContact, type ContactData } from '../src/2023/contacts'
import { startAtContact } from '../src/2023/contactTracking'
import { Driver } from '../src/2023/drive'
import { constrainField } from '../src/2023/fieldContact'
import { FIELD_CENTER_X, GRID, HIGH_X } from '../src/2023/fieldLayout'
import { BUMPER, defaults, extent, folded, plan, type Plan } from '../src/2023/motion'
import { replay } from '../src/2023/traffic'
import { packContact, unpackContact } from '../src/2023/trafficWorker'
import { zebraMatches } from '../src/2023/zebra'
import { moved } from './moved'

const step = 1 / 180
const mirror = (x: number) => 2 * FIELD_CENTER_X - x
const rear = mirror(HIGH_X)

function capture(at: Forecast, seconds: number) {
  const p = plan(defaults, { mode: 'score', x: -5, z: 0, yaw: 0 })
  let data!: ContactData
  const run = observedDrive(p, at, 0, false, (d) => (data = d), undefined, seconds)!
  const worker = restoreContact(p, unpackContact(structuredClone(packContact(data))))
  const live = new LiveContact()
  const driver = new Driver()
  driver.pose = { x: -5, z: 0, yaw: 0 }
  return (t: number) => {
    live.advance(driver, defaults, at, t, step)
    const frame = run.sample(t)!
    expect(worker.sample(t)).toEqual(frame)
    expect(worker.sample(t + step / 2)).toEqual(run.sample(t + step / 2))
    for (const [j, b] of frame.peers.entries()) {
      const peer = live.peers![j]
      for (const key of ['x', 'z', 'yaw', 'vx', 'vz', 'omega'] as const)
        expect(peer[key]).toBeCloseTo(b[key], 9)
    }
    return frame.peers
  }
}

test('SF13 team 870 keeps its unperturbed loading-lane track in either recording orientation', () => {
  const tape = zebraMatches.find((m) => m.match.endsWith('_sf13m1'))!
  for (const replace of [148, 5460]) {
    const recording = replay(tape, replace)
    const index = recording.teams.findIndex((r) => r.team === 870)
    const at = (t: number) => [recording.at(30.750879984445656 + t)[index]]
    const sample = capture(at, 1.9)
    let farthest = 0
    for (let k = 0; k < 330; k++) {
      const t = k * step
      const [p] = sample(t)
      const [raw] = at(t)
      for (const key of ['x', 'z', 'yaw', 'vx', 'vz'] as const)
        expect(p[key]).toBeCloseTo(raw[key], 9)
      farthest = Math.max(farthest, recording.mirror ? p.x : mirror(p.x))
    }
    expect(farthest).toBeGreaterThan(2.08)
  }
})

test('a later impact in either loading lane pushes against the rear wall without a snap', () => {
  for (const side of [1, -1]) {
    const x = (u: number) => (side === 1 ? u : mirror(u))
    const at = (t: number) => [
      { x: x(1.82 + 0.7 * t), z: 4, vx: side * 0.7, vz: 0, yaw: 0 },
      { x: x(0.6 + 3 * t), z: 4, vx: side * 3, vz: 0, yaw: 0 },
    ]
    const sample = capture(at, 0.7)
    let previous = 1.82,
      peak = 0
    for (let k = 0; k < 120; k++) {
      const [a, b] = sample(k * step)
      const u = x(a.x)
      expect(Math.abs(u - previous)).toBeLessThan(0.025)
      expect(u + otherHalf).toBeLessThanOrEqual(rear + 1e-8)
      expect(clearance(a, b, otherHalf)).toBeGreaterThan(-0.002)
      previous = u
      peak = Math.max(peak, side * a.vx)
    }
    expect(peak).toBeGreaterThan(1)
    expect(previous + otherHalf).toBeCloseTo(rear, 7)
    const own = { ...at(0)[0], x: x(GRID - BUMPER), half: BUMPER, omega: 0, mass: 52 }
    const introduced = { ...at(0)[0], half: otherHalf, omega: 0, mass: 54 }
    startAtContact(own, introduced)
    expect(x(introduced.x)).toBeCloseTo(GRID + otherHalf, 9)
  }
})

test('a rolling corner keeps spin and tangential motion on a flat face at fractional ticks', () => {
  const yaw = 0.23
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

  const at = (t: number) => [
    {
      x: rear - (otherHalf * extent(yaw)) / BUMPER + t,
      z: 4 - 1.4 * t,
      yaw: yaw + 2.62 * t,
      vx: 1,
      vz: -1.4,
    },
  ]
  const p = plan(defaults, { mode: 'score', x: -5, z: 0, yaw: 0 })
  const run = observedDrive(p, at, 0, false, undefined, undefined, 0.1)!
  for (let i = 0; i < 48; i++) {
    const f = run.sample((i * step) / 8)!.peers[0]
    expect(f.x + (otherHalf * extent(f.yaw)) / BUMPER).toBeCloseTo(rear, 9)
    expect(f.omega).toBeGreaterThan(2.5)
    expect(f.vz).toBeLessThan(-1.3)
  }
})

test('a divider correction rechecks a previously separated pair on the d03 split', () => {
  // The public d03 split at 59.236951699 s. 6328 clears 1414 by 0.321 mm
  // before meeting the divider. Its corrected centre must enter the pair solve.
  const raw = {
    x: -9.934063432888223,
    z: 3.202642126946378,
    yaw: 3.255503789935639,
    vx: 2.3571090421514453,
    vz: -0.6841483838820235,
  }
  const at = (t: number) => [
    {
      ...raw,
      x: raw.x + raw.vx * t,
      z: raw.z + raw.vz * t,
      yaw: raw.yaw + 0.8759817322712478 * t,
    },
  ]
  const live = new LiveContact()
  const driver = new Driver()
  const dt = step * 0.75
  driver.pose = { x: -9.44664028226283, z: 4.182036518009376, yaw: 2.304691357859801 }
  live.advance(driver, defaults, at, -dt, dt)
  driver.pose = { x: -9.450070031072816, z: 4.1865942741031175, yaw: 2.3198577477812155 }
  driver.twist = { vx: -0.8346934007369686, vz: 1.0911177502409266, omega: 3.6232669144728313 }
  expect(clearance(driver.pose, raw)).toBeCloseTo(0.000320747, 8)
  live.advance(driver, defaults, at, 0, dt)
  const peer = live.peers![0]
  expect(live.last!.impulse).toBeGreaterThan(4)
  expect(clearance(driver.pose, peer)).toBeGreaterThan(-0.00001)
  expect(peer.z - (otherHalf * extent(peer.yaw)) / BUMPER).toBeCloseTo(2.752, 9)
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
  expect([first.vx, first.vz, first.omega]).toEqual([brake.vx, brake.vz, brake.omega])
  const resumed = history(retry)
  const a = resumed.sample(-step / 2),
    b = resumed.sample(step / 2)
  const command = initial(resumed)
  expect(command.vx).toBeCloseTo((b.q[3] - a.q[3]) / step, 10)
  expect(command.vz).toBeCloseTo((b.q[4] - a.q[4]) / step, 10)
  expect(command.omega).toBeCloseTo((b.yaw - a.yaw) / step, 10)
})
