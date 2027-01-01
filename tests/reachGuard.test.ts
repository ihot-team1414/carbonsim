import { expect, test } from 'bun:test'
import { reachGap, toolFront } from '../src/2023/approach'
import { clearance, otherHalf, type Forecast } from '../src/2023/avoidance'
import { observedDrive, restoreContact, type ContactData } from '../src/2023/contacts'
import { departure, endBase, launchTime, Match, nodeInfo } from '../src/2023/match'
import {
  BUMPER,
  BUMPER_EXIT_SPEED,
  defaults,
  folded,
  GRID,
  inside,
  laneZ,
  minReach,
  plan,
  startingBase,
  type Plan,
  type Pose,
} from '../src/2023/motion'
import { fieldClear } from '../src/2023/navigation'
import { Passing } from '../src/2023/passing'
import { forecast, framePeriod, latency, Perception } from '../src/2023/perception'
import { dynamics, modules, onSlice, slice } from '../src/2023/physics'
import { approachingRamp, ReachGuard } from '../src/2023/reachGuard'
import { checkRoute, restoreRun, type Recording, type Stage } from '../src/2023/rejoin'
import { switchField } from '../src/2023/switching'
import { terrainHeight, terrainPose } from '../src/2023/terrain'
import { Traffic } from '../src/2023/traffic'
import { packContact, unpackContact } from '../src/2023/trafficWorker'
import { draw } from '../src/2023/variation'
import { zebraMatches } from '../src/2023/zebra'
import { posted } from './recordings'
import { expectNear } from './soloDrive'

const c = { ...defaults, source: 'floor' as const, piece: 'cube' as const, col: 1, seed: 1414 }
// From the foot of the ramp. It would have to take the station itself slowly.
const drive = plan(c, { mode: 'pickup', x: -2.45, z: 0, yaw: 0 })
const [, , , x, z] = drive.pick
const parked = plan(c, { mode: 'pickup', x, z, yaw: drive.sample(drive.grab).yaw })
// The other robot is beside the cube. Both chassis fit, but the roller
// would sweep through its near corner during a normal pickup.
const crossing: Forecast = (t) => [
  {
    x: x - 1.18,
    z: z + 0.6 + Math.min(2, Math.max(0, t - 1.15) * 2.5),
    yaw: 0,
    vx: 0,
    vz: t > 1.15 && t < 1.95 ? 2.5 : 0,
  },
]
// Enable the camera at launch. The driver is already reaching when
// the first measurement makes it through the camera pipeline.
const cold = { camera: new Perception(c.seed).memory(0), peers: [] }

function recordedStrikes(record: Recording[], stages: Stage[]) {
  return record.flatMap(({ contact }, i) =>
    (contact?.strikes ?? [])
      .filter((s) => s.time <= stages[i].plan.total)
      .map((s) => ({ ...s, time: stages[i].start + s.time })),
  )
}

type Witness = { match: string; team: number; now: number; seed: number }
/** One delivery in a recorded match, solved and then rebuilt from what a worker
 *  would send back. Odd seeds start at the substation and even ones at the grid. */
function drivenIn({ match, team, now, seed }: Witness) {
  const traffic = new Traffic(
    true,
    zebraMatches.find((m) => m.match.endsWith(match))!,
    team,
  )
  traffic.now = now
  const board = new Match()
  const cfg = { ...defaults, seed, toss: true }
  const lane = [904, 905].map((k) => Math.floor(draw(seed, k) * 3))
  const grid = { x: GRID - BUMPER, z: laneZ(lane[0] - 1, lane[1]), yaw: 0 }
  const first = traffic.start(board.auto(cfg, seed % 2 ? startingBase(cfg) : grid)!, 0, board)
  let record!: Recording[]
  const run = checkRoute(first, traffic.world(), 0, true, (r) => (record = r), undefined, board)
  const { plan: p, impacts, stages } = run
  const played = restoreRun(first, posted(record)).plan
  const strikes = recordedStrikes(record, stages)
  for (const t of [p.total, p.grab, p.drop, p.feedStart, ...strikes.map((s) => s.time)]) {
    const live = p.sample(t),
      replay = played.sample(t)
    expect(replay.q).toEqual(live.q)
    expect(replay.cargo).toEqual(live.cargo)
    expect(replay.held).toBe(live.held)
    expect(replay.rollerAngle).toBe(live.rollerAngle)
  }
  /** Metres that the hand, or what it holds, is out over the bumper. */
  const out = (t: number) => {
    const s = p.sample(t)
    return toolFront(s.q, p.c, s.held) - BUMPER
  }
  const contained = (t: number) => {
    const s = p.sample(t)
    return inside(s.q, p.c.piece, s.held)
  }
  return { p, impacts, stages, strikes, out, contained }
}

test('a shove back toward a ramp counts even if the selected route stays on carpet', () => {
  const retreat = { x: 0.85, z: 0, yaw: 0, vx: -1, vz: 0 }
  expect(approachingRamp(retreat)).toBeTrue()
  expect(approachingRamp({ ...retreat, vx: 1 })).toBeFalse()
  expect(approachingRamp({ ...retreat, z: 2.1 })).toBeFalse()
})

// Freeze the drive command so a change in steering cannot route around
// either warning. Only the delayed tracks and odometry reach the guard.
test('a brief gap in a side crossing forecast leaves time to brake before contact', () => {
  const phase = drive.phases.find((ph) => ph.name === 'Approach')!
  const from = phase.start + 0.25
  const hit = 0.55
  const sideX = phase.at(from + hit)[3] + 0.4
  const pilot = new Passing(drive, from)
  const guard = new ReachGuard()
  let progress = from,
    contact = 0,
    folded = Infinity
  const last = Math.floor((phase.end - from) * 180)
  for (let i = 0; i <= last; i++) {
    const elapsed = i / 180,
      now = from + elapsed
    const s = drive.sample(now)
    const own = { x: s.q[3], z: s.q[4], yaw: s.yaw, vx: -s.speed, vz: 0 }
    const peer = {
      x: sideX,
      z: BUMPER + otherHalf + 4.9 * Math.max(0, hit - elapsed),
      yaw: 0,
      vx: 0,
      vz: elapsed < hit ? -4.9 : 0,
      omega: 0,
      index: 0,
      seen: now - latency,
      uncertainty: 0.02,
    }
    // One warning, five missed exposures, then the crossing reappears.
    const tracks = i === 0 || elapsed >= 0.3 ? [peer] : []
    const arm = guard.clocks?.arm ?? progress
    folded = Math.min(folded, arm)
    const q = phase.at(arm)
    expect(guard.clocks?.drive ?? progress).toBeCloseTo(now, 9)
    if (i === 27) {
      expect(s.speed).toBeGreaterThan(2)
      expect(toolFront(q, c, false) - BUMPER).toBeGreaterThan(0.04)
    }
    if (clearance(own, peer) < 0.001) {
      contact++
      expect(inside(q, c.piece, false)).toBeTrue()
    }
    // On its way out again.
    if (i === last) expect(arm).toBeGreaterThan(folded + 0.02)
    progress = guard.advance(
      drive,
      phase,
      now,
      1 / 180,
      progress,
      now + 1 / 180,
      1,
      own,
      pilot,
      () => ({ time: now, tracks, predict: forecast(tracks, now) }),
      false,
      elapsed >= hit ? from + hit : undefined,
    )
  }
  expect(contact).toBeGreaterThan(36)
})

test('a moving pickup brakes for observed acceleration into the hand', () => {
  const p = plan(
    { ...defaults, piece: 'cube', col: 1, row: 2, distance: 0.8, toss: true, seed: 1414 },
    { mode: 'cycle', x: 1.07, z: laneZ(0, 2), yaw: 0 },
  )
  const phase = p.phases.find((ph) => ph.name === 'Approach')!
  const from = phase.start + 0.545,
    rate = 0.65
  const goal = phase.at(phase.approach!.stop)
  for (const traffic of ['closing', 'departing', 'unseen']) {
    const guard = new ReachGuard()
    const pilot = new Passing(p, from)
    const camera = new Perception(1414)
    const poses: ReturnType<typeof phase.at>[] = []
    let progress = from,
      nearest = Infinity,
      hit = false
    // Freeze the checked drive and prime half a second of camera history.
    // Only the delayed poses reach the guard. The peer accelerates at
    // 5 m/s², reaching the bumper before the rollers take the cube.
    for (let i = -90; i <= 135; i++) {
      const t = i / 180,
        now = from + t,
        drive = from + rate * t
      const q = phase.at(drive),
        prev = phase.at(drive - rate / 180)
      const own = {
        x: q[3],
        z: q[4],
        yaw: phase.yaw(drive),
        vx: (q[3] - prev[3]) * 180,
        vz: (q[4] - prev[4]) * 180,
      }
      const peer = {
        x: goal[3] - 2.7 + (traffic === 'departing' ? -t : t + 2.5 * t * t),
        z: goal[4],
        yaw: 0,
        vx: traffic === 'departing' ? -1 : 1 + 5 * t,
        vz: 0,
      }
      camera.record(now, { own, peers: traffic === 'unseen' ? [] : [peer] })
      if (i < 0) continue
      const arm = guard.clocks?.arm ?? progress
      if (traffic !== 'closing') expect(arm).toBeCloseTo(drive, 10)
      const [a, b, w] = phase.at(arm)
      poses.push([a, b, w, own.x, own.z])
      const actual = poses[i],
        front = toolFront(actual, p.c, false)
      if (i === 0) expect(front - BUMPER).toBeGreaterThan(0.3)
      if (i >= 2)
        expect(
          dynamics(p.c, false, poses[i - 2], poses[i - 1], actual, 1 / 180, own.yaw).usage,
        ).toBeLessThanOrEqual(1)
      nearest = Math.min(nearest, reachGap(own.x, own.z, own.yaw, front, [peer]))
      if (clearance(own, peer) < 0.001) {
        hit = true
        if (traffic === 'closing') expect(inside(actual, p.c.piece, false)).toBeTrue()
        break
      }
      progress = guard.advance(
        p,
        phase,
        now,
        1 / 180,
        progress,
        drive + rate / 180,
        rate,
        own,
        pilot,
        () => camera.snapshot(now),
        false,
      )
    }
    expect(hit).toBe(traffic !== 'departing')
    if (traffic === 'closing') expect(nearest).toBeGreaterThan(0.1)
    if (traffic === 'unseen') expect(nearest).toBeLessThan(-0.2)
  }
})

test('a diagonal run toward a pickup can still pass wide of the extended hand', () => {
  const p = plan(
    { ...defaults, piece: 'cube', col: 1, row: 2, distance: 0.8, toss: true, seed: 1414 },
    { mode: 'cycle', x: 1.07, z: laneZ(0, 2), yaw: 0 },
  )
  const phase = p.phases.find((ph) => ph.name === 'Approach')!
  const now = phase.start + 0.9,
    dt = 1 / 180
  const goal = phase.at(phase.approach!.stop),
    q = phase.at(now),
    prev = phase.at(now - dt)
  const own = {
    x: q[3],
    z: q[4],
    yaw: phase.yaw(now),
    vx: (q[3] - prev[3]) / dt,
    vz: (q[4] - prev[4]) / dt,
  }
  // This measured track is closing at 2.4 m/s with 3.2 m/s² of
  // inward acceleration. Its projected path still clears the wrist.
  const tracks = [
    {
      x: goal[3] - 2.2,
      z: goal[4] - 2.5,
      yaw: 0,
      vx: 2.5,
      vz: 1,
      ax: 2,
      az: 2.5,
      omega: 0,
      index: 0,
      seen: now - latency,
      uncertainty: 0.06,
    },
  ]
  const guard = new ReachGuard()
  expect(toolFront(q, p.c, false) - BUMPER).toBeGreaterThan(0.6)
  const next = guard.advance(
    p,
    phase,
    now,
    dt,
    now,
    now + dt,
    1,
    own,
    new Passing(p, now),
    () => ({ time: now, tracks, predict: forecast(tracks, now) }),
    false,
  )
  expect(next).toBe(now + dt)
  expect(guard.clocks).toBeUndefined()
})

test('a loaded sideways shove finishes the last part of stow before the ramp', () => {
  const p = plan({ ...defaults, section: 1, col: 0 }, { mode: 'score', x: -2, z: 1.8, yaw: 0 })
  const phase = p.phases.find((ph) => ph.name === 'Deploy')!
  const from = phase.start + 0.5
  const start = phase.at(from)
  const pilot = new Passing(p, from)
  const guard = new ReachGuard()
  expect(toolFront(start, p.c, true) - BUMPER).toBeGreaterThan(0.25)
  let progress = from,
    deck = 0,
    reverse = 0
  for (let i = 0; i <= 306; i++) {
    const elapsed = i / 180,
      now = from + elapsed
    // The slide starts across the lane, then pushes the chassis back.
    const retreat = Math.max(0, elapsed - 0.8)
    const own = {
      x: start[3] - 0.6 * retreat,
      z: start[4] - 0.36 * elapsed,
      vx: retreat ? -0.6 : 0,
      vz: -0.36,
      yaw: 0,
    }
    const q = phase.at(guard.clocks?.arm ?? progress)
    if (i === 18) expect(inside(q, p.c.piece, true)).toBeFalse()
    if (elapsed >= 0.8) expect(inside(q, p.c.piece, true)).toBeTrue()
    if (terrainPose(own.x, own.z, own.yaw).surface === 'charge station') {
      deck++
      if (own.vx < -0.5) reverse++
      expect(q.slice(0, 3)).toEqual(folded().slice(0, 3))
    }
    progress = guard.advance(
      p,
      phase,
      now,
      1 / 180,
      progress,
      from,
      0,
      own,
      pilot,
      () => ({ time: now, tracks: [], predict: () => [] }),
      true,
    )
  }
  expect(deck).toBeGreaterThan(100)
  expect(reverse).toBeGreaterThan(30)
})

test('a slowdown during a loaded retreat keeps enough time to fold before wheel support', () => {
  const p = plan({ ...defaults, section: 1, col: 0 }, { mode: 'score', x: -2, z: 1.8, yaw: 0 })
  const phase = p.phases.find((ph) => ph.name === 'Deploy')!
  const from = phase.start + 1.2
  const guard = new ReachGuard()
  const pilot = new Passing(p, from)
  expect(toolFront(phase.at(from), p.c, true) - BUMPER).toBeGreaterThan(0.9)
  let progress = from,
    x = 0.9,
    vx = -1,
    supported = 0
  for (let i = 0; i <= 300; i++) {
    const now = from + i / 180
    const own = { x, z: 0, yaw: 0, vx, vz: 0 }
    // The wheels slow without stopping. For over half a second the
    // current velocity projects only carpet, then the slide picks up.
    if (i === 0 || i === 153) expect(approachingRamp(own)).toBeTrue()
    if (i >= 36 && i <= 117) expect(approachingRamp(own)).toBeFalse()
    const q = phase.at(guard.clocks?.arm ?? progress)
    const ground = terrainPose(x, 0, 0)
    if (ground.surface === 'charge station') {
      expect(q.slice(0, 3)).toEqual(folded().slice(0, 3))
      if (modules.some(([a, b]) => terrainHeight(x + a, b, ground.tilts) > 0.01)) supported++
    }
    progress = guard.advance(
      p,
      phase,
      now,
      1 / 180,
      progress,
      from,
      0,
      own,
      pilot,
      () => ({ time: now, tracks: [], predict: () => [] }),
      false,
    )
    const acceleration = i < 36 ? 4 : i >= 117 && i < 153 ? -5 : 0
    const next = vx + acceleration / 180
    x += (vx + next) / 360
    vx = next
  }
  expect(supported).toBeGreaterThan(100)
})

test('a parked near miss and a fast crossing both brake, but only the crossing keeps the arm folded', () => {
  const phase = drive.phases.find((ph) => ph.name === 'Approach')!
  const from = phase.start
  // The same 9 cm gap at the end of the short forecast. One delayed
  // observation must distinguish a closing bumper from a parked one.
  function armAfterWarning(speed: number) {
    const guard = new ReachGuard()
    const pilot = new Passing(drive, from)
    const peer = {
      x: phase.at(from + 0.35)[3] + 0.4,
      z: BUMPER + otherHalf + 0.09 + speed * 0.35,
      yaw: 0,
      vx: 0,
      vz: -speed,
      omega: 0,
      index: 0,
      seen: from - latency,
      uncertainty: 0.02,
    }
    let progress = from
    for (let i = 0; i < 36; i++) {
      const now = from + i / 180,
        s = drive.sample(now)
      const own = { x: s.q[3], z: s.q[4], yaw: s.yaw, vx: -s.speed, vz: 0 }
      const tracks = i === 0 ? [peer] : []
      progress = guard.advance(
        drive,
        phase,
        now,
        1 / 180,
        progress,
        now + 1 / 180,
        1,
        own,
        pilot,
        () => ({ time: now, tracks, predict: forecast(tracks, now) }),
        false,
      )
      if (i === 8) expect(guard.clocks?.arm).toBe(from)
    }
    return guard.clocks?.arm ?? progress
  }
  expect(armAfterWarning(0)).toBeGreaterThan(from + 0.02)
  expect(armAfterWarning(4.9)).toBe(from)
})

test('the last part of a loaded fold follows the wheels through a turn beside the ramp', () => {
  const p = plan({ ...defaults, section: 1, col: 0 }, { mode: 'score', x: -2, z: 1.8, yaw: 0 })
  const phase = p.phases.find((ph) => ph.name === 'Deploy')!
  const from = phase.start + 0.06
  const q = phase.at(from)
  expect(toolFront(q, p.c, true) - BUMPER).toBeLessThan(-0.12)
  expect(q.slice(0, 3)).not.toEqual(folded().slice(0, 3))
  for (const turn of [true, false]) {
    const pilot = new Passing(p, from)
    const guard = new ReachGuard()
    let progress = from,
      deck = 0
    for (let i = 0; i < 145; i++) {
      const t = i / 180
      const slide = turn ? Math.min(t, 0.25) : t
      const own = {
        x: -0.9,
        z: 2.1 - slide + (turn ? 2 * slide * slide : 0),
        yaw: 0,
        vx: 0,
        vz: turn ? -1 + 4 * slide : -1,
      }
      if (!i) expect(approachingRamp(own, 0)).toBeTrue()
      const arm = guard.clocks?.arm ?? progress
      if (turn) expect(arm).toBe(from)
      if (terrainPose(own.x, own.z, own.yaw).surface === 'charge station') {
        deck++
        expect(phase.at(arm).slice(0, 3)).toEqual(folded().slice(0, 3))
      }
      progress = guard.advance(
        p,
        phase,
        from + t,
        1 / 180,
        progress,
        from,
        0,
        own,
        pilot,
        () => ({ time: from + t, tracks: [], predict: () => [] }),
        false,
      )
    }
    if (turn) expect(deck).toBe(0)
    else expect(deck).toBeGreaterThan(20)
  }
})

// The player has let go. Vary only when a side impact reaches the dock,
// relative to the wheels first touching the cone.
function chuteStrike(offset: number) {
  const config = { ...defaults, seed: 1414 }
  const dock = startingBase(config)
  const raw = plan(config, { ...dock, mode: 'cycle' })
  const calm = checkRoute(raw, () => [], 0, true).plan
  const { tape, piece } = calm.pieces!
  const held = tape.events.find((e) => e.type === 'held')!.time - piece.origin
  const at = held + offset
  const world: Forecast = (t) => [
    {
      x: dock.x - 0.87 + 3.6 * Math.max(-0.4, Math.min(t - at, 2)),
      z: dock.z - 0.25,
      yaw: 0,
      vx: Math.abs(t - at - 0.8) < 1.2 ? 3.6 : 0,
      vz: 0,
    },
  ]
  let record!: Recording[]
  // It sets off from right beside the substation, already at speed.
  const from = onSlice(at - 0.15)
  const run = checkRoute(raw, world, from, true, (r) => (record = r), calm.historyAt!(from))
  const { plan: p, impacts } = run
  const hit = impacts!.first!.time
  expect(hit).toBeWithin(at - 0.07, at + 0.03)
  expect(hit).toBeGreaterThan(calm.feedStart)
  const played = restoreRun(raw, posted(record)).plan
  let previous = p.sample(from)
  for (let i = 1; from + i / 180 <= p.total; i++) {
    const s = p.sample(from + i / 180)
    // Whatever happens to it once the player lets go, it moves without a jump.
    if (from + i / 180 > p.feedStart + 0.05)
      expect(Math.hypot(...s.cargo.map((x, j) => x - previous.cargo[j]))).toBeLessThan(0.06)
    previous = s
  }
  for (const time of [p.total, hit + 0.3, hit, from]) {
    expect(played.sample(time).q).toEqual(p.sample(time).q)
    expect(played.sample(time).cargo).toEqual(p.sample(time).cargo)
    expect(played.sample(time).rollerAngle).toBe(p.sample(time).rollerAngle)
  }
  return { p, hit, dock, held, stages: run.stages }
}

test('a shove before the bite clears the empty hand and leaves the released cone where it falls', () => {
  const { p, hit, dock } = chuteStrike(-0.4)
  const { tape, piece } = p.pieces!
  const gone = tape.events.filter((e) => e.type === 'released').map((e) => e.piece)
  expect(gone).toHaveLength(2)
  const [lost, taken] = gone
  // Nobody was there to catch it. It counts for nothing and stays about.
  const caught = tape.events.filter((e) => e.type === 'held').map((e) => e.piece)
  expect(caught).toEqual([taken])
  const { position } = tape.track.piece(lost, piece.origin + p.total)!
  expect(position[1]).toBeLessThan(0.35)
  expect(Math.hypot(position[0] - dock.x, position[2] - dock.z)).toBeLessThan(2)
  // The robot is knocked aside with its hand on the way in, then comes back. The
  // edge of the chute holds the hand, so it does not go far.
  const away = p.sample(hit + 0.8)
  expect(Math.hypot(away.q[3] - dock.x, away.q[4] - dock.z)).toBeGreaterThan(0.12)
  expect(inside(p.sample(hit + 1).q, p.c.piece, false)).toBeTrue()
  expect(p.grab).toBeGreaterThan(hit + 2)
  expect(p.sample(p.driveStart).held).toBeTrue()
  expect(p.landed).toBeDefined()
})

for (const offset of [-0.22, 0.08])
  test(`a shove ${offset < 0 ? 'just before' : 'after'} the bite takes the cone along on the moving wrist`, () => {
    const { p, hit, dock, held, stages } = chuteStrike(offset)
    const { tape, piece } = p.pieces!
    const taken = tape.events.filter((e) => e.type === 'held')
    expect(taken).toHaveLength(1)
    expect(p.pieces!.piece.id).toBe(taken[0].piece)
    if (offset < 0) {
      expect(hit).toBeLessThan(taken[0].time - piece.origin)
      // The wrist feels it, so there is nothing to go back to the chute for.
      expect(stages).toHaveLength(2)
      expect(stages[1].start).toBeLessThan(held + 0.4)
    }
    const s = p.sample(p.driveStart)
    expect(s.held).toBeTrue()
    expect(Math.hypot(s.q[3] - dock.x, s.q[4] - dock.z)).toBeGreaterThan(0.2)
    const { position } = s.grasp!
    expect(position[0]).toBeWithin(0.4, 0.5)
    // Off to one side it may be, but between the plates.
    expect(Math.abs(position[2])).toBeLessThan(0.21)
    expect(p.flight.scored).toBeTrue()
    expect(p.settled).toBeLessThan(15)
  })

/** How close another robot comes to the hand, and where the hand is, around each hard hit
 *  that finds it out or only just back. */
function strikesOn(witness: Witness, reached: number) {
  const { p, impacts, strikes, out, contained } = drivenIn(witness)
  return strikes.flatMap(({ time, impulse }) => {
    const recent = Array.from({ length: 24 }, (_, i) => out(Math.max(0, time - i / 20)))
    if (impulse <= 50 || Math.max(...recent) <= reached) return []
    let gap = Infinity
    for (let i = -6; i <= 6; i++) {
      const t = Math.max(0, time + i * slice),
        s = p.sample(t)
      const front = toolFront(s.q, p.c, s.held)
      gap = Math.min(gap, reachGap(s.q[3], s.q[4], s.yaw, front, impacts.sample(t)!.peers))
    }
    const stage = time < p.grab ? 'empty' : time < p.drop ? 'loaded' : 'after'
    return [{ time, gap, stage, inside: contained(time), phase: p.sample(time).phase.name }]
  })
}

// Motors and tyres decide how each of these deliveries goes, so look at all of them.
test('no bumper ever hits the hand, and most find it back inside', () => {
  const hits = [
    { match: 'sf10m1', team: 125, now: 30.28, seed: 12 },
    { match: 'sf13m1', team: 818, now: 22.34, seed: 14 },
    { match: 'sf13m1', team: 148, now: 52.58, seed: 34 },
    { match: 'sf12m1', team: 4607, now: 25.71, seed: 58 },
    { match: 'sf9m1', team: 973, now: 40.13, seed: 76 },
    { match: 'sf6m1', team: 973, now: 56.62, seed: 86 },
    { match: 'sf12m1', team: 125, now: 45.51, seed: 72 },
    { match: 'sf4m1', team: 870, now: 1.57, seed: 6 },
    { match: 'sf6m1', team: 4607, now: 38.88, seed: 9 },
  ].flatMap((w) => strikesOn(w, 0.4))
  const empty = hits.filter((h) => h.stage === 'empty'),
    loaded = hits.filter((h) => h.stage === 'loaded')
  expect(empty.length).toBeGreaterThan(3)
  expect(loaded.length).toBeGreaterThan(2)
  for (const { gap } of hits) expect(gap).toBeGreaterThan(0)
  expect(empty.filter((h) => h.inside).length / empty.length).toBeGreaterThanOrEqual(0.5)
  expect(loaded.filter((h) => h.inside).length / loaded.length).toBeGreaterThanOrEqual(0.5)
}, 120000)

test('nobody crosses the station with the arm out', () => {
  let deck = 0,
    loaded = 0
  for (const witness of [
    { match: 'sf6m1', team: 6672, now: 47.96, seed: 118 },
    { match: 'sf9m1', team: 4607, now: 4.74, seed: 31 },
    { match: 'sf5m1', team: 8085, now: 12.23, seed: 104 },
    { match: 'sf12m1', team: 870, now: 22.56, seed: 56 },
  ]) {
    const { p, out } = drivenIn(witness)
    for (let t = 0; t < Math.min(p.free, p.total); t += slice) {
      const s = p.sample(t)
      if (terrainPose(s.q[3], s.q[4], s.yaw).surface !== 'charge station') continue
      deck++
      if (s.held) loaded++
      // Folded, but for what the motors give as the ramp jolts the arm.
      expect(out(t)).toBeLessThan(0.03)
      s.q.slice(0, 3).forEach((v, j) => expect(Math.abs(v - folded()[j])).toBeLessThan(3))
    }
  }
  expect(deck).toBeGreaterThan(200)
  expect(loaded).toBeGreaterThan(100)
}, 120000)

test('a side bumper that arrives mid-stow leaves the previous release stroke as it was', () => {
  const traffic = new Traffic(
    true,
    zebraMatches.find((m) => m.match.endsWith('sf6m1'))!,
    5419,
  )
  traffic.now = 20.56
  const cfg = { ...defaults, toss: true }
  const previous = plan(
    { ...cfg, ...nodeInfo(7), piece: 'cube', distance: minReach('cube'), seed: 5 },
    { mode: 'score', x: GRID - BUMPER, z: laneZ(1, 1), yaw: 0 },
  )
  const at = launchTime(previous)
  const raw = plan(
    { ...cfg, ...nodeInfo(6), seed: 6 },
    { ...endBase(previous, at), mode: 'cycle', brake: departure(previous, at) },
  )
  const board = new Match()
  for (const id of [8, 7]) board.scores.set(id, { ...defaults, ...nodeInfo(id) })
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
  const hit = impacts.first!
  const stow = raw.req.brake!.phase
  expect(hit.impulse).toBeGreaterThan(30)
  expect(hit.time).toBeLessThan(stow.end)
  // This empty hand was already retracting at handoff. A bumper strike
  // cannot jump the wrist to the end of that motor-limited trajectory.
  for (let i = 0; i / 180 <= stow.end; i++) {
    const t = i / 180,
      s = p.sample(t)
    expect(s.held).toBeFalse()
    // Real motors trail a wrist that turns at 500 degrees a second.
    for (const [j, lag] of [2, 2, 8].entries())
      expect(Math.abs(s.q[j] - stow.at(t)[j])).toBeLessThan(lag)
  }
  expect(inside(p.sample(stow.end + 0.05).q, p.c.piece, false)).toBeTrue()
}, 60000)

test('a strike while the hand comes home finds it moving in, and the piece stays let go', () => {
  let found = 0
  for (const witness of [
    { match: 'sf6m1', team: 4607, now: 38.88, seed: 9 },
    { match: 'sf4m1', team: 9312, now: 62.28, seed: 61 },
  ]) {
    const { p, strikes, out } = drivenIn(witness)
    const hit = strikes.find((s) => s.impulse > 50 && p.sample(s.time).phase.name === 'Stow')
    if (!hit || out(hit.time - 0.4) < 0.5) continue
    found++
    expect(out(hit.time + 0.25)).toBeLessThan(out(hit.time) - 0.1)
    for (let t = hit.time; t < p.total; t += slice) {
      expect(p.sample(t).held).toBeFalse()
      if (t > hit.time + 0.8) expect(out(t)).toBeLessThan(0.03)
    }
  }
  expect(found).toBeGreaterThan(0)
}, 60000)

// Keep the checked SF13 approach and its camera epoch. This peer starts
// at rest, then accelerates at 2.6 m/s² straight across the roller end.
// Only the delayed camera goes to the guard. The actual bumper and the
// unguarded stroke below are independent witnesses for the last 20 cm.
function alignedPickup(p: Plan, seed: number, elapsed: number) {
  const phase = p.phases.find((ph) => ph.name === 'Approach')!
  const stop = phase.approach!.stop,
    goal = phase.at(stop)
  const z = goal[4] + toolFront(goal, p.c, false) * Math.sin(phase.yaw(stop))
  const dt = 1 / 180
  for (const mode of ['closing', 'departing', 'unseen']) {
    const camera = new Perception(seed, { seed, elapsed, frames: [] })
    const pilot = new Passing(p, phase.start),
      guard = new ReachGuard()
    const poses: ReturnType<typeof phase.at>[] = []
    let progress = phase.start,
      close = 0,
      gap = Infinity,
      unguarded = Infinity
    for (let i = 0; i <= 378; i++) {
      const t = i / 180,
        now = phase.start + t
      const drive = Math.min(stop, now),
        q = phase.at(drive)
      const prev = phase.at(Math.min(stop, now - dt))
      const own = {
        x: q[3],
        z: q[4],
        yaw: phase.yaw(drive),
        vx: (q[3] - prev[3]) / dt,
        vz: (q[4] - prev[4]) / dt,
      }
      const age = Math.max(0, t - 0.5)
      const peer = {
        x: goal[3] - (mode === 'departing' ? 2.53 + 0.6 * t : 4.23 - 1.3 * age ** 2),
        z,
        yaw: 0,
        vx: mode === 'departing' ? -0.6 : 2.6 * age,
        vz: 0,
      }
      expect(fieldClear(peer.x, peer.z, otherHalf)).toBeTrue()
      camera.record(now, { own, peers: mode === 'unseen' ? [] : [peer] })
      const arm = guard.clocks?.arm ?? progress
      if (mode !== 'closing') {
        expect(arm).toBeCloseTo(drive, 9)
        if (drive === stop) break
      }
      const [a, b, w] = phase.at(arm)
      poses.push([a, b, w, own.x, own.z])
      const actual = poses[i]
      const front = toolFront(actual, p.c, false)
      if (i === 180) expect(front - BUMPER).toBeGreaterThan(0.5)
      if (i >= 2)
        expect(
          dynamics(p.c, false, poses[i - 2], poses[i - 1], actual, dt, own.yaw).usage,
        ).toBeLessThanOrEqual(1)
      gap = Math.min(gap, reachGap(own.x, own.z, own.yaw, front, [peer]))
      const free = p.sample(now)
      unguarded = Math.min(
        unguarded,
        reachGap(own.x, own.z, own.yaw, toolFront(free.q, p.c, free.held), [peer]),
      )
      const separation = clearance(own, peer)
      if (i === 378) {
        expect(separation).toBeGreaterThan(0)
        expect(separation).toBeLessThan(0.03)
      }
      if (separation < 0.2) {
        close++
        expect(inside(poses[i - 1], p.c.piece, false)).toBeTrue()
        expect(inside(actual, p.c.piece, false)).toBeTrue()
      }
      progress = guard.advance(
        p,
        phase,
        now,
        dt,
        progress,
        Math.min(stop, now + dt),
        1,
        own,
        pilot,
        () => camera.snapshot(now),
        false,
      )
    }
    if (mode === 'closing') {
      expect(close).toBeGreaterThan(8)
      expect(gap).toBeGreaterThan(0.1)
      expect(unguarded).toBeLessThan(-0.2)
    }
  }
}

test('a pickup withdraws before the rollers commit when a robot accelerates out of the loading zone', () => {
  const c = { ...defaults, piece: 'cube' as const, col: 1, distance: minReach('cube'), toss: true }
  const p = plan({ ...c, seed: 228 }, { mode: 'cycle', x: 1.07, z: laneZ(0, 2), yaw: 0 })
  alignedPickup(p, 228, 12.3)
}, 60000)

for (const witness of [
  { match: 'sf13m1', team: 870, now: 51.26, seed: 236 },
  { match: 'sf5m1', team: 461, now: 0.89, seed: 222 },
])
  test(`${witness.match} finishes lifting before closing traffic reaches the pickup`, () => {
    const { p, impacts } = drivenIn(witness)
    const lift = p.phases.find((ph) => ph.name === 'Lift')!
    expect(p.sample(lift.end).phase.name).toBe('Tuck')
    expect(p.sample(lift.end).cargo[1]).toBeGreaterThan(p.sample(p.grab).cargo[1] + 0.1)
    const before = impacts.sample(p.grab)!
    const after = impacts.sample(lift.end)!
    const closed = before.peers.map(
      (b, i) => clearance(before.own, b) - clearance(after.own, after.peers[i]),
    )
    expect(Math.max(...closed)).toBeGreaterThan(0.4)
    for (let t = p.grab; t < lift.end + 0.6; t += 1 / 180) {
      const s = p.sample(t)
      const front = toolFront(s.q, p.c, s.held)
      expect(reachGap(s.q[3], s.q[4], s.yaw, front, impacts.sample(t)!.peers)).toBeGreaterThan(0.2)
      for (const b of impacts.sample(t)!.peers)
        expect(clearance(impacts.sample(t)!.own, b)).toBeGreaterThan(0)
    }
    expect(inside(p.sample(p.driveStart).q, 'cube', true)).toBeTrue()
  }, 60000)

function sidestep(speed: number, lead: number, across: number) {
  const cfg = { ...c, side: 1 as const, section: 1, distance: minReach('cube') }
  const site = plan(cfg, { mode: 'cycle' }).pick
  const raw = plan(cfg, { mode: 'cycle', x: site[3], z: site[4], yaw: 0 })
  // Across the lifting hand, over the open carpet between the charge stations.
  const crossing: Forecast = (t) => [
    {
      x: site[3] + 0.7,
      z: site[4] + 1.12 + speed * (raw.grab + lead - t),
      vx: 0,
      vz: -speed,
      yaw: 0,
    },
  ]
  const from = raw.grab - 0.2
  // The cube has been on the carpet for a while, and the camera on the peer.
  const memory = checkRoute(raw, () => [], 0, true).plan.historyAt!(from)!
  const camera = new Perception(cfg.seed)
  for (let i = 14; i > 0; i--) {
    const t = from - i * framePeriod
    const own = { x: site[3], z: site[4], yaw: 0, vx: 0, vz: 0 }
    camera.record(t, { own, peers: crossing(t) })
  }
  const known = { ...memory, camera: camera.memory(from) }
  const run = observedDrive(raw, crossing, from, true, undefined, known)!
  const p = run.plan
  const start = p.sample(p.grab)
  const rising = p.sample(p.grab + 0.35)
  expect(['Lift', 'Tuck']).toContain(rising.phase.name)
  expect(rising.cargo[1]).toBeGreaterThan(start.cargo[1] + 0.1)
  const folding = p.sample(p.grab + 0.65)
  expect(folding.phase.name).toBe('Tuck')
  const moved = (q: Pose) => Math.hypot(q[3] - start.q[3], q[4] - start.q[4])
  expect(moved(folding.q)).toBeGreaterThan(across)
  let previous = start.q
  let direct = Infinity
  for (let i = 1; i <= 180; i++) {
    const t = p.grab + i / 180
    const s = p.sample(t)
    // The wheels bite first and have it still a moment later.
    if (i > 45) expect(s.held).toBeTrue()
    const a = raw.sample(t)
    direct = Math.min(
      direct,
      reachGap(a.q[3], a.q[4], a.yaw, toolFront(a.q, cfg, true), crossing(t)),
    )
    expect(
      reachGap(s.q[3], s.q[4], s.yaw, toolFront(s.q, cfg, true), run.sample(t)!.peers),
    ).toBeGreaterThan(0)
    const actualSpeed = 180 * Math.hypot(s.q[3] - previous[3], s.q[4] - previous[4])
    expect(actualSpeed).toBeLessThanOrEqual(BUMPER_EXIT_SPEED)
    expect(p.forces(t).usage).toBeLessThan(1.1)
    previous = s.q
  }
  // Without it the other robot would have run into the hand.
  expect(direct).toBeLessThan(-0.01)
  expect(run.first).toBeUndefined()
  expect(p.flight.scored).toBeTrue()
}

test('a rapid crossing at grip gets a full sidestep while the secured cube lifts', () =>
  sidestep(3.4, 0.76, 0.03))
test('a slower crossing at grip leaves room for the loaded rollers too', () =>
  sidestep(2.05, 0.76, 0.03))

test('a parked pickup waits for the hand as well as the bumpers to clear', () => {
  let data!: ContactData
  const active = observedDrive(parked, crossing, 0, true, (d) => (data = d), cold)!
  const direct = observedDrive(parked, crossing, 0, false)!
  let body = Infinity,
    original = Infinity,
    guarded = Infinity,
    reverse = 0,
    peak = 0,
    previous = 0
  for (let i = 0; i / 180 < active.plan.grab; i++) {
    const t = i / 180
    const { own, peers } = active.sample(t)!
    const normal = direct.plan.sample(Math.min(t, parked.grab))
    const r = active.plan.sample(t)
    const front = toolFront(r.q, c, r.held)
    if (t < parked.grab) {
      original = Math.min(
        original,
        reachGap(x, z, normal.yaw, toolFront(normal.q, c, normal.held), peers),
      )
    }
    body = Math.min(body, clearance(own, peers[0]))
    guarded = Math.min(guarded, reachGap(x, z, r.yaw, front, peers))
    if (t < 1.15) reverse += Math.max(0, previous - front)
    previous = front
    peak = Math.max(peak, active.plan.forces(t).usage)
    if (i > 0 && data.times[i] < data.times[i - 1]) throw Error('Rewound pickup clock')
    if (r.held) throw Error('Grabbed a cube before grip')
  }
  expect(body).toBeGreaterThan(0.25)
  expect(original).toBeLessThan(-0.07)
  expect(guarded).toBeGreaterThan(0.15)
  expect(reverse).toBeGreaterThan(0.1)
  expect(peak).toBeLessThan(1.05)
  expect(active.last).toBeUndefined()
  expect(active.plan.grab).toBeGreaterThan(1.15)
  expect(active.plan.grab).toBeLessThan(3)
  expect(active.plan.sample(active.plan.driveStart).held).toBeTrue()
  expectNear(active.plan.sample(active.plan.grab).q, parked.robot(parked.grab).q)
  const replay = restoreContact(parked, unpackContact(structuredClone(packContact(data))))
  for (let t = active.plan.total; t >= 0; t -= 0.031) {
    expect(replay.plan.sample(t).q).toEqual(active.plan.sample(t).q)
    expect(replay.plan.forces(t)).toEqual(active.plan.forces(t))
    expect(replay.plan.observedAt!(t).arm).toBe(active.plan.observedAt!(t).arm)
    expect(replay.plan.estimateAt!(t)?.tracks).toEqual(active.plan.estimateAt!(t)?.tracks)
  }
})

test('turning assist off in mid-retraction keeps the measured wrist and finishes the same pickup', () => {
  const active = observedDrive(parked, crossing, 0, true, undefined, cold)!
  const t = 0.31
  const at = active.plan.observedAt!(t)
  expect(at.drive! - at.arm!).toBeGreaterThan(0.08)
  const after = switchField(active.plan, t, () => [], false, false, active)
  for (let i = 0; i <= 20; i++) {
    const u = (t * i) / 20
    expect(after.plan.sample(u).q).toEqual(active.plan.sample(u).q)
    expect(after.plan.sample(u).cargo).toEqual(active.plan.sample(u).cargo)
  }
  expect(after.plan.sample(after.plan.driveStart).held).toBeTrue()
  expect(after.plan.grab).toBeLessThan(active.plan.grab)
})

test('a clear crossing keeps the original early shoulder and exact pickup time', () => {
  const clear = observedDrive(drive, () => [{ x: -11, z: 4, yaw: 0, vx: 0, vz: 0 }])!
  // The wheels may have the cube a moment before the planned end of the stroke, and the
  // chassis takes a few slices longer to settle than its reference does.
  expect(clear.plan.grab).toBeWithin(drive.bottom - slice, drive.grab + 0.2)
  const approach = drive.phases.find((ph) => ph.name === 'Approach')!
  let out = 0
  for (let t = approach.start; t < approach.approach!.stop; t += 0.01) {
    const actual = clear.plan.robot(t),
      expected = drive.robot(t)
    for (let j = 0; j < 3; j++) expect(Math.abs(actual.q[j] - expected.q[j])).toBeLessThan(0.5)
    if (toolFront(actual.q, c, false) > BUMPER)
      out = Math.max(out, Math.hypot(x - actual.q[3], z - actual.q[4]))
  }
  expect(out).toBeGreaterThan(1)
})
