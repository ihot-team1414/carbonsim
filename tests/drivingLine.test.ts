import { expect, test } from 'bun:test'
import { stations } from '../src/fieldLayout'
import {
  BUMPER,
  DRIVE_ACCEL,
  DRIVE_SPEED,
  GRID,
  defaults,
  extent,
  folded,
  laneZ,
  minReach,
  plan,
  startingBase,
  type Config,
  type Pose,
} from '../src/motion'
import { fieldClear, lanePath } from '../src/navigation'

type Line = NonNullable<ReturnType<typeof lanePath>>
const seeds = Array.from({ length: 32 }, (_, i) => i + 1)
const dock = (section: number, col: number) => folded(GRID - BUMPER, laneZ(section, col))
function pickup(options: Partial<Config>) {
  const { x, z } = startingBase({ ...defaults, ...options })
  return folded(x, z)
}
const chute = pickup({})
const shelf = pickup({ source: 'high' })
const landing = pickup({ piece: 'cube', toss: true })

// Compare where the chassis crosses a field coordinate. Measuring at a
// fixed time would count an earlier arrival on the same line as variety.
function cross(line: Line, x: number) {
  const forward = line.interpolate(0)[3] < x
  let lo = 0,
    hi = 1
  for (let i = 0; i < 24; i++) {
    const t = (lo + hi) / 2
    if (line.interpolate(t)[3] < x === forward) lo = t
    else hi = t
  }
  return line.interpolate((lo + hi) / 2)[4]
}

function spread(values: number[]) {
  values.sort((a, b) => a - b)
  const trim = Math.floor(values.length / 10)
  return values[values.length - 1 - trim] - values[trim]
}

function checkDrive(line: Line, a: Pose, b: Pose) {
  const n = Math.ceil(line.minTime / 0.006)
  const dt = line.minTime / n
  let prev = line.interpolate(0),
    before = prev,
    peak = 0,
    acceleration = 0
  for (let i = 1; i <= n; i++) {
    const q = line.interpolate(i / n)
    if (!fieldClear(q[3], q[4], BUMPER)) throw Error(`Field contact at ${q[3]}, ${q[4]}`)
    const ax = q[3] - 2 * prev[3] + before[3]
    const az = q[4] - 2 * prev[4] + before[4]
    acceleration = Math.max(acceleration, Math.hypot(ax, az) / dt ** 2)
    peak = Math.max(peak, line.speed(i / n) / line.minTime)
    before = prev
    prev = q
  }
  for (const j of [3, 4]) {
    expect(line.interpolate(0)[j]).toBeCloseTo(a[j], 9)
    expect(prev[j]).toBeCloseTo(b[j], 9)
  }
  expect(line.speed(0) + line.speed(1)).toBeLessThan(1e-8)
  expect(peak).toBeGreaterThan(4.3)
  expect(peak).toBeLessThan(DRIVE_SPEED)
  expect(acceleration).toBeLessThan(DRIVE_ACCEL)
}

test('zero keeps the calibrated drive and independent solves reproduce a seeded leg', () => {
  const end = dock(0, 2)
  const reference = lanePath(chute, end)!
  expect(reference.minTime).toBeCloseTo(4.28, 8)
  expect(reference.interpolate(0.44)[4]).toBeCloseTo(3.05728968744, 8)
  const sample = (line: Line) =>
    Array.from({ length: 81 }, (_, i) => [
      line.minTime,
      line.interpolate(i / 80),
      line.speed(i / 80),
    ])
  const first = sample(lanePath(chute, end, false, 0, 1414)!)
  lanePath(shelf, dock(-1, 0), false, 2, 77)
  expect(sample(lanePath(chute, end, false, 0, 0)!)).toEqual(sample(reference))
  expect(sample(lanePath(structuredClone(chute), end, false, 0, 1414)!)).toEqual(first)
  expect(first).not.toEqual(sample(reference))
  expect(lanePath(folded(-10, 4), folded(-3, 4), true, 0, 1414)).toBeUndefined()
  expect(lanePath(dock(0, 0), end, false, 0, 1414)).toBeUndefined()
})

for (const [label, a, b, straight] of [
  ['low cone to grid', chute, dock(0, 2), false],
  ['grid to thrown cube', dock(1, 1), landing, true],
  ['high shelf to far grid', shelf, dock(-1, 0), false],
  ['open carpet', folded(-10.2, 3.7), folded(-3, 3.7), false],
] as const) {
  test(`${label} varies its line at speed with the same two stops`, () => {
    const calibration = lanePath(a, b, straight)!
    const lines = seeds.map((seed) => lanePath(a, b, straight, 0, seed)!)
    const positions = lines.map((p) => cross(p, a[3] + 0.45 * (b[3] - a[3])))
    expect(spread(positions)).toBeGreaterThan(0.7)
    expect(new Set(positions.map((z) => Math.round(8 * z))).size).toBeGreaterThanOrEqual(6)
    let total = 0
    for (const line of lines) {
      checkDrive(line, a, b)
      expect(line.minTime).toBeLessThan(calibration.minTime * 1.05)
      total += line.minTime
    }
    expect(total / lines.length).toBeLessThan(calibration.minTime * 1.025)
    if (a === chute || a === shelf) {
      const z = lines.map((p) => cross(p, stations[0].x))
      expect(z.filter((v) => Math.abs(v) < 0.8).length).toBeGreaterThan(3)
      expect(z.filter((v) => (a === chute ? v > 1.8 : v < -1.8)).length).toBeGreaterThan(3)
    }
  })
}

test('an explicit passage keeps its side while turn-in and approach vary within it', () => {
  for (const [lane, end] of [
    [2, dock(-1, 0)],
    [3, dock(0, 2)],
    [4, dock(0, 1)],
  ] as const) {
    const lines = seeds.map((seed) => lanePath(chute, end, false, lane, seed)!)
    for (const line of lines) {
      const z = cross(line, stations[0].x)
      if (lane === 2) expect(z).toBeLessThan(-1.8)
      if (lane === 3) expect(z).toBeGreaterThan(1.8)
      if (lane === 4) expect(Math.abs(z)).toBeLessThan(0.8)
      checkDrive(line, chute, end)
    }
    const entry = lines.map((p) => Math.atan(cross(p, -3) - cross(p, -4)))
    const turn = lines.map(
      (p) => Math.atan(cross(p, -1) - cross(p, -2)) - Math.atan(cross(p, -2) - cross(p, -3)),
    )
    expect(spread(entry)).toBeGreaterThan(0.15)
    expect(spread(turn)).toBeGreaterThan(0.05)
    expect(spread(lines.map((p) => cross(p, -5)))).toBeGreaterThan(0.6)
  }
})

test('rotating bumpers and motor loads stay clear through pickup and scoring', () => {
  // The high cube used to clip the ramp guard for 1.5 ms between yaw checks.
  for (const options of [
    { source: 'high', piece: 'cube', passage: 'station', seed: 19, gap: 0.034455733852655476 },
    { piece: 'cube', toss: true, seed: 1414 },
    { piece: 'cone', seed: 27 },
  ] as const) {
    const c = {
      ...defaults,
      ...options,
      distance: minReach(options.piece),
      feedError: 0,
      row: 2,
      section: -1,
      col: 0,
    }
    const p = plan(c, { mode: 'cycle', x: GRID - BUMPER, z: laneZ(-1, 2), yaw: 0 })
    expect(p.missed).toBeFalse()
    expect(p.flight.scored).toBeTrue()
    let usage = 0
    for (let ms = 0; ms < 1000 * p.total; ms++) {
      const { q, yaw } = p.sample(ms / 1000)
      if (!fieldClear(q[3], q[4], extent(yaw))) throw Error(`Guard contact at ${ms} ms`)
      if (!(ms % 5)) usage = Math.max(usage, p.forces(ms / 1000).usage)
    }
    expect(usage).toBeLessThanOrEqual(1)
  }
})
