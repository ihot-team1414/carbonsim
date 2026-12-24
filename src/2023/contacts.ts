import { trackTranslation } from '../../shared/planning/tracking'
import { clearance, otherHalf, type Robot, type Forecast } from './avoidance'
import {
  Alliance,
  allianceHistory,
  type AllianceMemory,
  type AllianceWorld,
  type Roster,
} from './alliance'
import { Match, fixedAgreement, idOf, type Placement, type TeammateScore } from './match'
import type { Traffic } from './traffic'
import {
  brace,
  defaultLimits,
  integrate,
  limitedTwist,
  resolveContacts,
  type Body,
  type Shove,
} from '../../shared/physics'
import { STEP_SECONDS as step, odometry } from '../../shared/sim'
import { BumperRoll, type Pressure } from './glance'
import { ContactEscape, DockTracker, startAtContact, type Point } from './contactTracking'
import { BUMPER, PATH_ACCEL, clamp, extent, fk, inside, type Config, type Pose } from './kinematics'
import { constrainField } from './fieldContact'
import { GRID, stations } from './fieldLayout'
import { clearSegment, fieldClear, rampSpeed } from './navigation'
import { dynamics, swerve, weights, type Twist } from './physics'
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
import type { Loading } from './loading'
import { revise } from './rolling'
import { tipFirst, type Plan } from './motion'
import type { Driver } from './drive'
import {
  pressed,
  resisted,
  Handler,
  memoryAt,
  Pieces,
  type FieldMemory,
  type PieceRecord,
} from './handling'
import { slice, type Tape } from './pieceField'
import { carrying, chute, pieceAt, turned } from './practice'

const { abs, atan2, cos, sin, hypot, min, max } = Math
const turn = (a: number) => atan2(sin(a), cos(a))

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
  const { q, yaw, speed } = p.robot(t),
    a = p.robot(t - step / 2),
    b = p.robot(t + step / 2)
  // The centred difference can straddle a completed stop and command
  // one more push into the wall. Keep the incoming twist at a handoff
  // and the centred estimate through departures and moving joins.
  const stopped = t > 0 && speed === 0 && b.q[3] === q[3] && b.q[4] === q[4]
  return body(
    {
      x: q[3],
      z: q[4],
      yaw,
      vx: stopped ? 0 : (b.q[3] - a.q[3]) / step,
      vz: stopped ? 0 : (b.q[4] - a.q[4]) / step,
      omega: turn(b.yaw - a.yaw) / step,
    },
    mass,
    BUMPER,
  )
}

// Track error relative to the unmodified Zebra data. Exact tracking requires
// no integration until contact. The perturbed robot uses limited traction to
// recover its line instead of snapping back to a recorded pose on the next tick.
function follow(
  previous: Body,
  goal: Body,
  dt: number,
  own: boolean,
  dock = false,
  roll?: Pick<BumperRoll, 'steer'>,
  slide = false,
  record?: (v: WheelRequest) => void,
) {
  const da = turn(goal.yaw - previous.yaw - (own ? (goal.omega + previous.omega) * dt * 0.5 : 0))
  let { vx, vz } = trackTranslation(previous, goal, own ? dt : 0, dock, slide)
  const wantX = vx,
    wantZ = vz
  if (roll) ({ vx, vz } = roll.steer(previous, { vx, vz }))
  const limit = min(1, defaultLimits.maxSpeed / max(0.001, hypot(vx, vz)))
  // Preview only the resolved request, after local steering and before
  // acceleration limits. A later contact may change the measured velocity.
  record?.({ vx: vx * limit, vz: vz * limit, override: wantX !== vx || wantZ !== vz })
  const ax = vx * limit - previous.vx,
    az = vz * limit - previous.vz
  const gain = min(1, (5.7 * dt) / max(0.001, hypot(ax, az)))
  const out = body(previous, goal.mass, goal.half)
  out.vx += ax * gain
  out.vz += az * gain
  const turnLimit = min(defaultLimits.maxOmega, Math.sqrt(13 * abs(da)))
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
function walls(b: Body, peer: boolean, prior?: Body, exposed = false) {
  // A gyro wrap is still a short turn. Preserve unwrapped angles in the
  // recording and sweep from the equivalent heading beside this sample.
  const start =
    prior && abs(b.yaw - prior.yaw) > Math.PI
      ? { x: prior.x, z: prior.z, yaw: b.yaw - turn(b.yaw - prior.yaw) }
      : prior
  constrainField(b, start, exposed, peer ? 'peer' : 'own')
}

type WheelRequest = Pick<Twist, 'vx' | 'vz'> & { override: boolean }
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
  allies?: AllianceMemory
  // A change to assist or the active field preserves wheel odometry.
  own?: Body
  lead?: number
  armRate?: number
  /** The world itself, with the players and any pass in it. */
  field?: FieldMemory
  /** Start on an empty grid. */
  clearGrid?: boolean
}

// All state needed to replay the solve without observing the tape again.
export type ContactData = {
  initial?: Continuation
  agreement?: Plan['agreement']
  roster?: Roster
  teammateScores?: TeammateScore[]
  opening?: CameraMemory
  /** What became of the pieces, and what the robot was told of it. */
  tape: Tape
  piece: PieceRecord
  intents?: Passing['intents']
  // Display only. Each pair holds the velocity request for an issued
  // tick. A missing pair or NaN means the normal drive trial applies.
  wheelRequests?: Float64Array<ArrayBuffer>
  // Disagreement with the active drive trial in m/s. An independent
  // waypoint or local steering override owns the wheels even if parallel.
  trackingErrors?: Float32Array<ArrayBuffer>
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
      if (clearance(interpolate(prior[0], a, u), interpolate(prior[i], b, u, true)) < -0.0015)
        return u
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
  const s = p.robot(history?.[1] ?? t),
    h = history ? step : 0.01
  const span = clamp(rate, 0, 1) * h
  function side(sign: number): Pose {
    let q = p.robot(history ? (sign < 0 ? history[0] : t) : t + span * sign).q
    if (sign < 0 && t < span && p.req.brake) {
      const a = p.robot(0).q,
        b = p.robot(0.001).q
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
  const usage = support ? (next: Twist) => motorLoad(support, prior, next, dt).usage : undefined
  const twist = limitedTwist(prior, driven, dt, driven.mass, undefined, undefined, usage)
  if (twist !== driven) integrate(driven, prior, twist, dt)
}

class World {
  pressure?: Pressure
  wheelRequest?: WheelRequest
  private poses?: Body[]
  private lastGoal?: Point
  private previous: (Body | undefined)[] = []
  last?: Impact
  constructor(
    private readonly initial?: Body[],
    private readonly own?: Body,
    private readonly strikes?: Impact[],
    private readonly recordRequests = false,
  ) {}
  /** An arm up against something solid holds the chassis back. */
  brace(shove: Shove) {
    const own = this.poses?.[0]
    if (!own) return
    // The frame of this tick holds the same body, so the recording agrees.
    brace(own, shove, slice)
    this.previous[0] = own
  }
  advance(
    own: Body,
    peers: Motion[],
    time: number,
    dt: number,
    live = false,
    waypoint?: Point & { slide?: boolean },
    support?: Support & { exposed: boolean },
    roll?: Pick<BumperRoll, 'steer'>,
    // An approach can end at zero speed while its target still moved
    // this tick. Switch gains only after a full interval at the same
    // position, even when contact splits the tick into two solves.
    fixedTarget = this.lastGoal?.x === own.x && this.lastGoal.z === own.z,
  ): Frame {
    const goals = [own, ...peers.map((p) => body(p))]
    this.wheelRequest = undefined
    const bodies = goals.map((g, i) => {
      if (!this.poses && !i && this.own) return { ...this.own }
      if (!this.poses && i && this.initial?.[i - 1]) return { ...this.initial[i - 1] }
      const prior = i === 0 && waypoint?.slide ? this.poses?.[0] : this.previous[i]
      if (!prior || (live && i === 0)) return { ...g }
      return follow(
        prior,
        i === 0 && waypoint ? { ...g, ...waypoint, vx: 0, vz: 0 } : g,
        dt,
        i === 0,
        i === 0 && fixedTarget && !g.vx && !g.vz,
        i ? undefined : roll,
        !i && waypoint?.slide,
        !i && this.recordRequests ? (v) => (this.wheelRequest = v) : undefined,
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
    let pressure: Pressure | undefined
    // A switch begins at the measured instant, with no elapsed time.
    // Resolve a newly introduced crossing on the first forward step.
    if (!this.own || this.poses) {
      resolveContacts(
        bodies,
        (b, i) => walls(b, !!i, this.poses?.[i], !i && support?.exposed),
        (i, j, hit, motorX, motorZ) => {
          const a = bodies[i]
          if (!i && hit.impulse > 4) {
            const { impulse, closing, x, z } = hit
            const strike = { impulse, closing, x, z, time, index: j - 1 }
            this.strikes?.push(strike)
            if (!last || time - last.time > 0.65 || hit.impulse > last.impulse) last = strike
          }
          // Sample this tick's bumper load separately from the HUD peak.
          // Even a gentle sustained push can keep us pinned after a hit.
          if (!i && hit.impulse > (pressure?.impulse ?? 0.05))
            pressure = {
              impulse: hit.impulse,
              x: hit.x - a.x,
              z: hit.z - a.z,
              dx: motorX - a.vx,
              dz: motorZ - a.vz,
              vx: motorX,
              vz: motorZ,
              yaw: a.yaw,
            }
        },
        0,
      )
    }
    // Defer committing the trial contacts until the interval is clear.
    const before = this.poses
    const u = !live && before && dt === step && clippedCorner(before, bodies)
    if (before && u) {
      if (this.strikes && mark !== undefined) this.strikes.length = mark
      const [mid, ...others] = goals.map((g, i) =>
        before[i] && !this.previous[i] ? interpolate(before[i], g, u, !!i) : g,
      )
      const frame = this.advance(
        mid,
        others,
        time - dt * (1 - u),
        dt * u,
        false,
        waypoint,
        support,
        roll,
        fixedTarget,
      )
      const first = this.pressure
      const end = this.advance(
        own,
        peers,
        time,
        dt * (1 - u),
        false,
        waypoint,
        support,
        roll,
        fixedTarget,
      )
      if (first && first.impulse > (this.pressure?.impulse ?? 0)) this.pressure = first
      end.split = { fraction: u, frame }
      return end
    }
    this.pressure = pressure
    this.last = last
    this.lastGoal = own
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
  private world: World
  private current?: Frame
  private vision: Perception
  private allies?: Alliance
  private pendingAllies?: AllianceMemory
  private origin?: number
  constructor(private readonly initial?: Continuation) {
    this.world = new World(initial?.peers)
    this.vision = new Perception(0, initial?.camera)
    this.pendingAllies = initial?.allies
    if (!initial) this.origin = 0
  }
  private local(t: number) {
    return t - (this.origin ??= t)
  }
  // Observe after the contact step so the estimate follows the robots
  // the driver sees, including a teammate displaced from a scoring bay.
  observeTeammates(traffic: Traffic, t: number, board: Match, reserved?: number): Placement[] {
    if (!traffic.roster) {
      this.allies = undefined
      this.pendingAllies = undefined
      return []
    }
    if (!this.current) return []
    if (this.allies?.roster.key !== traffic.roster.key) {
      board.agreement = traffic.agreement
      this.allies = new Alliance(traffic.roster, this.pendingAllies)
      this.pendingAllies = undefined
    }
    return this.allies.observe(this.local(t), this.current.peers, board, reserved) ?? []
  }
  alliesAt(t: number) {
    return this.allies?.memory(this.local(t)).robots ?? this.pendingAllies?.robots
  }
  historyAt(t: number): Continuation | undefined {
    if (!this.current) return this.initial && { ...this.initial, allies: this.pendingAllies }
    const now = this.local(t)
    return {
      peers: this.current.peers,
      camera: this.vision.memory(now),
      allies: this.allies?.memory(now),
    }
  }
  estimate?: Estimate
  prediction(now: number) {
    this.estimate = this.vision.snapshot(this.local(now))
    return forecast(this.estimate.tracks)
  }
  get last() {
    return this.current?.last
  }
  get peers() {
    return this.current?.peers
  }
  advance(driver: Driver, c: Config, at: Forecast, t: number, dt: number) {
    this.origin ??= t - dt
    const incoming = body({ ...driver.pose, ...driver.twist }, massOf(c, driver.held), BUMPER)
    this.current = this.world.advance(incoming, reference(at, t), t, dt, true)
    driver.roll?.record(dt, this.world.pressure)
    this.vision.record(this.local(t), this.current)
    const { x, z, yaw, vx, vz, omega } = this.current.own
    if (
      x === incoming.x &&
      z === incoming.z &&
      yaw === incoming.yaw &&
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

function interpolate(a: Body, b: Body, u: number, peer = false): Body {
  // At a handoff the measured pose and twist own the entire first tick.
  if (!u) return { ...a }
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
  const { vx, vz, omega } = result
  walls(result, peer)
  // Position projection is not a second velocity impulse.
  result.vx = vx
  result.vz = vz
  result.omega = omega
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

// Interpolation needs both poses, but the next steering decision must
// remain private until its issue tick, including on a fractional cut.
export function issuedTicks(start: number, t: number, stageStart = 0) {
  const tick = Math.round((t - stageStart - start) / step)
  // Subtracting a stage offset can round an exact issue time down.
  // Compare in the caller's clock so even a seek one ulp early stays early.
  const issue = stageStart + (start + tick * step)
  return Math.max(0, t < issue ? tick : tick + 1)
}

// Use the same playback code for local solves and worker results.
export function restoreContact(original: Plan, data: ContactData) {
  // Structured clone drops Object.freeze. The plan and every scrubbed
  // command must still carry a read-only pre-match assignment.
  const agreement = fixedAgreement(original.agreement ?? data.agreement)
  if (agreement !== original.agreement) original = { ...original, agreement }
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
    own.mass = mass[+(!missed && t >= grab && t < drop)]
    return {
      own,
      peers: a.peers.map((v, j) => interpolate(v, b.peers[j] ?? v, u, true)),
      last: a.last,
    }
  }
  const { tape, piece } = data
  const { scored, ended } = piece
  const called = piece.notes.findLast(([, note]) => note.pass)?.[1].pass
  const total = start + (frames.length - 1) * step
  const preloaded = p.req.mode === 'score'
  const missed = p.missed || ended === 'missed' || ended === 'dropped'
  const release =
      piece.released ??
      (p.feedStart <= from || (p.incoming && p.req.throwElapsed !== undefined)
        ? p.feedStart
        : p.incoming
          ? Infinity
          : elapsed(p.feedStart)),
    grab = preloaded ? p.grab : ended === 'missed' ? Infinity : elapsed(p.grab),
    drop = elapsed(p.drop),
    free = elapsed(p.free)
  const scheduled = p.phases.map((ph) => ({
    ...ph,
    start: elapsed(ph.start),
    end: min(total, elapsed(ph.end)),
    approach: ph.approach ? { ...ph.approach, stop: stopped(ph.approach.stop) } : undefined,
    at: (t: number) => robotAt(t).q,
    yaw: (t: number) => robotAt(t).yaw,
    speed: (t: number) => robotAt(t).speed,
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
  function robotAt(t: number): ReturnType<Plan['robot']> {
    const nominal = clock(t),
      s = p.robot(nominal),
      physical = sample(t)
    s.phase = phases.find((ph) => t < ph.end) ?? phases.at(-1)!
    if (!physical) return s
    const b = physical.own
    const arm = reachClock(t, 'arm', nominal)
    const joints = arm === nominal ? s.q : p.robot(arm).q
    const q = resisted(pressed([joints[0], joints[1], joints[2], b.x, b.z], piece, t), piece, t)
    return {
      ...s,
      q,
      f: fk(q, p.c.piece),
      yaw: b.yaw,
      speed: hypot(b.vx, b.vz),
      held: !missed && s.held,
    }
  }
  function resolved(t: number): ReturnType<Plan['sample']> {
    const time = piece.origin + clamp(t, start, total)
    const found = pieceAt(tape, p.c.piece, piece.id, time, !missed && carrying(plan, t))
    // Before a player brings it out, only the plan says where to expect it.
    const here = found ?? p.expected(min(t, p.intakeStart))
    return {
      ...robotAt(t),
      ...here,
      held: !!found?.held,
      insertion: found?.insertion ?? 0,
      grasp: found?.grasp,
      rollerAngle: turned(tape, time),
      absent: !found,
    }
  }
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
  const allies =
    data.roster && allianceHistory(data.roster, data.initial?.allies, frames, start, step)
  const plan: Plan = {
    ...p,
    agreement,
    teammateScores: data.teammateScores?.filter((event) => event.time <= total),
    alliesAt: allies && ((t) => (t >= start ? allies(min(t, total)).robots : undefined)),
    observedAt(t, readTwist, playback) {
      const count = (data.changes?.findLastIndex((r) => r.time <= t) ?? -1) + 1
      const last = data.intents?.findLast((r) => r.time <= t)
      const intent = last && t < last.time + interval * (last.knots.length - 1) ? last : undefined
      if (!revisions[count])
        revisions[count] = revise(
          original,
          data.changes!.slice(0, count).map((r) => r.change),
        )
      const elapsed = clock(t)
      const requests = readTwist && data.wheelRequests
      const i = requests ? 2 * (issuedTicks(start, playback?.time ?? t, playback?.start) - 1) : -1
      const issued = requests && Number.isFinite(requests[i])
      return {
        wheelRequest: issued ? { vx: requests[i], vz: requests[i + 1] } : undefined,
        trackingError: issued ? data.trackingErrors?.[i / 2] : undefined,
        twist: readTwist ? sample(t)?.own : undefined,
        plan: revisions[count],
        elapsed,
        drive: reachClock(t, 'drive', elapsed),
        arm: reachClock(t, 'arm', elapsed),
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
      const field = allies?.(min(t, total))
      // A piece on its way to rest already has its node to itself. When it will
      // settle is only the usual time, because nobody can know better yet.
      if (field && free <= t && t + 1e-9 < (scored?.time ?? free + p.flight.duration))
        field.rebound = { node: idOf(p.c), settles: field.elapsed + (free + p.flight.duration - t) }
      return {
        camera: cameraThrough(index).memory(t),
        peers: current.peers,
        allies: field,
        get field() {
          return memoryAt(tape, piece, min(t, total))
        },
      }
    },
    robot: robotAt,
    sample: resolved,
    pieces: { tape, piece },
    recorded: (t) => ({ tape, time: piece.origin + clamp(t, start, total) }),
    cue: called && called.cue - piece.origin,
    sightedAt:
      called?.sightedAt === undefined || called.sightedAt > piece.origin + total + 1e-9
        ? undefined
        : called.sightedAt - piece.origin,
    phases,
    missed,
    total,
    flight: { ...p.flight, scored: !!scored },
    landed: scored?.node,
    fell: ended === 'fell',
    drop,
    settled: scored?.time ?? Infinity,
    deploy: elapsed(p.deploy),
    stowed: elapsed(p.stowed),
    free,
    feedStart: release,
    intakeStart: preloaded ? p.intakeStart : elapsed(p.intakeStart),
    reachStart: elapsed(p.reachStart),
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
      const s = robotAt(t)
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

// Local steering can lead anywhere. With a cone in the hand, take a charge
// station slowly, or its ramp throws the cone out.
function gently(guide?: Pick<BumperRoll, 'steer'>): Pick<BumperRoll, 'steer'> {
  return {
    steer(b, goal) {
      const v = guide?.steer(b, goal) ?? goal
      const speed = hypot(v.vx, v.vz)
      if (speed <= rampSpeed) return v
      for (const s of stations) {
        const x = max(0, abs(b.x - s.x) - s.halfLength - BUMPER),
          z = max(0, abs(b.z - s.z) - s.halfWidth)
        const toward = (s.x - b.x) * v.vx + (s.z - b.z) * v.vz > 0
        const room = hypot(x, z)
        if ((!toward && room) || room > 1.5) continue
        const limit = Math.sqrt(rampSpeed ** 2 + 2 * 4.5 * room)
        if (speed > limit) return { ...v, vx: (v.vx * limit) / speed, vz: (v.vz * limit) / speed }
      }
      return v
    },
  }
}

// Reserve enough of the acceleration circle to brake at the measured
// bumper clearance. A sideways correction can otherwise use all of it.
function brakeToDock(x: number, mass: number, roll?: BumperRoll): Pick<BumperRoll, 'steer'> {
  const accel = min(PATH_ACCEL, defaultLimits.maxForce / mass)
  return {
    steer(b, goal) {
      const v = roll?.steer(b, goal) ?? goal
      if (v !== goal) return v
      // Reserve one tick of travel and 10% braking margin for wheel
      // load. Ease off over the last few cm as the bumper turns in.
      const room = max(0, min(x, GRID - extent(b.yaw)) - b.x - max(0, b.vx) * step)
      const limit = min(12 * room, Math.sqrt(2 * 0.9 * accel * room))
      // Test the next attainable speed. Even a request below the
      // limit can overshoot it when most of the thrust goes sideways.
      const dv = accel * step
      const scale = min(1, dv / max(0.001, hypot(v.vx - b.vx, v.vz - b.vz)))
      if (b.vx + (v.vx - b.vx) * scale <= limit) return v
      const vx = max(b.vx - dv, limit)
      const side = Math.sqrt(max(0, dv ** 2 - (vx - b.vx) ** 2))
      return { ...v, vx, vz: b.vz + clamp((v.vz - b.vz) * scale, -side, side) }
    },
  }
}

// Replay is the simulated world. Decisions run in timestamp order, past
// observations go to the controller, and only physics sees the current
// exact robots. The worker may integrate ahead for smooth playback, but
// no action can depend on a later frame or overwrite a previous one.
export function observedDrive(
  base: Plan,
  worldAt: AllianceWorld,
  from = 0,
  assist = true,
  sink?: (data: ContactData) => void,
  initial?: Continuation,
  until = Infinity,
  scoring?: Scoring,
  loading?: Loading,
  shared = worldAt.alliance && {
    roster: worldAt.alliance.roster,
    board: worldAt.alliance.board?.copy() ?? new Match(),
  },
  // Every stage of a run moves the same pieces. Alone, a drive brings its own.
  shares?: Pieces,
) {
  const pieces = shares ?? new Pieces(initial?.field, worldAt.robots, base.c.seed)
  if (!shares && initial?.clearGrid) pieces.clearGrid()
  try {
    return drive()
  } finally {
    if (!shares) pieces.field.free()
  }
  function drive() {
    const allies = shared && new Alliance(shared.roster, initial?.allies)
    if (shared && worldAt.alliance?.agreement) shared.board.agreement = worldAt.alliance.agreement
    const teammateScores: TeammateScore[] = []
    const strikes: Impact[] = []
    const requests: number[] = []
    const errors: number[] = []
    const world = new World(initial?.peers, initial?.own, strikes, assist)
    const sensor = new Perception(base.c.seed, initial?.camera)
    const pilot = assist ? new Passing(base, from) : undefined
    const reach = new ReachGuard(initial?.lead, initial?.armRate)
    const windows = dockingWindows(base)
    const hands = new Handler(pieces, base, from)
    // Only an unloaded robot with a pickup ahead of it has anything to wait for.
    const collecting = base.req.mode !== 'score' && Number.isFinite(base.grab)
    let waited = 0,
      leant = 0,
      loose = 0,
      over = 0,
      left = false
    const mass = [massOf(base.c, false), massOf(base.c, true)]
    const frames: Frame[] = [],
      times: number[] = []
    // A short history is already available when a new delivery is requested.
    for (let i = initial ? 0 : 14; i > 0; i--) {
      const t = from - i * framePeriod
      const s = base.robot(max(0, t))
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
    let lastVia: Point | undefined
    let roll: BumperRoll | undefined
    const escape =
      pilot && (!base.c.passage || base.c.passage === 'auto')
        ? new ContactEscape(base.c.piece === 'cone')
        : undefined
    let estimate: Estimate | undefined
    function recording(): ContactData {
      return {
        initial,
        agreement: shared?.board.agreement ?? base.agreement,
        roster: shared?.roster,
        teammateScores: shared && teammateScores,
        opening,
        tape: pieces.field.tape,
        piece: hands.record,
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
        pilot?.update(now, drive, rate, observe, odom ? odometry(odom, step) : initial?.own) ?? 1
      const p = pilot?.plan ?? base
      const dock = windows.find((d) => drive >= d.stop && progress < d.commit)
      const s = p.robot(progress)
      const command = robot(p, drive, mass[+s.held])
      // A retry clamps negative time, halving the centred difference.
      // A redirected throw can supply the actual preceding encoder sample.
      if (!i && !from && !initial?.own && p.req.brake) {
        const { vx, vz, omega } = p.req.brake
        const before = p.robot(-step / 2)
        if (before.q[3] === command.x && before.q[4] === command.z && before.yaw === command.yaw)
          Object.assign(command, { vx, vz, omega })
      }
      command.vx *= rate
      command.vz *= rate
      command.omega *= rate
      let d = pilot?.offset(now)
      if (d) {
        command.x += d.x
        command.z += d.z
        command.vx += d.vx
        command.vz += d.vz
        if (abs(d.x) + abs(d.z) > 1e-8) changed = true
      }
      const previous = frames.at(-1)
      const exposed = !inside(arm === progress ? s.q : p.robot(arm).q, p.c.piece, s.held)
      const correcting =
        previous && (paused || hypot(previous.own.x - command.x, previous.own.z - command.z) > 0.32)
      // Only back out to turn if the arm is already tucked. A displaced
      // reach near the ramp must retract before we can drive onto it.
      const retreat =
        correcting &&
        pilot &&
        paused > 0.52 &&
        !exposed &&
        s.held &&
        command.x > 0.5 &&
        abs(turn(previous.own.yaw - command.yaw)) > 0.11
          ? tracker.turnSpace(previous.own, command, observe())
          : undefined
      // A moving bumper can carry us sideways without much tracking error.
      // Even during a redirected throw the wrist can still be safely tucked.
      // Leave the last two metres to the pickup and contact controllers.
      const transit = s.held
        ? ['Drive', 'Strafe', 'Deploy'].includes(s.phase.name)
        : ['To pickup', 'Approach'].includes(s.phase.name) &&
          previous &&
          hypot(previous.own.x - p.pick[3], previous.own.z - p.pick[4]) > 2
      const goal = s.held ? p.dock : p.pick
      const via =
        previous && !exposed && transit
          ? escape?.steer(
              now,
              previous.own,
              observe,
              { x: goal[3], z: goal[4] },
              s.held,
              p.req.lanes?.Drive,
            )
          : undefined
      // A stopped approach can still have a moving offset. If escape
      // steering has left it behind, return via the last checked turn.
      if (
        lastVia &&
        !via &&
        !retreat &&
        !dock &&
        s.held &&
        !exposed &&
        transit &&
        paused &&
        rate === 0 &&
        previous &&
        d &&
        hypot(command.x - previous.own.x, command.z - previous.own.z) > 0.32 &&
        escape?.blockedReturn(now, previous.own, command, lastVia) &&
        pilot?.abandonOffset(now, drive)
      ) {
        const q = p.robot(drive).q
        command.x = q[3]
        command.z = q[4]
        command.vx = command.vz = 0
        d = pilot.offset(now)
        tracker.resume(now, lastVia)
        escape.finishSlide()
      }
      lastVia = via
      const waypoint =
        (via && { ...via, slide: s.held }) ??
        retreat ??
        (correcting && pilot && exposed && approachingRamp(previous.own)
          ? { x: previous.own.x, z: previous.own.z }
          : correcting
            ? tracker.steer(
                now,
                previous.own,
                observe().tracks.map((b) => body(b)),
                command,
                paused > 0.55,
              )
            : undefined)
      const support =
        exposed || (s.phase.name !== 'Drive' && s.phase.name !== 'To pickup')
          ? { ...supportAt(p, frames, times, i, arm, !!reach.clocks), exposed }
          : undefined
      // Only an assisted, tucked chassis on a driving leg may roll off a
      // bumper. Leave the approach to an incoming cube on its catch line.
      const cruise =
        (s.phase.approach && !p.incoming) ||
        ['Drive', 'To pickup', 'Return', 'Strafe'].includes(s.phase.name)
      roll =
        pilot && cruise && !exposed && !dock && !waypoint ? (roll ?? new BumperRoll()) : undefined
      // Leave close-in turns, reverse legs and active avoidance to their
      // existing controllers. Only a clear forward approach can keep rolling.
      const guide =
        escape?.guide(now, odom && !exposed && transit ? odom : undefined, step, roll) ?? roll
      const approach =
        pilot &&
        odom &&
        s.held &&
        s.phase.name === 'Deploy' &&
        s.phase.approach &&
        reach.clocks &&
        !waypoint &&
        guide === roll &&
        !escape?.bypass(now) &&
        !world.pressure &&
        command.vx >= 0 &&
        odom.x < goal[3] &&
        s.phase.at(s.phase.start)[3] + BUMPER < goal[3] &&
        pilot.rateAt(now) === undefined &&
        !observe().tracks.length &&
        !approachingRamp(odom)
      // A turning corner may still be inside the planner's clearance margin.
      // Keep braking there if the wheels have already lost the reference.
      const brake =
        approach &&
        (fieldClear(odom.x, odom.z, extent(odom.yaw)) ||
          abs(odom.vx - command.vx) > PATH_ACCEL * step)
      const clear =
        brake &&
        !exposed &&
        clearSegment(odom.x, odom.z, extent(odom.yaw) - 1e-6, goal[3], goal[4], BUMPER - 1e-6)
      const frame = world.advance(
        command,
        reference(worldAt, now),
        now,
        step,
        false,
        waypoint,
        support,
        s.held && p.c.piece === 'cone' && !brake
          ? gently(guide)
          : brake
            ? brakeToDock(goal[3], command.mass, roll)
            : guide,
      )
      escape?.record(now, world.pressure)
      roll?.record(step, world.pressure)
      sensor.record(now, frame)
      if (allies) {
        // The observer runs on the field clock after contact. Steering
        // still has only the delayed camera frames. Share a node once the field
        // has counted it, including links with 1414's settled piece.
        const { scored } = hands.record
        if (scored) shared!.board.count(scored.node, p.c)
        const reserved = p.req.mode === 'pickup' ? undefined : idOf(p.c)
        const placed = allies.observe(now, frame.peers, shared!.board, reserved)
        for (const placement of placed ?? []) {
          teammateScores.push({ time: now, placement })
          pieces.deliver(idOf(placement), placement.piece)
        }
      }
      if (reach.clocks) frame.reach = reach.clocks
      frames.push(frame)
      times.push(progress)
      const b = frame.own
      const delta = hypot(b.x - command.x, b.z - command.z)
      // Record only the committed step. At a displaced handoff or first
      // impact the drive goal is still the only request issued.
      if (pilot && (world.wheelRequest || delta)) {
        const v = world.wheelRequest ?? command
        while (errors.length < i) {
          requests.push(NaN, NaN)
          errors.push(Infinity)
        }
        requests.push(v.vx, v.vz)
        errors.push(
          waypoint || world.wheelRequest?.override
            ? Infinity
            : max(
                hypot(v.vx - command.vx, v.vz - command.vz),
                hypot(b.vx - command.vx, b.vz - command.vz),
              ),
        )
      }
      const angle = abs(turn(b.yaw - command.yaw))
      const displaced =
        delta > 1e-8 ||
        angle > 1e-8 ||
        hypot(b.vx - command.vx, b.vz - command.vz) > 1e-6 ||
        abs(b.omega - command.omega) > 1e-6
      frame.maxOffset = maxOffset = max(maxOffset, delta)
      // Bring the pieces up to this tick. A cone is let go early enough to meet
      // the hand, once the player can see that the robot is nearly lined up.
      const linedUp =
        delta < 0.035 &&
        angle < 0.03 &&
        (rate > 0.84 || (dock?.pickup && !displaced)) &&
        abs(arm - progress) < 0.015 &&
        hypot(b.x - p.pick[3], b.z - p.pick[4]) < 0.19 &&
        (!frame.last || now - frame.last.time > 0.35)
      const coming =
        collecting && tipFirst(p.c) && progress < p.grab && progress > p.feedStart - 1.6
      const shove = hands.advance(
        {
          t: now,
          own: b,
          q: pressed((arm === progress ? s : p.robot(arm)).q, hands.record, now),
          progress,
          peers: frame.peers,
        },
        coming ? (linedUp && progress >= p.feedStart - chute.wait ? 'ready' : 'coming') : undefined,
      )
      if (shove) world.brace(shove)
      // Once the wheels have closed on it, the wrist knows more than an old image.
      if (progress < p.grab) {
        const clock = (initial?.camera.elapsed ?? 0) + now
        hands.watch(now, clock, b, frame.peers, progress >= p.reachStart)
      }
      // The next drive usually starts here, so make this easy to come back to.
      if (progress >= p.free && !left) {
        pieces.field.checkpoint()
        left = true
      }
      // The camera has shown that the cube is not where this command is going.
      if (hands.news) break
      const { record } = hands
      // Whatever this command was for, the wheels have the piece. Go and score.
      // Shoved off the pickup with the piece already in, there is nothing to go back for.
      const early =
        base.req.mode !== 'score' && (progress < p.reachStart || !!reach.clocks || paused > 0.1)
      const searching = base.missed || base.lostThrow || early
      if (hands.holding && searching && progress < p.grab) {
        record.ended = 'caught'
        break
      }
      if (now >= until) break
      if (progress >= p.total) {
        // The arm is home. Watch what was let go until it has settled somewhere.
        const pending = Number.isFinite(p.drop) && !record.scored && base.req.mode !== 'pickup'
        const watching = pending || (base.missed && !hands.atRest)
        over += step
        if (!watching || (hands.atRest && over > 0.45) || over > 4) {
          if (pending && !hands.inPlace(idOf(p.c))) record.ended = 'fell'
          break
        }
      }
      if (record.scored && progress >= p.stowed && !p.req.roundTrip) break
      // An empty wrist says so at once. Give the wheels a moment to catch a slip.
      const carrying = progress >= p.grab && progress < p.drop
      loose = carrying && !hands.bitten ? loose + step : 0
      if (loose > 0.5 || (loose && progress > p.drop - step)) {
        record.ended = 'dropped'
        break
      }
      // The goal selector only sees this tick's odometry and the same
      // delayed detections as the steering controller. End this command
      // here if a different legal bay has become a better destination.
      if (pilot && i > 0 && i % Math.round(decisionPeriod / step) === 0) {
        const measured = () => restoreContact(base, recording()).plan
        if (
          loading &&
          !s.held &&
          (hands.record.released === undefined || !!p.incoming) &&
          ['To pickup', 'Approach', 'Intake'].includes(s.phase.name) &&
          loading.observe(p, b, observe(), measured, progress)
        )
          break
        if (
          scoring &&
          s.held &&
          (transit || (s.phase.name === 'Place' && paused > 0.55 && !exposed))
        ) {
          const bypass =
            escape?.bypass(now) ??
            (transit && !exposed && p.req.lanes?.Drive === undefined
              ? escape?.atDivider(b, { x: goal[3], z: goal[4] }, observe())
              : undefined)
          const diverted = !!d && (hypot(d.x, d.z) > 0.55 || delta > 0.45)
          if (
            (bypass !== 'ramp' || escape?.crossingReady(now)) &&
            scoring.observe(p, b, observe(), diverted, measured, bypass)
          )
            break
        }
      }
      if (now > base.total + 45 || paused > 20) {
        unaligned = now
        break
      }
      // A swerve chassis can keep translating while the gyro loop restores
      // its heading. Hold the wrist independently. The dock still requires
      // both position and heading before a grip or release.
      const turning = angle > 0.24 || abs(b.omega - command.omega) > 1.75
      const unstable = s.phase.approach && displaced && (delta > 0.28 || (!pilot && turning))
      // The wheels decide when the piece is in. With the hand at the bottom of its
      // stroke there is nothing more to wait for, even while being shoved.
      const gripping =
        collecting &&
        progress >= p.intakeStart &&
        progress < p.grab &&
        !reach.clocks &&
        hands.bitten
      if (gripping && progress >= p.bottom) {
        progress = p.grab
        rate = 1
        paused = 0
        changed = true
        continue
      }
      // Keep the wheel reference moving on a clear scoring approach.
      // A transverse error still holds the wrist on its independent clock.
      if (!gripping && ((dock && displaced) || (unstable && !clear))) {
        // A hand that is up against the station itself keeps the chassis off line.
        // Waiting does not change that, so it is a miss like any other.
        if (collecting && shove && progress >= p.reachStart && progress < p.grab) leant += step
        if (leant > 1.5 * patience) {
          hands.record.ended = 'missed'
          break
        }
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
      const lag = pilot ? delta : max(delta, 0.3 * angle)
      const followRate = displaced ? 1 - clamp((lag - 0.01) * 1.8, 0, 0.86) : 1
      const scheduled = (!displaced || delta <= 0.01) && pilot?.rateAt(now + step)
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
        !!via || !!unstable || (!!pilot && turning),
        frame.last?.time,
      )
      if (reach.clocks) changed = true
      if (collecting && progress < p.grab && advance >= p.grab && !hands.bitten) {
        // Nothing yet. Stay down with the wheels turning before giving up.
        advance = p.grab - 1e-6
        waited += step
        changed = true
        // A cube can jam on the lower rollers with the hand a little high.
        if (waited > 0.1 && base.c.piece === 'cube') hands.press(now)
        if (waited > patience) {
          hands.record.ended = 'missed'
          break
        }
      }
      if (progress < p.total && advance >= p.total) advance = p.total
      progress = advance
      rate = next
    }
    hands.record.notes.push([
      frames.length * step + from,
      { pass: pieces.pass, reload: pieces.reload, letting: pieces.letting },
    ])
    const data = recording()
    if (requests.length) {
      data.wheelRequests = new Float64Array(requests)
      data.trackingErrors = new Float32Array(errors)
    }
    const result = restoreContact(base, data)
    if (allies) data.teammateScores = result.plan.teammateScores
    sink?.(data)
    return { ...result, news: hands.news }
  }
}
/** Seconds past the usual moment before a robot gives up on an empty hand. */
const patience = 0.8
