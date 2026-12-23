import { expect, test } from 'bun:test'
import { clearance, otherHalf } from '../src/2023/avoidance'
import { LiveContact, observedDrive, restoreContact, type ContactData } from '../src/2023/contacts'
import { DockTracker } from '../src/2023/contactTracking'
import { Driver } from '../src/2023/drive'
import { BumperRoll } from '../src/2023/glance'
import { idOf, Match } from '../src/2023/match'
import {
  BUMPER,
  GRID,
  defaults,
  DRIVE_ACCEL,
  DRIVE_SPEED,
  extent,
  inside,
  plan,
  startingBase,
} from '../src/2023/motion'
import { fieldClear } from '../src/2023/navigation'
import { decisionPeriod, latency, Perception, type Estimate } from '../src/2023/perception'
import { weights } from '../src/2023/physics'
import { checkRoute, restoreRun, type Recording } from '../src/2023/rejoin'
import { Traffic } from '../src/2023/traffic'
import { packContact, unpackContact } from '../src/2023/trafficWorker'
import { zebraMatches } from '../src/2023/zebra'

const width = BUMPER + otherHalf
const step = 1 / 180

test('a single graze, centered shove, brake, reversal and blocked exit never command a roll', () => {
  const own = { x: -6, z: 1, yaw: 0, vx: 2, vz: 0 }
  const hit = { x: 0.1, z: BUMPER, yaw: 0, impulse: 25, vx: 2, vz: 1, dx: 0.1, dz: 0.47 }
  const drive = { vx: 3, vz: 2 }
  const roll = new BumperRoll()
  roll.record(step, hit)
  expect(roll.steer(own, drive)).toEqual(drive)
  const pressure = { ...hit, impulse: 1, dx: 0, dz: 0.018 }
  for (let i = 0; i < 3; i++) roll.record(step, pressure)
  expect(roll.steer(own, drive)).toEqual(drive)
  roll.record(step, pressure)
  const aim = roll.steer(own, drive)
  expect(aim.vx).toBeGreaterThan(own.vx)
  expect(aim.vz).toBeLessThan(0)
  const limited = roll.steer(own, { ...drive, omega: 1.2 }, 2.5)
  expect(Math.hypot(limited.vx, limited.vz)).toBeCloseTo(2.5, 9)
  expect(limited.omega).toBe(1.2)
  for (const goal of [
    { vx: 0, vz: 0 },
    { vx: -2, vz: 1 },
    { vx: 2, vz: -2 },
  ])
    expect(roll.steer(own, goal)).toEqual(goal)
  expect(roll.steer({ ...own, x: 1 }, drive)).toEqual(drive)
  for (let i = 0; i < 16; i++) roll.record(step)
  expect(roll.steer(own, drive)).toEqual(drive)
  for (let i = 0; i < 8; i++) roll.record(step, { ...hit, vx: 0 })
  expect(roll.steer(own, drive)).toEqual(drive)
})

// Turning this far within a tick would throw a cone, so carry a cube to the low row.
function loaded(col = 2) {
  return plan(
    { ...defaults, seed: 1, piece: 'cube', row: 2, section: 1, col },
    { mode: 'score', x: -7.9, z: 2.13, yaw: 0 },
  )
}

test('Auto corrects a heading shove while driving, with the reach on its own clock', () => {
  const corner = loaded()
  const a = corner.sample(corner.deploy - step / 2).q
  const b = corner.sample(corner.deploy + step / 2).q
  const vx = (b[3] - a[3]) / step
  const vz = (b[4] - a[4]) / step
  expect(vx).toBeGreaterThan(3)
  // Repeat the same measured twist one cone column inward. Only the
  // original line sweeps a rotated bumper through the tip of the divider.
  for (const raw of [corner, loaded(0)]) {
    const from = raw.deploy
    const { q, yaw } = raw.sample(from)
    for (const side of [-1, 1]) {
      const own = {
        x: q[3],
        z: q[4],
        yaw: yaw + 0.65 * side,
        vx,
        vz,
        omega: 0.4 * side,
        half: BUMPER,
        mass: weights(raw.c, true).reduce((a, b) => a + b),
      }
      let data!: ContactData
      const run = observedDrive(
        raw,
        () => [],
        from,
        true,
        (d) => (data = d),
        {
          camera: new Perception(1).memory(0),
          peers: [],
          own,
        },
      )!
      expect(run.first).toBeUndefined()
      const hit = data.frames.slice(0, 73).findIndex((f) => f.motor)
      if (raw === corner) {
        expect(hit).toBeGreaterThan(0)
        const { own: at, motor } = data.frames[hit]
        // The lower tip of the divider touches a different bumper face
        // for each sign. Project onto its normal, allowing one tick of slide.
        const dx = -0.411 - at.x,
          dz = 2.739 - at.z
        const c = Math.cos(at.yaw),
          s = Math.sin(at.yaw)
        const gap = (side > 0 ? c * dx + s * dz : c * dz - s * dx) - BUMPER
        expect(gap).toBeGreaterThanOrEqual(-1e-8)
        expect(gap).toBeLessThan(DRIVE_SPEED * step)
        expect(motor!.vx - at.vx).toBeGreaterThan(1)
      } else {
        expect(hit).toBe(-1)
      }
      let drive = from
      for (let i = 1; i <= 72; i++) {
        const time = from + i * step
        const s = run.plan.sample(time)
        const clocks = run.plan.observedAt!(time)
        // A real wall impulse can leave the chassis behind the reference.
        // A heading error alone must not pause the drive to wait for the arm.
        if (raw !== corner || i <= hit)
          expect(clocks.drive! - from).toBeGreaterThan(0.97 * i * step)
        expect(clocks.drive!).toBeGreaterThanOrEqual(drive)
        drive = clocks.drive!
        expect(run.plan.estimateAt!(time)!.tracks).toHaveLength(0)
        expect(inside(s.q, raw.c.piece, true)).toBeTrue()
        expect(run.sample(time)!.own.vx).toBeGreaterThan(1)
        const f = data.frames[i]
        if (raw !== corner) expect(fieldClear(f.own.x, f.own.z, extent(f.own.yaw))).toBeTrue()
        const prior = data.frames[i - 1].own
        const motor = f.motor ?? f.own
        expect(Math.hypot(motor.vx - prior.vx, motor.vz - prior.vz)).toBeLessThanOrEqual(
          DRIVE_ACCEL * step + 1e-8,
        )
        expect(Math.abs(motor.omega - prior.omega)).toBeLessThanOrEqual(8 * step + 1e-8)
        expect(Math.hypot(f.own.x - prior.x, f.own.z - prior.z)).toBeLessThanOrEqual(
          DRIVE_SPEED * step,
        )
        expect(run.plan.forces(time - step / 2).usage).toBeLessThanOrEqual(1.000001)
      }
      const recovery = from + Math.max(0, hit) * step
      expect(run.sample(recovery + 0.4)!.own.x - own.x).toBeGreaterThan(1)
      expect(Math.abs(run.sample(from + 0.8)!.own.yaw)).toBeLessThan(0.06)
      expect(run.aligned).toBeTrue()
      expect(run.plan.sample(run.plan.drop).q).toEqual(raw.sample(raw.drop).q)
      expect(run.plan.flight.scored).toBeTrue()
    }
  }
})

test('a corner escape leaves turning space and yields to another robot crossing behind', () => {
  const goal = { x: 1.08, z: 2.2352, yaw: 0, vx: 0, vz: 0, omega: 0, mass: 52, half: BUMPER }
  const own = { ...goal, x: 0.98, z: 2.14, yaw: 1.13 }
  const tracker = new DockTracker()
  const view: Estimate = { time: 0, tracks: [], predict: () => [] }
  const retreat = tracker.turnSpace(own, goal, view)!
  expect(retreat.x).toBeLessThan(own.x)
  expect(fieldClear(retreat.x, retreat.z, BUMPER * Math.SQRT2)).toBeTrue()
  expect(tracker.turnSpace({ ...own, x: 0 }, goal, view)).toBeUndefined()
  const peer = {
    ...goal,
    x: -0.25,
    z: 2.05,
    vx: 3,
    half: otherHalf,
    index: 0,
    seen: 0,
    uncertainty: 0.05,
  }
  const crossing = {
    time: 0.1,
    tracks: [peer],
    predict: (t: number) => [{ ...peer, x: peer.x + (t - 0.1) * peer.vx }],
  }
  expect(clearance(own, peer)).toBeGreaterThan(0.1)
  expect(tracker.turnSpace(own, goal, crossing)).toBeUndefined()
})

// Moments of recorded matches in which a robot catches 1414's corner on its way
// to the grid.
const corners = {
  turned: { match: 'sf8m1', team: 5460, now: 104.71, seed: 7, z: undefined },
  pinned: { match: 'sf9m1', team: 1746, now: 34, seed: 1596, z: 1.1176 },
}
function caughtCorner({ match, team, now, seed, z }: (typeof corners)[keyof typeof corners]) {
  const c = { ...defaults, seed, toss: true }
  const board = new Match()
  const traffic = new Traffic(
    true,
    zebraMatches.find((m) => m.match.endsWith(match))!,
    team,
  )
  traffic.now = now
  const from = z === undefined ? startingBase(c) : { x: GRID - BUMPER, z, yaw: 0 }
  const raw = board.auto(c, from)!
  const first = traffic.start(raw, 0, board)
  let records!: Recording[]
  const {
    plan: p,
    stages,
    impacts,
  } = checkRoute(first, traffic.world(), 0, true, (r) => (records = r), undefined, board)
  expect(impacts!.aligned).toBeTrue()
  expect(p.flight.scored).toBeTrue()
  // Shoving through the middle can also push a staged piece into the low row.
  expect(board.projected(p).scores.has(idOf(p.c))).toBeTrue()
  expect(p.sample(p.driveStart).held).toBeTrue()
  expect(p.sample(p.free).held).toBeFalse()
  let rotating = 0,
    turned = 0
  for (let i = 0; i / 180 < p.drop; i++) {
    const t = i / 180
    const b = impacts!.sample(t)!.own
    if (t >= p.driveStart) expect(p.sample(t).held).toBeTrue()
    if (t < Math.max(p.driveStart, impacts!.first!.time) || Math.abs(b.yaw) < 0.35) continue
    expect(inside(p.sample(t).q, p.c.piece, true)).toBeTrue()
    expect(fieldClear(b.x, b.z, extent(b.yaw) - 0.002)).toBeTrue()
    if (Math.abs(b.omega) > 0.6 && Math.hypot(b.vx, b.vz) > 0.6) rotating++
    turned = Math.max(turned, Math.abs(b.yaw))
  }
  expect(p.sample(p.drop).yaw).toBeCloseTo(0, 6)
  return { board, traffic, first, raw, p, stages, impacts: impacts!, records, turned, rotating }
}

test('1414 frees a caught corner, rotates on the move and finishes at the same grid node', () => {
  const { raw, p, stages, impacts, turned, rotating } = caughtCorner(corners.turned)
  expect(impacts.first!.impulse).toBeGreaterThan(25)
  expect(p.settled).toBeLessThan(17)
  expect(turned).toBeGreaterThan(1)
  expect(rotating).toBeGreaterThan(20)
  expect(stages).toHaveLength(1)
  expect(idOf(p.c)).toBe(idOf(raw.c))
})

test('1414 leaves a sustained pin for an open bay without losing the grip or restarting', () => {
  const { board, traffic, first, raw, p, stages, impacts, records } = caughtCorner(corners.pinned)
  const prior = stages[0]
  const cut = prior.plan.total
  const index = impacts.first!.index
  expect(cut).toBeGreaterThan(impacts.first!.time + 4 * decisionPeriod)
  // A stall alone is not a camera reading. Check both the physical pin
  // and the delayed, stationary observation through the last decisions.
  for (let i = 0; i <= 4; i++) {
    const t = cut - i * decisionPeriod
    const { own, peers } = prior.response!.sample(t)!
    const view = prior.plan.estimateAt!(t)!
    const track = view.tracks.find((b) => b.index === index)!
    expect(clearance(own, peers[index])).toBeLessThan(0.02)
    expect(track?.stationary).toBeDefined()
    expect(track.seen).toBeLessThanOrEqual(view.time - latency)
    expect(clearance(own, track.stationary!)).toBeLessThan(0.1)
  }
  // Holding the original destination keeps the same measured approach,
  // then stays pinned for longer and finishes later.
  const fixed = checkRoute(first, traffic.world())
  expect(fixed.stages).toHaveLength(1)
  expect(idOf(fixed.plan.c)).toBe(idOf(raw.c))
  expect(fixed.plan.sample(cut - step).q).toEqual(p.sample(cut - step).q)
  const later = fixed.impacts!.sample(cut + 0.5)!
  expect(clearance(later.own, later.peers[index])).toBeLessThan(0.02)
  expect(board.projected(fixed.plan).scores.has(idOf(raw.c))).toBeTrue()
  expect(p.settled).toBeLessThan(fixed.plan.settled)
  expect(idOf(p.c)).not.toBe(idOf(raw.c))
  expect(board.scores.has(idOf(p.c))).toBeFalse()
  const packed = records.map(({ contact, ...item }) => ({
    ...item,
    contact: contact && packContact(contact),
  }))
  const replay = restoreRun(
    first,
    structuredClone(packed).map(({ contact, ...item }) => ({
      ...item,
      contact: contact && unpackContact(contact),
    })),
  )
  for (let i = 1; i < stages.length; i++) {
    const { start, plan: next, command, response } = stages[i]
    const prev = stages[i - 1]
    const end = prev.plan.sample(prev.plan.total)
    const begin = next.sample(0)
    // The first change selects a new bay. Only a fresh passage across
    // the deck can justify a second command to that same bay.
    expect(idOf(command.c)).toBe(idOf(p.c))
    if (i > 1) {
      expect(prev.command.req.lanes?.Drive).not.toBe(4)
      expect(command.req.lanes?.Drive).toBe(4)
    }
    expect(records[i].contact!.strikes).toHaveLength(0)
    expect(board.projected(prev.plan).scores.has(idOf(prev.plan.c))).toBeFalse()
    expect(command.c.seed).toBe(raw.c.seed)
    expect(begin.q).toEqual(end.q)
    expect(begin.yaw).toBe(end.yaw)
    expect(begin.held && end.held).toBeTrue()
    expect(begin.cargo).toEqual(end.cargo)
    expect(response!.sample(0)!.own).toEqual(prev.response!.sample(prev.plan.total)!.own)
    expect(next.historyAt!(0)).toEqual(prev.plan.historyAt!(prev.plan.total))
    for (const t of [start + decisionPeriod, start, start - step / 2]) {
      expect(replay.plan.sample(t).q).toEqual(p.sample(t).q)
      expect(replay.plan.sample(t).cargo).toEqual(p.sample(t).cargo)
      expect(replay.impacts!.sample(t)).toEqual(impacts.sample(t))
    }
  }
  expect(replay.plan.settled).toBe(p.settled)
  expect(board.projected(replay.plan).scores).toEqual(board.projected(p).scores)
}, 15000)

test('Live holds field heading through a shove and yields to deliberate turns', () => {
  const start = 3.02
  for (const side of [-1, 1]) {
    const driver = new Driver()
    driver.pose = { x: -8.1, z: 2.35, yaw: start }
    driver.held = true
    const keys = new Set(['KeyD'])
    const advance = () =>
      driver.step(
        defaults,
        keys,
        1 / 60,
        () => [],
        () => {},
      )
    for (let i = 0; i < 22; i++) advance()
    const before = driver.pose.x
    driver.pose.yaw += side * 0.6
    driver.twist.omega = side * 0.4
    for (let i = 0; i < 60; i++) {
      advance()
      expect(driver.twist.vx).toBeGreaterThan(2)
      expect(driver.wheels.every((w) => w.usage <= 1.000001)).toBeTrue()
    }
    const error = () =>
      Math.atan2(Math.sin(driver.pose.yaw - start), Math.cos(driver.pose.yaw - start))
    expect(Math.abs(error())).toBeLessThan(0.05)
    expect(driver.pose.x - before).toBeGreaterThan(3.5)
    keys.delete('KeyD')
    keys.add(side > 0 ? 'KeyE' : 'KeyQ')
    for (let i = 0; i < 28; i++) advance()
    expect(error() * side).toBeGreaterThan(0.3)
  }
})

test('Auto responds to sustained side pressure before camera latency and preserves the physical hit', () => {
  const raw = loaded()
  const from = 1
  const { q } = raw.sample(from)
  for (const side of [-1, 1]) {
    const at = (time: number) => [
      {
        x: q[3] + 0.55 + 0.2 * (time - from),
        z: q[4] + side * (width + 0.025 - 2 * (time - from)),
        yaw: 0,
        vx: 0.2,
        vz: -2 * side,
      },
    ]
    function run(assist: boolean) {
      let data!: ContactData
      const initial = { camera: new Perception(1).memory(0), peers: [] }
      const replay = observedDrive(raw, at, from, assist, (d) => (data = d), initial, from + 0.65)!
      const first = data.frames.findIndex((f) => f.last)
      const window = data.frames.slice(first, first + 91)
      const contact = window.filter((f) => clearance(f.own, f.peers[0]) < 0.02).length
      return { replay, data, contact, first, window }
    }
    const direct = run(false),
      helped = run(true)
    expect(helped.replay.first).toEqual(direct.replay.first)
    expect(helped.replay.first!.impulse).toBeGreaterThan(30)
    expect(helped.window[0]).toEqual(direct.window[0])
    // Both drivers still have an empty camera history at this point.
    const early = Math.floor((from + latency - helped.replay.first!.time) / step) - 1
    expect(helped.window[early].own.vx).toBeGreaterThan(direct.window[early].own.vx)
    expect(helped.window[90].own.x).toBeGreaterThan(direct.window[90].own.x + 0.1)
    expect(helped.contact).toBeLessThan(direct.contact - 8)
    for (const [i, f] of helped.data.frames.entries()) {
      const b = f.own
      expect(fieldClear(b.x, b.z, extent(b.yaw))).toBeTrue()
      expect(clearance(b, f.peers[0])).toBeGreaterThan(-0.002)
      expect(inside(helped.replay.plan.sample(from + i * step).q, raw.c.piece, true)).toBeTrue()
      if (!i) continue
      const prev = helped.data.frames[i - 1].own
      const motor = f.motor ?? b
      expect(Math.hypot(motor.vx - prev.vx, motor.vz - prev.vz)).toBeLessThanOrEqual(
        DRIVE_ACCEL * step + 1e-8,
      )
      expect(Math.abs(motor.omega - prev.omega)).toBeLessThanOrEqual(8 * step + 1e-8)
    }
    const replay = restoreContact(raw, unpackContact(structuredClone(packContact(helped.data))))
    for (const t of [helped.replay.first!.time, from + 0.071, from + 0.47]) {
      expect(replay.sample(t)).toEqual(helped.replay.sample(t))
      expect(replay.plan.forces(t)).toEqual(helped.replay.plan.forces(t))
    }
  }
})

test('continued bumper pressure cannot initiate a roll with a loaded arm out', () => {
  const raw = loaded()
  let from = raw.deploy
  while (from < raw.drop && inside(raw.sample(from).q, raw.c.piece, true)) from += step
  from += 0.06
  expect(from + 0.068).toBeLessThan(raw.drop)
  const { q } = raw.sample(from)
  const at = (t: number) => [
    {
      x: q[3] + 0.45 + 0.2 * (t - from),
      z: q[4] - width - 0.02 + 2 * (t - from),
      yaw: 0,
      vx: 0.2,
      vz: 2,
    },
  ]
  function run(assist: boolean) {
    let data!: ContactData
    const initial = { camera: new Perception(1).memory(0), peers: [] }
    const replay = observedDrive(raw, at, from, assist, (d) => (data = d), initial, from + 0.068)!
    return { replay, data }
  }
  const direct = run(false),
    helped = run(true)
  expect(helped.replay.first!.impulse).toBeGreaterThan(20)
  expect(helped.data.frames.filter((f) => f.motor).length).toBeGreaterThan(6)
  // No camera exposure has arrived yet. Arm protection may change the
  // joint clock, but both chassis should still apply the same traction.
  for (const [i, f] of helped.data.frames.entries()) {
    const s = helped.replay.plan.sample(from + i * step)
    expect(s.held).toBeTrue()
    expect(inside(s.q, raw.c.piece, true)).toBeFalse()
    const reference = direct.data.frames[i].own
    expect(f.own.vx).toBeCloseTo(reference.vx, 6)
    expect(f.own.vz).toBeCloseTo(reference.vz, 6)
  }
})

test('Live steers through a graze with normal motor limits and leaves head-on collisions alone', () => {
  // With no camera tracks, both pilots request the same stick velocity.
  // Only measured contact can change the next motor request.
  function run(assist: boolean, side: number) {
    const d = new Driver(),
      world = new LiveContact()
    d.pose = { x: -7.85, z: 0.2, yaw: 0 }
    d.twist = { vx: 1.5, vz: 0.3 * side, omega: 0 }
    d.held = true
    const at = (t: number) => [
      {
        x: -7.85 + (side ? 0.55 + 0.2 * t : width + 0.06),
        z: 0.2 + side * (width + 0.06 - 2 * t),
        yaw: 0,
        vx: side ? 0.2 : 0,
        vz: -2 * side,
      },
    ]
    let previous = d.twist
    let first: typeof world.last
    let push = 0
    const keys = new Set(['KeyD'])
    for (let i = 0; i < 42; i++) {
      d.step(defaults, keys, 1 / 60, assist ? () => [] : undefined, (elapsed, dt) => {
        const motor = d.twist
        expect(Math.hypot(motor.vx - previous.vx, motor.vz - previous.vz)).toBeLessThanOrEqual(
          DRIVE_ACCEL * dt + 1e-8,
        )
        expect(Math.hypot(motor.vx, motor.vz)).toBeLessThanOrEqual(DRIVE_SPEED)
        expect(d.wheels.every((w) => w.usage <= 1.000001)).toBeTrue()
        world.advance(d, defaults, at, i / 60 + elapsed, dt)
        if (first) push += Math.hypot(d.twist.vx - motor.vx, d.twist.vz - motor.vz)
        first ??= world.last
        previous = d.twist
      })
    }
    const result = {
      first,
      push,
      x: d.pose.x,
      z: d.pose.z,
      speed: Math.hypot(d.twist.vx, d.twist.vz),
    }
    d.step(
      defaults,
      new Set(),
      step,
      () => [],
      () => {},
    )
    expect(d.roll).toBeUndefined()
    return result
  }
  for (const side of [-1, 1]) {
    const a = run(false, side),
      b = run(true, side)
    expect(b.first).toEqual(a.first)
    expect(b.first!.impulse).toBeGreaterThan(20)
    expect(b.push).toBeLessThan(a.push * 0.9)
    expect(b.x).toBeGreaterThan(a.x)
  }
  expect(run(true, 0)).toEqual(run(false, 0))
})
