import { expect, test } from 'bun:test'
import { Quaternion, Vector3 } from 'three'
import type { Forecast } from '../src/2023/avoidance'
import { cubeBumpers, type Surface } from '../src/2023/cubeBumpers'
import { deflectedThrow, freeThrowClear, restoreDeflection, throwFor } from '../src/2023/cubeThrow'
import { cubeTumble, support } from '../src/2023/cubeTumble'
import { FIELD_MAX_Z, HIGH_X } from '../src/2023/fieldLayout'
import { grip } from '../src/2023/kinematics'
import { zebraMatches } from '../src/2023/zebra'

const half = grip('cube')
const stationary = { x: 0, z: 0, yaw: 0, vx: 0, vz: 0 }

test('rounded pad corners and top edges leave open space above the chassis', () => {
  const probe = cubeBumpers(() => [stationary])
  const gap = (x: number, y: number, z: number) => probe(0, new Vector3(x, y, z), new Quaternion())
  expect(gap(0.531, half, 0)).toBeCloseTo(0, 10)
  expect(gap(0, half, -0.529)).toBeCloseTo(-0.002, 10)
  expect(gap(0.5, half, 0.5)).toBeCloseTo(0.023 * Math.SQRT2 - 0.054, 10)
  expect(gap(0.39, 0.19 + half, 0.39)).toBeCloseTo(0, 10)
  expect(gap(0.39, 0.19 + half + 0.002, 0.39)).toBeGreaterThan(0)
  expect(gap(0.31, 0.8, 0.21)).toBeGreaterThan(0)
  expect(gap(-0.22, 0.8, 0.216)).toBeLessThan(0) // folded elevator rail
})

test('a rotating contact transports the actual corner through a yaw wrap', () => {
  const turn = (t: number) => Math.PI + 2 * (t - 1)
  const probe = cubeBumpers((t) => [
    {
      x: 1.2 * (t - 1),
      z: -0.4 * (t - 1),
      vx: 1.2,
      vz: -0.4,
      yaw: Math.atan2(Math.sin(turn(t)), Math.cos(turn(t))),
    },
  ])
  const t = 1.0005
  const q = new Quaternion().setFromAxisAngle(new Vector3(0, -1, 0), turn(t))
  const offset = new Vector3(0.529, half, 0.22).applyQuaternion(q)
  const p = offset.clone().add(new Vector3(1.2 * (t - 1), 0, -0.4 * (t - 1)))
  const surfaces: Surface[] = []
  probe(t, p, q, (s) => surfaces.push(s))
  expect(Math.max(...surfaces.map((s) => s.depth))).toBeCloseTo(0.002, 8)
  for (const contact of surfaces) {
    const point = offset.clone().add(contact.vertex).addScaledVector(contact.normal, -0.039)
    expect(contact.depth).toBeGreaterThan(0)
    expect(contact.yawRate).toBeCloseTo(2, 8)
    expect(contact.velocity.x).toBeCloseTo(1.2 - 2 * point.z, 8)
    expect(contact.velocity.z).toBeCloseTo(-0.4 + 2 * point.x, 8)
  }
})

test('equal closing speeds give the same rebound in the pad frame and mirrored corners spin oppositely', () => {
  function strike(speed: number, z = 0) {
    const probe = cubeBumpers((t) => [
      {
        ...stationary,
        x: -0.41 - half + 1e-8 + speed * Math.min(0.1, t - 1),
        z,
        vx: t < 1.1 ? speed : 0,
      },
    ])
    const flight = cubeTumble(
      {
        p: new Vector3(0, half, 0),
        q: new Quaternion(),
        v: new Vector3(speed - 2, 0, 0),
        spin: new Vector3(),
        restitution: 0.35,
      },
      undefined,
      { start: 1, hits: [], probe },
    )!
    return flight.frames[0]
  }
  const fixed = strike(0)
  const moving = strike(2)
  expect(fixed.v.x).toBeGreaterThan(0.5)
  expect(fixed.v.x).toBeLessThan(0.9)
  expect(moving.v.x - 2).toBeCloseTo(fixed.v.x, 8)
  expect(Math.abs(moving.spin.y)).toBeLessThan(0.01)
  const left = strike(2, 0.45)
  const right = strike(2, -0.45)
  expect(left.v.z).toBeLessThan(-0.2)
  expect(left.spin.y).toBeGreaterThan(1)
  expect(left.v.z).toBeCloseTo(-right.v.z, 3)
  expect(left.spin.y).toBeCloseTo(-right.spin.y, 3)
})

// Fixed epochs from the original SF8 recording with blue 5460 replaced.
// Freeze the release, independently of subsequent changes in route timing.
const sf8 = zebraMatches.find((match) => match.match === '2023cmptx_sf8m1')!
const witnesses = [
  {
    stage: 'off a folded elevator pulley',
    seed: 1407971224,
    epoch: 213.35411721406487,
    until: 3.650230036878493,
    first: 0.072,
    team: 125,
  },
  {
    stage: 'in flight',
    seed: 2014508515,
    epoch: 208.96135827950536,
    until: 3.7250456250668504,
    first: 0.32075,
    team: 870,
  },
  {
    stage: 'on a rebound',
    seed: 3356804635,
    epoch: 106.4120878595714,
    until: 3.5626001975196417,
    first: 0.991,
    team: 870,
  },
  {
    stage: 'after sleep',
    seed: 203310021,
    epoch: 51.024816142558386,
    until: 3.5590456950291993,
    first: 1.9745,
    team: 6329,
  },
]

function printed(f: ReturnType<typeof throwFor>, t: number) {
  return new Quaternion(...f.at(t).quaternion).multiply(new Quaternion(...f.printFrame(0)))
}

for (const { stage, seed, epoch, until, first, team } of witnesses) {
  test(`SF8 redirects a cube ${stage} and replays the same world-space print`, () => {
    const peers: Forecast = (t) => sf8.teams.slice(1).map((_, i) => sf8.pose(i + 1, epoch + t))
    const original = throwFor(seed)
    expect(freeThrowClear(seed, peers, first - 0.001)).toBeTrue()
    expect(freeThrowClear(seed, peers, until)).toBeFalse()
    expect(deflectedThrow(seed, peers, first - 0.001)).toBeUndefined()
    const f = deflectedThrow(seed, peers, until)!
    expect(f).toBeTruthy()
    const { time, index } = f.hits[0]
    expect(sf8.teams[index + 1].team).toBe(team)
    expect(Math.abs(time - first)).toBeLessThan(0.001)
    if (time < original.impact) expect(f.impact).toBeGreaterThan(original.impact)
    else expect(f.impact).toBe(original.impact)
    expect(f.duration).toBeGreaterThan(time)
    expect(
      Math.hypot(f.landing.x - original.landing.x, f.landing.z - original.landing.z),
    ).toBeGreaterThan(0.5)
    expect(throwFor(seed)).toBe(original)
    const copy = f.data.slice()
    const restored = restoreDeflection(structuredClone(copy, { transfer: [copy.buffer] }))
    expect(restored.hits).toEqual(f.hits)
    expect(restored.landing).toEqual(f.landing)
    expect(restored.printFrame(0.3)).toEqual(f.printFrame(0.3))
    for (const t of [
      Infinity,
      0,
      time,
      f.duration - 0.0001,
      time + 0.0001,
      time - 0.0001,
      -Infinity,
      time / 2,
    ]) {
      expect(restored.at(t)).toEqual(f.at(t))
      if (t < time) {
        expect(Math.abs(printed(f, t).dot(printed(original, t)))).toBeCloseTo(1, 10)
        for (const axis of [0, 1, 2])
          expect(f.at(t).cargo[axis]).toBeCloseTo(original.at(t).cargo[axis], 7)
      }
    }
    // Follow every millisecond, including any second strike or sleep.
    let previous = f.at(0),
      worstStep = 0,
      minDot = 1,
      gap = Infinity
    const probe = cubeBumpers(peers)
    for (let t = 0; t < Math.max(until, f.duration); t += 0.001) {
      const state = f.at(t),
        [x, h, z] = state.cargo
      const q = new Quaternion(...state.quaternion)
      const p = new Vector3(x, h + half, z)
      minDot = Math.min(minDot, q.dot(new Quaternion(...previous.quaternion)))
      worstStep = Math.max(
        worstStep,
        Math.hypot(...state.cargo.map((v, i) => v - previous.cargo[i])),
      )
      gap = Math.min(
        gap,
        p.y - support(q),
        FIELD_MAX_Z - z - support(q, true),
        x - HIGH_X,
        probe(t, p, q),
      )
      previous = state
    }
    expect(gap).toBeGreaterThan(-0.003)
    expect(worstStep).toBeLessThan(0.01)
    expect(minDot).toBeGreaterThan(0.9997)
    expect(f.at(Infinity).cargo).toEqual([f.landing.x, 0, f.landing.z])
    expect(f.at(-Infinity)).toEqual(f.at(0))
    expect(deflectedThrow(seed, peers, until)!.data).toEqual(f.data)
  })
}

test('a high pass clears SF4 but an occupied SF5 portal rejects the release', () => {
  const forecast = (match: string, epoch: number): Forecast => {
    const recording = zebraMatches.find((m) => m.match === match)!
    return (t) => recording.teams.slice(1).map((_, i) => recording.pose(i + 1, epoch + t))
  }
  const open = forecast('2023cmptx_sf4m1', 67.45352307448337)
  const occupied = forecast('2023cmptx_sf5m1', 166.11453319978153)
  expect(freeThrowClear(3263359570, open, 3.51)).toBeTrue()
  expect(deflectedThrow(3263359570, open, 3.51)).toBeUndefined()
  expect(freeThrowClear(1540613008, occupied, 3.76)).toBeFalse()
  expect(deflectedThrow(1540613008, occupied, 3.76)).toBeNull()
})

test('a strike during carpet compression preserves the whole incoming arc', () => {
  const seed = 1816897280
  const original = throwFor(seed)
  const start = 0.715
  const [x, , z] = original.at(start).cargo
  const peers: Forecast = (t) => [
    {
      x: x + 0.566 - 2 * Math.min(t - start, 0.03),
      z,
      yaw: 0,
      vx: t < start + 0.03 ? -2 : 0,
      vz: 0,
    },
  ]
  const redirected = deflectedThrow(seed, peers, start + 0.001)!
  const { time } = redirected.hits[0]
  expect(time).toBeGreaterThan(start)
  expect(time).toBeLessThan(start + 0.001)
  for (const t of [start - 0.14, start, time - 1e-6]) {
    for (const axis of [0, 1, 2])
      expect(redirected.at(t).cargo[axis]).toBeCloseTo(original.at(t).cargo[axis], 8)
    expect(Math.abs(printed(redirected, t).dot(printed(original, t)))).toBeCloseTo(1, 10)
  }
})

const seed = 203310021
const free = throwFor(seed)
const { x, z } = free.landing
const width = (yaw: number) => 0.039 + 0.082 * (Math.abs(Math.cos(yaw)) + Math.abs(Math.sin(yaw)))
const extent = width(free.at(Infinity).cargoYaw)
const at = 3.5
const push = (t: number, speed = 2.1) => ({
  x: x - Math.sign(speed) * (extent + 0.41) + Math.min(0.11, t - at) * speed,
  z,
  yaw: 0,
  vx: t < at + 0.11 ? speed : 0,
  vz: 0,
})

test('a clear trajectory only probes the exposure interval and leaves calibration untouched', () => {
  let calls = 0
  const empty: Forecast = (t) => {
    if (t < 0 || t > 4) throw Error('outside exposure')
    calls++
    return []
  }
  expect(deflectedThrow(0, empty, 4)).toBeUndefined()
  expect(freeThrowClear(0, empty, 4)).toBeTrue()
  expect(calls).toBe(0)
  expect(deflectedThrow(seed, empty, 4)).toBeUndefined()
  expect(calls).toBeLessThan(200)
  expect(deflectedThrow(seed, (t) => [push(t)], at - 0.001)).toBeUndefined()
  expect(deflectedThrow(seed, (t) => [push(t), push(t, -2.1)], at + 0.001)).toBeNull()
})

test('a yawing corner wakes the cube without centre motion and a fast hit can leave the loading tape', () => {
  const turning: Forecast = (t) => [
    {
      ...stationary,
      x: x + 0.41 + extent + 0.06,
      z: z + 0.15,
      yaw: -Math.max(0, Math.min(0.7, (t - at) * 2.5)),
    },
  ]
  const f = deflectedThrow(seed, turning, at + 0.55)!
  expect(f.hits[0].time).toBeGreaterThan(at)
  expect(f.landing.x).toBeLessThan(x - 0.1)
  expect(f.landing.z).toBeGreaterThan(z + 0.05)
  expect(Math.abs(f.at(Infinity).cargoYaw - free.at(Infinity).cargoYaw)).toBeGreaterThan(0.1)
  const fast = deflectedThrow(seed, (t) => [push(t, 3.5)], at + 0.001)!
  expect(fast.landing.x).toBeGreaterThan(-6.8812)
})

test('a last-moment blow continues through another robot and a sleeping cube can wake twice', () => {
  const first = deflectedThrow(seed, (t) => [push(t)], at + 0.001)!
  const right = first.landing.x + 0.41 + width(first.at(Infinity).cargoYaw)
  const peers =
    (strike: number): Forecast =>
    (t) => [
      push(t),
      {
        x: right - 1.7 * Math.min(t - strike, 0.04),
        z: first.landing.z,
        yaw: 0,
        vx: t < strike + 0.04 ? -1.7 : 0,
        vz: 0,
      },
    ]
  const crossing = peers(at + 0.45)
  const early = deflectedThrow(seed, crossing, at + 0.0001)!
  expect(early.hits.find((h) => h.index === 1)!.time).toBeGreaterThan(at + 0.4)
  expect(early.data).toEqual(deflectedThrow(seed, crossing, at + 0.45)!.data)
  const late = peers(at + 1)
  const wake = deflectedThrow(seed, late, at + 1.1)!
  expect(wake.hits.find((h) => h.index === 1)!.time).toBeCloseTo(at + 1, 5)
  expect(wake.at(at + 0.8).cargo).toEqual(first.at(Infinity).cargo)
  expect(Math.abs(printed(wake, at + 0.8).dot(printed(first, Infinity)))).toBeCloseTo(1, 9)
  expect(wake.duration).toBeGreaterThan(at + 1.1)
  expect(wake.landing.x).toBeLessThan(first.landing.x - 0.2)
})
