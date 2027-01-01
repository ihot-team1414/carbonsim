import { expect, test } from 'bun:test'
import { clearance } from '../src/2023/avoidance'
import { stations } from '../src/2023/fieldLayout'
import { departure, idOf, launchTime, Match, nodeInfo } from '../src/2023/match'
import {
  BUMPER,
  defaults,
  extent,
  GRID,
  inside,
  laneZ,
  plan,
  startingBase,
  type Plan,
} from '../src/2023/motion'
import { fieldClear } from '../src/2023/navigation'
import { latency, visible } from '../src/2023/perception'
import { checkRoute, restoreRun, type Recording } from '../src/2023/rejoin'
import { terrainPose } from '../src/2023/terrain'
import { Traffic } from '../src/2023/traffic'
import { draw } from '../src/2023/variation'
import { zebraMatches } from '../src/2023/zebra'
import { posted } from './recordings'

/** Where a run of tools/game.ts would start this seed at the grid. */
const gridStart = (seed: number) => ({
  x: GRID - BUMPER,
  z: laneZ(Math.floor(draw(seed, 904) * 3) - 1, Math.floor(draw(seed, 905) * 3)),
  yaw: 0,
})

function replaySF12(raw: Plan, board: Match, traffic: Traffic, elapsed?: number) {
  // The recorded handoffs are about 973. A fresh start watches everybody.
  const teams = traffic.replay.teams.map(({ team }) => elapsed === undefined || team === 973)
  const camera = elapsed === undefined ? undefined : { elapsed, seed: 1414, frames: [] }
  const initial = camera && { camera, peers: [] }
  const start = traffic.start(raw, 0, board, true, camera)
  let recording!: Recording[]
  const run = checkRoute(
    start,
    traffic.world(),
    0,
    true,
    (data) => (recording = data),
    initial,
    board,
  )
  const replay = restoreRun(start, posted(recording))
  const p = run.plan
  expect(run.impacts!.aligned).toBeTrue()
  expect(p.flight.scored).toBeTrue()
  expect(replay.plan.settled).toBe(p.settled)
  for (const t of [p.drop, p.grab, ...run.stages.map((s) => s.start), 3.75, 5.5]) {
    expect(replay.plan.sample(t).q).toEqual(p.sample(t).q)
    expect(replay.plan.sample(t).cargo).toEqual(p.sample(t).cargo)
  }
  let close = 0,
    drift = 0,
    slow = 0,
    pressure = 0,
    deck = 0,
    over = 0,
    out = 0
  for (let i = 0; i / 180 < p.settled; i++) {
    const t = i / 180
    const { own, peers } = run.impacts!.sample(t)!
    const state = p.sample(t)
    if (terrainPose(own.x, own.z, own.yaw).surface === 'charge station') {
      if (state.held) deck++
      over++
      if (!inside(state.q, p.c.piece, state.held)) out++
    }
    if (peers.some((b, i) => teams[i] && clearance(own, b) < 0.04)) {
      if (state.held) pressure++
      if (state.speed < 1.25) slow++
      if (!state.held) {
        close++
        drift += state.speed / 180
      }
    }
  }
  // A bump shakes the folded arm a fraction of a degree out of its place.
  expect(out).toBeLessThanOrEqual(over * 0.05)
  return {
    p,
    recording,
    run,
    pressure: pressure / 180,
    close: close / 180,
    slow: slow / 180,
    drift,
    deck,
  }
}

// A crossing robot knocks the pass away. The robot sees that one camera delay later
// and goes for the cube where it is heading. Then somebody runs into it.
for (const { match, team, now, seed } of [
  { match: '2023cmptx_sf10m1', team: 3476, now: 87.69, seed: 1008 },
  { match: '2023cmptx_sf4m1', team: 973, now: 49.19, seed: 458 },
  { match: '2023cmptx_sf10m1', team: 3476, now: 46.28, seed: 560 },
]) {
  test(`${match} at ${now} s avoids being carried across midfield after a deflection`, () => {
    const traffic = new Traffic(
      true,
      zebraMatches.find((m) => m.match === match)!,
      team,
    )
    traffic.now = now
    const board = new Match()
    const c = { ...defaults, seed, toss: true }
    const raw = board.auto(c, gridStart(seed))!
    const result = replaySF12(raw, board, traffic)
    const { p, run, close, drift } = result
    const { impacts, stages } = run
    const [first, second] = stages
    const { piece, tape } = first.plan.pieces!
    // The image that changed the plan, on the clock of this run.
    const sighting = piece.notes.at(-1)![1].pass!
    const seen = sighting.base - piece.origin
    expect(second.start - seen - latency).toBeWithin(-1e-9, 1 / 180 + 1e-9)
    const { own, peers } = impacts.sample(seen)!
    const [x, , z] = tape.track.piece(piece.id!, sighting.base)!.position
    expect(visible({ own, peers }, { x, z }, Math.hypot(x - own.x, z - own.z))).toBeTrue()
    // It goes where that image says the cube will stop, not where it does stop.
    const aim = second.command.req.deflection!
    const [u, v, w] = aim.seen!.position
    const at = tape.track.piece(piece.id!, sighting.base)!.position
    // Give or take how far it flies in a slice.
    expect(Math.hypot(at[0] - u, at[1] - v, at[2] - w)).toBeLessThan(0.12)
    expect(second.command.incoming).toBe(aim)
    const { landing } = raw.incoming!
    expect(Math.hypot(aim.landing.x - landing.x, aim.landing.z - landing.z)).toBeGreaterThan(0.12)

    const hit = impacts.first!
    expect(hit.impulse).toBeGreaterThan(40)
    expect(hit.time).toBeGreaterThan(second.start)
    let touching = 0
    for (let i = 0; hit.time + i / 180 < p.grab; i++) {
      const { own, peers } = impacts.sample(hit.time + i / 180)!
      if (clearance(own, peers[hit.index]) < 0.001) touching++
    }
    expect(touching / 180).toBeLessThan(1)
    expect(p.sample(p.driveStart).held).toBeTrue()
    // Previously within 4 cm for 2.61 s, travelling over 4 m sideways.
    expect(close).toBeLessThan(0.9)
    expect(drift).toBeLessThan(1.2)
    expect(p.grab).toBeLessThan(9)
    // The way back is a matter of who else is on the field.
    expect(p.settled).toBeLessThan(20)
  }, 15000)
}

test('SF12 escapes the occupied scoring lane without extending over the station', () => {
  const traffic = new Traffic(true, zebraMatches[6], 2075)
  traffic.now = 54.75
  const seed = 2390
  const board = new Match()
  const raw = board.auto({ ...defaults, seed, toss: true }, gridStart(seed))!
  const { p, slow, recording, run, pressure, deck } = replaySF12(raw, board, traffic)
  expect(recording.some((stage) => stage.contact?.strikes?.length)).toBeTrue()
  expect(slow).toBeLessThan(2)
  expect(p.settled).toBeLessThan(20)
  expect(idOf(p.c)).toBe(7)
  // It goes round that robot with the bumpers touching, and keeps moving.
  expect(pressure).toBeLessThan(2.5)
  expect(deck).toBeGreaterThan(0)
  expect(run.stages).toHaveLength(2)
  const [pickup, crossing] = run.stages
  expect(idOf(pickup.command.c)).toBe(7)
  expect(crossing.command.req.lanes?.Drive).toBe(4)
  expect(crossing.start).toBeGreaterThan(p.grab)
  expect(p.grab).toBe(pickup.plan.grab)
  expect(p.pick).toEqual(pickup.plan.pick)
  // A new passage starts from measured encoders, including the wrist
  // and the gyro. No fresh pickup or snap to a nominal starting pose.
  const before = pickup.plan.sample(pickup.plan.total)
  const after = crossing.command.sample(0)
  expect(before.held && after.held).toBeTrue()
  expect(crossing.command.robot(0).q).toEqual(pickup.plan.robot(pickup.plan.total).q)
  expect(after.yaw).toBeCloseTo(before.yaw, 2)
  expect(Math.hypot(...after.cargo.map((v, i) => v - before.cargo[i]))).toBeLessThan(0.05)
  // The old recovery hit the simulator's conservative guard envelope
  // even with no robot nearby. Leave room for the rotated projection
  // through both ends of the guard, including the first braking step.
  const station = stations[0]
  const exit = station.x + station.guardHalfLength
  let retreat = 0
  let high = before.q[3]
  for (let i = 0; i / 180 < crossing.plan.drop; i++) {
    const { own } = crossing.response!.sample(i / 180)!
    if (own.x <= exit + extent(own.yaw))
      expect(fieldClear(own.x, own.z, extent(own.yaw) + 0.025)).toBeTrue()
    high = Math.max(high, own.x)
    retreat = Math.max(retreat, high - own.x)
  }
  expect(retreat).toBeLessThan(0.45)
})

test('SF12 clears 973 at the divider while 5460 passes on the far side', () => {
  // Seed 1414, lap 97. With the camera clock but no saved poses, 973
  // used to keep us against the divider for more than five seconds.
  const traffic = new Traffic(true, zebraMatches[6], 2075)
  traffic.now = 1296.04
  const board = new Match()
  for (const id of [7, 4, 1, 8, 6, 2, 3, 12, 0, 17, 9, 5, 16, 15, 13])
    board.scores.set(id, { ...defaults, ...nodeInfo(id) })
  const base = { x: 1.1186666619838816, z: 0, yaw: 0 }
  const prior = plan(
    {
      ...defaults,
      ...nodeInfo(13),
      piece: 'cube',
      distance: 0.8,
      seed: 2304916378,
      gap: 0.0004833380161183793,
    },
    { mode: 'score', ...base },
  )
  const raw = plan(
    { ...defaults, ...nodeInfo(14), seed: 204639954, gap: 0.029686566050709816 },
    { mode: 'cycle', ...base, brake: departure(prior, launchTime(prior)) },
  )
  const { p, pressure, run } = replaySF12(raw, board, traffic, 1269.7335369828584)
  expect(pressure).toBeLessThan(2)
  expect(p.settled).toBeLessThan(15)
  expect(board.scores.has(idOf(p.c))).toBeFalse()
  expect(p.c.piece).toBe('cone')
  expect(p.c.seed).toBe(raw.c.seed)
  let peak = 0
  for (let i = 0; i / 180 < p.drop; i++) {
    const { own, peers } = run.impacts!.sample(i / 180)!
    // 973 leans on us at the grid. Two bumpers give a few centimetres.
    expect(fieldClear(own.x, own.z, extent(own.yaw) - 0.06)).toBeTrue()
    for (const peer of peers) expect(clearance(own, peer)).toBeGreaterThan(-0.07)
    if (own.x < -3 && own.x > -7 && peers.every((b) => clearance(own, b) > 0.65))
      peak = Math.max(peak, Math.hypot(own.vx, own.vz))
  }
  expect(peak).toBeGreaterThan(4)
  expect(Math.abs(p.sample(p.drop).yaw)).toBeLessThan(0.1)
})

test('SF4 turns out of an oncoming push before it carries the robot back across midfield', () => {
  const traffic = new Traffic(true, zebraMatches[1], 870)
  traffic.now = 30.70420299496965
  const board = new Match()
  const c = { ...defaults, seed: 91, gap: 0.036239391784816784, ...nodeInfo(8) }
  const raw = plan(c, { mode: 'cycle', ...startingBase(c) })
  const first = traffic.start(raw, 0, board)
  const { plan: p, impacts } = checkRoute(
    first,
    traffic.world(),
    0,
    true,
    undefined,
    undefined,
    board,
  )
  const opponent = traffic.replay.teams.findIndex((team) => team.team === 2075)
  let close = 0,
    retreat = 0,
    furthest = -Infinity
  for (let i = Math.ceil(p.grab * 180); i / 180 < p.drop; i++) {
    const { own, peers } = impacts!.sample(i / 180)!
    if (clearance(own, peers[opponent]) < 0.04) close++
    furthest = Math.max(furthest, own.x)
    retreat = Math.max(retreat, furthest - own.x)
    if (terrainPose(own.x, own.z, own.yaw).surface === 'charge station')
      expect(inside(p.sample(i / 180).q, p.c.piece, true)).toBeTrue()
  }
  // Before the correction, one hit lasted 4.18 s and carried us 9.33 m.
  expect(close / 180).toBeLessThan(1.8)
  expect(retreat).toBeLessThan(4)
  expect(impacts!.aligned).toBeTrue()
  expect(p.flight.scored).toBeTrue()
  expect(p.settled).toBeLessThan(19)
})
