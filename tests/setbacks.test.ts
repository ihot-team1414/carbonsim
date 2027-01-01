// Ways a delivery can go wrong that no plan expects, and how the robot gets on
// with the match after each of them.
import { expect, test } from 'bun:test'
import { brakeFrom } from '../src/2023/braking'
import { endBase, idOf, Match } from '../src/2023/match'
import {
  blocked,
  defaults,
  extent,
  floorApproach,
  inside,
  minReach,
  plan,
  startingBase,
  withdrawFrom,
  type Config,
  type Pose,
} from '../src/2023/motion'
import { fieldClear } from '../src/2023/navigation'
import { recoverPiece, replacementCube, retryMiss } from '../src/2023/recovery'
import { checkRoute, restoreRun, type Recording } from '../src/2023/rejoin'
import { onStation, stations } from '../src/2023/terrain'
import { Traffic } from '../src/2023/traffic'
import { draw } from '../src/2023/variation'
import { zebraMatches } from '../src/2023/zebra'
import { posted } from './recordings'

const { cos, sin, PI } = Math
const alone = () => []
const cone: Config = { ...defaults, piece: 'cone', col: 2 }
const cube: Config = {
  ...defaults,
  piece: 'cube',
  col: 1,
  toss: true,
  seed: 5,
  distance: minReach('cube'),
}
const solve = (c: Config) =>
  checkRoute(plan(c, { mode: 'cycle', ...startingBase(c) }), alone, 0, true).plan
/** The same from a metre back. The hand must not sweep the tray as it slides aside. */
const solveFromBack = (c: Config) => {
  const { x, z, yaw } = startingBase(c)
  return checkRoute(plan(c, { mode: 'cycle', x: x + 1, z, yaw }), alone, 0, true).plan
}

test('an empty tray is no missed piece: the robot asks for the next one', () => {
  for (const c of [
    { ...cone, source: 'high' as const },
    { ...cube, source: 'high' as const },
  ]) {
    const p = solveFromBack({ ...c, feedError: 0.45 })
    expect(p.missed).toBeTrue()
    // Had nothing been set out, the run would never have learned of a piece.
    const { tape, piece } = p.pieces!
    const empty = { ...p, pieces: { tape, piece: { ...piece, id: undefined } } }
    const goal = recoverPiece(empty)
    expect(goal.loose).toBeUndefined()
    expect(goal.feedError).toBe(0)
    const next = retryMiss(empty)
    expect(next.c.piece).toBe(c.piece)
    expect(next.c.loose).toBeUndefined()
    expect(next.robot(0).q).toEqual(p.robot(p.total).q)
    expect(idOf(next.c)).toBe(idOf(p.c))
  }
})

test('a robot pushed against a wall or the divider still finds a cube to call for', () => {
  const p = solve(cube)
  let aside = 0
  for (let i = 0; i < 9000; i++) {
    const [x, z, yaw] = [-11 + 6 * draw(i, 1), 2.1 + 2.9 * draw(i, 2), 2 * PI * draw(i, 3) - PI]
    // Leaning on something by up to 3 cm, so that it cannot turn where it is.
    const half = extent(yaw)
    if (fieldClear(x, z, half) || !fieldClear(x, z, half - 0.03)) continue
    const next = replacementCube(p, { mode: 'cycle', x, z, yaw })
    expect(next.c.piece).toBe('cube')
    aside++
    const { brake } = next.req
    if (!brake) {
      // It backs straight out first and only then turns.
      const [first] = next.phases
      expect(first.name).toBe('Turn space')
      expect(next.robot(0).q.slice(3)).toEqual([x, z])
      for (let u = 0; u <= 1; u += 0.1) expect(first.yaw(u * first.end)).toBeCloseTo(yaw, 9)
      const [, , , ex, ez] = first.at(first.end)
      expect(fieldClear(ex, ez, half)).toBeTrue()
      continue
    }
    expect(fieldClear(brake.final[3], brake.final[4], half)).toBeTrue()
    expect(brake.final[3]).toBeCloseTo(x, 6)
    for (let u = 0; u <= 1; u += 0.1) expect(brake.phase.yaw(u * brake.phase.end)).toBe(yaw)
    expect(brake.phase.at(0).slice(3)).toEqual([x, z])
  }
  expect(aside).toBeGreaterThan(50)
})

test('a hand shoved in under a shelf backs out before it folds', () => {
  const c = { ...cone, source: 'high' as const }
  const p = plan(c)
  for (const [shove, lower] of [
    [0.35, 14],
    [0.35, 6],
    [0.3, 10],
    [0.3, 3],
  ]) {
    const q = [...p.robot(p.intakeStart).q] as Pose
    q[0] -= lower
    q[3] -= shove
    expect(() => withdrawFrom(q, PI, c, false)).toThrow()
    const rest = { vx: 0, vz: 0, omega: 0, speed: 0, drive: 0.1, phaseTime: 0, folding: undefined }
    const reading = { q, yaw: PI, rate: [0, 0, 0, 0, 0], measured: true, ...rest }
    const { phase, final } = brakeFrom(c, reading, false)
    // Straight back out, the way it came in.
    expect(final[3]).toBeGreaterThan(q[3] + 0.1)
    expect(final[4]).toBeCloseTo(q[4], 6)
    expect(inside(final, c.piece, false)).toBeTrue()
    let folding = false
    for (let t = 0; t < phase.end; t += 0.01) {
      const now = phase.at(t)
      const turned = Math.max(...[0, 1, 2].map((i) => Math.abs(now[i] - q[i])))
      if (turned > 0.5) folding = true
      if (!folding) continue
      expect(now[3]).toBeCloseTo(final[3], 3)
      expect(blocked(now, c, false)).toBe('')
    }
    expect(folding).toBeTrue()
  }
})

test('no stop for a loose piece is on a charge station', () => {
  const [station] = stations
  let near = 0
  for (const piece of ['cone', 'cube'] as const)
    for (const dx of [-1.6, -1.3, 1.3, 1.6])
      for (const dz of [-0.9, 0, 0.9])
        for (const from of [
          { x: station.x - 3, z: 0, yaw: 0 },
          { x: station.x + 3, z: 0, yaw: PI },
        ]) {
          const loose = { x: station.x + dx, y: 0, z: station.z + dz, yaw: 0, roll: 0, id: 1 }
          const base = piece === 'cone' ? cone : cube
          const c: Config = { ...base, source: 'floor', loose: { ...loose, origin: 'low' } }
          const stop = floorApproach(c, from.x, from.z, from.yaw)
          expect(onStation(stop.x, stop.z, stop.yaw)).toBeFalse()
          const reach = minReach(piece)
          if (onStation(loose.x - reach * cos(from.yaw), loose.z - reach * sin(from.yaw), from.yaw))
            near++
        }
  // From where the robot came, the direct stop would often have been on it.
  expect(near).toBeGreaterThan(5)
})

/** One delivery from the starting place, in a recorded match. */
function moment(name: string, team: number, now: number, seed: number) {
  const match = zebraMatches.find((m) => m.match === `2023cmptx_${name}`)!
  const traffic = new Traffic(true, match, team)
  traffic.now = now
  const board = new Match()
  const c = { ...defaults, toss: true, seed }
  const first = traffic.start(board.auto(c, startingBase(c))!, 0, board)
  let data!: Recording[]
  const run = checkRoute(first, traffic.world(), 0, true, (r) => (data = r), undefined, board)
  return { board, first, run, data }
}

test('a piece that settled in another node, or fell, does not reserve the one it was meant for', () => {
  // A cone is knocked out of the hand into the low row, and one falls to the carpet.
  const tipped = moment('sf10m1', 870, 10.9, 712537085)
  const fallen = moment('sf10m1', 870, 84.33, 871453172)
  for (const { board, run } of [tipped, fallen]) {
    const p = run.plan
    const id = idOf(p.c)
    // Once let go it has the node to itself. Nobody knows yet how it will end.
    if (!p.missed) expect(board.projected(p, p.free + 0.02).scores.has(id)).toBeTrue()
    const after = board.projected(p)
    expect(after.scores.has(id)).toBeFalse()
    // Somebody may have pushed a loose cube into another low node meanwhile.
    const cones = [...after.scores].filter(([, c]) => c.piece === 'cone').map(([node]) => node)
    expect(cones).toEqual(p.landed === undefined ? [] : [p.landed])
    // So the next plan may go for the same node again.
    expect(after.canScore(id)).toBeTrue()
    expect(idOf(after.next(p.c)!)).toBe(id)
  }
  expect(tipped.run.plan.landed).toBeGreaterThanOrEqual(18)
  expect(tipped.run.plan.landed).not.toBe(idOf(tipped.run.plan.c))
  expect(fallen.run.plan.fell).toBeTrue()
})

test('a robot that catches a slipped piece again goes on to the grid with it', () => {
  for (const [name, team, now, seed] of [['sf9m1', 3184, 65.5, 624714646]] as const) {
    const { first, run, data } = moment(name, team, now, seed)
    const again = data.findIndex((r) => r.caught)
    expect(data[again - 1].missed).toBeTrue()
    const [search, carry] = run.stages.slice(again)
    // It does not go looking for a piece once it has one in its hand. That may be
    // the one that slipped, or the next one a player has set out on the tray.
    expect(search.plan.total).toBeLessThan(0.5)
    expect(carry.command.req.mode).toBe('score')
    expect(carry.plan.pieces!.piece.id).toBe(search.plan.pieces!.piece.id!)
    expect(carry.plan.sample(0).held).toBeTrue()
    expect(run.plan.landed).toBe(idOf(run.plan.c))
    const copy = restoreRun(first, posted(data))
    expect(copy.stages.map((s) => s.start)).toEqual(run.stages.map((s) => s.start))
    const { free } = run.plan
    expect(copy.plan.sample(free).cargo).toEqual(run.plan.sample(free).cargo)
  }
})

test('a robot that finds its hand empty on the way to the grid collects a piece first', () => {
  for (const c of [cube, cone]) {
    const aim = { ...c, source: 'low' as const, seed: 1414 }
    const wide = { ...aim, feedError: 0.32 }
    const { plan: miss } = checkRoute(
      plan(wide, { mode: 'cycle', ...startingBase(wide) }),
      () => [],
      0,
      true,
    )
    expect(miss.missed).toBeTrue()
    // It is sent to score all the same, as after a fall that shook the piece out.
    const score = plan(aim, { mode: 'score', ...endBase(miss) })
    const { plan: empty } = checkRoute(
      score,
      () => [],
      0,
      true,
      undefined,
      miss.historyAt!(miss.total),
    )
    expect(empty.missed).toBeTrue()
    const next = retryMiss(empty)
    expect(next.req.mode).toBe('cycle')
    const { plan: done } = checkRoute(
      next,
      () => [],
      0,
      true,
      undefined,
      empty.historyAt!(empty.total),
    )
    expect(done.flight.scored).toBeTrue()
  }
})
