import { expect, test } from 'bun:test'
import { clearance } from '../src/2023/avoidance'
import { stations } from '../src/2023/fieldLayout'
import { rollerContact } from '../src/2023/intake'
import { departure, idOf, launchTime, Match, nodeInfo } from '../src/2023/match'
import { BUMPER, defaults, extent, GRID, inside, laneZ, plan, startingBase, type Plan } from '../src/2023/motion'
import { fieldClear } from '../src/2023/navigation'
import { decisionPeriod, framePeriod, latency, Perception, visible } from '../src/2023/perception'
import { checkRoute, restoreRun, type Recording } from '../src/2023/rejoin'
import { terrainPose } from '../src/2023/terrain'
import { Traffic } from '../src/2023/traffic'
import { packContact, unpackContact } from '../src/2023/trafficWorker'
import { zebraMatches } from '../src/2023/zebra'

// Deliveries from the same continuous SF12 run. Recreate the handoff
// and the camera clock independently of the preceding Auto decisions.
function sf12(cube: boolean, signal?: number) {
  const traffic = new Traffic(true, zebraMatches[6], 2075)
  const board = new Match()
  const filled = cube ? [23, 7, 4, 1, 8, 6, 5, 3, 15, 12, 0, 2, 16, 17] : [8, 7]
  for (const id of filled) board.scores.set(id, { ...defaults, ...nodeInfo(id) })
  const base = cube
    ? { x: 1.091951004429919, z: 2.2352, yaw: 0 }
    : { x: 1.1066947934758073, z: 1.6764, yaw: 0 }
  const config = { ...defaults, toss: true }
  const prior = plan(
    cube
      ? { ...config, ...nodeInfo(17), seed: 4182548627, gap: 0.02719899557008119 }
      : {
          ...config,
          ...nodeInfo(7),
          piece: 'cube',
          distance: 0.8,
          seed: 380141086,
          gap: 0.012455206524192745,
        },
    { mode: 'score', ...base },
  )
  const raw = plan(
    cube
      ? {
          ...config,
          ...nodeInfo(13),
          piece: 'cube',
          distance: 0.8,
          seed: 3330290108,
          gap: 0.0000013038168681669404,
        }
      : { ...config, ...nodeInfo(6), seed: 874375115, gap: 0.04611711721592767 },
    {
      mode: 'cycle',
      ...base,
      brake: departure(prior, launchTime(prior)),
      signal,
    },
  )
  traffic.now = cube ? 564.9594500059007 : 50.121838653446645
  const elapsed = cube ? 532.9423969853246 : 18.104785632870534
  return { ...replaySF12(raw, board, traffic, elapsed), board, teams: traffic.replay.teams }
}

function replaySF12(raw: Plan, board: Match, traffic: Traffic, elapsed: number) {
  const peer = traffic.replay.teams.findIndex((team) => team.team === 973)
  const initial = { camera: { elapsed, seed: 1414, frames: [] }, peers: [] }
  const start = traffic.start(raw, 0, board, true, initial.camera)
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
  const shipped = recording.map(({ contact, ...stage }) => ({
    ...stage,
    contact: contact && packContact(contact),
  }))
  const replay = restoreRun(
    start,
    structuredClone(shipped).map(({ contact, ...stage }) => ({
      ...stage,
      contact: contact && unpackContact(contact),
    })),
  )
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
    deck = 0
  for (let i = 0; i / 180 < p.settled; i++) {
    const t = i / 180
    const { own, peers } = run.impacts!.sample(t)!
    const state = p.sample(t)
    if (terrainPose(own.x, own.z, own.yaw).surface === 'charge station') {
      if (state.held) deck++
      expect(inside(state.q, p.c.piece, state.held)).toBeTrue()
    }
    if (clearance(own, peers[peer]) < 0.04) {
      if (state.held) pressure++
      if (state.speed < 1.25) slow++
      if (!state.held) {
        close++
        drift += state.speed / 180
      }
    }
  }
  return { p, recording, run, pressure: pressure / 180, close: close / 180, slow: slow / 180, drift, deck }
}

// At this cue 973 hides the rebound. The actual shove after reacquisition
// comes from 125. Test the escape independently of where Auto scores.
function checkSF12Redirect({ p, recording, run, board, teams }: ReturnType<typeof sf12>) {
  const { impacts, stages } = run
  const blind = recording[0].reaction!, sight = recording[1].reaction!
  expect(blind.missing).toBeTrue()
  expect(blind.observed).toHaveLength(0)
  expect(stages[1].command.req.deflection).toBeUndefined()
  expect(stages[2].command.req.deflection?.hits.map((h) => teams[h.index].team)).toEqual([973])
  for (const [i, image] of [blind, sight].entries()) {
    const t = stages[i].start + image.seen
    const { own, peers } = impacts!.sample(t)!
    const [x, , z] = p.sample(t).cargo
    const range = Math.hypot(x - own.x, z - own.z)
    expect(visible({ own, peers }, { x, z }, range)).toBe(i === 1)
    if (!i) {
      const others = peers.filter((_, j) => teams[j].team !== 973)
      expect(visible({ own, peers: others }, { x, z }, range)).toBeTrue()
    }
    expect(stages[i + 1].start).toBeCloseTo(t + latency, 9)
  }

  const hit = impacts!.first!
  expect(teams[hit.index].team).toBe(125)
  expect(hit.impulse).toBeGreaterThan(50)
  expect(hit.time).toBeGreaterThan(stages[2].start)
  let touching = 0
  for (let i = 0; hit.time + i / 180 < p.grab; i++) {
    const t = hit.time + i / 180
    const { own, peers } = impacts!.sample(t)!
    const gap = clearance(own, peers[hit.index])
    if (gap < 0.001) touching++
    if (gap < 0.04) {
      expect(t - hit.time).toBeLessThan(1)
      expect(inside(p.sample(t).q, 'cube', false)).toBeTrue()
    }
  }
  expect(touching / 180).toBeGreaterThan(0.2)
  expect(touching / 180).toBeLessThan(0.7)
  const exit = impacts!.sample(hit.time + 1)!.own
  expect(exit.x).toBeLessThan(impacts!.sample(hit.time)!.own.x - 0.5)

  const bite = p.sample(p.capture!.contact)
  expect(rollerContact('cube', bite.q, bite.yaw, bite)).toBeDefined()
  expect(bite.held).toBeFalse()
  expect(p.sample(p.grab).held).toBeTrue()
  const id = idOf(p.c)
  expect(p.c.piece).toBe('cube')
  expect(p.c.seed).toBe(3330290108)
  expect(board.canScore(id) && !board.scores.has(id)).toBeTrue()
  expect(board.gain(p.c).total).toBe(3)
  for (const stage of stages)
    if (stage.start <= p.grab) expect(idOf(stage.command.c)).toBe(13)
  const switches = recording.filter((r) => r.target !== undefined)
  if (id === 13) {
    expect(switches).toHaveLength(0)
    return
  }
  expect(id).toBe(10)
  expect(switches.map((r) => r.target)).toEqual([10])
  const index = recording.indexOf(switches[0])
  expect(stages[index + 1].start).toBeGreaterThan(p.grab)
  expect(idOf(stages[index + 1].command.c)).toBe(10)
  expect(board.gain(p.c)).toEqual(board.gain(nodeInfo(13)))

  // Rebuild the three decisions from measured frames. At one second
  // ahead 973 crosses the last half metre into 13, leaving 10 open.
  const data = switches[0].contact!
  const camera = new Perception(p.c.seed, data.initial!.camera)
  const stride = Math.round(decisionPeriod * 180)
  const last = data.frames.length - 1
  expect(last).toBeGreaterThanOrEqual(2 * stride)
  expect(data.start + last / 180).toBeCloseTo(stages[index].plan.total, 9)
  const mouth = { x: GRID - BUMPER - 0.5, z: laneZ(0, 1), yaw: 0 }
  for (let i = 0; i <= last; i++) {
    const t = data.start + i / 180
    if (last - i <= 2 * stride && (last - i) % stride === 0) {
      const view = camera.snapshot(t)
      const k = view.tracks.findIndex((b) => teams[b.index].team === 973)
      expect(k).toBeGreaterThanOrEqual(0)
      const age = t - view.tracks[k].seen
      expect(age).toBeGreaterThanOrEqual(latency)
      expect(age).toBeLessThan(latency + framePeriod + 1 / 180)
      const future = view.predict(t + 1)
      expect(clearance(mouth, future[k])).toBeLessThan(0)
      for (const b of future)
        expect(clearance({ ...mouth, z: laneZ(-1, 1) }, b)).toBeGreaterThan(0.24)
    }
    camera.record(t, data.frames[i])
  }
}

// Replay the pass cue on both sides of a physics tick and the current
// feed selected from the same empty camera history.
const lateCue = 0.8854395604395603
for (const signal of [0.88, lateCue, undefined]) {
  test(`SF12 avoids being carried across midfield by 973 after a deflection (cue ${signal ?? 'auto'})`, () => {
    const result = sf12(true, signal)
    const { p, recording, close, drift } = result
    expect(recording.some((stage) => stage.reaction)).toBeTrue()
    if (signal === lateCue) {
      expect(p.feedStart).toBe(signal)
      checkSF12Redirect(result)
    } else expect(idOf(p.c)).toBe(13)
    // Previously within 4 cm for 2.61 s, travelling over 4 m sideways.
    expect(close).toBeLessThan(0.7)
    expect(drift).toBeLessThan(1)
    expect(p.grab).toBeLessThan(7)
    expect(p.settled).toBeLessThan(14)
  })
}

test('SF12 escapes the occupied scoring lane without extending over the station', () => {
  const { p, slow, recording, run, pressure, deck } = sf12(false)
  expect(recording.some((stage) => stage.contact?.strikes?.some((h) => h.index === 0))).toBeTrue()
  expect(slow).toBeLessThan(2)
  expect(p.settled).toBeLessThan(19)
  expect(idOf(p.c)).toBe(6)
  expect(pressure).toBeLessThan(1.2)
  expect(deck).toBeGreaterThan(0)
  expect(run.stages).toHaveLength(2)
  const [pickup, crossing] = run.stages
  expect(idOf(pickup.command.c)).toBe(6)
  expect(crossing.command.req.lanes?.Drive).toBe(4)
  expect(crossing.start).toBeGreaterThan(p.grab)
  expect(p.grab).toBe(pickup.plan.grab)
  expect(p.pick).toEqual(pickup.plan.pick)
  expect(p.printFrame).toEqual(pickup.plan.printFrame)
  // A new passage starts from measured encoders, including the wrist
  // and the gyro. No fresh pickup or snap to a nominal starting pose.
  const before = pickup.plan.sample(pickup.plan.total)
  const after = crossing.command.sample(0)
  expect(before.held && after.held).toBeTrue()
  expect(after.q).toEqual(before.q)
  expect(after.yaw).toBeCloseTo(before.yaw, 9)
  expect(after.cargo).toEqual(before.cargo)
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
  traffic.now = 1301.750590003435
  const board = new Match()
  for (const id of [7, 4, 1, 8, 6, 2, 3, 12, 0, 17, 9, 5, 16, 15, 13])
    board.scores.set(id, { ...defaults, ...nodeInfo(id) })
  const base = { x: 1.1186666619838816, z: 0, yaw: 0 }
  const prior = plan(
    {
      ...defaults, ...nodeInfo(13), piece: 'cube', distance: 0.8,
      seed: 2304916378, gap: 0.0004833380161183793,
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
    expect(fieldClear(own.x, own.z, extent(own.yaw) - 0.002)).toBeTrue()
    for (const peer of peers) expect(clearance(own, peer)).toBeGreaterThan(-0.002)
    if (own.x < -3 && own.x > -7 && peers.every((b) => clearance(own, b) > 0.65))
      peak = Math.max(peak, Math.hypot(own.vx, own.vz))
  }
  expect(peak).toBeGreaterThan(4)
  expect(p.sample(p.drop).yaw).toBeCloseTo(0, 6)
})

test('SF4 turns out of an oncoming push before it carries the robot back across midfield', () => {
  const traffic = new Traffic(true, zebraMatches[1], 870)
  traffic.now = 30.70420299496965
  const board = new Match()
  const c = { ...defaults, seed: 91, gap: 0.036239391784816784, ...nodeInfo(8) }
  const raw = plan(c, { mode: 'cycle', ...startingBase(c) })
  const first = traffic.start(raw, 0, board)
  const { plan: p, impacts } = checkRoute(first, traffic.world(), 0, true, undefined, undefined, board)
  const opponent = traffic.replay.teams.findIndex((team) => team.team === 2075)
  let close = 0, retreat = 0, furthest = -Infinity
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
