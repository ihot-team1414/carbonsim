import { expect, test } from 'bun:test'
import { Match, departure, endBase, idOf, launchTime } from '../src/match'
import { defaults, startingBase, type Plan } from '../src/motion'
import { openingTime } from '../src/opening'
import { checkRoute, restoreRun, retryThrow, type Recording } from '../src/rejoin'
import { Traffic } from '../src/traffic'
import { nextDelivery } from '../src/variation'
import { zebraMatches } from '../src/zebra'

test('a deflected cube across the divider stays in play until it is genuinely lost', () => {
  const tape = zebraMatches.find((m) => m.match.endsWith('_sf13m1'))!
  const traffic = new Traffic(true, tape, 148)
  const c = { ...defaults, toss: true, seed: 343 }
  const start = startingBase(c)
  let board = new Match()
  const raw = board.auto(c, start)!
  traffic.now = openingTime(c.seed, traffic.replay.at, tape.period, start, traffic.now, raw)
  const first = traffic.start(raw, 0, board)
  const opening = checkRoute(first, traffic.world(), 0, true, undefined, undefined, board).plan
  const time = launchTime(opening)
  board = board.projected(opening)
  expect(board.scores.size).toBe(1)
  function continueFrom(after: Plan, t: number, command: Plan) {
    traffic.sample(t)
    const memory = after.historyAt!(t)!
    const p = traffic.start(command, 0, board, true, memory.camera)
    let recording!: Recording[]
    const run = checkRoute(p, traffic.world(), 0, true, (r) => (recording = r), memory, board)
    return { p, run, recording }
  }
  const offered = board.auto(
    nextDelivery(opening.c),
    endBase(opening, time),
    departure(opening, time),
  )!
  const { p, run, recording } = continueFrom(opening, time, offered)
  const miss = run.plan
  expect(recording.some((r) => r.tracking)).toBeTrue()
  expect(miss.lostThrow).toBeTrue()
  expect(miss.flight.scored).toBeFalse()
  expect(miss.free).toBe(Infinity)
  expect(miss.sample(miss.total).held).toBeFalse()
  expect(board.projected(miss).points).toBe(board.points)
  const replay = restoreRun(p, structuredClone(recording)).plan
  expect(replay.total).toBe(miss.total)
  expect(replay.lostThrow).toBeTrue()
  expect(replay.sample(replay.total).q).toEqual(miss.sample(miss.total).q)
  const retry = retryThrow(miss)
  expect(idOf(retry.c)).toBe(idOf(miss.c))
  expect(retry.c.seed).toBe(miss.c.seed)
  expect(retry.sample(0).q).toEqual(miss.sample(miss.total).q)
  const result = continueFrom(miss, miss.total, retry).run.plan
  expect(result.sample(result.grab).held).toBeTrue()
  expect(result.flight.scored).toBeTrue()
  expect(board.projected(result).scores.size).toBe(2)
}, 90000)
