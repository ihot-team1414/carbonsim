import { expect, test } from 'bun:test'
import {
  BUMPER,
  defaults,
  GRID,
  laneZ,
  minReach,
  plan,
  startingBase,
  type Plan,
} from '../src/2023/motion'
import { framePeriod, latency, visible } from '../src/2023/perception'
import { draw } from '../src/2023/variation'
import { Match, idOf, redirect } from '../src/2023/match'
import { checkRoute, restoreRun, type Recording, type Run } from '../src/2023/rejoin'
import { throwFor } from '../src/2023/rollouts'
import { switchField } from '../src/2023/switching'
import { Traffic } from '../src/2023/traffic'
import { zebraMatches } from '../src/2023/zebra'
import { posted } from './recordings'
import { witness, witnesses } from './throwFixtures'
import { onSlice, slice } from '../src/2023/physics'

type World = Parameters<typeof checkRoute>[1]
const nobody: World = () => []

/** A drive that starts at the grid with a cube for the taking, in a recorded match. */
function deflected(match: string, team: number, now: number, seed: number) {
  const traffic = new Traffic(
    true,
    zebraMatches.find((m) => m.match === match)!,
    team,
  )
  traffic.now = now
  const board = new Match()
  const lane = [904, 905].map((k) => Math.floor(draw(seed, k) * 3))
  const base = { x: GRID - BUMPER, z: laneZ(lane[0] - 1, lane[1]), yaw: 0 }
  const p = traffic.start(board.auto({ ...defaults, seed, toss: true }, base)!, 0, board)
  return { p, world: traffic.world() }
}

// Use the worker wire format, and keep the live run as an independent reference.
function recorded(raw: Plan, peers: World) {
  let data!: Recording[]
  const run = checkRoute(raw, peers, 0, true, (list) => (data = list))
  return { run, data, replay: restoreRun(raw, posted(data)) }
}

function inView(run: Run, t: number, [x, , z]: readonly number[]) {
  const frame = run.impacts!.sample(t)!
  return visible(frame, { x, z }, Math.hypot(x - frame.own.x, z - frame.own.z))
}
/** When the image was taken that ended a stage, in that stage's seconds. */
function exposure({ plan: p }: Run['stages'][number]) {
  const { piece } = p.pieces!
  const { base, missing } = piece.notes.at(-1)![1].pass!
  return (missing ?? base) - piece.origin
}
const cubeAt = (run: Run, t: number) => {
  const { tape, time } = run.plan.recorded(t)
  return tape.track.piece(run.stages[0].plan.pieces!.piece.id!, time)!
}

function sameMotion(a: Plan, b: Plan, t: number) {
  const read = (p: Plan) => {
    const { q, speed, yaw, held, phase } = p.sample(t)
    const { arm, drive, elapsed, twist, intent } = p.observedAt!(t, true)
    return { q, speed, yaw, held, phase: phase.name, arm, drive, elapsed, twist, intent }
  }
  expect(read(b)).toEqual(read(a))
}

function unchangedAtCut(before: Run, after: Run, t: number) {
  const p = before.plan,
    q = after.plan
  q.sample(t).q.forEach((v, i) => expect(v).toBeCloseTo(p.sample(t).q[i], 9))
  expect(q.sample(t).held).toBe(p.sample(t).held)
  const [own, same] = [after, before].map((r) => r.impacts!.sample(t)!.own)
  for (const k of ['x', 'z', 'yaw', 'vx', 'vz', 'omega'] as const)
    expect(own[k]).toBeCloseTo(same[k], 9)
  expect(q.historyAt!(t)!.camera.elapsed).toBeCloseTo(p.historyAt!(t)!.camera.elapsed, 12)
  const [a, b] = [before, after].map((run) => cubeAt(run, t))
  // The last slice that both worlds have in common.
  a.position.forEach((v, i) => expect(b.position[i]).toBeCloseTo(v, 1))
  a.rotation.forEach((v, i) => expect(b.rotation[i]).toBeCloseTo(v, 1))
}
const released = (run: Run) =>
  run.plan.pieces!.tape.events.filter((e) => e.type === 'released' && e.kind === 'cube')

test('a field switch while a collision image is in transit preserves the moving cube and the old command', () => {
  const { p, world } = deflected('2023cmptx_sf9m1', 3184, 6.33, 734)
  const { run, replay } = recorded(p, world)
  const [first, second] = run.stages
  const seen = exposure(first),
    time = second.start
  const cut = onSlice(seen + latency / 2)
  expect(inView(run, seen, cubeAt(run, seen).position)).toBeTrue()
  expect(time - seen - latency).toBeWithin(-1e-9, slice + 1e-9)
  expect(run.plan.estimateAt!(cut)!.tracks.length).toBeGreaterThan(0)
  // Somebody runs into the robot later on, but not if they have left.
  expect(run.impacts!.first!.time).toBeGreaterThan(time)
  for (const source of [run, replay]) {
    const edited = switchField(source.plan, cut, nobody, false, false, source.impacts)
    const next = edited.plan
    unchangedAtCut(source, edited, cut)
    expect(
      Math.hypot(...cubeAt(edited, time).position.map((v, i) => v - cubeAt(run, cut).position[i])),
    ).toBeGreaterThan(0.0002)
    // The cube image survives dropping the peer tracks. A new exposure
    // must not be substituted for the one that was already on its way.
    expect(next.observedAt!(time - slice - 1e-6).plan.req.deflection).toBeUndefined()
    const known = next.observedAt!(time + slice).plan.req.deflection!
    expect(known.seen).toEqual(second.command.req.deflection!.seen)
    for (const t of [next.grab, time, cut]) {
      expect(next.estimateAt!(t)!.tracks).toBeEmpty()
      expect(edited.impacts!.sample(t)!.peers).toBeEmpty()
    }
    expect(next.estimateAt!(cut - 1e-6)!.tracks).toEqual(run.plan.estimateAt!(cut - 1e-6)!.tracks)
    expect(next.sample(next.driveStart).held).toBeTrue()
    expect(next.flight.scored).toBeTrue()
    expect(next.feedStart).toBe(run.plan.feedStart)
    expect(edited.plan.pieces!.piece.id).toBe(run.plan.pieces!.piece.id)
    expect(released(edited)).toHaveLength(0)
  }
}, 120000)

test('a cut before exposure keeps the camera phase, a cut after keeps the image', () => {
  const { p, world } = deflected('2023cmptx_sf6m1', 5419, 29.95, 433)
  const { run, replay } = recorded(p, world)
  const seen = exposure(run.stages[0]),
    time = run.stages[1].start
  for (const source of [run, replay])
    // A switch moves the physics grid. The camera still opens on its own 50 ms
    // cycle, so the picture of the collision is taken when it was due.
    for (const cut of [seen - 2 * slice, seen + 2 * slice]) {
      const edited = switchField(source.plan, cut, world, true, true, source.impacts)
      unchangedAtCut(source, edited, cut)
      const [, before, after] = edited.stages
      const shifted = exposure(before) + before.start
      expect(shifted - seen).toBeWithin(-1e-9, slice + 1e-9)
      expect(after.start - time).toBeWithin(-slice - 1e-9, 2 * slice + 1e-9)
      expect(edited.plan.observedAt!(after.start - 1e-6).plan.req.deflection).toBeUndefined()
      expect(after.command.req.deflection).toBeDefined()
      for (let t = 0; t < cut; t += 1 / 60) sameMotion(source.plan, edited.plan, t)
    }
}, 120000)

const config = {
  ...defaults,
  seed: 1414,
  piece: 'cube' as const,
  col: 1,
  toss: false,
  distance: minReach('cube'),
}
const pass = (x: number, signal = 0) => plan(config, { mode: 'cycle', signal, x, z: 2.1, yaw: 0 })

test('a pass released during camera latency is private until a later image arrives', () => {
  const p = pass(GRID - BUMPER - 0.36)
  const [x, , z] = throwFor(config.seed).at(0).cargo
  // A robot stands right in front of the player. In one of two worlds it leaves.
  const gate =
    (leaves: number): World =>
    (t) => {
      const u = Math.max(0, Math.min(1, (t - leaves) / 0.8))
      const away = 1.4 * u * u * (3 - 2 * u)
      const v = u > 0 && u < 1 ? (1.4 * 6 * u * (1 - u)) / 0.8 : 0
      return [{ x: x + 0.2 - away, z: z - 0.42, vx: -v, vz: 0, yaw: 0 }]
    }
  const held = recorded(p, gate(Infinity)),
    late = recorded(p, gate(1.2))
  expect(released(held.run)).toHaveLength(0)
  const [release] = released(late.run)
  const { origin } = late.run.stages[0].plan.pieces!.piece
  const gone = release.time - origin
  expect(gone).toBeGreaterThan(p.feedStart + 0.5)
  // The robot cannot tell the two worlds apart until it has looked again. The
  // camera sees the robot leave before it could see the cube.
  for (const key of ['run', 'replay'] as const) {
    const a = held[key],
      b = late[key]
    for (let t = 0; t <= 1.2; t += 1 / 30) sameMotion(a.plan, b.plan, t)
    const cut = onSlice(gone + 0.02)
    const edited = switchField(b.plan, cut, nobody, true, false, b.impacts)
    unchangedAtCut(b, edited, cut)
    // What the robot was told about the pass is still only its own call.
    const issued = edited.stages[1].command
    expect(issued.req.throwElapsed).toBeCloseTo(cut - p.feedStart, 1)
    expect(issued.req.deflection).toBeUndefined()
    // It then sees the cube late and goes for it. Nobody throws a second one.
    expect(edited.plan.pieces!.piece.id).toBe(release.piece)
    expect(released(edited)).toHaveLength(0)
    expect(edited.plan.sample(edited.plan.driveStart).held).toBeTrue()
    expect(edited.plan.flight.scored).toBeTrue()
    expect(new Match().projected(edited.plan).scores.has(idOf(p.c))).toBeTrue()
  }
}, 120000)

test('a switch before release uses the feed time of the executed approach', () => {
  const { p, peers } = witness(witnesses[0])
  const run = checkRoute(p, peers)
  const cut = onSlice(0.2)
  const changed = switchField(run.plan, cut, peers, true, true, run.impacts)
  const approach = changed.stages[1]
  expect(changed.stages.length).toBeGreaterThan(1)
  expect(run.plan.feedStart).toBeGreaterThan(cut)
  expect(changed.plan.feedStart).toBeCloseTo(cut + approach.plan.feedStart, 9)
  expect(changed.plan.sample(cut).q).toEqual(run.plan.sample(cut).q)
  expect(changed.plan.sample(changed.plan.driveStart).held).toBeTrue()
}, 120000)

test('an assist switch after impact keeps the measured hit and discards later shoves', () => {
  const tr = new Traffic(true)
  const raw = new Match().auto(defaults, startingBase(defaults))!
  const previous = checkRoute(raw, tr.world(), 0, false)
  const hit = previous.impacts!.first!
  const cut = onSlice(hit.time + 0.125)
  const run = switchField(previous.plan, cut, tr.world(), true, true, previous.impacts)
  expect(previous.impacts!.last!.time).toBeGreaterThan(cut)
  expect(run.impacts!.sample(hit.time - 0.001)!.last).toBeUndefined()
  expect(run.impacts!.sample(cut)!.last).toEqual(hit)
  expect(run.impacts!.sample(cut + 0.02)!.last).toEqual(hit)
  expect(run.impacts!.offsetAt(cut - 0.001)).toBe(previous.impacts!.offsetAt(cut - 0.001))
  // A fresh command can have a different tracking error at the exact
  // instant the driver switches it on, even with identical odometry.
  expect(run.impacts!.offsetAt(cut)).toBe(
    Math.max(previous.impacts!.offsetAt(cut), run.stages[1].response!.offsetAt(0)),
  )
})

test('restoring traffic beside a moving bumper keeps odometry until the next physics tick', () => {
  const tr = new Traffic(true)
  const raw = new Match().auto(defaults, startingBase(defaults))!
  const before = checkRoute(raw, tr.world(), 0, false)
  const t = onSlice(before.impacts!.first!.time + 0.125)
  const empty = new Traffic(false)
  empty.now = tr.timeAt(t)
  empty.start(before.plan, t)
  expect(empty.timeAt(t + 0.25)).toBeCloseTo(tr.timeAt(t + 0.25), 10)
  expect(empty.sample(t)).toBeUndefined()
  const clear = switchField(before.plan, t, () => [], false, false, before.impacts)
  const restored = switchField(clear.plan, t, tr.world(), false, false, clear.impacts)
  const atCut = restored.impacts!.sample(t)!
  expect(atCut.own).toEqual(before.impacts!.sample(t)!.own)
  expect(atCut.last).toBeUndefined()
  expect(restored.impacts!.first!.time).toBeCloseTo(t + slice, 10)
})

test('switching after a delayed chute call keeps the gravity feed moving', () => {
  const tr = new Traffic(true)
  const raw = plan(defaults, { mode: 'cycle', x: GRID - BUMPER, z: 0, yaw: 0 })
  const current = checkRoute(raw, tr.world())
  const feed = current.plan.feedStart,
    t = onSlice(feed + 0.12)
  const { plan: after } = switchField(current.plan, t, () => [], false, false, current.impacts)
  expect(after.feedStart).toBe(feed)
  expect(after.sample(t).q).toEqual(current.plan.sample(t).q)
  for (let i = t; i < current.plan.grab; i += 0.025) {
    current.plan
      .sample(i)
      .cargo.forEach((x, j) => expect(Math.abs(after.sample(i).cargo[j] - x)).toBeLessThan(0.03))
  }
  expect(after.sample(after.driveStart).held).toBeTrue()
  expect(after.flight.scored).toBeTrue()
})

test('an ordinary pass stays editable from its first delivered image even if a later hit was planned', () => {
  const p = pass(-6)
  const { x, z } = p.incoming!.landing
  const destination = { ...config, row: 1 }
  // The recordings are identical through 0.8 s. In just one, the peer
  // then crosses the landing spot and strikes the resting cube.
  const roll = (crosses: boolean) =>
    recorded(p, (t) => {
      const u = crosses ? Math.max(0, Math.min(1, (t - 0.8) / 1.2)) : 0
      const d = 1.8 * u * u * (3 - 2 * u),
        vz = 9 * u * (1 - u)
      return [{ x, z: z - 1.8 + d, vx: 0, vz, yaw: 0 }]
    })
  const clear = roll(false),
    struck = roll(true)
  // The two cubes fly alike until the peer gets to one of them.
  const gap = (t: number) => {
    const [a, b] = [clear.run, struck.run].map((run) => cubeAt(run, t).position)
    return Math.hypot(a[0] - b[0], a[2] - b[2])
  }
  expect(gap(p.feedStart + 0.3)).toBeLessThan(1e-6)
  expect(gap(p.feedStart + p.incoming!.duration)).toBeGreaterThan(0.1)
  // The camera's next picture shows the cube in the air.
  const picture = Math.ceil((p.feedStart + 0.02) / framePeriod) * framePeriod
  const due = picture + latency
  for (const source of [clear.run, struck.run, struck.replay]) {
    expect(inView(source, picture, cubeAt(source, picture).position)).toBeTrue()
    const cut = onSlice(p.feedStart + 0.02)
    const edited = switchField(source.plan, cut, nobody, false, false, source.impacts)
    expect(edited.plan.req.deflection).toBeUndefined()
    for (const q of [source.plan, edited.plan]) {
      expect(redirect(q, due - 0.02, destination, 'cycle', true)).toBeNull()
      const change = redirect(q, due + 0.02, destination, 'cycle', true)!
      expect(change.req.throwElapsed).toBeCloseTo(due + 0.02 - p.feedStart, 9)
      expect(change.req.deflection).toBeUndefined()
    }
  }
}, 120000)

test('a repeated deflection survives transfer with no tape, stale grip, or erased segment', () => {
  // Motors and bumpers decide how often each of these cubes is knocked on, so take the
  // first that still moves several times and is caught in the end.
  const passes = [
    ['2023cmptx_sf12m1', 125, 59.14, 19],
    ['2023cmptx_sf9m1', 3184, 6.33, 734],
    ['2023cmptx_sf6m1', 5419, 55.79, 439],
    ['2023cmptx_sf10m1', 3476, 44.2, 418],
  ] as const
  let found: ReturnType<typeof recorded> | undefined
  for (const pass of passes) {
    const [match, team, now, seed] = pass
    const { p, world } = deflected(match, team, now, seed)
    const next = recorded(p, world)
    if (next.data.filter((r) => r.seen).length < 3 || !next.run.plan.flight.scored) continue
    found = next
    break
  }
  const { run, data, replay } = found!
  for (const [i, record] of data.entries()) {
    if (!record.seen) continue
    const stage = replay.stages[i],
      next = replay.stages[i + 1]
    const seen = stage.start + exposure(stage)
    expect(next.start - seen - latency).toBeWithin(-1e-9, slice + 1e-9)
    expect(inView(replay, seen, cubeAt(replay, seen).position)).toBeTrue()
    // Each command knows this image and none that came after it.
    const after = replay.plan.observedAt!(next.start).plan.req.deflection!
    expect(after.seen).toEqual(record.seen)
    expect(replay.plan.observedAt!(next.start - 1e-6).plan.req.deflection?.seen).not.toEqual(
      record.seen,
    )
  }
  expect(replay.impacts!.maxOffset).toBe(run.impacts!.maxOffset)
  expect(replay.impacts!.last).toEqual(run.impacts!.last)
  for (const [i, s] of replay.stages.entries()) {
    expect(s.start).toBe(run.stages[i].start)
    expect(s.response!.maxOffset).toBe(run.stages[i].response!.maxOffset)
    expect(s.response!.offsetAt(s.plan.total)).toBe(s.response!.maxOffset)
    expect(s.response!.intents).toEqual(run.stages[i].response!.intents)
    if (!i) continue
    const previous = replay.stages[i - 1].plan
    if (data[i - 1].seen) {
      expect(previous.flight.scored).toBeFalse()
      expect(previous.grab).toBe(Infinity)
    }
    const begin = s.plan.sample(0),
      end = previous.sample(previous.total)
    end.q.forEach((x, j) => expect(begin.q[j]).toBeCloseTo(x, 7))
    end.cargo.forEach((x, j) => expect(begin.cargo[j]).toBeCloseTo(x, 7))
  }
  for (let t = 0; t < run.plan.total; t += 0.025) {
    const a = run.plan.sample(t),
      b = replay.plan.sample(t)
    expect([a.q, a.cargo, a.roll, a.speed, a.held]).toEqual([b.q, b.cargo, b.roll, b.speed, b.held])
  }
  expect(replay.plan.flight.scored).toBeTrue()
  expect(replay.plan.sample(replay.plan.driveStart).held).toBeTrue()
}, 120000)
