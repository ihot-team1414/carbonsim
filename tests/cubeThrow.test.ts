import { expect, test } from 'bun:test'
import { cubeLanding, cubeThrow, throwFor } from '../src/cubeThrow'
import { HIGH_X } from '../src/fieldLayout'
import { cubeExtent, grip, RAD } from '../src/kinematics'

const { at, impact, duration } = cubeThrow
const half = grip('cube')

function clearance({ cargo, roll }: ReturnType<typeof at>) {
  return cargo[1] + half - cubeExtent(roll / RAD)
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
  expect(throwFor(seed)).toBe(toss)
  for (let i = 1; i <= 16; i++) throwFor(i)
  const replay = throwFor(seed)
  expect(replay).not.toBe(toss)
  expect(replay.landing).toEqual(toss.landing)
  expect(replay.duration).toBe(toss.duration)
  expect(replay.impact).toBe(toss.impact)
  expect(times.map(replay.at)).toEqual(poses)
})

test('seeded releases span low drives, high arcs, both spins and the pickup area', () => {
  const sample = Array.from({ length: 96 }, (_, i) => {
    const toss = throwFor(i + 1)
    const { x, z } = toss.landing
    const start = toss.at(0)
    const p = toss.at(0.1)
    const vx = (p.cargo[0] - start.cargo[0]) * 10
    const vz = (p.cargo[2] - start.cargo[2]) * 10
    const vy = (p.cargo[1] - start.cargo[1]) * 10 + 0.05 * 9.80665
    const spin = (p.roll - start.roll) * 10
    const angle = Math.atan2(vy, Math.hypot(vx, vz)) / RAD
    let rebound = 0
    for (let t = toss.impact; t < toss.duration; t += 0.01) {
      rebound = Math.max(rebound, clearance(toss.at(t)))
    }
    expect(clearance(start)).toBeGreaterThan(1.984)
    expect(x).toBeWithin(-9.1, -6.99)
    expect(z).toBeWithin(4.04, 4.78)
    return {
      x,
      z,
      height: start.cargo[1],
      vx,
      vz,
      spin,
      angle,
      rebound,
      impact: toss.impact,
      duration: toss.duration,
    }
  })
  const span = (key: keyof (typeof sample)[number]) => {
    const values = sample.map((s) => s[key])
    return Math.max(...values) - Math.min(...values)
  }
  expect(new Set(sample.map((s) => s.x)).size).toBe(sample.length)
  expect(span('x')).toBeGreaterThan(1.9)
  expect(span('z')).toBeGreaterThan(0.65)
  expect(span('height')).toBeGreaterThan(0.32)
  expect(span('vx')).toBeGreaterThan(3)
  expect(span('vz')).toBeGreaterThan(1.5)
  expect(span('spin')).toBeGreaterThan(18)
  expect(span('angle')).toBeGreaterThan(40)
  expect(span('rebound')).toBeGreaterThan(0.4)
  expect(span('impact')).toBeGreaterThan(0.45)
  expect(span('duration')).toBeGreaterThan(1)
})

test('off-axis throws travel ballistically, bounce inside the tape and settle without a snap', () => {
  for (let seed = 1; seed <= 32; seed++) {
    const toss = throwFor(seed)
    const { impact, duration, landing, at } = toss
    const start = at(0)
    const hit = at(impact)
    const mid = at(impact / 2)
    for (const axis of [0, 2]) {
      expect(mid.cargo[axis]).toBeCloseTo((start.cargo[axis] + hit.cargo[axis]) / 2, 8)
    }
    expect(mid.roll).toBeCloseTo((start.roll + hit.roll) / 2, 8)
    expect(mid.cargoYaw).toBeCloseTo(
      Math.PI + Math.atan2(hit.cargo[2] - start.cargo[2], hit.cargo[0] - start.cargo[0]),
      8,
    )
    expect(clearance(at(impact - 0.001))).toBeGreaterThan(0)
    expect(clearance(hit)).toBeCloseTo(0, 8)
    let prev = start,
      lowest = Infinity,
      laneZ = Infinity,
      edge = -Infinity,
      jump = 0
    for (let ms = 1; ms <= Math.ceil(duration * 1000); ms++) {
      const p = at(ms / 1000)
      lowest = Math.min(lowest, clearance(p))
      if (p.cargo[0] > -10.234) laneZ = Math.min(laneZ, p.cargo[2])
      edge = Math.max(
        edge,
        p.cargo[0] + cubeExtent(p.roll / RAD) + half * Math.abs(Math.sin(p.cargoYaw)),
      )
      jump = Math.max(
        jump,
        Math.hypot(
          p.cargo[0] - prev.cargo[0],
          p.cargo[1] - prev.cargo[1],
          p.cargo[2] - prev.cargo[2],
          half * (p.roll - prev.roll),
          half * (p.cargoYaw - prev.cargoYaw),
        ),
      )
      prev = p
    }
    expect(lowest).toBeGreaterThanOrEqual(-1e-9)
    expect(laneZ).toBeGreaterThanOrEqual(3.9856)
    expect(edge).toBeLessThan(-6.8812)
    expect(jump).toBeLessThan(0.011)
    expect(at(-Infinity)).toEqual(start)
    expect(at(duration)).toEqual({ cargo: [landing.x, 0, landing.z], roll: 0, cargoYaw: Math.PI })
    expect(at(Infinity)).toEqual(at(duration))
    expect(Math.abs(at(duration - 1e-6).roll)).toBeLessThan(1e-6)
  }
})
