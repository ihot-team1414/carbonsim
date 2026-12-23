// The cube a player throws, as the robot expects it. It is a short run of the
// match's own engine on an empty field.
import { expect, test } from 'bun:test'
import { Quaternion } from 'three'
import { FIELD_MAX_Z, HIGH_X } from '../src/2023/fieldLayout'
import { grip, RAD } from '../src/2023/kinematics'
import { coast, covers, throwFor, tossFor, type Seen } from '../src/2023/rollouts'
import { throwClear } from '../src/2023/search'
import { PieceField, slice } from '../src/2023/pieceField'

const { abs, hypot, max, min } = Math
const half = grip('cube')
const seeds = Array.from({ length: 64 }, (_, i) => i + 1)
const turn = (a: readonly number[], b: readonly number[]) =>
  new Quaternion(...b).multiply(new Quaternion(...a).invert()).normalize()

test('a throw flies freely until it first touches the carpet', () => {
  for (const seed of seeds.slice(0, 32)) {
    const { impact, at } = throwFor(seed)
    const [a, b, c] = [0.05, 0.15, 0.25].map(at)
    // Gravity pulls it down and the air slows it a little. Nothing steers it.
    const way = [a, b].map((from, i) => {
      const to = [b, c][i]
      return [to.cargo[0] - from.cargo[0], to.cargo[2] - from.cargo[2]]
    })
    const [first, second] = way.map(([x, z]) => hypot(x, z))
    expect(second).toBeWithin(0.6 * first, first + 1e-3)
    const bend = (way[0][0] * way[1][1] - way[0][1] * way[1][0]) / (first * second)
    expect(abs(bend)).toBeLessThan(0.02)
    expect(c.cargo[1] - 2 * b.cargo[1] + a.cargo[1]).toBeWithin(-0.115, -0.06)
    expect(abs(turn(a.rotation, b.rotation).dot(turn(b.rotation, c.rotation)))).toBeGreaterThan(
      0.998,
    )
    expect(impact).toBeWithin(0.35, 0.65)
    expect(at(impact - 0.05).cargo[1]).toBeGreaterThan(0.02)
  }
})

test('carpet contact slows the cube and each bounce loses height until it sleeps', () => {
  for (const seed of seeds) {
    const { impact, duration, landing, at } = throwFor(seed)
    const peaks: number[] = []
    let peak = 0,
      jump = 0,
      before = at(0)
    for (let t = slice; t <= duration; t += slice) {
      const now = at(t)
      // The base point stays on or above the carpet. A cube is soft, not a ghost.
      expect(now.cargo[1]).toBeGreaterThan(-0.02)
      jump = max(jump, hypot(...now.cargo.map((v, i) => v - before.cargo[i])))
      before = now
      if (t < impact) continue
      peak = max(peak, now.cargo[1])
      if (now.cargo[1] < 0.012 && peak > 0.03) {
        peaks.push(peak)
        peak = 0
      }
    }
    peaks.forEach((v, i) => i && expect(v).toBeLessThanOrEqual(peaks[i - 1] + 0.02))
    expect(jump).toBeLessThan(0.16) // a slice of flight, never a teleport
    expect(duration).toBeWithin(impact + 0.8, 4.5)
    const rest = at(duration)
    expect(rest.cargo[0]).toBe(landing.x)
    expect(rest.cargo[2]).toBe(landing.z)
    expect(rest.cargo[1]).toBeCloseTo(0, 2)
    expect(at(Infinity)).toEqual(rest)
    expect(at(-Infinity)).toEqual(at(0))
  }
})

test('every offered throw comes to rest where a robot can drive to it', () => {
  for (const rail of [false, true])
    for (const seed of seeds) {
      const { landing, duration, at } = throwFor(seed, rail)
      expect(landing.x).toBeWithin(HIGH_X + 2.9, -7.8)
      expect(landing.z).toBeWithin(4, 5.1)
      for (let t = 0; t < duration; t += 0.05)
        expect(at(t).cargo[2]).toBeLessThanOrEqual(FIELD_MAX_Z - half + 0.02)
    }
})

test('throws vary in aim, speed, spin, runout and resting face', () => {
  const sample = Array.from({ length: 160 }, (_, i) => {
    const toss = throwFor(i + 1)
    const start = toss.at(0),
      hit = toss.at(toss.impact)
    const spin = turn(start.rotation, toss.at(0.05).rotation)
    const q = [spin.x, spin.y, spin.z].map((v) => (2 * v * Math.sign(spin.w)) / 0.05)
    return {
      x: toss.landing.x,
      z: toss.landing.z,
      vx: (hit.cargo[0] - start.cargo[0]) / toss.impact,
      vz: (hit.cargo[2] - start.cargo[2]) / toss.impact,
      wx: q[0],
      wy: q[1],
      wz: q[2],
      impact: toss.impact,
      runout: toss.landing.x - hit.cargo[0],
      yaw: (((toss.yaw / RAD) % 90) + 90) % 90,
    }
  })
  const span = (key: keyof (typeof sample)[number]) => {
    const values = sample.map((s) => s[key])
    return max(...values) - min(...values)
  }
  expect(new Set(sample.map((s) => s.x)).size).toBe(sample.length)
  expect(span('x')).toBeGreaterThan(2)
  expect(span('z')).toBeGreaterThan(0.9)
  expect(span('vx')).toBeGreaterThan(3)
  expect(span('vz')).toBeGreaterThan(1.3)
  for (const axis of ['wx', 'wy', 'wz'] as const) expect(span(axis)).toBeGreaterThan(8)
  expect(span('impact')).toBeGreaterThan(0.15)
  expect(span('runout')).toBeGreaterThan(1.4)
  // Any side can face the robot. An aim made of small offsets would look square.
  const bins = Array<number>(9).fill(0)
  for (const { yaw } of sample) bins[Math.floor(yaw / 10.0001)]++
  for (const count of bins) expect(count).toBeGreaterThan(5)
})

test('a seed reuses one solved flight and gives the same one after it was forgotten', () => {
  const seed = 0xfedcba98
  const toss = throwFor(seed)
  const times = [-Infinity, 0.1375, toss.impact, toss.impact + 0.1, Infinity]
  const poses = times.map(toss.at)
  toss.at(0.1375).cargo.fill(0)
  toss.at(Infinity).cargo.fill(0)
  expect(times.map(toss.at)).toEqual(poses)
  expect(throwFor(seed)).toBe(toss)
  for (let i = 1; i <= 20; i++) throwFor(i)
  const again = throwFor(seed)
  expect(again).not.toBe(toss)
  expect(again.landing).toEqual(toss.landing)
  expect(again.duration).toBe(toss.duration)
  expect(times.map(again.at)).toEqual(poses)
})

test('on an empty field a real throw does what the robot expected, to the bit', () => {
  for (const seed of [1, 7, 23]) {
    const flight = throwFor(seed)
    const field = new PieceField({ staged: false })
    const away = { x: -2, z: -2, yaw: 0 }
    const idle = { own: away, q: [106, -157, 142.5, -2, -2] as never, wheels: 'stop' as const }
    field.step({ ...idle, peers: [], toss: tossFor(seed) })
    while (!field.tape.events.length) field.step({ ...idle, peers: [] })
    const [{ time, piece }] = field.tape.events
    for (let t = 0; t < flight.duration - slice; t += slice) {
      field.step({ ...idle, peers: [] })
    }
    for (const t of [0.1, flight.impact, flight.impact + 0.4, flight.duration - 0.1]) {
      const real = field.tape.track.piece(piece, time + t)!
      const { cargo } = flight.at(t)
      const gap = hypot(real.position[0] - cargo[0], real.position[1] - half - cargo[1])
      expect(gap).toBeLessThan(1e-6)
    }
    field.free()
  }
})

test('a sighting in mid-air or on the carpet is enough to know where the cube will stop', () => {
  const field = new PieceField({ staged: false })
  const { world } = field
  const id = world.add('cube', {
    position: [-10.5, 0.7, 4.6],
    velocity: [2.6, 0.4, -0.3],
    spin: [2, -3, 5],
  })
  const sightings: Seen[] = []
  while (!world.get(id)!.asleep) {
    const { position, rotation, velocity, spin } = world.get(id)!
    if (sightings.length < 3 && world.time > 1.6 + 0.35 * sightings.length)
      sightings.push({ kind: 'cube', position, rotation, velocity, spin })
    world.advance(slice)
  }
  const [x, , z] = world.get(id)!.position
  expect(sightings.length).toBe(3)
  for (const seen of sightings) {
    const { landing } = coast(seen)
    expect(hypot(landing.x - x, landing.z - z)).toBeLessThan(0.12)
  }
  field.free()
})

test('nobody throws into a robot at the opening, or through one further on', () => {
  const flight = throwFor(3)
  const [x, , z] = flight.at(0).cargo
  const robot = (dx: number, dz: number) => ({ x: x + dx, z: z + dz, yaw: 0.3 })
  expect(covers(robot(0, -0.5), 0.41, flight.at(0).cargo)).toBe(true)
  expect(covers(robot(0, -1.4), 0.41, flight.at(0).cargo)).toBe(false)
  expect(throwClear(flight, () => [])).toBe(true)
  // It leaves high enough to pass over a bumper, but the player holds on to it.
  expect(throwClear(flight, () => [robot(0, -0.5) as never])).toBe(false)
  const low = flight.at(flight.impact + 0.05).cargo
  expect(throwClear(flight, () => [{ x: low[0], z: low[2], yaw: 0 } as never])).toBe(false)
  expect(throwClear(flight, () => [{ x: -3, z: -2, yaw: 0 } as never])).toBe(true)
})
