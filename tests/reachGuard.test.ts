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
  plan,
  startingBase,
  type Plan,
} from '../src/2023/motion'
import { rollerContact } from '../src/2023/intake'
import { fieldClear } from '../src/2023/navigation'
import { Passing } from '../src/2023/passing'
import { forecast, framePeriod, latency, Perception, visible } from '../src/2023/perception'
import { dynamics, modules } from '../src/2023/physics'
import { approachingRamp, ReachGuard } from '../src/2023/reachGuard'
import { checkRoute, restoreRun, type Recording, type Stage } from '../src/2023/rejoin'
import { switchField } from '../src/2023/switching'
import { terrainHeight, terrainPose } from '../src/2023/terrain'
import { Traffic } from '../src/2023/traffic'
import { packContact, unpackContact } from '../src/2023/trafficWorker'
import { zebraMatches } from '../src/2023/zebra'

const c = { ...defaults, source: 'floor' as const, piece: 'cube' as const, col: 1, seed: 1414 }
const drive = plan(c, { mode: 'pickup' })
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

function workerPlayback(first: Plan, record: Recording[]) {
  const packed = record.map(({ contact, ...r }) => ({ ...r, contact: contact && packContact(contact) }))
  return restoreRun(
    first,
    structuredClone(packed).map(({ contact, ...r }) => ({ ...r, contact: contact && unpackContact(contact) })),
  ).plan
}

function recordedStrikes(record: Recording[], stages: Stage[]) {
  return record.flatMap(({ contact }, i) =>
    (contact?.strikes ?? [])
      .filter((s) => s.time <= stages[i].plan.total)
      .map((s) => ({ ...s, time: stages[i].start + s.time })),
  )
}

// A camera update can interrupt a push. Check the exact impact and all
// subsequent bumper contact across the joined commands, from the first cue.
function checkContacts(
  impacts: NonNullable<ReturnType<typeof observedDrive>>,
  strikes: ReturnType<typeof recordedStrikes>,
  rearTuck = false,
) {
  const p = impacts.plan
  const contained = (time: number, index: number) => {
    const s = p.sample(time)
    if (!rearTuck || !s.held || s.phase.name !== 'Tuck') {
      expect(inside(s.q, p.c.piece, s.held)).toBeTrue()
      return
    }
    if (inside(s.q, p.c.piece, true)) return
    // During a secured lift the rear bumper can be pushed while the
    // rollers are already coming in. The entire rotated peer must be
    // behind us, and the swept hand must clear every robot.
    const { own, peers } = impacts.sample(time)!
    const b = peers[index], yaw = b.yaw - own.yaw
    const along = (b.x - own.x) * Math.cos(own.yaw) + (b.z - own.z) * Math.sin(own.yaw)
    const extent = otherHalf * (Math.abs(Math.cos(yaw)) + Math.abs(Math.sin(yaw)))
    expect(along + extent).toBeLessThan(-0.25)
    const front = toolFront(s.q, p.c, true)
    expect(reachGap(s.q[3], s.q[4], s.yaw, front, peers)).toBeGreaterThan(0.8)
    expect(front).toBeLessThan(toolFront(p.sample(time - 0.05).q, p.c, true))
    expect(inside(p.sample(time + 1).q, p.c.piece, true)).toBeTrue()
  }
  for (const strike of strikes) contained(strike.time, strike.index)
  for (let i = 0; i / 180 < p.total; i++) {
    const t = i / 180
    const { own, peers } = impacts.sample(t)!
    for (const [index, peer] of peers.entries())
      if (clearance(own, peer) < 0.001) contained(t, index)
  }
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
  const from = phase.start + 0.35
  const hit = 0.55
  const sideX = phase.at(from + hit)[3] + 0.4
  const pilot = new Passing(drive, from)
  const guard = new ReachGuard()
  let progress = from, contact = 0
  for (let i = 0; i <= 225; i++) {
    const elapsed = i / 180, now = from + elapsed
    const s = drive.sample(now)
    const own = { x: s.q[3], z: s.q[4], yaw: s.yaw, vx: -s.speed, vz: 0 }
    const peer = {
      x: sideX, z: BUMPER + otherHalf + 4.9 * Math.max(0, hit - elapsed), yaw: 0,
      vx: 0, vz: elapsed < hit ? -4.9 : 0, omega: 0,
      index: 0, seen: now - latency, uncertainty: 0.02,
    }
    // One warning, five missed exposures, then the crossing reappears.
    const tracks = i === 0 || elapsed >= 0.3 ? [peer] : []
    const q = phase.at(guard.clocks?.arm ?? progress)
    expect(guard.clocks?.drive ?? progress).toBeCloseTo(now, 9)
    if (i === 27) {
      expect(s.speed).toBeGreaterThan(2)
      expect(toolFront(q, c, false) - BUMPER).toBeGreaterThan(0.1)
    }
    if (clearance(own, peer) < 0.001) {
      contact++
      expect(inside(q, c.piece, false)).toBeTrue()
    }
    if (i === 225) expect(toolFront(q, c, false) - BUMPER).toBeGreaterThan(0.1)
    progress = guard.advance(
      drive, phase, now, 1 / 180, progress, now + 1 / 180, 1, own, pilot,
      () => ({ time: now, tracks, predict: forecast(tracks, now) }),
      false, elapsed >= hit ? from + hit : undefined,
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
  const from = phase.start + 0.45, rate = 0.65
  const goal = phase.at(phase.approach!.stop)
  for (const traffic of ['closing', 'departing', 'unseen']) {
    const guard = new ReachGuard()
    const pilot = new Passing(p, from)
    const camera = new Perception(1414)
    const poses: ReturnType<typeof phase.at>[] = []
    let progress = from, nearest = Infinity, hit = false
    // Freeze the checked drive and prime half a second of camera history.
    // Only the delayed poses reach the guard. The peer accelerates at
    // 5 m/s², reaching the bumper before the rollers take the cube.
    for (let i = -90; i <= 135; i++) {
      const t = i / 180, now = from + t, drive = from + rate * t
      const q = phase.at(drive), prev = phase.at(drive - rate / 180)
      const own = {
        x: q[3], z: q[4], yaw: phase.yaw(drive),
        vx: (q[3] - prev[3]) * 180, vz: (q[4] - prev[4]) * 180,
      }
      const peer = {
        x: goal[3] - 2.7 + (traffic === 'departing' ? -t : t + 2.5 * t * t),
        z: goal[4], yaw: 0, vx: traffic === 'departing' ? -1 : 1 + 5 * t, vz: 0,
      }
      camera.record(now, { own, peers: traffic === 'unseen' ? [] : [peer] })
      if (i < 0) continue
      const arm = guard.clocks?.arm ?? progress
      if (traffic !== 'closing') expect(arm).toBeCloseTo(drive, 10)
      const [a, b, w] = phase.at(arm)
      poses.push([a, b, w, own.x, own.z])
      const actual = poses[i], front = toolFront(actual, p.c, false)
      if (i === 0) expect(front - BUMPER).toBeGreaterThan(0.3)
      if (i >= 2)
        expect(dynamics(p.c, false, poses[i - 2], poses[i - 1], actual, 1 / 180, own.yaw).usage)
          .toBeLessThanOrEqual(1)
      nearest = Math.min(nearest, reachGap(own.x, own.z, own.yaw, front, [peer]))
      if (clearance(own, peer) < 0.001) {
        hit = true
        if (traffic === 'closing') expect(inside(actual, p.c.piece, false)).toBeTrue()
        break
      }
      progress = guard.advance(
        p, phase, now, 1 / 180, progress, drive + rate / 180, rate, own, pilot,
        () => camera.snapshot(now), false,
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
  const now = phase.start + 0.75, dt = 1 / 180
  const goal = phase.at(phase.approach!.stop), q = phase.at(now), prev = phase.at(now - dt)
  const own = {
    x: q[3], z: q[4], yaw: phase.yaw(now),
    vx: (q[3] - prev[3]) / dt, vz: (q[4] - prev[4]) / dt,
  }
  // This measured track is closing at 2.4 m/s with 3.2 m/s² of
  // inward acceleration. Its projected path still clears the wrist.
  const tracks = [{
    x: goal[3] - 2.2, z: goal[4] - 2.5, yaw: 0,
    vx: 2.5, vz: 1, ax: 2, az: 2.5, omega: 0,
    index: 0, seen: now - latency, uncertainty: 0.06,
  }]
  const guard = new ReachGuard()
  expect(toolFront(q, p.c, false) - BUMPER).toBeGreaterThan(0.6)
  const next = guard.advance(
    p, phase, now, dt, now, now + dt, 1, own, new Passing(p, now),
    () => ({ time: now, tracks, predict: forecast(tracks, now) }), false,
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
  let progress = from, deck = 0, reverse = 0
  for (let i = 0; i <= 306; i++) {
    const elapsed = i / 180, now = from + elapsed
    // The slide starts across the lane, then pushes the chassis back.
    const retreat = Math.max(0, elapsed - 0.8)
    const own = {
      x: start[3] - 0.6 * retreat, z: start[4] - 0.36 * elapsed,
      vx: retreat ? -0.6 : 0, vz: -0.36, yaw: 0,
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
      p, phase, now, 1 / 180, progress, from, 0, own, pilot,
      () => ({ time: now, tracks: [], predict: () => [] }), true,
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
  let progress = from, x = 0.9, vx = -1, supported = 0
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
      p, phase, now, 1 / 180, progress, from, 0, own, pilot,
      () => ({ time: now, tracks: [], predict: () => [] }), false,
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
      yaw: 0, vx: 0, vz: -speed, omega: 0,
      index: 0, seen: from - latency, uncertainty: 0.02,
    }
    let progress = from
    for (let i = 0; i < 36; i++) {
      const now = from + i / 180, s = drive.sample(now)
      const own = { x: s.q[3], z: s.q[4], yaw: s.yaw, vx: -s.speed, vz: 0 }
      const tracks = i === 0 ? [peer] : []
      progress = guard.advance(
        drive, phase, now, 1 / 180, progress, now + 1 / 180, 1, own, pilot,
        () => ({ time: now, tracks, predict: forecast(tracks, now) }), false,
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
    let progress = from, deck = 0
    for (let i = 0; i < 145; i++) {
      const t = i / 180
      const slide = turn ? Math.min(t, 0.25) : t
      const own = {
        x: -0.9, z: 2.1 - slide + (turn ? 2 * slide * slide : 0),
        yaw: 0, vx: 0, vz: turn ? -1 + 4 * slide : -1,
      }
      if (!i) expect(approachingRamp(own, 0)).toBeTrue()
      const arm = guard.clocks?.arm ?? progress
      if (turn) expect(arm).toBe(from)
      if (terrainPose(own.x, own.z, own.yaw).surface === 'charge station') {
        deck++
        expect(phase.at(arm).slice(0, 3)).toEqual(folded().slice(0, 3))
      }
      progress = guard.advance(
        p, phase, from + t, 1 / 180, progress, from, 0, own, pilot,
        () => ({ time: from + t, tracks: [], predict: () => [] }), false,
      )
    }
    if (turn) expect(deck).toBe(0)
    else expect(deck).toBeGreaterThan(20)
  }
})

// The player has let go. Vary only when a side impact reaches the dock,
// relative to the first nominal roller contact.
function chuteStrike(offset: number) {
  const config = { ...defaults, seed: 1414 }
  const dock = startingBase(config)
  const raw = plan(config, { ...dock, mode: 'cycle' })
  const at = raw.capture!.contact + offset
  const world: Forecast = (t) => [
    {
      x: dock.x - 0.87 + 3.6 * Math.min(t - at, 2),
      z: dock.z - 0.25,
      yaw: 0,
      vx: t - at < 2 ? 3.6 : 0,
      vz: 0,
    },
  ]
  let record!: Recording[]
  const from = at - 0.07
  const { plan: p, impacts } = checkRoute(raw, world, from, true, (r) => (record = r), cold)
  const hit = impacts!.first!.time
  expect(hit).toBeGreaterThan(p.feedStart)
  expect(hit).toBeLessThan(raw.grab)
  expect(p.feedStart).toBe(raw.feedStart)
  const played = workerPlayback(raw, record)
  const free = raw.unclaimed!(p.feedStart)
  let previous = p.sample(from)
  let peak = 0
  for (let i = 1; from + i / 180 <= Math.min(p.total, raw.grab + 0.5); i++) {
    const time = from + i / 180
    const s = p.sample(time)
    peak = Math.max(peak, p.forces(time).usage)
    if (time < p.capture!.contact) {
      const independent = free.at(time)
      for (const j of [0, 1, 2]) expect(s.cargo[j]).toBeCloseTo(independent.cargo[j], 8)
    }
    if (time < p.grab) expect(s.held).toBeFalse()
    expect(Math.hypot(...s.cargo.map((x, j) => x - previous.cargo[j]))).toBeLessThan(0.03)
    previous = s
  }
  expect(peak).toBeLessThanOrEqual(1.000001)
  for (const time of [p.total, raw.grab, hit + 0.3, raw.capture!.contact, hit, from]) {
    expect(played.sample(time).q).toEqual(p.sample(time).q)
    expect(played.sample(time).cargo).toEqual(p.sample(time).cargo)
    expect(played.sample(time).rollerAngle).toBe(p.sample(time).rollerAngle)
  }
  return { p, raw, hit, dock, free }
}

test('a shove before the bite clears the empty hand without freezing or replaying a released cone', () => {
  const { p, raw, hit, dock, free } = chuteStrike(-0.18)
  expect(hit).toBeLessThan(raw.capture!.contact)
  expect(p.missed).toBeTrue()
  expect(p.capture!.contact).toBe(Infinity)
  expect(p.grab).toBe(Infinity)
  expect(p.flight.scored).toBeFalse()
  expect(p.capture!.settled).toBeCloseTo(free.settled, 8)
  const end = p.sample(p.total)
  expect(Math.hypot(end.q[3] - dock.x, end.q[4] - dock.z)).toBeGreaterThan(2)
  expect(inside(end.q, p.c.piece, false)).toBeTrue()
  expect(end.held).toBeFalse()
  expect(end.cargo).toEqual(free.at(p.total).cargo)
})

for (const offset of [-0.11, 0.08]) {
  test(`a shove ${offset < 0 ? 'just before' : 'after'} roller contact seats the cone on the moving wrist`, () => {
    const { p, raw, hit, dock, free } = chuteStrike(offset)
    const touch = p.capture!.contact
    if (offset < 0) {
      expect(hit).toBeLessThan(touch)
      expect(touch).toBeLessThan(raw.capture!.contact - 0.005)
    } else {
      expect(hit).toBeGreaterThan(touch)
      expect(touch).toBe(raw.capture!.contact)
    }
    const bite = p.sample(touch)
    expect(rollerContact('cone', bite.q, bite.yaw, free.at(touch))).toBeDefined()
    expect(p.grab).toBeCloseTo(raw.grab, 8)
    const seated = p.sample(p.grab)
    expect(Math.hypot(seated.q[3] - dock.x, seated.q[4] - dock.z)).toBeGreaterThan(0.3)
    expect(seated.held).toBeTrue()
    const reach = seated.f.x - seated.q[3]
    expect(seated.cargo).toEqual([
      seated.q[3] + Math.cos(seated.yaw) * reach,
      seated.f.y,
      seated.q[4] + Math.sin(seated.yaw) * reach,
    ])
    expect(p.flight.scored).toBeTrue()
  })
}

for (const signal of [undefined, 1.88]) {
  const cue = signal === undefined ? 'at assignment' : 'on a later cue'
  test(`SF8 clears the rollers before a side strike with a cube thrown ${cue}`, () => {
    const traffic = new Traffic(true, zebraMatches[3], 5460)
    traffic.now = 149.42581568730938
    const previous = plan(
      { ...defaults, ...nodeInfo(2), seed: 1437400615, gap: 0.04230823664656689 },
      { x: 1.0768417633534333, z: -1.1176, yaw: 0, mode: 'score' },
    )
    const at = launchTime(previous)
    const raw = plan(
      {
        ...defaults,
        ...nodeInfo(16),
        piece: 'cube',
        distance: 0.8,
        seed: 2271680883,
        gap: 0.0034589111122820186,
      },
      { ...endBase(previous, at), mode: 'cycle', brake: departure(previous, at), signal },
    )
    const first = traffic.start(raw)
    let record!: Recording[]
    const { plan: p, impacts, stages } = checkRoute(first, traffic.world(), 0, true, (r) => (record = r))
    const played = workerPlayback(first, record)
    const hit = impacts!.first!
    expect(p.feedStart).toBeCloseTo(signal ?? 0, 8)
    expect(hit.index).toBe(4)
    expect(hit.impulse).toBeGreaterThan(30)
    expect(hit.time).toBeGreaterThan(raw.intakeStart)
    expect(hit.time).toBeLessThan(p.capture!.contact)
    const open = p.sample(hit.time - 0.95)
    expect(toolFront(open.q, p.c, false) - BUMPER).toBeGreaterThan(0.5)
    expect(inside(p.sample(hit.time).q, p.c.piece, false)).toBeTrue()
    // A single shove can span several commands. Check the exact impulse
    // times as well as sustained contact between impulses.
    const strikes = recordedStrikes(record, stages).map((s) => s.time)
    expect(strikes).toContain(hit.time)
    for (const t of strikes) {
      const s = p.sample(t)
      expect(inside(s.q, p.c.piece, s.held)).toBeTrue()
    }
    for (const t of [p.total, p.grab, p.capture!.contact, ...strikes, p.feedStart]) {
      const live = p.sample(t), replay = played.sample(t)
      expect(replay.q).toEqual(live.q)
      expect(replay.cargo).toEqual(live.cargo)
      expect(replay.held).toBe(live.held)
      expect(replay.rollerAngle).toBe(live.rollerAngle)
    }
    let deck = 0, nearest = Infinity, peak = 0
    for (let i = 0; i / 180 < p.total; i++) {
      const t = i / 180
      const s = p.sample(t)
      const frame = impacts!.sample(t)!
      if (terrainPose(s.q[3], s.q[4], s.yaw).surface === 'charge station') {
        deck++
        expect(s.q.slice(0, 3)).toEqual(folded().slice(0, 3))
      }
      if (
        (t >= hit.time && t <= hit.time + 0.3) ||
        frame.peers.some((peer) => clearance(frame.own, peer) < 0.001)
      )
        expect(inside(s.q, p.c.piece, s.held)).toBeTrue()
      const front = toolFront(s.q, p.c, s.held)
      nearest = Math.min(nearest, reachGap(s.q[3], s.q[4], s.yaw, front, frame.peers))
      peak = Math.max(peak, ...p.forces(t).arm.map((motor) => motor.usage))
    }
    expect(deck).toBeGreaterThan(100)
    expect(nearest).toBeGreaterThan(0)
    expect(peak).toBeLessThanOrEqual(1)
    expect(p.sample(p.grab).held).toBeTrue()
    expect(p.flight.scored).toBeTrue()
  }, 15000)
}

function sf4Crossing(shift: number, rearTuck = false) {
  const traffic = new Traffic(true, zebraMatches[1], 2075)
  traffic.now = 296.80892074399117 + shift
  const base = { x: 1.0649611487926707, z: 0.5588, yaw: 0 }
  const prior = plan(
    { ...defaults, ...nodeInfo(23), seed: 891394312, gap: 0.054188851207329414, toss: true },
    { ...base, mode: 'score' },
  )
  const at = launchTime(prior)
  const raw = plan(
    {
      ...defaults,
      ...nodeInfo(22),
      piece: 'cube',
      distance: 0.8,
      gap: 0.024626981546327087,
      seed: 3323190024,
      toss: true,
    },
    { ...endBase(prior, at), mode: 'cycle', brake: departure(prior, at) },
  )
  const board = new Match()
  for (let id = 0; id < 27; id++)
    if (![9, 11, 18, 19, 20, 22, 24, 25, 26].includes(id))
      board.scores.set(id, { ...defaults, ...nodeInfo(id) })
  // Prime the delayed camera with the preceding second at the previous dock.
  const camera = new Perception(1, { seed: 1, elapsed: 291.2596337944337 + shift, frames: [] })
  for (let i = 180; i > 0; i--)
    camera.record(-i / 180, { own: base, peers: traffic.replay.at(traffic.now - i / 180) })
  const initial = { camera: camera.memory(0), peers: [] }
  const first = traffic.start(raw, 0, board, true, initial.camera)
  let record!: Recording[]
  const { plan: p, impacts, stages } = checkRoute(
    first, traffic.world(), 0, true, (r) => (record = r), initial, board,
  )
  expect(p.feedStart).toBe(0)
  expect(impacts!.first!.impulse).toBeGreaterThan(50)
  const strikes = recordedStrikes(record, stages)
  checkContacts(impacts!, strikes, rearTuck)
  const touch = p.capture!.contact
  expect(touch).toBeGreaterThan(p.intakeStart)
  expect(touch).toBeLessThan(p.grab)
  const before = p.sample(touch - 0.001), bite = p.sample(touch)
  expect(rollerContact('cube', before.q, before.yaw, before)).toBeUndefined()
  expect(rollerContact('cube', bite.q, bite.yaw, bite)).toBeDefined()
  expect(bite.held).toBeFalse()
  expect(p.sample(p.grab).held).toBeTrue()
  return { p, strikes }
}

// The original cue crosses empty. Two camera frames later the loaded
// return also crosses. Check every supported tick on both routes.
for (const shift of [0.7, 0.8]) {
  test(`SF4 clears the crossing without an exposed load at ${shift} s`, () => {
    const { p } = sf4Crossing(shift)
    expect(p.settled).toBeLessThan(20)
    let empty = 0, loaded = 0
    for (let i = 0; i / 180 < p.settled; i++) {
      const s = p.sample(i / 180)
      if (terrainPose(s.q[3], s.q[4], s.yaw).surface !== 'charge station') continue
      if (s.held) loaded++
      else empty++
      expect(inside(s.q, p.c.piece, s.held)).toBeTrue()
      expect(s.q.slice(0, 3)).toEqual(folded().slice(0, 3))
    }
    expect(empty).toBeGreaterThan(100)
    if (shift === 0.8) expect(loaded).toBeGreaterThan(100)
    expect(p.flight.scored).toBeTrue()
  }, 15000)
}

test('SF4 retracts in time for a side strike on the way to the pickup', () => {
  // One frame after +0.7 s the opposite crossing reaches us before alignment.
  const { p, strikes } = sf4Crossing(0.75, true)
  const strike = strikes.find((s) => s.index === 4 && s.impulse > 50)!
  const approaching = p.sample(strike.time - 0.4)
  expect(approaching.phase.name).toBe('Approach')
  expect(approaching.speed).toBeGreaterThan(2)
  expect(toolFront(approaching.q, p.c, false) - BUMPER).toBeGreaterThan(0.1)
  for (let i = 0; i <= 36; i++) {
    const t = strike.time + i / 180
    const s = p.sample(t)
    expect(s.held).toBeFalse()
    expect(inside(s.q, p.c.piece, false)).toBeTrue()
    expect(p.forces(t).usage).toBeLessThanOrEqual(1.000001)
  }
}, 15000)

// Shift the recording and the odometry clock together.
function sf9Run(shift: number) {
  const traffic = new Traffic(true, zebraMatches[4], 3184)
  traffic.now = 41.7988343674305 + shift
  const base = { x: 1.1191021657665634, z: 1.6764, yaw: 0 }
  const previous = plan(
    {
      ...defaults,
      ...nodeInfo(7),
      piece: 'cube',
      distance: 0.8,
      seed: 115782735,
      gap: 0.00004783423343663476,
      toss: true,
    },
    { ...base, mode: 'score' },
  )
  const at = launchTime(previous)
  const raw = plan(
    { ...defaults, ...nodeInfo(6), seed: 3716723576, gap: 0.004763780637240083, toss: true },
    { ...endBase(previous, at), mode: 'cycle', brake: departure(previous, at) },
  )
  const board = new Match()
  for (const id of [8, 7]) board.scores.set(id, { ...defaults, ...nodeInfo(id) })
  const initial = {
    camera: { seed: 436, elapsed: 33.61775139352739 + shift, frames: [] },
    peers: [],
  }
  const first = traffic.start(raw, 0, board, true, initial.camera)
  let record!: Recording[]
  const { plan: p, impacts, stages } = checkRoute(
    first,
    traffic.world(),
    0,
    true,
    (r) => (record = r),
    initial,
    board,
  )
  expect(p.flight.scored).toBeTrue()
  expect(p.settled).toBeLessThan(20)
  return { p, raw, impacts: impacts!, strikes: recordedStrikes(record, stages) }
}

test('SF9 preserves the previous release stroke when a side bumper arrives mid-stow', () => {
  const { p, raw, impacts } = sf9Run(0)
  const hit = impacts.first!
  const stow = raw.req.brake!.phase
  expect(hit.index).toBe(4)
  expect(hit.impulse).toBeGreaterThan(30)
  expect(hit.time).toBeLessThan(stow.end)
  // This empty hand was already retracting at handoff. A bumper strike
  // cannot jump the wrist to the end of that motor-limited trajectory.
  let gap = Infinity
  for (let i = 0; i / 180 <= stow.end; i++) {
    const t = i / 180, s = p.sample(t)
    expect(s.held).toBeFalse()
    for (let j = 0; j < 3; j++) expect(s.q[j]).toBeCloseTo(stow.at(t)[j], 8)
    gap = Math.min(gap, reachGap(
      s.q[3], s.q[4], s.yaw, toolFront(s.q, p.c, false), impacts.sample(t)!.peers,
    ))
    expect(Math.max(...p.forces(t).arm.map((motor) => motor.usage))).toBeLessThanOrEqual(1)
    if (t >= hit.time + 0.1) expect(inside(s.q, p.c.piece, false)).toBeTrue()
  }
  expect(gap).toBeGreaterThan(0.1)
}, 15000)

// A detour can clip the deck corner, or a shove can push an open reach
// back from the grid. Locate each actual crossing on the wheel clock.
function sf9Ramp(shift: number) {
  const { p, impacts, strikes } = sf9Run(shift)
  checkContacts(impacts, strikes)
  let deck = 0, reverse = 0, entry = Infinity, deploy = Infinity, backing = 0
  for (let i = Math.ceil(p.grab * 180); i / 180 < p.drop; i++) {
    const s = p.sample(i / 180)
    if (terrainPose(s.q[3], s.q[4], s.yaw).surface !== 'charge station') continue
    entry = Math.min(entry, i / 180)
    deck++
    const retreat = impacts.sample(i / 180)!.own.vx < -0.5
    if (retreat) reverse++
    if (s.phase.name === 'Deploy') {
      deploy = Math.min(deploy, i / 180)
      if (retreat) backing++
    }
    expect(s.held).toBeTrue()
    expect(inside(s.q, p.c.piece, s.held)).toBeTrue()
    expect(s.q.slice(0, 3)).toEqual(folded().slice(0, 3))
  }
  return { p, entry, deck, reverse, deploy, backing, strikes }
}

function sf9FullCrossing(shift: number) {
  const { p, entry, deck, reverse } = sf9Ramp(shift)
  expect(deck).toBeGreaterThan(100)
  expect(reverse).toBeGreaterThan(30)
  return { p, entry }
}

// Keep the checked SF13 approach and its camera epoch. This peer starts
// at rest, then accelerates at 3 m/s² straight across the roller end.
// Only the delayed camera goes to the guard. The actual bumper and the
// unguarded stroke below are independent witnesses for the 40 cm check.
function alignedPickup(p: Plan, seed: number, elapsed: number) {
  const phase = p.phases.find((ph) => ph.name === 'Approach')!
  const stop = phase.approach!.stop, goal = phase.at(stop)
  const z = goal[4] + toolFront(goal, p.c, false) * Math.sin(phase.yaw(stop))
  const dt = 1 / 180
  for (const mode of ['closing', 'departing', 'unseen']) {
    const camera = new Perception(seed, { seed, elapsed, frames: [] })
    const pilot = new Passing(p, phase.start), guard = new ReachGuard()
    const poses: ReturnType<typeof phase.at>[] = []
    let progress = phase.start, close = 0, gap = Infinity, unguarded = Infinity
    for (let i = 0; i <= 360; i++) {
      const t = i / 180, now = phase.start + t
      const drive = Math.min(stop, now), q = phase.at(drive)
      const prev = phase.at(Math.min(stop, now - dt))
      const own = {
        x: q[3], z: q[4], yaw: phase.yaw(drive),
        vx: (q[3] - prev[3]) / dt, vz: (q[4] - prev[4]) / dt,
      }
      const age = Math.max(0, t - 0.5)
      const peer = {
        x: goal[3] - (mode === 'departing' ? 2.5 + 0.6 * t : 4.2 - 1.5 * age ** 2),
        z, yaw: 0, vx: mode === 'departing' ? -0.6 : 3 * age, vz: 0,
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
        expect(dynamics(p.c, false, poses[i - 2], poses[i - 1], actual, dt, own.yaw).usage)
          .toBeLessThanOrEqual(1)
      gap = Math.min(gap, reachGap(own.x, own.z, own.yaw, front, [peer]))
      const free = p.sample(now)
      unguarded = Math.min(unguarded, reachGap(
        own.x, own.z, own.yaw, toolFront(free.q, p.c, free.held), [peer],
      ))
      const separation = clearance(own, peer)
      if (i === 360) {
        expect(separation).toBeGreaterThan(0)
        expect(separation).toBeLessThan(0.03)
      }
      if (separation < 0.4) {
        close++
        expect(inside(poses[i - 1], p.c.piece, false)).toBeTrue()
        expect(inside(actual, p.c.piece, false)).toBeTrue()
      }
      progress = guard.advance(
        p, phase, now, dt, progress, Math.min(stop, now + dt), 1, own, pilot,
        () => camera.snapshot(now), false,
      )
    }
    if (mode === 'closing') {
      expect(close).toBeGreaterThan(15)
      expect(gap).toBeGreaterThan(0.4)
      expect(unguarded).toBeLessThan(-0.2)
    }
  }
}

test('SF13 withdraws before the rollers commit when a robot accelerates out of the loading zone', () => {
  const traffic = new Traffic(true, zebraMatches[7], 5460)
  traffic.now = 178.8495904054546
  const base = { x: 1.1127321376445753, z: -1.1176, yaw: 0 }
  const previous = plan(
    { ...defaults, ...nodeInfo(2), seed: 3380881582, gap: 0.006417862355424796, toss: true },
    { ...base, mode: 'score' },
  )
  const at = launchTime(previous)
  const raw = plan(
    {
      ...defaults,
      ...nodeInfo(16),
      piece: 'cube',
      seed: 3735556646,
      gap: 0.01991648026375591,
      distance: 0.8,
      toss: true,
    },
    { ...endBase(previous, at), mode: 'cycle', brake: departure(previous, at) },
  )
  const board = new Match()
  for (const id of [8, 7, 6, 4, 1, 5, 3, 0, 2])
    board.scores.set(id, { ...defaults, ...nodeInfo(id) })
  const initial = { camera: { seed: 2023, elapsed: 157.1946372788205, frames: [] }, peers: [] }
  const first = traffic.start(raw, 0, board, true, initial.camera)
  let record!: Recording[]
  const { plan: p, impacts, stages } = checkRoute(
    first,
    traffic.world(),
    0,
    true,
    (data) => (record = data),
    initial,
    board,
  )
  const view = p.estimateAt!(4.1)!
  const track = view.tracks.find((b) => b.index === 1)!
  expect(track.ax!).toBeGreaterThan(1.25)
  expect(toolFront(p.sample(4.1).q, p.c, false) - BUMPER).toBeGreaterThan(0.4)
  const hit = impacts!.first!
  expect(hit.index).toBe(1)
  expect(traffic.replay.teams[hit.index].team).toBe(870)
  expect(hit.impulse).toBeGreaterThan(100)
  expect(hit.time).toBeLessThan(p.capture!.contact)
  expect(hit.closing).toBeGreaterThan(3)
  checkContacts(impacts!, recordedStrikes(record, stages))

  // Find both crossings on the interpolated path, including the fraction
  // of the last physics tick before containment. Do not substitute the
  // nominal command for the wrist actually measured during withdrawal.
  function edge(reached: (t: number) => boolean) {
    let lo = 4.1, hi = hit.time
    expect(reached(lo)).toBeFalse()
    expect(reached(hi)).toBeTrue()
    for (let i = 0; i < 32; i++) {
      const t = (lo + hi) / 2
      if (reached(t)) hi = t
      else lo = t
    }
    return hi
  }
  const near = edge((t) => {
    const { own, peers } = impacts!.sample(t)!
    return clearance(own, peers[hit.index]) < 0.4
  })
  const safe = edge((t) => inside(p.sample(t).q, p.c.piece, false))
  expect(safe - near).toBeLessThan(framePeriod)
  expect(hit.time - safe).toBeGreaterThan(framePeriod)
  for (let i = 0; safe + i / 900 < hit.time; i++)
    expect(inside(p.sample(safe + i / 900).q, p.c.piece, false)).toBeTrue()
  expect(toolFront(p.sample(hit.time).q, p.c, false)).toBeLessThan(BUMPER - 0.05)

  // Only an empty, rising roller tip may still be outside as 870 closes.
  // Require a stationary base on carpet and space to every rotated peer.
  // Keep a thin rectangle at the boundary so reachGap cannot return
  // infinity merely because the last point is exactly inside.
  for (let i = 0; near < safe && i <= Math.ceil((safe - near) * 900); i++) {
    const t = Math.min(safe, near + i / 900)
    const { own, peers } = impacts!.sample(t)!
    const s = p.sample(t), prior = p.sample(t - 1 / 180)
    const front = toolFront(s.q, p.c, false)
    expect(s.phase.name).toBe('Approach')
    expect(s.held).toBeFalse()
    expect(s.speed).toBeLessThan(0.01)
    expect(terrainPose(own.x, own.z, own.yaw).surface).toBe('carpet')
    expect(Math.abs(s.f.ex - own.x) + 0.065).toBeLessThan(BUMPER)
    expect(Math.abs(s.f.wx - own.x) + 0.081).toBeLessThan(BUMPER)
    expect(s.f.my - 0.074).toBeGreaterThan(0.8)
    expect(s.f.my).toBeGreaterThan(prior.f.my)
    expect(front).toBeGreaterThan(BUMPER - 1e-6)
    expect(front - BUMPER).toBeLessThan(0.05)
    expect(front).toBeLessThan(toolFront(prior.q, p.c, false))
    for (const [j, b] of peers.entries())
      expect(clearance(own, b)).toBeGreaterThan(j === hit.index ? 0.2 : 0.4)
    const gap = reachGap(own.x, own.z, own.yaw, Math.max(front, BUMPER + 1e-6), peers)
    expect(Number.isFinite(gap)).toBeTrue()
    expect(gap).toBeGreaterThan(0.3)
  }

  let close = 0, deck = 0
  for (let i = 0; i / 180 < p.total; i++) {
    const t = i / 180, s = p.sample(t)
    if (terrainPose(s.q[3], s.q[4], s.yaw).surface === 'charge station') {
      deck++
      expect(s.q.slice(0, 3)).toEqual(folded().slice(0, 3))
    }
    const { own, peers } = impacts!.sample(t)!
    if ((t < near || t >= safe) && peers.some((b) => clearance(own, b) < 0.4))
      expect(inside(s.q, p.c.piece, s.held)).toBeTrue()
    if (t < 4 || t >= 6) continue
    expect(s.held).toBeFalse()
    expect(p.forces(t).usage).toBeLessThanOrEqual(1.000001)
    if (clearance(own, peers[hit.index]) < 0.4) close++
    if (t >= safe) expect(inside(s.q, p.c.piece, false)).toBeTrue()
    if (t >= hit.time - 0.65 && t <= hit.time)
      expect(toolFront(s.q, p.c, false)).toBeLessThan(toolFront(p.sample(t - 1 / 180).q, p.c, false))
  }
  expect(close).toBeGreaterThan(50)
  expect(deck).toBeGreaterThan(100)
  expect(p.feedStart).toBe(0)
  const strike = p.req.deflection!.hits[0]
  const { q, cargo } = p.sample(strike.time)
  expect(Math.hypot(cargo[0] - q[3], cargo[2] - q[4])).toBeGreaterThan(10)
  const hidden = record[0].reaction!.seen
  const blind = impacts!.sample(hidden)!
  const [cx, , cz] = p.sample(hidden).cargo
  expect(visible(blind, { x: cx, z: cz }, Math.hypot(cx - blind.own.x, cz - blind.own.z))).toBeFalse()
  expect(stages[1].start).toBeCloseTo(hidden + latency, 9)
  expect(record[0].reaction?.missing).toBeTrue()
  expect(record[0].reaction?.observed).toHaveLength(0)
  expect(stages[1].command.req.deflection).toBeUndefined()
  const seen = stages[1].start + record[1].reaction!.seen
  const frame = impacts!.sample(seen)!
  const [x, , z] = p.sample(seen).cargo
  expect(visible(frame, { x, z }, Math.hypot(x - frame.own.x, z - frame.own.z))).toBeTrue()
  expect(stages[2].start).toBeCloseTo(seen + latency, 9)
  expect(stages[2].command.req.deflection?.hits).toContainEqual(strike)
  const touch = p.capture!.contact
  const before = p.sample(touch - 0.001), bite = p.sample(touch)
  expect(rollerContact('cube', before.q, before.yaw, before)).toBeUndefined()
  expect(rollerContact('cube', bite.q, bite.yaw, bite)).toBeDefined()
  expect(bite.held).toBeFalse()
  expect(p.sample(p.grab).held).toBeTrue()
  expect(p.flight.scored).toBeTrue()
  alignedPickup(stages[2].command, initial.camera.seed, initial.camera.elapsed + stages[2].start)
}, 15000)

// Keep the original clock and side strike. With the loading lane clear
// the scoring drive stays on carpet and the hit arrives during stow.
test('SF9 finishes the release and clears the side strike at -0.7 s', () => {
  const { p, strikes } = sf9Ramp(-0.7)
  const hit = strikes.find((s) => s.index === 4 && s.impulse > 50 && s.time > p.drop)!
  expect(p.sample(hit.time).phase.name).toBe('Stow')
  expect(toolFront(p.sample(hit.time - 0.4).q, p.c, false) - BUMPER).toBeGreaterThan(0.5)
  for (let i = 0; hit.time + i / 180 < p.total; i++) {
    const s = p.sample(hit.time + i / 180)
    expect(s.held).toBeFalse()
    expect(inside(s.q, p.c.piece, false)).toBeTrue()
  }
}, 15000)

// Three quarters of a camera frame after -0.7 s, a second, reversing
// crossing during Deploy follows the initial loaded drive over the deck.
for (const shift of [-1.1, -0.6625]) {
  test(`SF9 stays protected through the station detour at ${shift} s`, () => {
    const { p, entry, deploy, backing, deck } = sf9Ramp(shift)
    expect(deck).toBeGreaterThan(100)
    expect(deploy).toBeLessThan(p.drop)
    expect(p.sample(deploy).phase.name).toBe('Deploy')
    if (shift === -1.1) expect(entry).toBe(deploy)
    else expect(backing).toBeGreaterThan(30)
    for (let i = 0; i <= 180; i++) {
      const s = p.sample(deploy - i / 180)
      expect(s.held).toBeTrue()
      expect(inside(s.q, p.c.piece, true)).toBeTrue()
    }
  }, 15000)
}

// Adjacent cues still exercise both long crossings and the open reach.
test('SF9 holds the arm in when a late detour crosses the station corner', () => {
  const { p, entry } = sf9FullCrossing(-1.12)
  expect(p.sample(entry).phase.name).toBe('Deploy')
  for (let i = 0; i <= 180; i++)
    expect(inside(p.sample(entry - i / 180).q, p.c.piece, true)).toBeTrue()
}, 15000)

test('SF9 retracts a loaded reach before a shove puts the chassis back on the ramp', () => {
  const { p, entry } = sf9FullCrossing(-0.675)
  expect(p.sample(entry).phase.name).toBe('Deploy')
  let open = 0
  for (let i = 0; i <= 180; i++) {
    const s = p.sample(entry - i / 180)
    expect(s.held).toBeTrue()
    open = Math.max(open, toolFront(s.q, p.c, true) - BUMPER)
    if (i <= 18) expect(inside(s.q, p.c.piece, true)).toBeTrue()
  }
  expect(open).toBeGreaterThan(0.25)
}, 15000)

// Replay a pickup from a known dock and camera clock without relying on
// how Auto chose to fill the preceding nodes.
function sf6Pickup(epoch: number, target: number, filled: number[]) {
  const traffic = new Traffic(true, zebraMatches[0], 2075)
  const elapsed = epoch - traffic.now
  traffic.now = epoch
  const node = nodeInfo(filled.at(-1)!)
  const base = { x: GRID - BUMPER, z: laneZ(node.section, node.col), yaw: 0 }
  const cfg = { ...defaults, piece: 'cube' as const, distance: 0.8, toss: true, seed: 0 }
  const prior = plan({ ...cfg, ...node }, { ...base, mode: 'score' })
  const at = launchTime(prior)
  const raw = plan(
    { ...cfg, ...nodeInfo(target) },
    { ...endBase(prior, at), mode: 'cycle', brake: departure(prior, at) },
  )
  const board = new Match()
  for (const id of filled) board.scores.set(id, { ...defaults, ...nodeInfo(id) })
  const initial = { camera: { seed: 0, elapsed, frames: [] }, peers: [] }
  const first = traffic.start(raw, 0, board, true, initial.camera)
  return checkRoute(first, traffic.world(), 0, true, undefined, initial, board)
}

test('SF6 finishes lifting before closing traffic reaches the pickup', () => {
  const run = sf6Pickup(51.58947625532349, 1, [8, 7, 6, 4])
  const p = run.plan
  const lift = p.phases.find((ph) => ph.name === 'Lift')!
  const rising = (lift.start + lift.end) / 2
  expect(p.sample(rising).held).toBeTrue()
  expect(p.sample(rising).cargo[1]).toBeGreaterThan(p.sample(p.grab).cargo[1] + 0.04)
  expect(p.sample(lift.end).phase.name).toBe('Tuck')
  const before = run.impacts!.sample(p.grab)!
  const after = run.impacts!.sample(lift.end)!
  expect(clearance(after.own, after.peers[0])).toBeLessThan(clearance(before.own, before.peers[0]) - 0.2)
  for (let i = 0; i <= 108; i++) {
    const t = rising + i / 180
    const s = p.sample(t)
    const gap = reachGap(
      s.q[3],
      s.q[4],
      s.yaw,
      toolFront(s.q, p.c, s.held),
      run.impacts!.sample(t)!.peers,
    )
    expect(gap).toBeGreaterThan(0.7)
  }
  expect(inside(p.sample(p.grab + 0.8).q, 'cube', true)).toBeTrue()
  expect(run.impacts!.first).toBeUndefined()
  expect(p.flight.scored).toBeTrue()
})

function sidestep(speed: number) {
  const cfg = { ...c, side: 1 as const, section: 1, distance: 0.8 }
  const site = plan(cfg, { mode: 'cycle' }).pick
  const raw = plan(cfg, { mode: 'cycle', x: site[3], z: site[4], yaw: 0 })
  const crossing: Forecast = (t) => [
    { x: site[3] + 1.12 + speed * (raw.grab + 0.82 - t), z: site[4] + 0.12, vx: -speed, vz: 0, yaw: 0 },
  ]
  const run = observedDrive(raw, crossing, raw.grab - 0.2, true)!
  const p = run.plan
  const start = p.sample(p.grab)
  expect(start.held).toBeTrue()
  const rising = p.sample(p.grab + 0.35)
  expect(rising.phase.name).toBe('Lift')
  expect(rising.cargo[1]).toBeGreaterThan(start.cargo[1] + 0.1)
  expect(Math.abs(rising.q[4] - start.q[4])).toBeGreaterThan(0.25)
  const folding = p.sample(p.grab + 0.65)
  expect(folding.phase.name).toBe('Tuck')
  expect(Math.abs(folding.q[4] - start.q[4])).toBeGreaterThan(0.7)
  let previous = start.q
  let direct = Infinity
  for (let i = 1; i <= 180; i++) {
    const t = p.grab + i / 180
    const s = p.sample(t)
    expect(s.held).toBeTrue()
    const a = raw.sample(t)
    direct = Math.min(
      direct,
      reachGap(a.q[3], a.q[4], a.yaw, toolFront(a.q, cfg, true), crossing(t)),
    )
    expect(
      reachGap(s.q[3], s.q[4], s.yaw, toolFront(s.q, cfg, true), run.sample(t)!.peers),
    ).toBeGreaterThan(0.2)
    const actualSpeed = 180 * Math.hypot(s.q[3] - previous[3], s.q[4] - previous[4])
    expect(actualSpeed).toBeLessThanOrEqual(BUMPER_EXIT_SPEED)
    expect(p.forces(t).usage).toBeLessThanOrEqual(1)
    previous = s.q
  }
  expect(direct).toBeLessThan(-0.4)
  expect(run.first).toBeUndefined()
  expect(p.flight.scored).toBeTrue()
}

test('a rapid crossing at grip gets a full sidestep while the secured cube lifts', () => sidestep(3.4))
test('a slower crossing at grip leaves room for the loaded rollers too', () => sidestep(2.05))

test('SF6 clears the empty rollers before 973 turns back and displaces the cube', () => {
  const { plan: p, impacts } = sf6Pickup(
    230.79907836627157,
    10,
    [8, 7, 6, 4, 16, 1, 15, 17, 5, 3, 14, 0, 2, 25, 13, 12, 26, 24],
  )
  const open = p.sample(4.9)
  const exposed = toolFront(open.q, p.c, false)
  expect(exposed - BUMPER).toBeGreaterThan(0.7)
  expect(impacts!.sample(4.5)!.peers[0].vx).toBeLessThan(0)
  expect(impacts!.sample(5.4)!.peers[0].vx).toBeGreaterThan(1)
  const hit = impacts!.first!
  expect(hit.index).toBe(0)
  expect(hit.time).toBeLessThan(p.capture!.contact)
  let closest = Infinity, unguarded = Infinity, near = 0
  for (let i = 0; i <= 360; i++) {
    const t = 4.5 + i / 180
    const s = p.sample(t)
    const { peers, own } = impacts!.sample(t)!
    const front = toolFront(s.q, p.c, s.held)
    closest = Math.min(closest, reachGap(s.q[3], s.q[4], s.yaw, front, peers))
    unguarded = Math.min(unguarded, reachGap(s.q[3], s.q[4], s.yaw, exposed, [peers[0]]))
    if (clearance(own, peers[0]) < 0.4) {
      near++
      expect(inside(s.q, p.c.piece, false)).toBeTrue()
    }
    expect(s.held).toBeFalse()
  }
  expect(near).toBeGreaterThan(100)
  expect(unguarded).toBeLessThan(-0.4)
  expect(closest).toBeGreaterThan(0.3)
  expect(p.sample(p.grab).held).toBeTrue()
  expect(p.flight.scored).toBeTrue()
}, 15000)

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
  expect(body).toBeGreaterThan(0.3)
  expect(original).toBeLessThan(-0.07)
  expect(guarded).toBeGreaterThan(0.15)
  expect(reverse).toBeGreaterThan(0.1)
  expect(peak).toBeLessThan(1)
  expect(active.last).toBeUndefined()
  expect(active.plan.grab).toBeGreaterThan(1.15)
  expect(active.plan.grab).toBeLessThan(3)
  expect(active.plan.sample(active.plan.grab).held).toBeTrue()
  expect(active.plan.sample(active.plan.grab).q).toEqual(parked.sample(parked.grab).q)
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
  expect(after.plan.sample(after.plan.grab).held).toBeTrue()
  expect(after.plan.grab).toBeLessThan(active.plan.grab)
})

test('a clear crossing keeps the original early shoulder and exact pickup time', () => {
  const clear = observedDrive(drive, () => [{ x: -11, z: 4, yaw: 0, vx: 0, vz: 0 }])!
  expect(clear.plan.grab).toBeCloseTo(drive.grab, 10)
  const approach = drive.phases.find((ph) => ph.name === 'Approach')!
  let out = 0
  for (let t = approach.start; t < approach.approach!.stop; t += 0.01) {
    const actual = clear.plan.sample(t),
      expected = drive.sample(t)
    for (let j = 0; j < 3; j++) expect(actual.q[j]).toBeCloseTo(expected.q[j], 8)
    if (toolFront(actual.q, c, false) > BUMPER)
      out = Math.max(out, Math.hypot(x - actual.q[3], z - actual.q[4]))
  }
  expect(out).toBeGreaterThan(1)
})
