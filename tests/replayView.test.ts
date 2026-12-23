import { expect, test } from 'bun:test'
import {
  BUMPER,
  defaults,
  GRID,
  laneZ,
  minReach,
  plan,
  startingBase,
  windUp,
  type Config,
  type Plan,
} from '../src/2023/motion'
import {
  cameraSpeed,
  columnGroups,
  missedFeed,
  ReplayFields,
  ThrowCamera,
} from '../src/2023/renderer/replayView'
import { checkRoute } from '../src/2023/rejoin'
import { Traffic } from '../src/2023/traffic'

test('replay labels follow the recorded prefix through switches, scrubbing and edits', () => {
  const fields = new ReplayFields()
  const initial = plan(defaults),
    changed = { ...initial },
    switched = { ...initial }
  const first = new Traffic(true),
    disabled = new Traffic(false)
  const epoch = first.timeAt(0)
  fields.preserve(initial, changed, first, 2.1)
  fields.preserve(changed, switched, disabled, 4)
  first.now += 12
  first.startPrepared()
  expect(fields.at(switched, 1.9)).toEqual({ field: first, epoch, until: 2.1 })
  expect(fields.at(switched, 2.1)?.field).toBe(disabled)
  expect(fields.at(switched, 4)).toBeUndefined()
  const edited = { ...switched }
  fields.preserve(switched, edited, first, 1.25)
  expect(fields.at(edited, 1.2)?.field).toBe(first)
  expect(fields.at(edited, 1.25)).toBeUndefined()
  expect(fields.at(switched, 3)?.field).toBe(disabled)
  fields.preserve(switched, switched, first, Infinity)
  expect(fields.at(switched, switched.total)?.field).toBe(first)
})

test('owner labels preserve physical column order and separated assignments', () => {
  const agreement = Object.freeze([101, 101, 202, 1414, 1414, 101, 1414, 202, 202])
  expect(columnGroups(agreement)).toEqual([
    { team: 101, start: 0, span: 2 },
    { team: 202, start: 2, span: 1 },
    { team: 1414, start: 3, span: 2 },
    { team: 101, start: 5, span: 1 },
    { team: 1414, start: 6, span: 1 },
    { team: 202, start: 7, span: 2 },
  ])
})

test('camera pullback cannot anticipate an impact or read before the opening', () => {
  const cut = 11.7
  const observed = (future: number) => ({
    sample(t: number) {
      expect(t).toBeGreaterThanOrEqual(0)
      return { speed: t > cut ? future : 2 + Math.sin(t) }
    },
  })
  const stop = observed(0),
    accelerate = observed(5)
  for (const t of [0, 0.03, 11.511111, cut]) {
    const current = stop.sample(t).speed
    expect(cameraSpeed(stop, t, current)).toBe(cameraSpeed(accelerate, t, current))
  }
  expect(cameraSpeed(stop, 12, 0)).toBe(0)
})

test('the throw camera follows only the played prefix through release, loss, retry and rewind', () => {
  const camera = new ThrowCamera()
  const cube = plan(
    { ...defaults, piece: 'cube', col: 1, seed: 1414, distance: minReach('cube') },
    { mode: 'cycle', x: GRID - BUMPER, z: laneZ(1, 2), yaw: 0 },
  )
  const cone = plan(defaults)
  // The player winds up first. Then the cube is in the air.
  expect(cube.feedStart).toBeCloseTo(windUp, 10)
  const flown = 0.481
  const lost = cube.feedStart + flown
  let cursor = 0
  const guard = (t: number) => {
    if (t < 0 || t > cursor) throw Error('Read outside the played prefix')
  }
  function attempt(duration: number): Plan {
    const command = { ...cube, incoming: { ...cube.incoming!, duration } }
    return {
      ...command,
      observedAt(t) {
        guard(t)
        return { plan: command, elapsed: t }
      },
      sample(t) {
        guard(t)
        return cube.sample(t)
      },
    }
  }
  const miss = attempt(flown)
  const pass = attempt(cube.incoming!.duration)
  const center = { x: 0, y: 0, z: 0 }
  const distance = (a: typeof center, b = center) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
  camera.handoff(cone, cone.total, miss)
  expect(camera.at(miss, 0)).toEqual(center)
  for (const t of [0.001, 0.039, 0.17, lost - 0.2, lost]) {
    cursor = t
    expect(camera.at(miss, t)).toEqual(camera.at(pass, t))
  }
  const last = camera.at(miss, lost)
  expect(distance(last)).toBeGreaterThan(1)
  cursor = lost + 0.1
  expect(distance(camera.at(miss, cursor))).toBeLessThan(distance(camera.at(pass, cursor)))
  const retry = attempt(cube.incoming!.duration)
  camera.handoff(miss, cursor, retry)
  let previous = camera.at(miss, cursor)
  expect(camera.at(retry, 0)).toEqual(previous)
  const frames = []
  const dt = 1 / 73
  for (let i = 1; i * dt < cube.feedStart + cube.incoming!.duration + 3; i++) {
    cursor = i * dt
    const next = camera.at(retry, cursor)
    expect(distance(previous, next)).toBeLessThanOrEqual(8 * dt + 1e-9)
    frames.push({ t: cursor, next })
    previous = next
  }
  expect(distance(previous)).toBeLessThan(0.001)
  for (const { t, next } of frames.reverse()) {
    cursor = t
    expect(camera.at(retry, t)).toEqual(next)
  }
  // A single long seek must agree with rendering intermediate frames.
  const skipped = new ThrowCamera()
  cursor = lost + 0.1
  skipped.handoff(miss, cursor, retry)
  for (const { t, next } of frames.filter((_, i) => !(i % 37))) {
    cursor = t
    expect(skipped.at(retry, t)).toEqual(next)
  }
})

test('a missed feed becomes visible at the physical drop and disappears on rewind', () => {
  const solve = (c: Config) =>
    checkRoute(plan(c, { mode: 'cycle', ...startingBase(c) }), () => [], 0, true).plan
  const p = solve({ ...defaults, seed: 0, feedError: 0.32 })
  expect(p.missed).toBe(true)
  const { tape, piece } = p.pieces!
  const gone = tape.events.find((e) => e.type === 'released')!.time - piece.origin
  expect(missedFeed(p, gone)).toBeUndefined()
  const miss = missedFeed(p, p.total)!
  expect(miss.drop).toBeGreaterThanOrEqual(p.feedStart)
  expect(miss.impact).toBeWithin(miss.drop, miss.settled + 1e-9)
  expect(miss.settled).toBeLessThanOrEqual(p.total)
  // Nothing says so before it is plainly past the hand.
  expect(missedFeed(p, miss.impact)).toBe(miss)
  expect(missedFeed(p, miss.drop - 1e-6)).toBeUndefined()
  expect(p.sample(miss.impact).cargo[1]).toBeLessThan(0.25)
  const success = solve({ ...defaults, seed: 0 })
  expect(missedFeed(success, success.total)).toBeUndefined()
})
