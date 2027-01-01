import { expect, test } from 'bun:test'
import {
  DelayedCenters,
  Perception,
  SimClock,
  draw,
  fixedSteps,
  nextSeed,
  periodAt,
  periodEvents,
} from '../shared/sim'
import {
  createField,
  cubicSpline,
  driveSpline,
  expandBox,
  firstFeasible,
  rankByRate,
  rollingPath,
  shortestPath,
  slew,
  timedPath,
  weightedPath,
  type Box,
  type Point,
} from '../shared/planning'

test('a custom physics step reaches a partial handoff and restores its local cursor', () => {
  const clock = new SimClock()
  clock.reset(0.4)
  const restore = clock.bookmark()
  for (let run = 0; run < 2; run++) {
    const steps: number[] = []
    fixedSteps(
      0.043,
      (dt, offset) => {
        expect(clock.timeAt(0.4)).toBeCloseTo(offset, 12)
        expect(dt).toBeGreaterThan(0)
        expect(dt).toBeLessThanOrEqual(1 / 100)
        clock.advance(dt)
        steps.push(dt)
      },
      1 / 100,
    )
    expect(steps).toHaveLength(5)
    expect(clock.timeAt(0.4)).toBeCloseTo(0.043, 12)
    expect(() => clock.advance(NaN)).toThrow(RangeError)
    expect(clock.timeAt(0.4)).toBeCloseTo(0.043, 12)
    restore()
  }
  expect(() => fixedSteps(1, () => {}, 0)).toThrow(RangeError)
  expect(() => fixedSteps(1, () => {}, Number.MIN_VALUE)).toThrow(RangeError)
})

test('integer frame durations never create a phantom physics step', () => {
  for (const hz of [24, 60, 120, 144, 180, 240]) {
    for (let frames = 1; frames <= 144; frames++) {
      let calls = 0
      fixedSteps(frames / hz, () => calls++, 1 / hz)
      expect(calls).toBe(frames)
    }
  }
})

test('fractional horns belong to exactly one period in either seek direction', () => {
  for (const duration of [0.1, 0.07, 1 / 60, 2.375]) {
    const horns = Array.from({ length: 25 }, (_, i) => i * duration)
    for (let i = 24; i > 0; i--) {
      const end = periodEvents(horns, horns[i], duration)
      expect(end.period).toBe(i)
      expect(end.remaining).toBe(0)
      expect(end.times).toEqual(i === 1 ? [0, duration] : [duration])
      const next = periodEvents(horns, horns[i] + 1e-8, duration)
      expect(next.period).toBe(i + 1)
      expect(next.times).toEqual([])
      expect(next.previous).toBe(end.times.length)
    }
  }
  expect(() => periodAt(Infinity, 1)).toThrow(RangeError)
})

test('independent seeded channels and the zero seed survive changes in evaluation order', () => {
  const points = [
    [0, 0],
    [0, 1],
    [2023, -2],
    [7, 51],
    [0xffffffff, 29],
  ]
  const samples = () => points.map(([seed, channel]) => draw(seed, channel) * 2 ** 32)
  const expected = [0, 1684164658, 261196791, 2798813079, 1302307530]
  expect(samples()).toEqual(expected)
  expect(points.map(([seed]) => nextSeed(seed))).toEqual([0, 0, 526390457, 1892583, 253983])
  points.reverse()
  expect(samples()).toEqual(expected.reverse())
})

test('a late physics sample pays the full camera delay and never aliases live or delivered centers', () => {
  const camera = new DelayedCenters({ framePeriod: 1 / 13, latency: 0.079 })
  const piece = { x: -9, z: 12 }
  camera.record(0, [undefined, piece])
  const exposure = 10 / 120
  piece.x = -8
  camera.record(exposure, [undefined, piece])
  piece.x = 51
  camera.record(exposure + 1 / 120, [piece])
  const due = exposure + 0.079
  expect(camera.snapshot(due - 5e-10)?.centers[1]?.x).toBe(-9)
  const frame = camera.snapshot(due)!
  expect(frame.time).toBe(exposure)
  frame.centers[1]!.x = 90
  expect(camera.snapshot(due)?.centers).toEqual([undefined, { x: -8, z: 12 }])
})

const own = { x: 0, z: 0, yaw: 0 }
const view = (x: number) => ({ own, peers: [{ ...own, x }] })

test('a same-tick rewind discards future exposures including empty ones, retaining earlier pending frames', () => {
  const timing = { framePeriod: 0.2, latency: 0.11 }
  for (const peers of [view(2).peers, []]) {
    const camera = new Perception(37, undefined, timing)
    camera.record(0.19, { own, peers })
    const branch = new Perception(99, structuredClone(camera.memory(0.13)))
    branch.record(0.01, view(-2))
    expect(branch.snapshot(0.119).tracks).toEqual([])
    expect(branch.snapshot(0.12).tracks[0].x).toBeCloseTo(-2, 0)
  }
  const camera = new Perception(37, undefined, timing)
  camera.record(0.24, view(3))
  camera.snapshot(0.25, () => ({ own, peers: [] }))
  const continued = new Perception(99, structuredClone(camera.memory(0.26)))
  expect(continued.snapshot(0.089).tracks).toEqual([])
  expect(continued.snapshot(0.09).tracks[0].x).toEqual(camera.snapshot(0.35).tracks[0].x)
})

test('a fast camera fits motion over time without mistaking a moving peer for a parked one', () => {
  const camera = new Perception(3, undefined, { framePeriod: 1 / 360, latency: 0 })
  for (let i = 0; i <= 360; i++) {
    camera.record(i / 360, view(1 + (3 * i) / 360))
    if (i === 10) expect(camera.snapshot(i / 360).tracks[0].stationary).toBeUndefined()
  }
  const track = camera.snapshot(1).tracks[0]
  expect(track.stationary).toBeUndefined()
  expect(track.vx).toBeCloseTo(3, 0)
})

test('missing roster slots preserve identities, occlusion, custom range and forecast bounds', () => {
  const field = createField([-16, 16, -2, 2], [])
  const camera = new Perception(51, undefined, {
    cameraRange: 12,
    horizon: 0.35,
    latency: 0,
    fitField: (p) => field.fitField(p, 0.35),
  })
  const peers = [
    undefined,
    { ...own, x: 3 },
    undefined,
    { ...own, x: 4 },
    undefined,
    undefined,
    { ...own, x: -10, z: 1.95 },
    { ...own, x: -14 },
  ]
  camera.record(0, { own, peers })
  const estimate = camera.snapshot(0)
  expect(estimate.tracks.map((t) => t.index)).toEqual([1, 6])
  expect(estimate.predict(0.35)[1].z).toBeCloseTo(1.65, 12)
  expect(estimate.predict(0.36)).toEqual([])
  const before = estimate.predict(0.1)
  estimate.tracks[0].x = 200
  expect(estimate.predict(0.1)).toEqual(before)
})

test('a bounded lattice search cannot spend a second expansion on its start or bypass blocked endpoints', () => {
  const model = {
    distance: (a: number, b: number) => Math.abs(a - b),
    key: (q: number) => q,
    neighbors: (q: number) => [q, 0, q + 1],
    blocked: () => false,
    clear: (a: number, b: number) => Math.abs(a - b) <= 1,
    maxExpansions: 3,
    connectWithin: 1,
  }
  expect(weightedPath(0, 3, model)).toEqual([0, 1, 2, 3])
  for (const wall of [0, 1])
    expect(weightedPath(0, 1, { ...model, blocked: (q) => q === wall })).toBeUndefined()
})

test('a stale search entry cannot consume the last expansion needed to reach the goal', () => {
  const edges = [[1, 2], [2], [3], [4], []]
  const path = weightedPath(0, 4, {
    key: (q) => q,
    neighbors: (q) => edges[q],
    distance: (a, b) => (a === 0 && b === 2 ? 3 : a === 2 && b === 3 ? 2 : 1),
    weight: 0,
    maxExpansions: 4,
    blocked: () => false,
    clear: (a, b, edge) => edge === 'step' || b === a + 1,
  })
  expect(path).toEqual([0, 1, 2, 3, 4])
})

test('a displaced field supports visibility routing and complete span checks for both clocks', () => {
  const post: Box = [16, 18, -7, -4]
  const field = createField([12, 22, -9, -2], [post])
  const blocks = [expandBox(post, 0.75)]
  const route = shortestPath([13, -5.5], [21, -5.5], blocks, (x, z) => field.fieldClear(x, z, 0.4))!
  const options = {
    maxSpeed: 2.5,
    acceleration: 4.1,
    bounds: [12.3, 21.7, -8.7, -2.3] as Box,
    spanClear: (a: number, b: number, c: number, d: number) =>
      field.boxClear(a - 0.25, b + 0.25, c - 0.25, d + 0.25),
  }
  const timed = timedPath(route, blocks, options)
  const live = rollingPath(route, blocks, { ...options, velocity: [1, 0.2], exitSpeed: 0.5 })!
  expect(Number.isFinite(timed.minTime)).toBeTrue()
  for (let i = 0; i <= 100; i++) {
    const { x, z } = live.at((live.duration * i) / 100)
    expect(field.fieldClear(x, z, 0.25)).toBeTrue()
    expect(field.fieldClear(...timed.at(i / 100), 0.25)).toBeTrue()
  }
  expect(field.fieldClear(NaN, -5, 0)).toBeFalse()
  expect(field.fieldClear(12 - 1e-7, -5, 0)).toBeFalse()
  expect(field.clearSegment(13, -5.5, 0.25, 21, -5.5, 0.25)).toBeFalse()
  expect(() => field.fitField({ x: 17, z: -5 }, 4)).toThrow(RangeError)
})

const limits = { maxSpeed: 2, acceleration: 3, velocity: [0, 0] as Point }
test('stationary paths replay at exact rest, including fractional samples and repeated points', () => {
  const p: Point = [0.1, 0.3]
  const path = timedPath([p, p, p], [], limits)
  const replay = driveSpline(structuredClone(path.controls))
  expect(path.minTime).toBe(0)
  expect(rollingPath([p, p], [], limits)).toBeUndefined()
  for (const s of [-0.01, 0, 0.3, 1, 1.01]) {
    expect(replay.at(s)).toEqual(p)
    expect(replay.speed(s)).toBe(0)
    expect(cubicSpline([p])(s)).toEqual(p)
    expect(slew(s, 0)).toBe(Math.max(0, Math.min(1, s)))
  }
  expect(() => driveSpline([p, p, p])).toThrow(RangeError)
  expect(() => cubicSpline([[1], [1, 2]])).toThrow(RangeError)
})

test('low-speed motion honors its own rate and an impassable route yields to the next candidate', () => {
  const path: Point[] = [
    [0.125, -12.1],
    [0.155, -12.1],
  ]
  const slow = { ...limits, maxSpeed: 0.001 }
  const timed = timedPath(path, [], slow)
  const live = rollingPath(path, [], slow)!
  expect(timed.minTime).toBeGreaterThan(30)
  expect(live.duration).toBeGreaterThan(30)
  const crawl = timedPath(path, [], { ...slow, maxSpeed: 1e-7 })
  expect(crawl.controls.length).toBeLessThan(3000)
  expect(crawl.speed(0.5) / crawl.minTime).toBeCloseTo(1e-7, 12)
  for (let i = 0; i <= 100; i++) {
    expect(timed.speed(i / 100) / timed.minTime).toBeLessThan(0.001001)
    expect(live.at((live.duration * i) / 100).vx).toBeLessThan(0.001001)
  }
  for (const stop of [{ speedLimit: () => 0 }, { forwardAcceleration: () => 0 }]) {
    const options = { ...limits, ...stop }
    expect(timedPath(path, [], options).minTime).toBe(Infinity)
    expect(rollingPath(path, [], options)).toBeUndefined()
  }
  const ranked = rankByRate(
    [Infinity, 0, timed.minTime],
    (t) => (t ? 1 : 0),
    (t) => t,
  )
  expect(firstFeasible(ranked, (t) => (Number.isFinite(t) ? t : undefined))).toBe(timed.minTime)
  expect(() => timedPath(path, [], { ...limits, speedLimit: () => NaN })).toThrow(RangeError)
  expect(() => timedPath(path, [], { ...limits, spacing: 0.01, offset: () => Infinity })).toThrow(
    RangeError,
  )
  expect(() => rollingPath(path, [], { ...limits, passes: Infinity })).toThrow(RangeError)
})
