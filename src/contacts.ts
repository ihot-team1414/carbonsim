import { clearance, otherHalf, type Robot, type Forecast } from './avoidance'
import { collide, type Body } from './bumperContact'
import { DockTracker, startAtContact, type Point } from './contactTracking'
import {
  BUMPER,
  DRIVE_ACCEL,
  clamp,
  extent,
  fk,
  grip,
  inside,
  objectRoll,
  type Config,
  type Pose,
} from './kinematics'
import { fieldClear, fitField } from './navigation'
import { driveDemand, dynamics, swerve, weights, type Twist } from './physics'
import {
  blendEstimate,
  decisionPeriod,
  forecast,
  framePeriod,
  Perception,
  type CameraMemory,
  type Estimate,
} from './perception'
import { interval, Passing, progressRate, type Response } from './passing'
import { approachingRamp, ReachGuard, type ReachClocks } from './reachGuard'
import type { Scoring } from './scoring'
import { revise } from './rolling'
import type { Plan } from './motion'
import type { Driver } from './drive'

const { abs, atan2, cos, sin, hypot, min, max } = Math
const turn = (a: number) => atan2(sin(a), cos(a))
const step = 1 / 180
type Motion = Robot & { omega: number }
export type Impact = {
  time: number
  index: number
  impulse: number
  closing: number
  x: number
  z: number
}
const massOf = (c: Config, held: boolean) => weights(c, held).reduce((sum, m) => sum + m, 0)
function body(r: Motion, mass = 54, half = otherHalf): Body {
  return { ...r, mass, half }
}
function reference(at: Forecast, t: number) {
  const before = at(t - step)
  return at(t).map((r, i) => ({ ...r, omega: before[i] ? turn(r.yaw - before[i].yaw) / step : 0 }))
}
function robot(p: Plan, t: number, mass: number) {
  const { q, yaw } = p.sample(t),
    a = p.sample(t - step / 2),
    b = p.sample(t + step / 2)
  return body(
    {
      x: q[3],
      z: q[4],
      yaw,
      vx: (b.q[3] - a.q[3]) / step,
      vz: (b.q[4] - a.q[4]) / step,
      omega: turn(b.yaw - a.yaw) / step,
    },
    mass,
    BUMPER,
  )
}

// Track error relative to the unmodified Zebra data. Exact tracking requires
// no integration until contact. The perturbed robot uses limited traction to
// recover its line instead of snapping back to a recorded pose on the next tick.
function follow(previous: Body, goal: Body, dt: number, dock = false) {
  // Compensate for the motion between encoder samples. Otherwise a
  // tracking controller adds an extra frame of forward speed after a tap.
  const own = goal.half === BUMPER
  const dx = goal.x - previous.x - (own ? (goal.vx + previous.vx) * dt * 0.5 : 0),
    dz = goal.z - previous.z - (own ? (goal.vz + previous.vz) * dt * 0.5 : 0),
    da = turn(goal.yaw - previous.yaw - (own ? (goal.omega + previous.omega) * dt * 0.5 : 0))
  // On the final correction use the stopping distance, so the chassis
  // brakes into the target instead of creeping along the last few cm.
  const gainP = dock ? min(14, Math.sqrt(9 / max(0.001, hypot(dx, dz)))) : 4.8
  const vx = goal.vx + clamp(gainP * dx, -2, 2),
    vz = goal.vz + clamp(gainP * dz, -2, 2)
  const limit = min(1, 5.12 / max(0.001, hypot(vx, vz)))
  const ax = vx * limit - previous.vx,
    az = vz * limit - previous.vz
  const gain = min(1, (5.7 * dt) / max(0.001, hypot(ax, az)))
  const out = body(previous, goal.mass, goal.half)
  out.vx += ax * gain
  out.vz += az * gain
  const turnLimit = min(3.6, Math.sqrt(13 * abs(da)))
  const turnRate = own
    ? clamp(da * (dock ? 12 : 5), -turnLimit, turnLimit)
    : dock
      ? clamp(da * 12, -Math.sqrt(20 * abs(da)), Math.sqrt(20 * abs(da)))
      : da * 5
  out.omega += clamp(goal.omega + turnRate - out.omega, -12 * dt, 12 * dt)
  out.x += (own ? (previous.vx + out.vx) * 0.5 : out.vx) * dt
  out.z += (own ? (previous.vz + out.vz) * 0.5 : out.vz) * dt
  out.yaw += (own ? (previous.omega + out.omega) * 0.5 : out.omega) * dt
  if (
    hypot(goal.x - out.x, goal.z - out.z) < 0.001 &&
    abs(turn(goal.yaw - out.yaw)) < 0.001 &&
    hypot(goal.vx - out.vx, goal.vz - out.vz) < 0.05 &&
    abs(out.omega - goal.omega) < 0.05
  )
    return { ...goal }
  return out
}
function walls(b: Body) {
  const r = (extent(b.yaw) * b.half) / BUMPER
  if (fieldClear(b.x, b.z, r)) return
  const { x, z } = b
  fitField(b, r)
  const dx = b.x - x,
    dz = b.z - z
  const into = min(0, (b.vx * dx + b.vz * dz) / max(1e-14, dx * dx + dz * dz))
  b.vx -= into * dx
  b.vz -= into * dz
}

type Frame = {
  own: Body
  reach?: ReachClocks
  // Largest tracking error measured up to this tick, before any later
  // re-aim or assist switch discards the unplayed part of the drive.
  maxOffset: number
  motor?: Twist
  peers: Body[]
  last?: Impact
  split?: { fraction: number; frame: Frame }
}
export type Continuation = {
  camera: CameraMemory
  peers: Body[]
  // A change to assist or the active field preserves wheel odometry.
  own?: Body
  lead?: number
  cube?: Omit<import('./throwTraffic').ThrowHistory, 'at'>
}

// All state needed to replay the solve without observing the tape again.
export type ContactData = {
  initial?: Continuation
  opening?: CameraMemory
  chuteRelease?: number
  intents?: Passing['intents']
  changes?: Response[]
  from: number
  start: number
  times: number[]
  frames: Frame[]
  // Independent bumper strikes, including hits by a second robot during
  // the interval when the HUD is still showing the strongest recent hit.
  strikes?: Impact[]
  unaligned: number
  maxOffset: number
  last?: Impact
}

// At a fast corner strike, the nearest bumper face can change within
// one step. Both solved endpoints can be clear while the interpolated
// corners overlap. Split just that step to resolve the incoming face.
function clippedCorner(prior: Body[], bodies: Body[]) {
  const a = bodies[0]
  for (let i = 1; i < bodies.length; i++) {
    const b = bodies[i]
    if (!prior[i] || abs(a.x - b.x) > 1.4 || abs(a.z - b.z) > 1.4 || clearance(a, b) > 0.06)
      continue
    for (const u of [0.5, 0.25, 0.75]) {
      if (clearance(interpolate(prior[0], a, u), interpolate(prior[i], b, u)) < -0.0015) return u
    }
  }
  return 0
}

// Inverse dynamics along the current arm command. Separate motor thrust
// from velocity discontinuities caused by a bumper or a field boundary.
function motorLoad({ p, t, rate, history }: Support, prior: Body, next: Twist, dt: number) {
  const ax = (next.vx - prior.vx) / dt,
    az = (next.vz - prior.vz) / dt,
    alpha = (next.omega - prior.omega) / dt
  const s = p.sample(history?.[1] ?? t),
    h = history ? step : 0.01
  const span = clamp(rate, 0, 1) * h
  function side(sign: number): Pose {
    let q = p.sample(history ? (sign < 0 ? history[0] : t) : t + span * sign).q
    if (sign < 0 && t < span && p.req.brake) {
      const a = p.sample(0).q,
        b = p.sample(0.001).q
      q = a.map((v, i) => v + ((b[i] - v) * (t - span)) / 0.001) as Pose
    }
    return [
      q[0],
      q[1],
      q[2],
      s.q[3] + sign * h * next.vx + 0.5 * h * h * ax,
      s.q[4] + sign * h * next.vz + 0.5 * h * h * az,
    ]
  }
  return dynamics(p.c, s.held, side(-1), s.q, side(1), h, prior.yaw, next.omega, alpha)
}

type Support = { p: Plan; t: number; rate: number; history?: [number, number] }
function supportAt(
  p: Plan,
  frames: Frame[],
  times: number[],
  i: number,
  arm: number,
  split: boolean,
): Support {
  const previous = frames[i - 1]?.reach,
    last = frames[i - 2]?.reach
  const t = previous?.arm ?? times[i - 1]
  return {
    p,
    t: arm,
    rate: i ? Math.abs(arm - t) / step : 1,
    history: i > 1 && (split || previous || last) ? [last?.arm ?? times[i - 2], t] : undefined,
  }
}

function limitMotion(prior: Body, driven: Body, dt: number, support?: Support) {
  let { twist } = driveDemand(
    prior,
    driven,
    prior.yaw,
    dt,
    driven.mass,
    min(DRIVE_ACCEL, 324 / driven.mass),
  )
  if (support) {
    // A yaw correction with a raised piece can exhaust the remaining
    // stability margin before the wheels saturate. Limit the requested
    // acceleration, while preserving velocity imparted by a collision.
    const usage = (next: Twist) => motorLoad(support, prior, next, dt).usage
    const demand = usage(twist)
    if (demand > 1 + 1e-8) {
      let lo = 0,
        hi = 1
      const mix = (u: number) => ({
        vx: prior.vx + u * (twist.vx - prior.vx),
        vz: prior.vz + u * (twist.vz - prior.vz),
        omega: prior.omega + u * (twist.omega - prior.omega),
      })
      if (usage(prior) < 0.999) {
        for (let i = 0; i < 9; i++) {
          const mid = (lo + hi) / 2
          if (usage(mix(mid)) > 0.999) hi = mid
          else lo = mid
        }
        twist = mix(lo)
      }
    }
  }
  if (twist === driven) return
  driven.x = prior.x + (prior.vx + twist.vx) * dt * 0.5
  driven.z = prior.z + (prior.vz + twist.vz) * dt * 0.5
  driven.yaw = prior.yaw + (prior.omega + twist.omega) * dt * 0.5
  Object.assign(driven, twist)
}

class World {
  private poses?: Body[]
  private previous: (Body | undefined)[] = []
  last?: Impact
  constructor(
    private readonly initial?: Body[],
    private readonly own?: Body,
    private readonly strikes?: Impact[],
  ) {}
  advance(
    own: Body,
    peers: Motion[],
    time: number,
    dt: number,
    live = false,
    waypoint?: Point,
    support?: Support,
  ): Frame {
    const goals = [own, ...peers.map((p) => body(p))]
    const bodies = goals.map((g, i) => {
      if (!this.poses && !i && this.own) return { ...this.own }
      if (!this.poses && i && this.initial?.[i - 1]) return { ...this.initial[i - 1] }
      const prior = this.previous[i]
      if (!prior || (live && i === 0)) return { ...g }
      return follow(
        prior,
        i === 0 && waypoint ? { ...g, ...waypoint, vx: 0, vz: 0 } : g,
        dt,
        i === 0 && !g.vx && !g.vz,
      )
    })
    // Only chassis motion commanded before a collision is drive torque.
    // A bumper or a rail is then free to impart a separate impulse.
    const prior = this.poses?.[0]
    const driven = bodies[0]
    if (!live && prior) limitMotion(prior, driven, dt, support)
    const { vx, vz, omega } = driven
    // A newly selected tape may already intersect the measured chassis.
    // Initialize it at contact without moving the starting pose of 1414.
    if (!live && !this.previous.length && !this.initial?.length)
      for (let i = 1; i < bodies.length; i++) {
        const peer = bodies[i]
        if (clearance(driven, peer) < 0) startAtContact(driven, peer)
      }
    let last = this.last
    const mark = this.strikes?.length
    // A switch begins at the measured instant, with no elapsed time.
    // Resolve a newly introduced crossing on the first forward step.
    const passes = this.own && !this.poses ? 0 : 36
    for (let pass = 0; pass < passes; pass++) {
      let touched = false
      for (let i = 0; i < bodies.length; i++) {
        const a = bodies[i]
        if (!i || this.previous[i]) walls(a)
        for (let j = i + 1; j < bodies.length; j++) {
          const hit = collide(a, bodies[j])
          if (!hit) continue
          touched = true
          if (!i && hit.impulse > 4) {
            const strike = { ...hit, time, index: j - 1 }
            this.strikes?.push(strike)
            if (!last || time - last.time > 0.65 || hit.impulse > last.impulse) last = strike
          }
        }
      }
      if (!touched) break
      for (const b of bodies) walls(b)
      // Only a stack wedged against a rail needs extra constraint passes.
      if (pass >= 5 && !bodies.some((b, i) => i && clearance(bodies[0], b) < -0.001)) break
    }
    // Defer committing the trial contacts until the interval is clear.
    const before = this.poses
    const u = !live && before && dt === step && clippedCorner(before, bodies)
    if (before && u) {
      if (this.strikes && mark !== undefined) this.strikes.length = mark
      const [mid, ...others] = goals.map((g, i) =>
        before[i] && !this.previous[i] ? interpolate(before[i], g, u) : g,
      )
      const frame = this.advance(mid, others, time - dt * (1 - u), dt * u, false, waypoint, support)
      const end = this.advance(own, peers, time, dt * (1 - u), false, waypoint, support)
      end.split = { fraction: u, frame }
      return end
    }
    this.last = last
    this.poses = bodies
    this.previous = bodies.map((b, i) => {
      const g = goals[i]
      // Sampling a handoff between integration ticks may differ from
      // the unperturbed tape by a few micrometres.
      if (
        i &&
        this.initial &&
        !before &&
        hypot(g.x - b.x, g.z - b.z) < 1e-4 &&
        abs(turn(g.yaw - b.yaw)) < 1e-4 &&
        hypot(g.vx - b.vx, g.vz - b.vz) < 0.005
      )
        return
      return b.x !== g.x ||
        b.z !== g.z ||
        b.yaw !== g.yaw ||
        b.vx !== g.vx ||
        b.vz !== g.vz ||
        b.omega !== g.omega
        ? b
        : undefined
    })
    const frame: Frame = { own: driven, peers: bodies.slice(1), last: this.last, maxOffset: 0 }
    if (vx !== driven.vx || vz !== driven.vz || omega !== driven.omega)
      frame.motor = { vx, vz, omega }
    return frame
  }
}

// Manual control feeds impulses back into the next motor solve, including
// when 1414 is stationary and a crossing robot is the one that hits it.
export class LiveContact {
  private world = new World()
  private current?: Frame
  private vision = new Perception()
  estimate?: Estimate
  prediction(now: number) {
    this.estimate = this.vision.snapshot(now)
    return forecast(this.estimate.tracks)
  }
  get last() {
    return this.current?.last
  }
  get peers() {
    return this.current?.peers
  }
  advance(driver: Driver, c: Config, at: Forecast, t: number, dt: number) {
    const incoming = body({ ...driver.pose, ...driver.twist }, massOf(c, driver.held), BUMPER)
    this.current = this.world.advance(incoming, reference(at, t), t, dt, true)
    this.vision.record(t, this.current)
    const { x, z, yaw, vx, vz, omega } = this.current.own
    if (
      x === incoming.x &&
      z === incoming.z &&
      vx === incoming.vx &&
      vz === incoming.vz &&
      omega === incoming.omega
    )
      return
    driver.moved = true
    driver.pose = { x, z, yaw }
    driver.twist = { vx, vz, omega }
    driver.wheels = swerve(driver.twist, yaw)
  }
}

function interpolate(a: Body, b: Body, u: number): Body {
  const result = {
    x: a.x + u * (b.x - a.x),
    z: a.z + u * (b.z - a.z),
    yaw: a.yaw + u * turn(b.yaw - a.yaw),
    vx: a.vx + u * (b.vx - a.vx),
    vz: a.vz + u * (b.vz - a.vz),
    omega: a.omega + u * (b.omega - a.omega),
    mass: a.mass,
    half: a.half,
  }
  // The support radius is nonlinear in yaw. A straight interpolation
  // between two wall contacts can put a rotating corner outside the rail.
  walls(result)
  return result
}

// Only the arm and its roller feed need a clear window. The chassis can
// continue following the approach even when the reach must be postponed.
function dockingWindows(p: Plan) {
  const docks = []
  for (const [i, phase] of p.phases.entries()) {
    const pickup = phase.name === 'Intake'
    const score = phase.name === 'Place'
    const returning = phase.name === 'Approach' && phase.end === p.total
    if (!pickup && !score && !returning) continue
    const previous = p.phases[i - 1]
    const reach = previous && ['Approach', 'Deploy'].includes(previous.name) ? previous : phase
    docks.push({
      pickup,
      stop: reach.approach?.stop ?? reach.start,
      commit: pickup ? p.grab : score ? p.drop : phase.end,
    })
  }
  return docks
}

// Unassisted replays keep their initial route. Bumper recovery still
// runs forward in time and cannot retract an earlier arm command.
export function contactReplay(p: Plan, at: Forecast, from = 0, sink?: (data: ContactData) => void) {
  return observedDrive(p, at, from, false, sink)
}

// Use the same playback code for local solves and worker results.
export function restoreContact(original: Plan, data: ContactData) {
  const p = data.changes?.length
    ? revise(
        original,
        data.changes.map((r) => r.change),
      )
    : original
  const { from, start, times, frames, unaligned, maxOffset, last } = data
  const mass = [massOf(p.c, false), massOf(p.c, true)]
  // Preserve exact event boundaries through the inverse interpolation.
  // One ulp before a grab is an unheld piece, one ulp before drop is Place.
  const events = new Map<number, number>()
  const lastNominal = times.at(-1)!
  const waiting = times.at(-2) === lastNominal
  function clock(t: number) {
    if (t <= start) return t
    const event = events.get(t)
    if (event !== undefined) return event
    const f = clamp((t - start) / step, 0, times.length - 1),
      i = Math.floor(f)
    return times[i] + (times[min(i + 1, times.length - 1)] - times[i]) * (f - i)
  }
  function reachClock(t: number, key: keyof ReachClocks, nominal: number) {
    if (t < start) return nominal
    const f = clamp((t - start) / step, 0, frames.length - 1)
    const i = Math.floor(f),
      j = min(i + 1, frames.length - 1)
    const a = frames[i].reach,
      b = frames[j].reach
    if (!a && !b) return nominal
    const first = a?.[key] ?? times[i]
    return first + ((b?.[key] ?? times[j]) - first) * (f - i)
  }
  // The chassis can arrive with the arm still folded. Report the first
  // arrival on the wheel clock without changing a grip or release event.
  function stopped(t: number) {
    if (t <= start || !Number.isFinite(t)) return t
    const at = (i: number) => frames[i].reach?.drive ?? times[i]
    let a = 0,
      b = frames.length - 1
    if (at(b) < t) return Infinity
    while (b - a > 1) {
      const j = (a + b) >> 1
      if (at(j) < t) a = j
      else b = j
    }
    return start + step * (a + (t - at(a)) / (at(b) - at(a)))
  }
  function elapsed(t: number) {
    if (t < start || !Number.isFinite(t)) return t
    // When the recording ends during a hold, the event at the far
    // end of that hold (e.g. Deploy on a parked start) never happened.
    if (t > lastNominal || (waiting && t === lastNominal)) return Infinity
    let a = 0,
      b = times.length - 1
    while (b - a > 1) {
      const j = (a + b) >> 1
      if (times[j] > t) b = j
      else a = j
    }
    const duration = times[b] - times[a]
    const wall = start + step * (duration ? a + (t - times[a]) / duration : b)
    events.set(wall, t)
    return wall
  }
  function sample(t: number) {
    if (t < start) return
    const f = clamp((t - start) / step, 0, frames.length - 1),
      i = Math.floor(f)
    let a = frames[i],
      b = frames[min(i + 1, frames.length - 1)],
      u = f - i
    // Interpolate through the actual contact point on split steps.
    if (a !== b && b.split) {
      const { fraction, frame } = b.split
      if (u < fraction) {
        b = frame
        u /= fraction
      } else {
        a = frame
        u = (u - fraction) / (1 - fraction)
      }
    }
    const own = interpolate(a.own, b.own, u)
    // A late impact defers the transfer itself. Only an uninterrupted
    // reach can change mass, and only at its actual handoff instant.
    own.mass = mass[+(!p.missed && t >= grab && t < drop)]
    return {
      own,
      peers: a.peers.map((v, j) => interpolate(v, b.peers[j] ?? v, u)),
      last: a.last,
    }
  }
  const total = min(elapsed(p.total), start + (frames.length - 1) * step)
  const preloaded = p.req.mode === 'score'
  const release =
      data.chuteRelease ?? (preloaded || p.feedStart <= from ? p.feedStart : elapsed(p.feedStart)),
    grab = preloaded ? p.grab : elapsed(p.grab),
    drop = elapsed(p.drop),
    free = elapsed(p.free)
  const captureClock = (t: number, nominal: number) =>
    (p.incoming || data.chuteRelease !== undefined) &&
    nominal <= p.intakeStart &&
    nominal >= p.feedStart
      ? min(p.intakeStart, p.feedStart + max(0, t - release))
      : nominal
  const scheduled = p.phases.map((ph) => ({
    ...ph,
    start: elapsed(ph.start),
    end: min(total, elapsed(ph.end)),
    approach: ph.approach ? { ...ph.approach, stop: stopped(ph.approach.stop) } : undefined,
    at: (t: number) => resolved(t).q,
    yaw: (t: number) => resolved(t).yaw,
    speed: (t: number) => resolved(t).speed,
  }))
  // A robot already parked at its target may have no preceding drive
  // phase in which to wait. Keep the first reach and its feed on one clock.
  const phases = scheduled.filter((ph) => ph.start < total)
  const first = scheduled[0]
  if (first.start > 0)
    phases.unshift({
      ...first,
      name: 'Yield',
      start: 0,
      end: min(first.start, total),
      approach: undefined,
    })
  function resolved(t: number): ReturnType<Plan['sample']> {
    const nominal = clock(t),
      s = p.sample(nominal),
      physical = sample(t)
    s.phase = phases.find((ph) => t < ph.end) ?? phases.at(-1)!
    if (!physical) return s
    // Time lost by the chassis cannot slow an already airborne cube.
    const flightTime = captureClock(t, nominal)
    if (flightTime !== nominal) {
      const free = p.sample(flightTime)
      s.cargo = free.cargo
      s.roll = free.roll
      s.cargoYaw = free.cargoYaw
      s.bank = free.bank
      s.face = free.face
      if (data.chuteRelease !== undefined) s.rollerAngle = free.rollerAngle
    }
    const b = physical.own
    const arm = reachClock(t, 'arm', nominal)
    const joints = arm === nominal ? s.q : p.sample(arm).q
    const q: Pose = [joints[0], joints[1], joints[2], b.x, b.z]
    const f = fk(q, p.c.piece)
    const cargo = s.held
      ? [b.x + cos(b.yaw) * (f.x - b.x), f.y - grip(p.c.piece), b.z + sin(b.yaw) * (f.x - b.x)]
      : s.cargo
    return {
      ...s,
      q,
      f,
      roll: s.held && arm !== nominal ? objectRoll(p.c.piece, f.pitch) : s.roll,
      yaw: b.yaw,
      cargo,
      cargoYaw: s.held ? b.yaw : s.cargoYaw,
      speed: hypot(b.vx, b.vz),
    }
  }
  const capture = p.capture
  const revisions: Plan[] = [original]
  // Recreate the camera from the same exposures as the pilot, including
  // the pre-roll. A scrub never queries the recording or the live tracker.
  function cameraThrough(index: number) {
    const sensor = new Perception(p.c.seed, data.initial?.camera ?? data.opening)
    for (let i = max(0, index - 155); i <= index; i++) sensor.record(start + i * step, frames[i])
    return sensor
  }
  const recent = new Map<number, Estimate>()
  function decision(i: number) {
    let packet = recent.get(i)
    if (!packet) {
      // Steering runs immediately before this tick's physics and exposure.
      packet = cameraThrough(i - 1).snapshot(start + i * step)
      if (recent.size === 3) recent.delete(recent.keys().next().value!)
      recent.set(i, packet)
    }
    return packet
  }
  const plan: Plan = {
    ...p,
    observedAt(t) {
      const count = (data.changes?.findLastIndex((r) => r.time <= t) ?? -1) + 1
      const last = data.intents?.findLast((r) => r.time <= t)
      const intent = last && t < last.time + interval * (last.knots.length - 1) ? last : undefined
      if (!revisions[count])
        revisions[count] = revise(
          original,
          data.changes!.slice(0, count).map((r) => r.change),
        )
      const elapsed = clock(t)
      return {
        plan: revisions[count],
        elapsed,
        drive: reachClock(t, 'drive', elapsed),
        arm: reachClock(t, 'arm', elapsed),
        printed: p.printFrame,
        intent,
        since: intent ? t - intent.time : undefined,
      }
    },
    estimateAt(t, smooth) {
      if (t < start) return
      const stride = Math.round(decisionPeriod / step)
      const i = stride * Math.floor(min(frames.length - 1, (t - start) / step + 1e-8) / stride)
      if (!smooth) return decision(i)
      // Causal quadratic B-spline. Each end agrees in position and slope
      // with the next interval. Seeking uses exactly the same three packets.
      const a = decision(max(0, i - 2 * stride))
      const b = decision(max(0, i - stride))
      const c = decision(i)
      const u = clamp((t - c.time) / decisionPeriod, 0, 1)
      const oldest = 0.5 * (1 - u) ** 2
      const latest = 0.5 * u ** 2
      const history = blendEstimate(a, b, t, 1 - oldest / (1 - latest))
      return blendEstimate(history, c, t, latest)
    },
    historyAt(t) {
      const current = sample(t)
      if (!current) return
      const index = min(frames.length - 1, Math.floor((t - start) / step + 1e-9))
      return { camera: cameraThrough(index).memory(t), peers: current.peers }
    },
    sample: resolved,
    phases,
    capture: capture && {
      ...capture,
      drop: elapsed(capture.drop),
      impact: elapsed(capture.impact),
      settled: elapsed(capture.settled),
      at: (t) => capture.at(captureClock(t, clock(t))),
    },
    total,
    flight:
      Number.isFinite(unaligned) && !Number.isFinite(free)
        ? { ...p.flight, scored: false }
        : p.flight,
    drop,
    settled: elapsed(p.settled),
    deploy: elapsed(p.deploy),
    stowed: elapsed(p.stowed),
    free,
    feedStart: release,
    intakeStart: preloaded ? p.intakeStart : elapsed(p.intakeStart),
    grab,
    driveStart: elapsed(p.driveStart),
    forces: (t) => {
      const nominal = clock(t)
      const original = p.forces(nominal)
      const i = Math.min(frames.length - 1, Math.ceil((t - start) / step))
      if (i <= 0) return original
      const end = frames[i],
        mid = end.split,
        beforeHit = mid && t < start + (i - 1 + mid.fraction) * step
      const frame = beforeHit ? mid.frame : end
      const prior = !mid || beforeHit ? frames[i - 1].own : mid.frame.own
      const next = frame.motor ?? frame.own
      const dt = !mid ? step : (beforeHit ? mid.fraction : 1 - mid.fraction) * step
      const arm = end.reach?.arm ?? times[i]
      const load = motorLoad(supportAt(p, frames, times, i, arm, !!end.reach), prior, next, dt)
      const s = resolved(t)
      return {
        ...load,
        roller: original.roller,
        usage: max(original.roller.usage, load.usage),
        speed: s.speed,
      }
    },
  }
  const hit = frames.find((f) => f.last)
  const firstHit = hit?.split?.frame.last ?? hit?.last
  return {
    sample,
    plan,
    aligned: unaligned === Infinity,
    unaligned,
    maxOffset,
    offsetAt(t: number) {
      const i = Math.floor((t - start) / step + 1e-9)
      return frames[min(frames.length - 1, i)]?.maxOffset ?? 0
    },
    first: firstHit,
    last,
    changes: data.changes,
    intents: data.intents,
    clock,
  }
}

// Replay is the simulated world. Decisions run in timestamp order, past
// observations go to the controller, and only physics sees the current
// exact robots. The worker may integrate ahead for smooth playback, but
// no action can depend on a later frame or overwrite a previous one.
export function observedDrive(
  base: Plan,
  worldAt: Forecast,
  from = 0,
  assist = true,
  sink?: (data: ContactData) => void,
  initial?: Continuation,
  until = Infinity,
  scoring?: Scoring,
) {
  const strikes: Impact[] = []
  const world = new World(initial?.peers, initial?.own, strikes)
  const sensor = new Perception(base.c.seed, initial?.camera)
  const pilot = assist ? new Passing(base, from) : undefined
  const reach = new ReachGuard(initial?.lead)
  const windows = dockingWindows(base)
  const chute =
    !base.incoming && base.c.source === 'low' && base.req.mode !== 'score' && from < base.feedStart
  let chuteRelease: number | undefined
  let resumeFeed = 0
  const mass = [massOf(base.c, false), massOf(base.c, true)]
  const frames: Frame[] = [],
    times: number[] = []
  // A short history is already available when a new delivery is requested.
  for (let i = initial ? 0 : 14; i > 0; i--) {
    const t = from - i * framePeriod
    const s = base.sample(max(0, t))
    sensor.record(t, { own: { x: s.q[3], z: s.q[4], yaw: s.yaw }, peers: worldAt(t) })
  }
  const opening = initial ? undefined : sensor.memory(from, 0)
  let progress = from,
    rate = 1,
    maxOffset = 0,
    unaligned = Infinity
  let paused = 0,
    changed = false,
    tracker = new DockTracker()
  let estimate: Estimate | undefined
  function recording(): ContactData {
    return {
      initial,
      opening,
      chuteRelease,
      from,
      start: from,
      times,
      frames,
      changes: pilot?.changes,
      intents: pilot?.intents,
      unaligned,
      maxOffset,
      strikes,
      last: world.last,
    }
  }
  for (let i = 0; ; i++) {
    const now = from + i * step
    const observe = () => {
      if (!estimate || estimate.time !== now) estimate = sensor.snapshot(now)
      return estimate
    }
    const odom = frames.at(-1)?.own
    const drive = reach.clocks?.drive ?? progress
    const arm = reach.clocks?.arm ?? progress
    const target =
      pilot?.update(
        now,
        drive,
        rate,
        observe,
        odom
          ? {
              x: odom.x + odom.vx * step,
              z: odom.z + odom.vz * step,
              yaw: odom.yaw,
              vx: odom.vx,
              vz: odom.vz,
            }
          : initial?.own,
      ) ?? 1
    const p = pilot?.plan ?? base
    const dock = windows.find((d) => drive >= d.stop && progress < d.commit)
    const s = p.sample(progress)
    const command = robot(p, drive, mass[+s.held])
    command.vx *= rate
    command.vz *= rate
    command.omega *= rate
    const d = pilot?.offset(now)
    if (d) {
      command.x += d.x
      command.z += d.z
      command.vx += d.vx
      command.vz += d.vz
      if (abs(d.x) + abs(d.z) > 1e-8) changed = true
    }
    const previous = frames.at(-1)
    const exposed = !inside(arm === progress ? s.q : p.sample(arm).q, p.c.piece, s.held)
    const correcting =
      previous && (paused || hypot(previous.own.x - command.x, previous.own.z - command.z) > 0.32)
    // Brake a recovery before the first wheel climbs the ramp. Follow()
    // still applies the traction limit and any new contact impulses.
    const waypoint =
      correcting && pilot && exposed && approachingRamp(previous.own)
        ? { x: previous.own.x, z: previous.own.z }
        : correcting
          ? tracker.steer(
              now,
              previous.own,
              observe().tracks.map((b) => body(b)),
              command,
              paused > 1,
            )
          : undefined
    const support =
      exposed || (s.phase.name !== 'Drive' && s.phase.name !== 'To pickup')
        ? supportAt(p, frames, times, i, arm, !!reach.clocks)
        : undefined
    const frame = world.advance(
      command,
      reference(worldAt, now),
      now,
      step,
      false,
      waypoint,
      support,
    )
    sensor.record(now, frame)
    if (reach.clocks) frame.reach = reach.clocks
    frames.push(frame)
    times.push(progress)
    const b = frame.own
    const delta = hypot(b.x - command.x, b.z - command.z)
    const angle = abs(turn(b.yaw - command.yaw))
    const displaced =
      delta > 1e-8 ||
      angle > 1e-8 ||
      hypot(b.vx - command.vx, b.vz - command.vz) > 1e-6 ||
      abs(b.omega - command.omega) > 1e-6
    frame.maxOffset = maxOffset = max(maxOffset, delta)
    if (progress >= p.total || now >= until) break
    // The goal selector only sees this tick's odometry and the same
    // delayed detections as the steering controller. End this command
    // here if a different legal bay has become a better destination.
    if (
      scoring &&
      pilot &&
      i > 0 &&
      i % Math.round(decisionPeriod / step) === 0 &&
      s.held &&
      ['Drive', 'Deploy', 'Strafe'].includes(s.phase.name) &&
      scoring.observe(
        p,
        b,
        observe(),
        !!d && (hypot(d.x, d.z) > 0.55 || delta > 0.45),
        () => restoreContact(base, recording()).plan,
      )
    )
      break
    if (now > base.total + 45 || paused > 20) {
      unaligned = now
      break
    }
    // Pause the commanded reach when a shove has taken the base away
    // from its intended orientation. The driver has the gyro and encoders
    // immediately, even while the next camera exposure is in flight.
    const unstable =
      s.phase.approach &&
      displaced &&
      (angle > 0.24 || delta > 0.28 || abs(b.omega - command.omega) > 1.75)
    if (chute && progress >= p.feedStart && progress < p.grab) {
      // A displaced base must finish docking before calling for the
      // gravity feed. The piece travels on its own clock once released.
      if (chuteRelease === undefined)
        chuteRelease =
          displaced || rate < 0.99999 || reach.clocks ? Infinity : now - (progress - p.feedStart)
      if (chuteRelease === Infinity && dock?.pickup && !displaced && !reach.clocks) {
        resumeFeed = i + Math.ceil((progress - p.feedStart) / step)
        chuteRelease = from + resumeFeed * step - (progress - p.feedStart)
      }
    }
    if ((dock && displaced) || unstable || i < resumeFeed) {
      if (i >= resumeFeed)
        progress = reach.advance(
          p,
          s.phase,
          now,
          step,
          progress,
          drive,
          rate,
          b,
          pilot,
          observe,
          true,
          frame.last?.time,
        )
      // Hold the arm at its measured pose. No retroactive cancellation of
      // an earlier reach or award of a score while the bumper is displaced.
      rate = 0
      paused += step
      changed = true
      continue
    }
    if (paused) {
      tracker = new DockTracker()
      paused = 0
      rate = 1
    }
    const driving = s.phase.approach
      ? drive < s.phase.approach.stop
      : ['Drive', 'To pickup', 'Strafe', 'Return'].includes(s.phase.name) ||
        (s.phase.name === 'Tuck' && pilot?.rateAt(now) !== undefined)
    const followRate = displaced ? 1 - clamp((max(delta, 0.3 * angle) - 0.01) * 1.8, 0, 0.86) : 1
    const scheduled = !displaced && pilot?.rateAt(now + step)
    const next = driving
      ? typeof scheduled === 'number'
        ? scheduled
        : progressRate(
            p,
            drive,
            rate,
            displaced && delta > 0.18 ? followRate : min(target, followRate),
            step,
          )
      : 1
    if (displaced || next !== 1) changed = true
    let advance = changed ? drive + (step * (rate + next)) / 2 : from + (i + 1) * step
    advance = reach.advance(
      p,
      s.phase,
      now,
      step,
      progress,
      advance,
      rate,
      b,
      pilot,
      observe,
      false,
      frame.last?.time,
    )
    if (reach.clocks) changed = true
    // Preserve the exact approach/intake boundary while waiting for
    // the chute so no roller sample can precede its release.
    if (chuteRelease === Infinity && progress < p.intakeStart && advance >= p.intakeStart) {
      advance = p.intakeStart
      changed = true
    }
    progress = advance
    rate = next
  }
  const changes = pilot?.changes
  if (
    !initial?.own &&
    !frames.some((frame) => frame.peers.length) &&
    !changed &&
    !world.last &&
    !changes?.length &&
    !Number.isFinite(unaligned)
  )
    return
  const data = recording()
  sink?.(data)
  return restoreContact(base, data)
}
