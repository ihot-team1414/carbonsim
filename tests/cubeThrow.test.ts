import { expect, test } from 'bun:test'
import { Euler, Matrix4, Quaternion, Vector3 } from 'three'
import { cubeLanding, cubeThrow, throwFor } from '../src/2023/cubeThrow'
import { FIELD_MAX_Z, HIGH_X, LOW_X } from '../src/2023/fieldLayout'
import { cubeExtent, grip, RAD } from '../src/2023/kinematics'

const { at, impact, duration } = cubeThrow
const half = grip('cube')

type Pose = ReturnType<typeof at>
const rotation = (p: Pose) => new Quaternion().fromArray(p.quaternion)
// Independent support of the rendered rounded box along each world axis.
function extent(p: Pose, axis: number) {
  const m = new Matrix4().makeRotationFromQuaternion(rotation(p)).elements
  return 0.039 + 0.082 * (Math.abs(m[axis]) + Math.abs(m[axis + 4]) + Math.abs(m[axis + 8]))
}
function clearance(p: Pose) {
  return p.cargo[1] + half - extent(p, 1)
}

test('the overhead release clears the double station and spins forward under gravity', () => {
  const start = at(0)
  expect(start.cargo[0]).toBe(HIGH_X)
  expect(start.cargo[1] + half).toBeCloseTo(2.3, 8)
  expect(clearance(start)).toBeGreaterThan(1.984) // top rail
  expect(start.cargoYaw).toBe(Math.PI)
  for (const t of [0.05, 0.2, 0.4465, 0.8]) {
    const { cargo, roll, cargoYaw } = at(t)
    expect(cargo[0]).toBeCloseTo(HIGH_X + 6.09 * t, 8)
    expect(cargo[1]).toBeCloseTo(start.cargo[1] + 2 * t - (9.80665 * t ** 2) / 2, 5)
    expect(cargo[2]).toBe(4.48)
    expect(cargoYaw).toBe(Math.PI)
    expect(roll).toBeCloseTo(start.roll + 6.5 * t, 8)
  }
})

test('carpet contact slows the cube and each successive bounce loses height', () => {
  expect(impact).toBeCloseTo(0.9, 2)
  const hit = at(impact)
  expect(clearance(at(impact - 0.001))).toBeGreaterThan(0)
  expect(clearance(hit)).toBeCloseTo(0, 8)
  expect(hit.cargo[0]).toBeCloseTo(-7.75, 2)
  const forwardSpeed = (at(impact + 0.1).cargo[0] - hit.cargo[0]) / 0.1
  expect(forwardSpeed).toBeGreaterThan(0.5)
  expect(forwardSpeed).toBeLessThan(2)
  const peaks: number[] = []
  let peak = 0
  for (let ms = 1; ms <= (duration - impact) * 1000; ms++) {
    const height = clearance(at(impact + ms / 1000))
    peak = Math.max(peak, height)
    if (height < 1e-8 && peak > 0.001) {
      peaks.push(peak)
      peak = 0
    }
  }
  expect(peaks.length).toBeGreaterThanOrEqual(3)
  expect(peaks[0]).toBeCloseTo(0.44, 2)
  expect(peaks[1]).toBeCloseTo(0.07, 2)
  for (let i = 1; i < peaks.length; i++) expect(peaks[i]).toBeLessThan(peaks[i - 1])
})

test('the shell stays above carpet and inside the protected edge through sleep', () => {
  let previous = at(0)
  let lowest = Infinity,
    farthest = -Infinity,
    jump = 0
  for (let ms = 1; ms <= Math.ceil(duration * 1000); ms++) {
    const p = at(ms / 1000)
    lowest = Math.min(lowest, clearance(p))
    farthest = Math.max(farthest, p.cargo[0] + cubeExtent(p.roll / RAD))
    jump = Math.max(
      jump,
      Math.hypot(
        p.cargo[0] - previous.cargo[0],
        p.cargo[1] - previous.cargo[1],
        p.cargo[2] - previous.cargo[2],
        half * (p.roll - previous.roll),
      ),
    )
    previous = p
  }
  expect(lowest).toBeGreaterThanOrEqual(-1e-9)
  expect(farthest).toBeLessThan(-6.8812)
  expect(jump).toBeLessThan(0.01)
  expect(duration).toBeGreaterThan(impact + 0.8)
  expect(duration).toBeLessThan(2) // cubeContact's integration cap
  expect(cubeLanding.x).toBeCloseTo(-7.15, 2)
  expect(cubeLanding.z).toBe(4.48)
  expect(at(duration)).toEqual({
    cargo: [cubeLanding.x, 0, cubeLanding.z],
    roll: 0,
    bank: 0,
    quaternion: [0, -1, 0, Math.cos(Math.PI / 2)],
    cargoYaw: Math.PI,
  })
})

test('scrubbing or replanning cannot mutate the throw or either clamped endpoint', () => {
  const release = at(0),
    bounce = at(impact + 0.125),
    rest = at(duration)
  at(duration + 1).cargo[0] = 0
  at(impact + 0.125).cargo[1] = 0
  at(-1).cargo[2] = 0
  expect(at(-Infinity)).toEqual(release)
  expect(at(Infinity)).toEqual(rest)
  expect(at(impact + 0.125)).toEqual(bounce)
})

test('a seed reuses one solved flight and replays exactly after cache eviction', () => {
  expect(throwFor()).toBe(cubeThrow)
  expect(throwFor(0).landing).toBe(cubeLanding)
  const seed = 0xfedcba98
  const toss = throwFor(seed)
  const times = [-Infinity, 0.1375, toss.impact, toss.impact + 0.1, Infinity]
  const poses = times.map(toss.at)
  toss.at(0.1375).cargo.fill(0)
  toss.at(0.1375).quaternion.fill(0)
  toss.at(Infinity).quaternion.fill(0)
  expect(times.map(toss.at)).toEqual(poses)
  expect(throwFor(seed)).toBe(toss)
  for (let i = 1; i <= 16; i++) throwFor(i)
  const replay = throwFor(seed)
  expect(replay).not.toBe(toss)
  expect(replay.landing).toEqual(toss.landing)
  expect(replay.duration).toBe(toss.duration)
  expect(replay.impact).toBe(toss.impact)
  expect(times.map(replay.at)).toEqual(poses)
})

test('single-portal releases vary in aim, three-axis spin, runout and resting face', () => {
  const bins = Array<number>(12).fill(0)
  const sample = Array.from({ length: 256 }, (_, i) => {
    const toss = throwFor(i + 1)
    const { x, z } = toss.landing
    const start = toss.at(0)
    const hit = toss.at(toss.impact)
    const end = toss.at(toss.duration)
    const vx = (hit.cargo[0] - start.cargo[0]) / toss.impact
    const vz = (hit.cargo[2] - start.cargo[2]) / toss.impact
    const drift = ((z - hit.cargo[2]) * vx - (x - hit.cargo[0]) * vz) / Math.hypot(vx, vz)
    const delta = rotation(toss.at(0.02)).multiply(rotation(start).invert())
    const spin = new Vector3(delta.x, delta.y, delta.z).setLength((2 * Math.acos(delta.w)) / 0.02)
    let rebound = 0
    for (let t = toss.impact; t < toss.duration; t += 0.01)
      rebound = Math.max(rebound, clearance(toss.at(t)))

    // Keep the full tilted cube inside the slot and clear of its lip.
    expect(Math.abs(start.cargo[0] - LOW_X) + extent(start, 0)).toBeLessThan(0.275)
    expect(clearance(start)).toBeGreaterThan(0.696)
    expect(start.cargo[1] + half + extent(start, 1)).toBeLessThan(1.15)
    expect(start.cargo[2]).toBeWithin(5, 5.09)
    expect(vz).toBeLessThanOrEqual(0)
    expect(x).toBeWithin(-9.65, -7.06)
    expect(z).toBeWithin(4.04, 5.08)
    expect(toss.impact).toBeWithin(0.3, 0.65)
    const heading = (end.cargoYaw - Math.PI) / RAD
    expect(Math.abs(heading)).toBeLessThanOrEqual(45)
    bins[Math.floor((heading + 45) / 7.5)]++
    return {
      x,
      z,
      vx,
      vz,
      drift,
      rebound,
      wx: spin.x,
      wy: spin.y,
      wz: spin.z,
      impact: toss.impact,
      runout: x - hit.cargo[0],
      rolling: toss.duration - toss.impact,
    }
  })
  const span = (key: keyof (typeof sample)[number]) => {
    const values = sample.map((s) => s[key])
    return Math.max(...values) - Math.min(...values)
  }
  expect(new Set(sample.map((s) => s.x)).size).toBe(sample.length)
  expect(span('x')).toBeGreaterThan(2.3)
  expect(span('z')).toBeGreaterThan(0.94)
  expect(span('vx')).toBeGreaterThan(3.5)
  expect(span('vz')).toBeGreaterThan(1.8)
  expect(span('wx')).toBeGreaterThan(14)
  expect(span('wy')).toBeGreaterThan(20)
  expect(span('wz')).toBeGreaterThan(21)
  expect(span('impact')).toBeGreaterThan(0.22)
  expect(span('rebound')).toBeGreaterThan(0.2)
  expect(span('runout')).toBeGreaterThan(1.5)
  expect(span('drift')).toBeGreaterThan(1)
  expect(sample.some((s) => s.rolling > 2)).toBe(true)
  expect(sample.filter((s) => s.z > 4.9).length).toBeGreaterThan(30)
  // A skew composed entirely of tiny offsets would still look square.
  for (const count of bins) expect(count).toBeWithin(9, 38)
})

test('airborne motion is ballistic with a constant world-space spin until first impact', () => {
  for (let seed = 1; seed <= 32; seed++) {
    const { impact, at } = throwFor(seed)
    const start = at(0),
      hit = at(impact),
      mid = at(impact / 2)
    for (const axis of [0, 2]) {
      expect(mid.cargo[axis]).toBeCloseTo((start.cargo[axis] + hit.cargo[axis]) / 2, 8)
    }
    const a = at(0.1),
      b = at(0.2)
    expect(b.cargo[1] - 2 * a.cargo[1] + start.cargo[1]).toBeCloseTo(-9.80665 * 0.1 ** 2, 9)
    const left = rotation(mid).multiply(rotation(start).invert())
    const right = rotation(hit).multiply(rotation(mid).invert())
    expect(left.dot(right)).toBeCloseTo(1, 10)
    expect(clearance(at(impact - 0.001))).toBeGreaterThan(0)
    expect(clearance(hit)).toBeCloseTo(0, 8)
  }
})

test('rail passes stay inside the loading lane and leave the regular throw unchanged', () => {
  expect(throwFor(0, true)).toBe(cubeThrow)
  for (let seed = 1; seed <= 64; seed++) {
    const regular = throwFor(seed)
    const pass = throwFor(seed, true)
    expect(throwFor(seed)).toBe(regular)
    expect(pass).not.toBe(regular)
    let laneZ = Infinity,
      edge = -Infinity,
      rail = -Infinity
    for (let i = 0; i <= Math.ceil(pass.duration * 180); i++) {
      const p = pass.at(i / 180)
      if (p.cargo[0] > -10.234) laneZ = Math.min(laneZ, p.cargo[2])
      edge = Math.max(edge, p.cargo[0] + extent(p, 0))
      rail = Math.max(rail, p.cargo[2] + extent(p, 2))
    }
    expect(laneZ).toBeGreaterThanOrEqual(3.9856)
    expect(edge).toBeLessThan(-6.8812)
    expect(rail).toBeLessThanOrEqual(FIELD_MAX_Z + 1e-9)
    expect(pass.landing.x).toBeGreaterThan(-7.98)
  }
})

test('tumbling, rail deflection and sleep stay continuous through Euler wraps', () => {
  let deflections = 0,
    wraps = 0
  for (let seed = 1; seed <= 48; seed++) {
    const { duration, landing, at } = throwFor(seed)
    let prev = at(0),
      lowest = Infinity,
      laneZ = Infinity,
      edge = -Infinity,
      rail = -Infinity,
      jump = 0,
      minDot = 1,
      eulerError = 0,
      lengthError = 0
    for (let ms = 1; ms <= Math.ceil(duration * 1000); ms++) {
      const p = at(ms / 1000)
      lowest = Math.min(lowest, clearance(p))
      if (p.cargo[0] > -10.234) laneZ = Math.min(laneZ, p.cargo[2])
      edge = Math.max(edge, p.cargo[0] + extent(p, 0))
      rail = Math.max(rail, p.cargo[2] + extent(p, 2))
      const q = rotation(p)
      const euler = new Quaternion().setFromEuler(new Euler(p.bank, -p.cargoYaw, p.roll, 'YZX'))
      eulerError = Math.max(eulerError, Math.abs(1 - Math.abs(euler.dot(q))))
      lengthError = Math.max(lengthError, Math.abs(1 - q.length()))
      if (Math.abs(prev.cargoYaw - p.cargoYaw) > Math.PI) wraps++
      minDot = Math.min(minDot, rotation(prev).dot(q))
      jump = Math.max(jump, Math.hypot(...p.cargo.map((v, i) => v - prev.cargo[i])))
      prev = p
    }
    expect(lowest).toBeGreaterThanOrEqual(-1e-9)
    expect(laneZ).toBeGreaterThanOrEqual(3.9856)
    expect(edge).toBeLessThan(-6.8812)
    expect(rail).toBeLessThanOrEqual(FIELD_MAX_Z + 1e-9)
    if (rail > FIELD_MAX_Z - 1e-8 && landing.z < FIELD_MAX_Z - 0.24) deflections++
    expect(jump).toBeLessThan(0.011)
    expect(minDot).toBeGreaterThan(0.9997)
    expect(eulerError).toBeLessThan(1e-10)
    expect(lengthError).toBeLessThan(1e-10)

    const rest = at(duration),
      before = at(duration - 1e-6)
    expect(at(-Infinity)).toEqual(at(0))
    expect(rest.cargo).toEqual([landing.x, 0, landing.z])
    expect(rest.roll).toBe(0)
    expect(rest.bank).toBe(0)
    expect(at(Infinity)).toEqual(rest)
    expect(rotation(before).dot(rotation(rest))).toBeCloseTo(1, 12)
    expect(before.cargoYaw).toBeCloseTo(rest.cargoYaw, 8)
    expect(Math.abs(before.bank) + Math.abs(before.roll)).toBeLessThan(1e-6)
  }
  expect(deflections).toBeGreaterThan(0)
  expect(wraps).toBeGreaterThan(0)
})
