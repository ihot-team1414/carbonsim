// What the robot may know about pieces, and when. The world moves on its own. The
// robot has the player's call, its wrist, and a camera that takes twenty images a
// second and delivers each one 80 ms late.
import { expect, test } from 'bun:test'
import type { AllianceWorld } from '../src/2023/alliance'
import { Driver } from '../src/2023/drive'
import { Steer } from '../src/2023/chassis'
import {
  flightOf,
  Handler,
  landings,
  passAt,
  Pieces,
  reloadInterval,
  startOf,
} from '../src/2023/handling'
import { fromBase, idOf, Match } from '../src/2023/match'
import { BUMPER, defaults, GRID, laneZ, minReach, type Config, type Plan } from '../src/2023/motion'
import { openingTime } from '../src/2023/opening'
import { framePeriod, latency } from '../src/2023/perception'
import { packTape, PieceField, slice, unpackTape } from '../src/2023/pieceField'
import { retryMiss } from '../src/2023/recovery'
import { checkRoute, restoreRun, type Recording, type Run } from '../src/2023/rejoin'
import { throwFor } from '../src/2023/rollouts'
import { Traffic } from '../src/2023/traffic'
import { packContact, unpackContact } from '../src/2023/trafficWorker'
import { zebraMatches } from '../src/2023/zebra'
import { keeper } from './soloDrive'

const { abs, hypot } = Math
const alone = () => []
const body = (x: number, z: number, yaw = 0) => ({
  x,
  z,
  yaw,
  vx: 0,
  vz: 0,
  omega: 0,
  mass: 52,
  half: BUMPER,
})
/** A call for a cube from the grid, nine metres from where it will land. */
function call(seed: number, more: Partial<Config> = {}): Plan {
  const c = { ...defaults, seed, toss: true, piece: 'cube' as const, col: 1, section: 1 }
  const at = { x: GRID - BUMPER, z: laneZ(1, 2), yaw: 0 }
  return fromBase({ ...c, distance: minReach('cube'), ...more }, at)
}

/** Follow a command by hand, with full control over what is where and in view. */
function follow(
  p: Plan,
  seconds: number,
  {
    hidden = () => [],
    seen = () => [],
    pieces = new Pieces({
      own: startOf(p, 0),
      peers: [...hidden(0), ...seen(0)].map((at) => ({ at })),
    }),
    from = 0,
  }: {
    /** Robots that are there. */
    hidden?: (t: number) => ReturnType<typeof body>[]
    /** Robots that get in the way of the camera. */
    seen?: (t: number) => ReturnType<typeof body>[]
    pieces?: Pieces
    from?: number
  } = {},
) {
  const handler = new Handler(pieces, p, from)
  const { record } = handler
  let news: { time: number; type: string } | undefined
  const step = slice
  const steer = new Steer()
  let before = [...hidden(from), ...seen(from)]
  for (let i = 0; i * step < seconds && !news; i++) {
    const t = from + i * step
    const { q, yaw } = p.robot(t)
    const own = body(q[3], q[4], yaw)
    const others = [...hidden(t), ...seen(t)]
    const moving = others.map((b, k) => ({
      ...b,
      vx: (b.x - before[k].x) / slice,
      vz: (b.z - before[k].z) / slice,
    }))
    before = others
    // The first look is at the field as it stands.
    if (i) {
      const [here, ...peers] = pieces.field.bodies
      const last = p.robot(t - slice).q
      const goal = { ...own, vx: (q[3] - last[3]) / slice, vz: (q[4] - last[4]) / slice }
      const drive = steer.ask(here, goal)
      handler.advance({ t, own: here, q, progress: t, peers, drive, others: moving })
    }
    handler.watch(t, t, own, seen(t), t >= p.reachStart)
    if (handler.news) news = { time: t, type: handler.news.type }
  }
  const released = pieces.field.tape.events.find((e) => e.type === 'released')
  return { handler, pieces, record, news, released: released && released.time - record.origin }
}
/** When a cube on its way first leaves the line that the robot expects. */
function strayed(p: Plan, run: ReturnType<typeof follow>) {
  const { track } = run.pieces.field.tape
  const id = run.record.id!
  for (let t = run.released!; ; t += slice) {
    const at = track.piece(id, run.record.origin + t)!.position
    const [x, , z] = flightOf({ call: { seed: p.c.seed!, rail: false } }).at(t - p.feedStart).cargo
    if (hypot(at[0] - x, at[2] - z) > 0.14) return t
  }
}

test('a clear pass comes as called, and the robot has no news of it', () => {
  for (const seed of [3, 7, 1414]) {
    const p = call(seed)
    const { news, released, record } = follow(p, p.grab)
    expect(released).toBeCloseTo(p.feedStart + slice, 1)
    expect(news).toBeUndefined()
    // It saw the cube where it should be, and only after an image had come through.
    const first = record.notes.find(([, n]) => n.pass?.sightedAt !== undefined)!
    expect(first[1].pass!.sightedAt! - record.origin).toBeCloseTo(first[0], 1)
    expect(first[0]).toBeGreaterThan(p.feedStart + latency)
    expect(passAt({ pieces: { piece: record } }, p.grab - 0.1)).toMatchObject({ missing: false })
  }
})

test('a strike moves the cube at once, and the robot hears of it one image later', () => {
  const p = call(1414)
  const { landing, impact } = throwFor(1414)
  // Something the camera cannot see rams the cube once it lies in view.
  const hitAt = p.feedStart + impact + 1.6
  const ram = (t: number) => [body(landing.x + 1.4 - 2.6 * Math.max(0, t - hitAt), landing.z)]
  const run = follow(p, p.grab, { hidden: ram })
  const moved = strayed(p, run)
  expect(moved).toBeGreaterThan(hitAt)
  expect(run.news).toMatchObject({ type: 'moved' })
  const delay = run.news!.time - moved
  expect(delay).toBeGreaterThan(latency - 1 / 90)
  expect(delay).toBeLessThan(latency + 2.5 * framePeriod)
  // Without a view there is nothing to report, however far the cube has gone.
  const screen = (t: number) => {
    const { q } = p.robot(t)
    const dx = landing.x - q[3],
      dz = landing.z - q[4],
      d = hypot(dx, dz)
    return [body(q[3] + (0.9 * dx) / d, q[4] + (0.9 * dz) / d, Math.atan2(dz, dx))]
  }
  expect(follow(p, p.grab, { hidden: ram, seen: screen }).news).toBeUndefined()
})

test('the player holds the cube while a robot covers the opening, and throws once it is gone', () => {
  const p = call(7)
  const [x, , z] = throwFor(7).at(0).cargo
  for (const until of [1.2, 1.9]) {
    const blocker = (t: number) => [body(x, t < until ? z - 0.5 : z - 2.2)]
    const { released, news, record } = follow(p, p.grab, { hidden: blocker })
    // A wind-up after the way is clear.
    // The other robot has to speed up and get out of the way first.
    expect(released).toBeWithin(until + 0.4, until + 1.2)
    // An empty spot is not news in itself. The player may just be waiting.
    if (news) expect(news.type).toBe('moved')
    const early = record.notes.filter(([t]) => t < until)
    expect(early.every(([, n]) => n.pass?.id === undefined)).toBe(true)
  }
  // Nothing comes at all. The robot looks for it from close by before it gives up.
  const never = follow(p, p.total, { hidden: () => [body(x, z - 0.5)] })
  expect(never.released).toBeUndefined()
  expect(never.news).toMatchObject({ type: 'missing' })
  expect(never.news!.time).toBeGreaterThanOrEqual(p.reachStart)
})

test('the player needs time to reload, whatever the robot asks for', () => {
  const first = call(3)
  const pieces = new Pieces({ own: startOf(first) })
  const one = follow(first, 1.2, { pieces })
  const again = call(23)
  const two = follow(again, 3, { pieces })
  const gap = two.pieces.field.tape.events.filter((e) => e.type === 'released').map((e) => e.time)
  expect(gap.length).toBe(2)
  expect(gap[1] - gap[0]).toBeGreaterThan(reloadInterval(3) - 0.02)
  expect(one.record.id).not.toBe(two.record.id)
  // Both cubes are real, and both are still there.
  for (const id of [one.record.id!, two.record.id!])
    expect(pieces.field.world.get(id)).toBeDefined()
  // Every seed has its own pace, and none is instant.
  const pace = Array.from({ length: 30 }, (_, i) => reloadInterval(i))
  expect(new Set(pace).size).toBeGreaterThan(25)
  for (const v of pace) expect(v).toBeWithin(1.35, 1.66)
  pieces.field.free()
})

test('once the wheels have the cube, an old image cannot take it away', () => {
  for (const seed of [3, 1414]) {
    const run = checkRoute(call(seed), () => [], 0, true)
    const { tape, piece } = run.plan.pieces!
    const held = tape.events.find((e) => e.type === 'held')!
    const after = piece.notes.filter(([t]) => t + piece.origin > held.time + 0.05)
    expect(run.stages.length).toBe(1)
    expect(after.length).toBeGreaterThan(0)
    expect(after.every(([, n]) => n.pass === undefined)).toBe(true)
    expect(run.plan.flight.scored).toBe(true)
  }
})

/** The start of an Auto lap in recorded traffic. */
function lap(seed: number, match: number, toss: boolean) {
  const race = zebraMatches[match]
  const traffic = new Traffic(true, race, undefined, true)
  const board = new Match(traffic.agreement)
  const driver = new Driver()
  const c = { ...defaults, seed, toss: true }
  driver.reset(c)
  const p = toss ? call(seed, { section: 1 }) : board.auto(c, driver.pose)!
  const { at, match: recording } = traffic.replay
  traffic.now = openingTime(seed, at, recording.period, driver.pose, traffic.now, p)
  traffic.startPrepared()
  const targets = toss ? undefined : board
  return { p: traffic.start(p, 0, targets), world: traffic.world(board), targets }
}
const solve = ({ p, targets }: ReturnType<typeof lap>, world: AllianceWorld) =>
  checkRoute(p, world, 0, true, undefined, undefined, targets)
function until(world: AllianceWorld, cut: number): AllianceWorld {
  // The same field up to the cut. From then on every robot stands still.
  const frozen: AllianceWorld = (t) =>
    world(Math.min(t, cut)).map((b) => (t > cut ? { ...b, vx: 0, vz: 0, omega: 0 } : b))
  return Object.assign(frozen, { robots: world.robots, alliance: world.alliance })
}

test('nothing the robot does depends on what has not happened yet', () => {
  let compared = 0
  for (const [seed, match, toss] of [
    [11, 4, false],
    [24, 2, true],
    [23, 3, true],
    [2, 2, true],
  ] as const) {
    const start = lap(seed, match, toss)
    const whole = solve(start, start.world)
    for (const cut of [1.1, 2.3, 3.4, 4.6]) {
      if (cut >= whole.plan.total) continue
      const other = solve(start, until(start.world, cut))
      // Every stage of a run shares one tape.
      const events = ({ plan }: Run) => {
        const { tape, piece } = plan.pieces!
        return tape.events
          .map((e) => [e.type, e.piece, +(e.time - piece.origin).toFixed(6)] as const)
          .filter(([, , t]) => t < cut - 0.02)
      }
      // The other drivers know where they are off to, and may turn for it before the cut.
      // Ours has to see them do it first.
      const places = (run: Run, t: number) =>
        run.impacts!.sample(t)!.peers.map(({ x, z, yaw }) => [x, z, yaw])
      let same = 0
      const differs = (t: number) =>
        JSON.stringify(places(whole, t)) !== JSON.stringify(places(other, t))
      while (same <= cut && !differs(same)) same += slice
      for (let t = 0; t < same; t += 0.05) {
        const a = whole.plan.robot(t),
          b = other.plan.robot(t)
        expect(b.q).toEqual(a.q)
        expect(b.yaw).toBe(a.yaw)
      }
      compared += same
      const early = (run: Run) => events(run).filter(([, , t]) => t < same - 0.02)
      expect(early(other)).toEqual(early(whole))
    }
  }
  expect(compared).toBeGreaterThan(15)
}, 400_000)

test('the same lap is the same to the last bit', () => {
  const start = lap(24, 2, true)
  const [a, b] = [0, 1].map(() => solve(start, start.world))
  expect(b.stages.length).toBe(a.stages.length)
  expect(b.plan.total).toBe(a.plan.total)
  for (let t = 0; t <= a.plan.total; t += 0.31) {
    const [p, q] = [a, b].map((r) => r.plan.recorded(t))
    expect(q.tape.track.sample(q.time)).toEqual(p.tape.track.sample(p.time))
  }
}, 400_000)

test('1414 and every replay robot shove cones as well as cubes, standing or fallen', () => {
  for (const pusher of ['own', 'peer'] as const) {
    const parked = { x: -9, z: 2, yaw: 0 }
    const begin = { x: -5.3, z: -1.2, yaw: 0 }
    const [ours, theirs] = pusher === 'own' ? [begin, parked] : [parked, begin]
    const { field } = new Pieces({ own: { at: ours }, peers: [{ at: theirs }] })
    const keep = keeper(field)
    const spots = [
      { kind: 'cone' as const, position: [-4, 0, -1.2] as [number, number, number] },
      { kind: 'cube' as const, position: [-3.3, 0.121, -1.2] as [number, number, number] },
      {
        kind: 'cone' as const,
        position: [-2.6, 0.11, -1.2] as [number, number, number],
        rotation: [0, 0, Math.SQRT1_2, Math.SQRT1_2] as [number, number, number, number],
      },
    ]
    const ids = spots.map(({ kind, ...at }) => field.world.add(kind, at))
    for (let i = 0; i < 90; i++) {
      const mover = { x: -5.3 + 0.035 * i, z: -1.2, yaw: 0 }
      const [own, peer] = pusher === 'own' ? [mover, parked] : [parked, mover]
      keep(own, { q: [106, -157, 142.5, own.x, own.z], wheels: 'stop' }, [peer])
    }
    ids.forEach((id, i) => {
      const [x, y] = field.world.get(id)!.position
      expect(x - spots[i].position[0]).toBeGreaterThan(0.3)
      expect(y).toBeGreaterThan(-0.05)
    })
    field.free()
  }
})

test('a missed piece stays on the carpet, and the retry goes for that very piece', () => {
  // Stop well to one side, so that the cone is there and the hand is not.
  const c = { ...defaults, seed: 0, source: 'floor' as const, side: 1 as const, feedError: 0.3 }
  const run = checkRoute(fromBase(c, { x: -2.2, z: 0.9, yaw: Math.PI }), () => [], 0, true)
  const { plan } = run
  expect(plan.missed).toBe(true)
  const { tape, piece } = plan.pieces!
  const id = piece.id!
  const end = tape.track.piece(id, piece.origin + plan.total)!
  expect(end.holder).toBeUndefined()
  const retry = retryMiss(plan)
  if (retry.c.loose) {
    expect(retry.c.loose.id).toBe(id)
    expect(
      hypot(retry.c.loose.x - end.position[0], retry.c.loose.z - end.position[2]),
    ).toBeLessThan(0.02)
    const { camera, peers, field } = plan.historyAt!(plan.total)!
    const second = checkRoute(retry, () => [], 0, true, undefined, { camera, peers, field })
    expect(second.plan.pieces!.piece.id).toBe(id)
    expect(landings(second.plan, second.plan.total).map((l) => [l.node, l.piece])).toEqual([
      [idOf(second.plan.c), id],
    ])
  }
  expect(retry.c.source).toBe('floor')
  expect(abs(plan.total)).toBeLessThan(20)
})

test('a change of plan keeps the measured motion, the camera clock and the pieces', () => {
  const start = lap(24, 2, true)
  let records!: Recording[]
  const live = checkRoute(start.p, start.world, 0, true, (r) => (records = r), undefined, undefined)
  expect(live.stages.length).toBeGreaterThan(1)
  // The page gets the worker's answer as plain data and has to rebuild the rest.
  const packed = records.map(({ contact, ...r }) => ({ ...r, contact: packContact(contact) }))
  const copy = structuredClone(packed, { transfer: packed.map((r) => r.contact.samples.buffer) })
  const sent = restoreRun(
    start.p,
    copy.map(({ contact, ...r }) => ({ ...r, contact: unpackContact(contact) })),
  )
  for (const run of [live, sent]) {
    expect(run.stages.length).toBe(live.stages.length)
    expect(run.plan.total).toBe(live.plan.total)
    for (const [i, next] of run.stages.entries()) {
      if (!i) continue
      const before = run.stages[i - 1]
      const { total } = before.plan
      expect(next.start).toBeCloseTo(before.start + total, 10)
      // The decision takes effect at the measured pose and speed, in contact or not.
      const measured = before.response.sample(total)!
      expect(next.response.sample(0)!.own).toEqual(measured.own)
      expect(next.response.sample(0)!.peers).toEqual(measured.peers)
      const memory = before.plan.historyAt!(total)!
      expect(next.plan.historyAt!(0)!.camera.elapsed).toBeCloseTo(memory.camera.elapsed, 10)
      // Nobody could have decided this on an image that had not come through yet.
      for (const track of next.plan.estimateAt!(0)!.tracks)
        expect(track.seen).toBeLessThanOrEqual(-latency + 1e-9)
      const [a, b] = [before.plan.recorded(total), next.plan.recorded(0)]
      expect(b.tape).toBe(a.tape)
      expect(b.time).toBeCloseTo(a.time, 10)
    }
    for (let t = 0; t <= run.plan.total; t += 0.37) {
      expect(run.plan.robot(t).q).toEqual(live.plan.robot(t).q)
      const [p, q] = [live, run].map((r) => r.plan.recorded(t))
      expect(q.tape.track.sample(q.time)).toEqual(p.tape.track.sample(p.time))
    }
  }
}, 200_000)

test('a tape gives back the exact world at any moment, in any order', () => {
  const run = checkRoute(call(3), alone, 0, true)
  const { tape, piece } = run.plan.pieces!
  const times = [0.4, 6.1, 2.2, run.plan.total, 3.35, 0]
  const hash = (t: number) => {
    const field = PieceField.at(tape, piece.origin + t)
    const value = field.world.hash()
    field.free()
    return value
  }
  const first = times.map(hash)
  expect(new Set(first).size).toBe(times.length)
  expect(times.toReversed().map(hash).toReversed()).toEqual(first)
  // A copy that has been to a worker replays to the same bits.
  const copy = unpackTape(structuredClone(packTape(tape)))
  const there = PieceField.at(copy, piece.origin + 6.1)
  expect(there.world.hash()).toBe(first[1])
  there.free()
}, 200_000)
