import { expect, test } from 'bun:test'
import { clearance, rollerGap } from './approachGeometry'
import { cleanDrive } from '../tools/armTiming'
import { toolFront } from '../src/2023/approach'
import { otherHalf } from '../src/2023/avoidance'
import { Compliance } from '../src/2023/compliance'
import { observedDrive, restoreContact, type ContactData } from '../src/2023/contacts'
import { BUMPER, jointTime, type Pose } from '../src/2023/motion'
import { Passing } from '../src/2023/passing'
import { dynamics } from '../src/2023/physics'
import { PieceField, slice } from '../src/2023/pieceField'
import { ReachGuard } from '../src/2023/reachGuard'
import { checkRoute } from '../src/2023/rejoin'
import { packContact, unpackContact } from '../src/2023/trafficWorker'
import { keeper } from './soloDrive'

const { abs, cos, hypot, sin } = Math
const seed = 1
const { prior, handoff, next } = cleanDrive(seed, 0, true, true)
/** When the rollers first touch a cube that nothing has moved yet. */
function touchTime(p: typeof next) {
  for (let t = p.intakeStart; t < p.grab; t += 1e-3) {
    const s = p.sample(t)
    if (rollerGap(s.q, s.yaw, p.sample(p.intakeStart)) <= 0) return t
  }
  throw Error('The hand never reaches the cube')
}

test('the extended wrist clears the cube until the hand comes down on it', () => {
  const p = checkRoute(next, () => []).plan
  const flex = new Compliance(seed)
  flex.at(prior, handoff)
  flex.handoff(prior, handoff, p)
  const start = p.phases.find((ph) => ph.name === 'Approach')!.start
  const end = p.intakeStart
  const bite = touchTime(p)
  const entry = p.sample(end)
  const parked = p.sample(end).cargo
  const called = p.incoming!.at(p.incoming!.duration).cargo
  // Nothing touched the throw, so the cube lies where it was expected.
  for (let i = 0; i < 3; i++) expect(parked[i]).toBeCloseTo(called[i], 6)
  const landed = p.feedStart + p.incoming!.duration + slice
  expect(landed).toBeLessThan(end - 0.5)
  let closest = Infinity,
    peak = 0,
    rate = 0
  // Original 180 Hz clock plus half-ticks. Bounds include the final
  // fraction of a tick, where the assist clock can differ from the plan.
  const hz = 360
  let before = p.sample(start)
  for (let i = Math.floor(start * hz) + 1; i <= Math.ceil(end * hz); i++) {
    const t = Math.min(end, i / hz),
      s = p.sample(t)
    expect(s.held).toBeFalse()
    expect(s.insertion).toBe(0)
    if (t > landed) {
      for (let j = 0; j < 3; j++) expect(s.cargo[j]).toBeCloseTo(parked[j], 6)
      const [x, y, z, w] = s.rotation
      const up = [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)]
      expect(Math.max(...up.map(abs))).toBeGreaterThan(0.9999)
    }
    closest = Math.min(closest, clearance(p, t, flex))
    if (t >= end - 0.3) {
      const front = toolFront(s.q, p.c, false) - BUMPER
      expect(front).toBeGreaterThan(0.9 * (toolFront(entry.q, p.c, false) - BUMPER))
    }
    if (t >= end - 0.05) {
      expect(s.f.mx - s.q[3]).toBeCloseTo(entry.f.mx - entry.q[3], 3)
      expect(s.f.pitch).toBeCloseTo(entry.f.pitch, 0)
    }
    for (const [j, max] of [78, 290, 510].entries())
      rate = Math.max(rate, (hz * abs(s.q[j] - before.q[j])) / max)
    peak = Math.max(peak, p.forces(t).usage)
    before = s
  }
  expect(closest).toBeGreaterThan(0)
  expect(rate).toBeLessThanOrEqual(1)
  expect(peak).toBeLessThanOrEqual(1)
  expect(p.sample(end - 0.3).speed).toBeGreaterThan(0.5)
  // The wheels are already up to speed when the treads reach the vinyl.
  expect(p.sample(end - 0.1).rollerAngle).not.toBe(p.sample(end - 0.2).rollerAngle)
  expect(bite).toBeWithin(end + 0.06, end + 0.16)
  const moved = (t: number) => hypot(...p.sample(t).cargo.map((v, i) => v - parked[i]))
  expect(moved(bite - slice)).toBeLessThan(1e-6)
  expect(moved(bite + 3 * slice)).toBeGreaterThan(1e-3)
  expect(p.sample(bite + 0.15).cargo[1]).toBeGreaterThan(0.01)
  expect(p.sample(bite).held).toBeFalse()
  expect(p.sample(p.driveStart).held).toBeTrue()
  expect(p.flight.scored).toBeTrue()
})

test('a warning during the cube descent reverses and rejoins without skipping a moving wrist', () => {
  const phase = next.phases.find((ph) => ph.name === 'Approach')!
  const end = next.intakeStart,
    from = end - 0.115,
    dt = 1 / 180
  const pilot = new Passing(next, from),
    guard = new ReachGuard()
  const free = next.sample(from)
  let before = next.sample(from - 2 * dt),
    prev = next.sample(from - dt)
  let progress = from,
    lastDrive = from - dt,
    low = Infinity,
    retreat = 0
  // Refresh the impact warning for 120 ms, then let the guard rejoin.
  // Drive, arm and delivery can be at three different points of the plan.
  for (let i = 0; i * dt < 2; i++) {
    const now = from + i * dt,
      drive = guard.clocks?.drive ?? progress
    const hand = next.sample(guard.clocks?.arm ?? progress)
    const base = next.sample(drive),
      feed = next.sample(progress)
    const [a, b, w] = hand.q,
      [, , , x, z] = base.q
    const q: Pose = [a, b, w, x, z]
    const own = { x, z, yaw: base.yaw, vx: (x - prev.q[3]) / dt, vz: (z - prev.q[4]) / dt }
    expect(jointTime(prev.q, q)).toBeLessThanOrEqual(dt)
    const load = dynamics(
      next.c,
      false,
      before.q,
      prev.q,
      q,
      dt,
      prev.yaw,
      (base.yaw - before.yaw) / (2 * dt),
      (base.yaw + before.yaw - 2 * prev.yaw) / dt ** 2,
    )
    for (const joint of load.arm) expect(joint.usage).toBeLessThanOrEqual(1)
    // The chassis is still rolling out when the hand should go down, and the
    // guard stops its clock there. The drive solver takes that last bit out.
    if (drive < end) expect(load.usage).toBeLessThanOrEqual(1)
    else expect(hypot(own.vx, own.vz)).toBeLessThan(0.2)
    expect(drive - lastDrive).toBeGreaterThanOrEqual(-1e-10)
    expect(drive - lastDrive).toBeLessThanOrEqual(dt + 1e-10)
    expect(progress).toBeLessThanOrEqual(drive + 1e-10)
    expect(feed.held).toBeFalse()
    for (let j = 0; j < 3; j++) expect(feed.cargo[j]).toBeCloseTo(free.cargo[j], 6)
    expect(rollerGap(q, base.yaw, free)).toBeGreaterThan(0)
    low = Math.min(low, hand.f.y)
    retreat = Math.max(retreat, hand.f.y - low)
    if (!guard.clocks && progress >= end - 1e-10) {
      expect(retreat).toBeGreaterThan(0.005)
      expect(now).toBeGreaterThan(from + 0.12)
      expect(q).toEqual(next.sample(end).q)
      return
    }
    expect(progress).toBeLessThan(end)
    const advance = guard.advance(
      next,
      phase,
      now,
      dt,
      progress,
      Math.min(end, drive + dt),
      1,
      own,
      pilot,
      () => ({ time: now, tracks: [], predict: () => [] }),
      false,
      Math.min(now, from + 0.12),
    )
    // Catch-up can be faster than real time, but delivery cannot jump to the dock.
    expect(advance).toBeGreaterThanOrEqual(progress - 1e-10)
    expect(advance - progress).toBeLessThanOrEqual(2.5 * dt)
    expect(advance).toBeLessThanOrEqual(end)
    before = prev
    prev = { ...base, q }
    lastDrive = drive
    progress = advance
  }
  throw Error('The guarded reach did not rejoin at intake')
})

test('the wheels take a cube that lies 10 cm off to one side and leave one they cannot reach', () => {
  const start = next.robot(next.intakeStart)
  const flight = next.incoming!
  const { cargo, rotation } = flight.at(flight.duration)
  for (const off of [-0.35, -0.1, 0.1, 0.35]) {
    const { q: reach, yaw: facing } = next.robot(next.reachStart)
    const own = { at: { x: reach[3], z: reach[4], yaw: facing }, arm: reach }
    const field = new PieceField({ staged: false, own })
    const keep = keeper(field)
    const at: [number, number, number] = [
      cargo[0] - off * sin(start.yaw),
      cargo[1] + 0.121,
      cargo[2] + off * cos(start.yaw),
    ]
    const id = field.world.add('cube', { position: at, rotation })
    for (let t = next.reachStart; t < next.grab + 0.6; t += slice) {
      // Come down where the cube was expected, and wait there.
      const { q, yaw } = next.robot(Math.min(t, next.grab))
      keep({ x: q[3], z: q[4], yaw }, { q, wheels: 'cube' })
      const now = field.world.get(id)!.position
      if (t < next.intakeStart) expect(hypot(now[0] - at[0], now[2] - at[2])).toBeLessThan(0.002)
    }
    expect(field.held?.id).toBe(abs(off) < 0.2 ? id : undefined)
    field.free()
  }
})

test('a rear bump moves a cube only after the wheels touch it, with identical worker replay', () => {
  const bite = touchTime(next),
    { yaw } = next.robot(next.grab)
  const u = cos(yaw),
    v = sin(yaw)
  // The cube is on the carpet by then, thrown as usual.
  const calm = checkRoute(next, () => []).plan
  for (const offset of [-0.14, 0.12]) {
    const at = bite + offset,
      from = at - 0.08
    const peer = (t: number) => {
      const d = BUMPER + otherHalf - 1.1 * Math.min(t - at, 0.045)
      const speed = t - at > 0.045 ? 0 : 1.1
      return [
        { x: next.pick[3] - d * u, z: next.pick[4] - d * v, yaw, vx: speed * u, vz: speed * v },
      ]
    }
    let tape!: ContactData
    const run = observedDrive(
      next,
      peer,
      from,
      false,
      (d) => (tape = d),
      calm.historyAt!(from),
      next.grab + 0.9,
    )!
    const p = run.plan
    const replay = restoreContact(next, unpackContact(structuredClone(packContact(tape)))).plan
    expect(run.first!.impulse).toBeGreaterThan(25)
    expect(run.first!.time).toBeWithin(at - 0.02, at + 0.02)
    const free = p.sample(from)
    let touched = Infinity
    for (let i = 0; from + i / 360 < p.total; i++) {
      const t = from + i / 360,
        s = p.sample(t)
      expect(replay.sample(t).cargo).toEqual(s.cargo)
      expect(replay.sample(t).held).toBe(s.held)
      if (touched === Infinity && rollerGap(s.q, s.yaw, free) <= 0.02) touched = t
      // Our own bumpers do not reach it. Without the wheels it stays put.
      if (t < touched)
        expect(hypot(...s.cargo.map((v, j) => v - free.cargo[j]))).toBeLessThan(0.003)
    }
    const last = p.sample(touched + 0.1)
    expect(hypot(...last.cargo.map((v, j) => v - free.cargo[j]))).toBeGreaterThan(0.005)
    if (offset < 0) {
      expect(run.first!.time).toBeLessThan(touched)
      expect(p.grab).toBe(Infinity)
    } else {
      expect(run.first!.time).toBeGreaterThan(touched)
      // The hand finishes its stroke. The wheels had the cube before the hit.
      expect(p.grab).toBeLessThan(next.grab + 0.1)
      const s = p.sample(p.total)
      expect(s.held).toBeTrue()
      // The shove carried robot and cube along together.
      expect(hypot(s.q[3] - next.pick[3], s.q[4] - next.pick[4])).toBeGreaterThan(0.03)
      expect(abs(s.grasp!.position[2])).toBeLessThan(0.05)
    }
  }
})
