import { expect, test } from 'bun:test'
import { GameClock, gameStats, periodStats } from '../src/2023/game'
import { encounters, gameCase, gameOptions } from '../tools/game'

test('the game benchmark enables teammates by default and retains cases in solo mode', () => {
  const coordinated = gameOptions(['--pickup=shelf', '1414:6:0'])
  expect(coordinated.teammateScoring).toBe(true)
  expect(gameOptions(['--allies=1', '--pickup=shelf', '1414:6:0'])).toEqual(coordinated)
  expect(gameOptions(['--pickup=shelf', '--allies=0', '1414:6:0'])).toEqual({
    ...coordinated,
    teammateScoring: false,
  })
  expect(() => gameOptions(['--allies=2'])).toThrow('Choose --allies=0 or --allies=1')
})

test('the game benchmark changes the pickup preference without changing the comparison cases', () => {
  const original = gameOptions([])
  expect(original.pickup).toBe('mixed')
  for (const pickup of ['chute', 'shelf', 'front', 'rear']) {
    expect(gameOptions(['--pickup=' + pickup])).toEqual({ ...original, pickup })
    expect(gameOptions(['--pickup=' + pickup, '37:0:2']).cases).toEqual([gameCase('37:0:2')])
  }
  expect(() => gameOptions(['--pickup=side'])).toThrow('Choose a pickup')
})

test('a game case can pin the recording and team without changing the delivery seed', () => {
  expect(gameCase('1414')).toEqual({ seed: 1414, index: undefined, slot: undefined })
  expect(gameCase('37:0:2')).toEqual({ seed: 37, index: 0, slot: 2 })
  expect(gameCase('0:7')).toEqual({ seed: 0, index: 7, slot: undefined })
  for (const value of ['1:8', '1:0:6', '-1', 'NaN', '12::1', '4:0:2:3', '4294967296'])
    expect(() => gameCase(value)).toThrow('Invalid case')
})

test('only complete cycles ending by 2:15 count, including a score on the horn', () => {
  expect(gameStats([])).toMatchObject({ pieces: 0, cycles: 0, average: undefined, last: undefined })
  expect(gameStats([7, 20], 16)).toMatchObject({ pieces: 1, cycles: 0, remaining: 119 })
  expect(gameStats([7, 20, 35, 135, 135.0001], 215)).toEqual({
    pieces: 4,
    cycles: 3,
    time: 128,
    average: 128 / 3,
    last: 100,
    remaining: 0,
  })
})

test('seeking through overlapping handoffs shows exactly the seated pieces', () => {
  const clock = new GameClock()
  clock.record(5, 7.75)
  clock.advance(7.25)
  expect(clock.read(0.49).pieces).toBe(0)
  expect(clock.read(0.5).pieces).toBe(1)
  expect(clock.read(0).pieces).toBe(0)
  clock.advance(8) // missed pickup
  expect(clock.read(4.74, [6, 4.75]).pieces).toBe(1)
  expect(clock.read(4.75, [6, 4.75])).toMatchObject({ pieces: 2, average: 12.25, last: 12.25 })
  clock.record(6, 4.75)
  clock.record(6, 6)
  expect(clock.read(6, [6, 4.75])).toMatchObject({ pieces: 2, average: 12.25, remaining: 113.75 })
  clock.reset(6)
  clock.advance(6)
  expect(clock.read(0)).toEqual(periodStats([], 0))
})

test('an outgoing piece still bouncing at the horn cannot change the final tally', () => {
  const clock = new GameClock()
  clock.record(7, 120)
  clock.advance(130)
  clock.record(8, 5.001)
  clock.advance(4.9)
  expect(clock.read(0.1)).toMatchObject({ pieces: 1, average: undefined, remaining: 0 })
  expect(clock.read(1)).toMatchObject({ period: 2, pieces: 1, previous: 1, average: undefined })
  expect(clock.read(0)).toMatchObject({ period: 1, pieces: 1, previous: undefined })
})

test('a full alliance grid clears node reservations, keeping only 1414 on the match clock', () => {
  const clock = new GameClock()
  clock.record(1, 8)
  clock.advance(17)
  clock.record(2, 5)
  clock.advance(6)
  const restore = clock.bookmark()
  for (let attempt = 0; attempt < 2; attempt++) {
    clock.nextGrid()
    expect(clock.read(0)).toEqual(periodStats([8, 22], 23))
    clock.advance(9) // a retry before a new score on the same node
    expect(clock.read(4.9, [2, 5])).toMatchObject({ pieces: 2, last: 14 })
    clock.record(2, 5)
    clock.record(2, 7)
    expect(clock.read(6, [2, 5])).toEqual(periodStats([8, 22, 37], 38))
    clock.advance(103)
    clock.nextGrid()
    expect(clock.read(0)).toMatchObject({ period: 1, pieces: 3, last: 15, average: 14.5 })
    expect(clock.read(1, [2, 1])).toMatchObject({ period: 2, pieces: 1, previous: 3 })
    restore()
    expect(clock.read(2, [2, 1])).toEqual(periodStats([8, 22], 25))
  }
  clock.reset(17)
  clock.advance(17)
  expect(clock.read(0)).toEqual(periodStats([], 0))
})

test('grid rollover on either side of a horn preserves the last completed match', () => {
  const clock = new GameClock()
  for (let i = 0; i < 27; i++) clock.record(i, 5 * (i + 1))
  clock.advance(135)
  clock.nextGrid()
  clock.record(0, 8)
  clock.advance(12)
  clock.nextGrid()
  clock.record(0, 10)
  expect(clock.read(10)).toMatchObject({ period: 2, pieces: 2, previous: 27, average: 14 })
  clock.advance(123)
  clock.nextGrid()
  expect(clock.read(1)).toMatchObject({ period: 3, pieces: 0, previous: 2 })
  clock.advance(405)
  clock.nextGrid()
  expect(clock.read(3)).toEqual(periodStats([], 678))
})

test('period pace excludes the short opener and falls when the next cycle runs long', () => {
  const scores = [5, 18, 31, 135, 135.1, 150, 270, 271]
  expect(periodStats(scores, 5).pace).toBeUndefined()
  expect(periodStats(scores, 18).pace).toBe(11)
  expect(periodStats(scores, 35)).toMatchObject({ pace: 11, pieces: 3, average: 13, last: 13 })
  expect(periodStats(scores, 65).pace).toBeCloseTo(7.5, 8)
  expect(periodStats(scores, 135)).toMatchObject({ period: 1, pieces: 4, pace: 4, remaining: 0 })
  expect(periodStats(scores, 135.01)).toMatchObject({ period: 2, previous: 4, pieces: 0 })
  expect(periodStats(scores, 150).last).toBeCloseTo(14.9, 8)
  expect(periodStats(scores, 270)).toMatchObject({ period: 2, previous: 4, pieces: 3 })
  expect(periodStats(scores, 271)).toMatchObject({ period: 3, previous: 3, pieces: 1 })
  expect(periodStats(scores, 18)).toMatchObject({ period: 1, pieces: 2, previous: undefined })
})

test('replaying a previous cycle restores the period, including a still bouncing score', () => {
  const clock = new GameClock()
  clock.record(1, 7)
  clock.record(2, 21)
  clock.advance(134)
  clock.record(3, 1.2)
  const previous = clock.bookmark()
  const before = [0, 1, 1.25, 13].map((t) => clock.read(t, [4, 12]))
  expect(before[1]).toMatchObject({ period: 1, pieces: 2, remaining: 0 })
  expect(before[2]).toMatchObject({ period: 2, pieces: 1, previous: 2 })
  expect(before[3].average).toBeCloseTo(10.8)

  for (let replay = 0; replay < 2; replay++) {
    clock.record(4, 12)
    clock.advance(15)
    clock.record(5, 9)
    expect(clock.read(10).pieces).toBe(3)
    clock.reset()
    previous()
    expect([0, 1, 1.25, 13].map((t) => clock.read(t, [4, 12]))).toEqual(before)
    expect(clock.read(30).pieces).toBe(1)
  }
})

test('group consecutive bumper strikes per peer, including simultaneous hits', () => {
  const hit = (time: number, index: number, impulse: number) => ({
    time,
    index,
    impulse,
    x: 0,
    z: 0,
    closing: 2,
  })
  const first = hit(1, 1, 10),
    second = hit(1.1, 2, 18),
    peak = hit(1.6, 1, 45)
  const latest = hit(3, 1, 6),
    last = hit(135, 0, 50)
  expect(
    encounters([
      first,
      second,
      peak,
      hit(2.2, 1, 14),
      latest,
      hit(4, 0, 4),
      last,
      hit(135.1, 1, 60),
    ]),
  ).toEqual([
    { start: 1, end: 2.2, peak },
    { start: 1.1, end: 1.1, peak: second },
    { start: 3, end: 3, peak: latest },
    { start: 135, end: 135, peak: last },
  ])
})
