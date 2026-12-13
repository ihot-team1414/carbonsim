import { expect, test } from 'bun:test'
import { GameClock, gameStats } from '../src/game'
import { encounters } from '../tools/game'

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
  expect(clock.read(4.74, 6, 4.75).pieces).toBe(1)
  expect(clock.read(4.75, 6, 4.75)).toMatchObject({ pieces: 2, average: 12.25, last: 12.25 })
  clock.record(6, 4.75)
  clock.record(6, 6)
  expect(clock.read(6, 6, 4.75)).toMatchObject({ pieces: 2, average: 12.25, remaining: 113.75 })
  clock.reset(6)
  clock.advance(6)
  expect(clock.read(0)).toEqual(gameStats([], 0))
})

test('an outgoing piece still bouncing at the horn cannot change the final tally', () => {
  const clock = new GameClock()
  clock.record(7, 120)
  clock.advance(130)
  clock.record(8, 5.001)
  clock.advance(4.9)
  expect(clock.read(1)).toMatchObject({ pieces: 1, average: undefined, remaining: 0 })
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
