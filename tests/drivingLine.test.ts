import { expect, test } from 'bun:test'
import { HIGH_X, stations } from '../src/2023/fieldLayout'
import { intercept } from '../src/2023/intercept'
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
} from '../src/2023/motion'
import { fieldClear, fitField, lanePath, restoreLine } from '../src/2023/navigation'
import { draw, offset, nextDelivery } from '../src/2023/variation'
import { Traffic } from '../src/2023/traffic'
import { zebraMatches } from '../src/2023/zebra'
import { Match, departure, launchTime, nodeInfo, endBase } from '../src/2023/match'
import { checkRoute } from '../src/2023/rejoin'
import { routeClear } from './routeClearance'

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

test('a rotating bumper beside the loading divider stays inside both walls', () => {
  // The diagonal correction at the SF13 divider used to move the
  // chassis a fraction of a millimetre behind the end wall.
  for (let i = 0; i <= 90; i++) {
    const r = extent((i * Math.PI) / 180)
    const p = { x: HIGH_X + r, z: 2.752 + r - 0.018 }
    fitField(p, r)
    expect(fieldClear(p.x, p.z, r)).toBeTrue()
    expect(p.x).toBeGreaterThanOrEqual(HIGH_X + r - 1e-6)
    expect(Math.hypot(p.x - HIGH_X - r, p.z - 2.752 - r)).toBeLessThan(0.03)
  }
})

test('timed lines retain both exact docking coordinates through worker replay', () => {
  const start = folded(1.0677282100960424, 2.2352)
  for (const seed of [0, 1199800285]) {
    const line = lanePath(start, chute, false, 0, seed)!
    for (const p of [line, restoreLine(start, structuredClone(line.data))]) {
      expect(p.interpolate(0)).toEqual(start)
      expect(p.interpolate(1)).toEqual(chute)
      expect(p.speed(0)).toBe(0)
      expect(p.speed(1)).toBe(0)
    }
  }
})

// Compare where the chassis crosses a field coordinate. Measuring at a
// fixed time would count an earlier arrival on the same line as variety.
function cross(line: Line, x: number) {
  const forward = line.interpolate(0)[3] < x
  let lo = 0,
    hi = 1
  for (let i = 0; i < 24; i++) {
    const t = (lo + hi) / 2
    const left = line.interpolate(t)[3] < x
    if (left === forward) lo = t
    else hi = t
  }
  return line.interpolate((lo + hi) / 2)[4]
}

function spread(values: number[]) {
  values.sort((a, b) => a - b)
  const trim = Math.floor(values.length / 10)
  return values[values.length - 1 - trim] - values[trim]
}

/** A line over the charge station brakes for the ramp, so it may be slower on the way. */
function checkDrive(line: Line, a: Pose, b: Pose, slowest = 2.65) {
  const n = Math.ceil(line.minTime / 0.006)
  const dt = line.minTime / n
  let prev = line.interpolate(0),
    before = prev,
    peak = 0,
    crossing = Infinity,
    acceleration = 0
  for (let i = 1; i <= n; i++) {
    const q = line.interpolate(i / n)
    if (!fieldClear(q[3], q[4], BUMPER)) throw Error(`Field contact at ${q[3]}, ${q[4]}`)
    const ax = q[3] - 2 * prev[3] + before[3]
    const az = q[4] - 2 * prev[4] + before[4]
    acceleration = Math.max(acceleration, Math.hypot(ax, az) / dt ** 2)
    const speed = line.speed(i / n) / line.minTime
    peak = Math.max(peak, speed)
    if (q[3] >= -9.5 && q[3] <= -2.5 && i * dt > 0.9 && (n - i) * dt > 0.9)
      crossing = Math.min(crossing, speed)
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
  expect(crossing).toBeGreaterThan(slowest)
  expect(acceleration).toBeLessThan(DRIVE_ACCEL)
}

test('zero keeps the calibrated drive and independent solves reproduce a seeded leg', () => {
  const end = dock(0, 2)
  const reference = lanePath(chute, end)!
  expect(reference.minTime).toBeCloseTo(4.2, 8)
  expect(reference.interpolate(0.44)[4]).toBeCloseTo(3.23801620192, 8)
  const sample = (line: Line) =>
    Array.from({ length: 81 }, (_, i) => [
      line.minTime,
      line.interpolate(i / 80),
      line.speed(i / 80),
    ])
  const first = sample(lanePath(chute, end, false, 0, 1414)!)
  const other: Pose = [110, -150, 140, chute[3], chute[4]]
  expect(lanePath(other, end, false, 0, 1414)!.interpolate(0.5).slice(0, 3)).toEqual(
    other.slice(0, 3),
  )
  // Evict this leg before reconstructing it in a different solve order.
  for (const seed of seeds) lanePath(folded(-10, 4), folded(-3, 4), false, 0, seed)
  expect(sample(lanePath(chute, end, false, 0, 0)!)).toEqual(sample(reference))
  expect(sample(lanePath(structuredClone(chute), end, false, 0, 1414)!)).toEqual(first)
  expect(first).not.toEqual(sample(reference))
  expect(lanePath(folded(-10, 4), folded(-3, 4), true, 0, 32)).toBeUndefined()
  expect(lanePath(dock(0, 0), end, false, 0, 1414)).toBeUndefined()
})

for (const [label, a, b, straight, alternative] of [
  ['low cone to grid', chute, dock(0, 2), false, 'clear'],
  ['grid to thrown cube', dock(1, 1), landing, true],
  ['high shelf to far grid', shelf, dock(-1, 0), false, 'bump'],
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
    if (alternative) {
      const z = lines.map((p) => cross(p, stations[0].x))
      // The ramps are taken slowly, or the robot leaves the deck in the air. That costs
      // more than any seeded line may lose, so they all go round the station.
      expect(z.every((v) => (alternative === 'clear' ? v > 1.8 : v < -1.8))).toBeTrue()
      const over = lanePath(a, b, straight, 4)!
      expect(over.minTime).toBeGreaterThan(calibration.minTime * 1.05)
    }
  })
}

test('a diagonal return from a short throw goes round the station, which is quicker', () => {
  const c = { ...defaults, seed: 27, piece: 'cube', toss: true } as const
  const base = { x: GRID - BUMPER - 0.064 * draw(c.seed, 4) ** 2, z: laneZ(-1, 0), yaw: 0 }
  const { x, z } = intercept(c.seed, base, offset(c))
  const pickup = folded(x, z)
  const grid = folded(base.x, base.z)
  const line = lanePath(pickup, grid, false, 0, (c.seed ^ 0x381ac747) >>> 0)!
  // It turns in round the end of the station.
  checkDrive(line, pickup, grid, 2.4)
  const carpet = lanePath(pickup, grid)!
  for (const l of [carpet, line]) expect(Math.abs(cross(l, stations[0].x))).toBeGreaterThan(1.8)
  expect(line.minTime).toBeLessThan(carpet.minTime * 1.05)
  const over = lanePath(pickup, grid, false, 4)!
  checkDrive(over, pickup, grid, 2)
  expect(Math.abs(cross(over, stations[0].x))).toBeLessThan(0.8)
  expect(over.minTime).toBeGreaterThan(carpet.minTime * 1.05)
})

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
      checkDrive(line, chute, end, lane === 4 ? 2.3 : undefined)
    }
    const entry = lines.map((p) => Math.atan(cross(p, -3) - cross(p, -4)))
    const turn = lines.map(
      (p) => Math.atan(cross(p, -1) - cross(p, -2)) - Math.atan(cross(p, -2) - cross(p, -3)),
    )
    expect(spread(entry)).toBeGreaterThan(0.15)
    expect(spread(turn)).toBeGreaterThan(0.05)
    expect(spread(lines.map((p) => cross(p, stations[0].x)))).toBeGreaterThan(0.04)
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

test('a folded bumper can clear a divider tip but still stops at its face', () => {
  // At 45° the divider's near corner lies on the centreline of the front
  // bumper. Its signed distance to that face is exactly the offset.
  function at(offset: number) {
    const d = (BUMPER + offset) * Math.SQRT1_2
    return { q: folded(-0.411 - d, 2.739 - d), yaw: Math.PI / 4, held: true }
  }
  const pass = at(0.04)
  expect(fieldClear(pass.q[3], pass.q[4], extent(pass.yaw))).toBeFalse()
  expect(routeClear(pass, 'cone')).toBeTrue()
  expect(routeClear(at(0), 'cone')).toBeTrue()
  expect(routeClear(at(-0.00048), 'cone')).toBeFalse()
  expect(routeClear(at(-1.5e-6), 'cone')).toBeFalse()
  expect(routeClear(at(-1.5e-6), 'cone', 2e-6)).toBeTrue()
  // The rollers fit at this wrist angle, but a carried piece protrudes.
  pass.q[2] = 121
  expect(routeClear({ ...pass, held: false }, 'cone')).toBeTrue()
  expect(routeClear(pass, 'cone')).toBeFalse()
  expect(routeClear(pass, 'cube')).toBeFalse()
  pass.q[2] = 105
  expect(routeClear({ ...pass, held: false }, 'cone')).toBeFalse()
})

test('a passing bend cannot clip a divider corner between traffic samples', () => {
  // SF13 lap 23 formerly crossed the last 0.48 mm of the divider for
  // less than 2.5 ms. A 10 ms motor sample on either side was clear.
  const seed = 1314460679
  const gap = 0.064 * draw(seed, 4) ** 2
  const previous = plan(
    { ...defaults, ...nodeInfo(14), seed, toss: true, gap },
    { mode: 'score', x: GRID - BUMPER - gap, z: laneZ(0, 2), yaw: 0 },
  )
  const board = new Match()
  for (const id of [8, 6, 7, 1, 16, 17, 4, 13, 15, 25, 5, 3, 26, 24, 0, 2, 23, 22, 21, 10, 18, 14])
    board.scores.set(id, { ...defaults, ...nodeInfo(id) })
  const tr = new Traffic(true, zebraMatches[7])
  tr.now = 293.3247918768066
  const raw = board.auto(
    nextDelivery(previous.c),
    endBase(previous),
    departure(previous, launchTime(previous)),
  )!
  const picked = tr.start(raw, 0, board)
  const resolved = checkRoute(picked, tr.world())
  expect(resolved.impacts?.aligned).not.toBe(false)
  for (const p of [picked, resolved.plan]) {
    for (let i = 0; i <= Math.ceil(p.total * 1000); i++) {
      const s = p.sample(Math.min(i / 1000, p.total))
      // Keep the planned bend's entire turning envelope. The measured
      // drive can turn past a guard tip with the arm and load tucked.
      const clear =
        p === picked
          ? fieldClear(s.q[3], s.q[4], extent(s.yaw))
          : // The foam gives a little where the robot leans on something.
            routeClear(s, p.c.piece, 0.025)
      if (!clear) throw Error('Guard at ' + i + ' ms')
    }
  }
}, 15000)
