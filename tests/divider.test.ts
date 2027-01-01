import { expect, test } from 'bun:test'
import { Match, idOf } from '../src/2023/match'
import { BUMPER, GRID, defaults, grip, laneZ, type Plan } from '../src/2023/motion'
import { latency, visible } from '../src/2023/perception'
import { checkRoute, restoreRun, retryThrow, type Recording } from '../src/2023/rejoin'
import { flightOf } from '../src/2023/handling'
import { slice } from '../src/2023/pieceField'
import { Traffic } from '../src/2023/traffic'
import { draw } from '../src/2023/variation'
import { zebraMatches } from '../src/2023/zebra'
import { posted } from './recordings'

// The rail between the loading zone and the community.
const divider = 2.75
const { hypot } = Math

// Recorded deliveries in which others keep the robot from its cube. Motors and bumpers
// decide how each of them goes, so take the first that still does.
const passes = {
  'a cube the camera does not find': [
    [752, 'sf6m1', 5419, 60.41],
    [770, 'sf6m1', 5419, 33.15],
    [839, 'sf13m1', 5460, 44],
    [430, 'sf4m1', 2075, 42.39],
  ],
  'a cube knocked away in full view': [
    [14, 'sf13m1', 818, 22.34],
    [12, 'sf10m1', 125, 30.28],
    [20, 'sf4m1', 5460, 9.96],
    [32, 'sf4m1', 9312, 45.47],
    [415, 'sf4m1', 973, 60.12],
    [419, 'sf13m1', 148, 30.4],
  ],
} as const
type Pass = readonly [seed: number, match: string, team: number, now: number]
function play([seed, match, team, now]: Pass) {
  const tape = zebraMatches.find((m) => m.match.endsWith('_' + match))!
  const traffic = new Traffic(true, tape, team)
  traffic.now = now
  const board = new Match()
  const lane = [904, 905].map((k) => Math.floor(draw(seed, k) * 3))
  const from = { x: GRID - BUMPER, z: laneZ(lane[0] - 1, lane[1]), yaw: 0 }
  const raw = board.auto({ ...defaults, toss: true, seed }, from)!
  const p = traffic.start(raw, 0, board)
  let recording!: Recording[]
  const run = checkRoute(p, traffic.world(), 0, true, (r) => (recording = r))
  return { traffic, board, p, recording, run }
}

test.each(Object.entries(passes))(
  '%s stays in play while the next one is fetched',
  (name, list) => {
    const hidden = name.includes('does not find')
    let found: ReturnType<typeof play> | undefined
    for (const pass of list) {
      const next = play(pass)
      if (!next.run.plan.lostThrow || !!next.recording[0].missing !== hidden) continue
      found = next
      break
    }
    const { traffic, board, p, recording, run } = found!
    const miss = run.plan
    const id = run.stages[0].plan.pieces!.piece.id!
    const cube = (q: Plan, t: number) => {
      const { tape, time } = q.recorded(t)
      return tape.track.piece(id, time)!
    }

    // A passing bumper sends the cube away. The camera either sees empty carpet
    // where it should be, or sees it going somewhere else.
    const stage = run.stages[0].plan
    const { piece } = stage.pieces!
    const { pass: before } = piece.notes.findLast(([, n]) => 'call' in n.pass!.expected)![1]
    const { pass: after } = piece.notes.at(-1)![1]
    const seen = (after!.missing ?? after!.base) - piece.origin
    const spot = flightOf(before!.expected).at(piece.origin + seen - before!.base).cargo
    const [x, , z] = cube(miss, seen).position
    expect(hypot(x - spot[0], z - spot[2])).toBeGreaterThan(grip('cube'))
    const frame = run.impacts!.sample(seen)!
    const inView = (x: number, z: number) =>
      visible(frame, { x, z }, hypot(x - frame.own.x, z - frame.own.z))
    expect(inView(x, z)).toBe(!hidden)
    if (hidden) expect(inView(spot[0], spot[2])).toBeTrue()
    expect(!!recording[0].seen).toBe(!hidden)
    // It hears of that one image late.
    expect(stage.total).toBeGreaterThanOrEqual(seen + latency)

    expect(miss.lostThrow).toBeTrue()
    expect(miss.flight.scored).toBeFalse()
    expect(miss.grab).toBe(Infinity)
    expect(miss.free).toBe(Infinity)
    const end = miss.sample(miss.total)
    expect(end.held).toBeFalse()
    expect(cube(miss, miss.feedStart + 0.1).position[2]).toBeGreaterThan(4)
    expect(board.projected(miss).points).toBe(board.points)
    const replay = restoreRun(p, posted(recording)).plan
    expect(replay.total).toBe(miss.total)
    expect(replay.lostThrow).toBeTrue()
    for (const t of [miss.total, seen, miss.feedStart, 0, miss.total]) {
      expect(replay.sample(t).q).toEqual(miss.sample(t).q)
      expect(replay.sample(t).cargo).toEqual(miss.sample(t).cargo)
      expect(cube(replay, t)).toEqual(cube(miss, t))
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
    expect(retry.robot(0).q).toEqual(miss.robot(miss.total).q)
    expect(retry.robot(0).yaw).toBe(end.yaw)

    // The robot turns away while the first cube is still going. That cube stays in
    // the field and carries on from where it was.
    const last = cube(miss, miss.total)
    expect(last.position[2]).toBeGreaterThan(divider)
    traffic.sample(miss.total)
    const memory = miss.historyAt!(miss.total)!
    const second = traffic.start(retry, 0, board, true, memory.camera)
    const result = checkRoute(second, traffic.world(), 0, true, undefined, memory, board).plan
    expect(result.grab).toBeLessThan(result.free)
    // It may still be rolling as the robot leaves.
    const [older, newer] = [2, 1].map((n) => cube(miss, miss.total - n * slice).position)
    const step = [0, 2].map((i) => newer[i] - older[i])
    // A stage may end between two slices, so its last picture is up to one old.
    const first = cube(result, 0)
    const lag = [0, 2].map((i) => first.position[i] - last.position[i])
    expect(hypot(...lag)).toBeLessThanOrEqual(hypot(...step) + 1e-4)
    const path: ReturnType<typeof cube>[] = []
    for (let i = 0; i * slice < result.grab; i++) path.push(cube(result, i * slice))
    path.slice(1).forEach((b, i) => {
      const [a, c] = [path[i].position, b.position]
      // No jump to a new feed or to a spot where it was meant to land.
      expect(hypot(a[0] - c[0], a[1] - c[1], a[2] - c[2])).toBeLessThan(0.1)
      expect(b.holder).toBeUndefined()
    })
    step.forEach((d, i) =>
      expect(path[1].position[2 * i] - path[0].position[2 * i]).toBeCloseTo(d, 2),
    )

    // The player's next cube is another one. The first still lies in the field.
    const caught = result.sample(result.driveStart)
    expect(caught.held).toBeTrue()
    expect(result.pieces!.piece.id).not.toBe(id)
    const far = cube(result, result.driveStart).position
    expect(hypot(far[0] - caught.cargo[0], far[2] - caught.cargo[2])).toBeGreaterThan(
      2 * grip('cube'),
    )
    expect(cube(result, result.settled)).toBeDefined()
    expect(cube(result, 0)).toEqual(first)
    const later = path.length >> 1
    expect(cube(result, later * slice)).toEqual(path[later])
    expect(result.flight.scored).toBeTrue()
    const scored = board.projected(result)
    // A loose piece may have been pushed into the low row meanwhile.
    expect([...scored.scores.keys()].filter((id) => id < 18)).toEqual([idOf(result.c)])
  },
  400000,
)
