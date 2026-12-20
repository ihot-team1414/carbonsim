import { expect, test } from 'bun:test'
import { FloorCubes } from '../src/2023/cubeFloor'
import { Match, departure, endBase, idOf, launchTime } from '../src/2023/match'
import { defaults, grip, plan, startingBase, type Plan } from '../src/2023/motion'
import { openingTime } from '../src/2023/opening'
import { latency, visible } from '../src/2023/perception'
import { checkRoute, restoreRun, retryThrow, type Recording } from '../src/2023/rejoin'
import { Traffic } from '../src/2023/traffic'
import { nextDelivery } from '../src/2023/variation'
import { zebraMatches } from '../src/2023/zebra'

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
    const p = traffic.start(command, 0, after.lostThrow ? board : undefined, true, memory.camera)
    let recording!: Recording[]
    const run = checkRoute(p, traffic.world(), 0, true, (r) => (recording = r), memory, board)
    return { p, run, recording }
  }
  const offered = board.auto(
    nextDelivery(opening.c),
    endBase(opening, time),
    departure(opening, time),
  )!
  // Freeze the over-station route. A player just under one exposure
  // behind the assignment sends this cube onto a passing bumper.
  const released = plan(offered.c, { ...offered.req, signal: 0.047, lanes: { 'To pickup': 4 } })
  const { p, run, recording } = continueFrom(opening, time, released)
  const miss = run.plan
  // The camera sees empty space at the predicted position. The physical
  // rebound stays outside the driver's view until the withdrawal.
  const hit = miss.req.deflection!.hits[0]
  expect(traffic.replay.teams[hit.index].team).toBe(6329)
  const { seen, time: notice, missing, observed } = recording[0].reaction!
  expect(miss.feedStart + hit.time).toBeLessThan(seen)
  const frame = run.impacts!.sample(seen)!
  const inView = ([x, , z]: number[]) =>
    visible(frame, { x, z }, Math.hypot(x - frame.own.x, z - frame.own.z))
  expect(inView(p.incoming!.at(seen - miss.feedStart).cargo)).toBeTrue()
  expect(inView(miss.sample(seen).cargo)).toBeFalse()
  expect(missing).toBeTrue()
  expect(observed).toHaveLength(0)
  expect(notice).toBeCloseTo(seen + latency, 12)
  expect(recording[0].tracking).toBeTrue()
  expect(miss.lostThrow).toBeTrue()
  expect(miss.flight.scored).toBeFalse()
  expect(miss.grab).toBe(Infinity)
  expect(miss.free).toBe(Infinity)
  const end = miss.sample(miss.total)
  expect(end.held).toBeFalse()
  expect(miss.sample(miss.feedStart).cargo[2]).toBeGreaterThan(4)
  expect(board.projected(miss).points).toBe(board.points)
  const replay = restoreRun(p, structuredClone(recording)).plan
  expect(replay.total).toBe(miss.total)
  expect(replay.lostThrow).toBeTrue()
  for (const t of [miss.total, notice, miss.feedStart, 0, miss.total]) {
    expect(replay.sample(t).q).toEqual(miss.sample(t).q)
    expect(replay.sample(t).cargo).toEqual(miss.sample(t).cargo)
    expect(replay.sample(t).held).toBeFalse()
  }

  const retry = retryThrow(miss)
  expect(idOf(retry.c)).toBe(idOf(miss.c))
  expect(retry.c.seed).toBe(miss.c.seed)
  expect(retry.c.source).toBe('low')
  expect(retry.req.throwSeed).toBeDefined()
  expect(retry.req.throwSeed).not.toBe(miss.req.throwSeed ?? miss.c.seed)
  expect(retry.req.throwElapsed).toBeUndefined()
  expect(retry.incoming!.landing).not.toEqual(p.incoming!.landing)
  expect(retry.sample(0).q).toEqual(end.q)
  expect(retry.sample(0).yaw).toBe(end.yaw)

  // The empty withdrawal ends before the old cube crosses the divider.
  // Continue that body on the retry's actual post-contact chassis clock.
  const floor = new FloorCubes()
  const loose = floor.leaveThrow(miss)!
  const startPose = { ...loose }
  expect([loose.x, loose.y, loose.z]).toEqual(end.cargo)
  expect(floor.moving(loose)).toBeTrue()
  expect(loose.z).toBeGreaterThan(2.75)
  const next = continueFrom(miss, miss.total, retry).run
  const result = next.plan
  expect(result.grab).toBeLessThan(result.free)
  floor.start(result, next.impacts, traffic.world())
  // The first step must carry the outgoing horizontal velocity.
  const before = miss.sample(miss.total - 0.001).cargo
  floor.seek(0.001)
  expect(loose.x - startPose.x).toBeCloseTo(startPose.x - before[0], 4)
  expect(loose.z - startPose.z).toBeCloseTo(startPose.z - before[2], 4)
  let tick = 1
  while (loose.z >= 2.75 && tick / 1000 < result.grab) {
    const { x, y, z } = loose
    floor.seek(++tick / 1000)
    // No jump to a new feed or a projected landing on the 1 ms clock.
    expect(Math.hypot(loose.x - x, loose.y - y, loose.z - z)).toBeLessThan(0.01)
  }
  const crossing = { ...loose }
  expect(loose.z).toBeLessThan(2.75)
  expect(floor.moving(loose)).toBeTrue()
  expect(floor.lost(loose)).toBeFalse()
  expect(result.sample(tick / 1000).held).toBeFalse()
  floor.seek(result.grab)
  expect(floor.dropped.get(loose)?.loose).toBe(loose)
  expect(floor.lost(loose)).toBeFalse()
  expect(result.sample(result.grab - 1e-6).held).toBeFalse()
  const caught = result.sample(result.grab)
  expect(caught.held).toBeTrue()
  const [x, y, z] = caught.cargo
  expect(Math.hypot(loose.x - x, loose.y - y, loose.z - z)).toBeGreaterThan(2 * grip('cube'))
  floor.seek(0)
  expect(loose).toEqual(startPose)
  floor.seek(tick / 1000)
  expect(loose).toEqual(crossing)
  floor.seek(result.settled)
  expect(floor.dropped.get(loose)?.loose).toBe(loose)
  expect(floor.lost(loose)).toBeFalse()
  expect(result.flight.scored).toBeTrue()
  const scored = board.projected(result)
  expect(scored.scores.size).toBe(2)
  expect(scored.scores.get(idOf(miss.c))?.landing?.cargo).toEqual(result.sample(result.settled).cargo)
}, 90000)
