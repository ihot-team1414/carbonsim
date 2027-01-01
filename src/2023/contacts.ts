import { otherHalf, type Forecast } from './avoidance'
import {
  Alliance,
  allianceHistory,
  type AllianceMemory,
  type AllianceWorld,
  type Roster,
} from './alliance'
import { Match, fixedAgreement, idOf, type Placement, type TeammateScore } from './match'
import type { Traffic } from './traffic'
import { defaultLimits, type Body } from '../../shared/physics'
import { bumperClearance } from '../../shared/physics/bumpers'
import { odometry } from '../../shared/sim'
import { ArmDrive } from './armDrive'
import { offDeck, ontoRamp, reference, Steer, turn, type Goal } from './chassis'
import { BumperRoll, type Pressure } from './glance'
import { ContactEscape, DockTracker, Unhook, startAtContact, type Point } from './contactTracking'
import {
  BUMPER,
  PATH_ACCEL,
  RAD,
  clamp,
  extent,
  fk,
  inside,
  type Config,
  type Pose,
} from './kinematics'
import { GRID, stations } from './fieldLayout'
import {
  bumpSpeed,
  clearSegment,
  crossingSpeed,
  fieldClear,
  fitField,
  rampSpeed,
} from './navigation'
import { weights } from './physics'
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
import { inverseLoads, tipFirst, type Plan } from './motion'
import {
  pressed,
  Handler,
  memoryAt,
  Pieces,
  startOf,
  type FieldMemory,
  type PieceRecord,
} from './handling'
import { attention } from './opponents'
import {
  boxBot,
  rowsAt,
  slice,
  type Bump,
  type PieceField,
  type Setup,
  type Tape,
} from './pieceField'
import { carrying, chute, pieceAt, turned } from './practice'

const { abs, hypot, min, max } = Math
/** One round of orders and readings. The engine ticks twice in between. */
const step = slice
/** How far motors and tyres let a robot that is doing well stray from its line. Only
 *  beyond that has something gone wrong. */
const usual = { offset: 0.05, angle: 0.05, speed: 0.35, spin: 0.6 }
/** Close enough to a dock, and slow enough, for the hand to do its work. */
const docked = { offset: 0.022, angle: 0.03, speed: 0.12, spin: 0.25 }

export type Impact = {
  time: number
  index: number
  impulse: number
  closing: number
  x: number
  z: number
}
const massOf = (c: Config, held: boolean) => weights(c, held).reduce((sum, m) => sum + m, 0)
function robot(p: Plan, t: number): Goal {
  const { q, yaw, speed } = p.robot(t),
    a = p.robot(t - step / 2),
    b = p.robot(t + step / 2)
  // The centred difference can straddle a completed stop and command
  // one more push into the wall. Keep the incoming twist at a handoff
  // and the centred estimate through departures and moving joins.
  const stopped = t > 0 && speed === 0 && b.q[3] === q[3] && b.q[4] === q[4]
  return {
    x: q[3],
    z: q[4],
    yaw,
    vx: stopped ? 0 : (b.q[3] - a.q[3]) / step,
    vz: stopped ? 0 : (b.q[4] - a.q[4]) / step,
    omega: turn(b.yaw - a.yaw) / step,
  }
}

/** The other robots as they set off: on the line of their recording and at its speed. */
export function lineup(at: AllianceWorld, t: number, own?: Body): Setup['peers'] {
  return reference(at, t).map((r, i) => {
    const spec = at.robots?.[i] ?? boxBot
    const start: Body = { ...r, mass: spec.mass, half: spec.half }
    // A newly selected recording may already have somebody where we stand.
    if (own && bumperClearance(own, start, own.half, start.half) < 0) startAtContact(own, start)
    return { spec, at: start }
  })
}

// Contact comes in over several slices. Add up what one blow delivers, so that the
// reading does not depend on how finely the engine looks at it.
const blow = 0.1 // s
const separate = 0.25 // s without contact before the next one counts as new
class Blows {
  /** As far as it is known by now. What a blow still adds makes a new reading. */
  last?: Impact
  private shown?: Impact
  private readonly open = new Map<number, { hit: Impact; seen: number; counted: boolean }>()
  constructor(private readonly strikes?: Impact[]) {}
  record(time: number, bumps: readonly Bump[]) {
    for (const { index, impulse, closing, x, z } of bumps) {
      let entry = this.open.get(index)
      if (!entry || time - entry.seen > separate) {
        entry = { hit: { time, index, impulse: 0, closing, x, z }, seen: time, counted: false }
        this.open.set(index, entry)
      }
      entry.seen = time
      const { hit } = entry
      // What follows is a push.
      if (time - hit.time > blow) continue
      hit.impulse += impulse
      hit.closing = max(hit.closing, closing)
      if (hit.impulse <= 4) continue
      if (!entry.counted) this.strikes?.push(hit)
      entry.counted = true
      const { shown } = this
      if (!shown || shown === hit || time - shown.time > 0.65 || hit.impulse > shown.impulse) {
        this.shown = hit
        this.last = { ...hit }
      }
    }
    return this.last
  }
}
/** What the bumper feels: where it is pressed hardest, and the speed that cost us. */
export function pressureOf(before: Body, bumps: readonly Bump[]): Pressure | undefined {
  let most: Bump | undefined
  for (const b of bumps) if (b.impulse > (most?.impulse ?? 0.15)) most = b
  if (!most) return
  const { impulse, x, z, jx, jz } = most
  return {
    impulse,
    x: x - before.x,
    z: z - before.z,
    dx: -jx / before.mass,
    dz: -jz / before.mass,
    vx: before.vx,
    vz: before.vz,
    yaw: before.yaw,
  }
}

/** Everybody as measured at the end of a slice. */
type Frame = {
  own: Body
  reach?: ReachClocks
  // Largest tracking error measured up to this slice, before any later
  // re-aim or assist switch discards the unplayed part of the drive.
  maxOffset: number
  peers: Body[]
  last?: Impact
}
export type Continuation = {
  camera: CameraMemory
  /** Empty for a new lineup, which then sets off from its own recording. */
  peers: Body[]
  allies?: AllianceMemory
  own?: Body
  lead?: number
  armRate?: number
  /** The field itself, with the robots, the players and any pass in it. */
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

/** What the robot and the crew can see while a driver has the sticks: the other
 *  robots through the camera, partners at work, and the last hit. */
export class LiveContact {
  private readonly blows = new Blows()
  private current?: Frame
  private vision: Perception
  private allies?: Alliance
  private pendingAllies?: AllianceMemory
  private origin?: number
  constructor(private readonly initial?: Continuation) {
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
  /** Look at the field as it is at the end of a slice. */
  see(field: PieceField, t: number) {
    this.origin ??= t - step
    const [own, ...peers] = field.bodies.map((b) => ({ ...b }))
    const last = this.blows.record(t, field.bumps)
    this.current = { own, peers, last, maxOffset: 0 }
    this.vision.record(this.local(t), this.current)
  }
}

function interpolate(a: Body, b: Body, u: number): Body {
  return {
    x: a.x + u * (b.x - a.x),
    z: a.z + u * (b.z - a.z),
    yaw: a.yaw + u * turn(b.yaw - a.yaw),
    vx: a.vx + u * (b.vx - a.vx),
    vz: a.vz + u * (b.vz - a.vz),
    omega: a.omega + u * (b.omega - a.omega),
    mass: a.mass,
    half: a.half,
  }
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
    const a = frames[i],
      b = frames[min(i + 1, frames.length - 1)],
      u = f - i
    const own = interpolate(a.own, b.own, u)
    // A late impact defers the transfer itself. Only an uninterrupted
    // reach can change mass, and only at its actual handoff instant.
    own.mass = mass[+(!missed && t >= grab && t < drop)]
    return {
      own,
      peers: a.peers.map((v, j) => interpolate(v, b.peers[j] ?? v, u)),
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
  // What the drive team's software goes by: the setpoints of the arm, and the chassis
  // as odometry has it. Nobody believes to be a few millimetres inside a wall.
  function robotAt(t: number): ReturnType<Plan['robot']> {
    const nominal = clock(t),
      s = p.robot(nominal),
      physical = sample(t)
    s.phase = phases.find((ph) => t < ph.end) ?? phases.at(-1)!
    if (!physical) return s
    const b = physical.own
    const arm = reachClock(t, 'arm', nominal)
    const joints = arm === nominal ? s.q : p.robot(arm).q
    const at = { x: b.x, z: b.z }
    fitField(at, extent(b.yaw))
    const { x, z } = hypot(at.x - b.x, at.z - b.z) < 0.02 ? at : b
    const q = pressed([joints[0], joints[1], joints[2], x, z], piece, t)
    return {
      ...s,
      q,
      f: fk(q, p.c.piece),
      yaw: b.yaw,
      speed: hypot(b.vx, b.vz),
      held: !missed && s.held,
    }
  }
  const onTape = (t: number) => piece.origin + clamp(t, start, total)
  // Everything as the engine had it.
  function resolved(t: number): ReturnType<Plan['sample']> {
    // A run that began on the way there has no tape of what came before.
    if (t < start)
      return { ...p.sample(t), phase: phases.find((ph) => t < ph.end) ?? phases.at(-1)! }
    const time = onTape(t)
    const found = pieceAt(tape, p.c.piece, piece.id, time, !missed && carrying(plan, t))
    // Before a player brings it out, only the plan says where to expect it.
    const here = found ?? p.expected(min(t, p.intakeStart))
    const { joints, chassis } = tape.track.robot(0, time)
    const [a, b, c] = joints
    const q: Pose = [a / RAD, b / RAD, c / RAD, chassis.x, chassis.z]
    return {
      ...robotAt(t),
      ...here,
      q,
      f: fk(q, p.c.piece),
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
          return memoryAt(tape, piece, clamp(t, start, total))
        },
      }
    },
    robot: robotAt,
    sample: resolved,
    pieces: { tape, piece },
    recorded: (t) => ({ tape, time: onTape(t) }),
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
      const loads = inverseLoads(p.c, {
        robot: (at) => {
          const s = robotAt(clamp(at, start, total))
          const { joints } = tape.track.robot(0, onTape(at))
          return { ...s, q: [...joints.map((v) => v / RAD), s.q[3], s.q[4]] as Pose }
        },
        roller: (at) => turned(tape, onTape(at)),
        twist: (at) => sample(clamp(at, start, total))?.own,
        idle: t >= plan.free || t < plan.intakeStart,
        dt: 2 * step,
        t,
      })
      // The engine knows what each wheel motor really drew.
      const { a, b, u } = rowsAt(tape, tape.motors, onTape(t))
      const wheels = loads.wheels.map((w, i) => {
        const [angle, speed, amps, volts] = [0, 1, 2, 3].map((k) => {
          const v = a[4 * i + k]
          return k ? v + (b[4 * i + k] - v) * u : v + turn(b[4 * i] - v) * u
        })
        return { ...w, angle, speed, current: amps, volts }
      })
      return { ...loads, wheels, speed: robotAt(t).speed }
    },
  }
  const struck = frames.find((f) => f.last)?.last
  // With all that the blow delivered, which takes a few slices.
  const firstHit =
    struck &&
    frames.findLast((f) => f.last?.time === struck.time && f.last.index === struck.index)!.last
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

// Local steering can lead anywhere. With a cone in the hand, take a charge station and
// its cable slowly, or they throw the cone out.
function gently(cone: boolean, guide?: Pick<BumperRoll, 'steer'>): Pick<BumperRoll, 'steer'> {
  const [easy, bump] = cone ? [rampSpeed, bumpSpeed] : [crossingSpeed]
  return {
    steer: (b, goal) => ({
      ...goal,
      ...ontoRamp(b as Body, guide?.steer(b, goal) ?? goal, easy, BUMPER, bump),
    }),
  }
}

// How long the wheels take to answer a request. One that is `acceleration * answer` off
// the measured speed gets about that acceleration out of them.
const answer = 0.06 // s
// Reserve enough of the acceleration circle to brake at the measured
// bumper clearance. A sideways correction can otherwise use all of it.
function brakeToDock(x: number, mass: number, roll?: BumperRoll): Pick<BumperRoll, 'steer'> {
  const accel = min(PATH_ACCEL, defaultLimits.maxForce / mass)
  return {
    steer(b, goal) {
      const v = roll?.steer(b, goal) ?? goal
      if (v !== goal) return v
      // Reserve the travel until the wheels answer and 10% braking margin for
      // wheel load. Ease off over the last few cm as the bumper turns in.
      const room = max(0, min(x, GRID - extent(b.yaw)) - b.x - max(0, b.vx) * (step + answer))
      const limit = min(12 * room, Math.sqrt(2 * 0.9 * accel * room))
      // Test the next attainable speed. Even a request below the
      // limit can overshoot it when most of the thrust goes sideways.
      const dv = accel * answer
      const scale = min(1, dv / max(0.001, hypot(v.vx - b.vx, v.vz - b.vz)))
      if (b.vx + (v.vx - b.vx) * scale <= limit) return v
      const vx = max(b.vx - dv, limit)
      const side = Math.sqrt(max(0, dv ** 2 - (vx - b.vx) ** 2))
      return { ...v, vx, vz: b.vz + clamp((v.vz - b.vz) * scale, -side, side) }
    },
  }
}

/** The field as a run finds it, and the robots on it. A new lineup sets off along its
 *  recording. Everybody else carries on from wherever they are. */
export function enter(p: Plan, worldAt: AllianceWorld, from = 0, initial?: Continuation) {
  if (from > 0 && !initial?.field && !initial?.own) initial = soFar(p, from) ?? initial
  const fresh = !initial?.field || !initial.peers.length
  const start = initial?.field ? undefined : startOf(p, from)
  // Without a field there may still be a measured pose and twist to set off from.
  const own = start && { ...start, at: { ...start.at, ...initial?.own } }
  const at = initial?.own ?? (own && { ...own.at, mass: 0, half: BUMPER })
  return {
    memory: initial?.field,
    own,
    peers: fresh ? lineup(worldAt, from, at as Body | undefined) : undefined,
    seed: p.c.seed,
  }
}

/** Traffic can join in the middle of a command, with a cube in the air or a hand half
 *  closed. Carry out the part before that alone on the field, and go on from there. */
function soFar(p: Plan, from: number): Continuation | undefined {
  let times: number[] = []
  const alone = observedDrive(
    p,
    () => [],
    0,
    false,
    (data) => (times = data.times),
    undefined,
    from + 1,
  )
  const i = times.findIndex((t) => t >= from - 1e-6)
  const then = i > 0 ? alone.plan.historyAt!(i * step) : undefined
  return then && { ...then, peers: [], own: alone.sample(i * step)!.own }
}

// The worker may integrate ahead for smooth playback, but decisions run in
// timestamp order. Past observations go to the controller, it asks for wheel speeds
// and arm positions, and the engine moves everybody. No action can depend on a later
// frame or overwrite a previous one.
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
  const pieces = shares ?? new Pieces(enter(base, worldAt, from, initial))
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
    const { field } = pieces
    const blows = new Blows(strikes)
    const steer = new Steer()
    const hand = new ArmDrive()
    let pose: Pose | undefined
    let pressure: Pressure | undefined
    const sensor = new Perception(base.c.seed, initial?.camera)
    const pilot = assist ? new Passing(base, from) : undefined
    const reach = new ReachGuard(initial?.lead, initial?.armRate)
    const windows = dockingWindows(base)
    const hands = new Handler(pieces, base, from)
    // Only an unloaded robot with a pickup ahead of it has anything to wait for.
    const collecting = base.req.mode !== 'score' && Number.isFinite(base.grab)
    let linedUp = false
    let waited = 0,
      leant = 0,
      loose = 0,
      over = 0,
      down = 0,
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
    const unhook = new Unhook()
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
        tape: field.tape,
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
        last: blows.last,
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
        pilot?.update(now, drive, rate, observe, odom ? odometry(odom, step) : field.bodies[0]) ?? 1
      const p = pilot?.plan ?? base
      const dock = windows.find((d) => drive >= d.stop && progress < d.commit)
      const s = p.robot(progress)
      const command: Body = { ...robot(p, drive), mass: mass[+s.held], half: BUMPER }
      // A retry clamps negative time, halving the centred difference.
      // A redirected throw can supply the actual preceding encoder sample.
      if (!i && !from && !initial?.own && p.req.brake) {
        const { vx, vz, omega } = p.req.brake
        const start = p.robot(-step / 2)
        if (start.q[3] === command.x && start.q[4] === command.z && start.yaw === command.yaw)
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
      const q = (arm === progress ? s : p.robot(arm)).q
      const exposed = !inside(q, p.c.piece, s.held)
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
      const waypoint: (Point & { slide?: boolean; yaw?: number }) | undefined =
        (previous && pilot && transit && !exposed && !dock
          ? unhook.steer(now, previous.own, steer.request)
          : undefined) ??
        (via && { ...via, slide: s.held }) ??
        retreat ??
        (correcting && pilot && exposed && approachingRamp(previous.own)
          ? { x: previous.own.x, z: previous.own.z }
          : correcting
            ? tracker.steer(
                now,
                previous.own,
                observe().tracks.map((b) => ({
                  ...b,
                  omega: 0,
                  mass: boxBot.mass,
                  half: boxBot.half,
                })),
                command,
                paused > 0.55,
              )
            : undefined)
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
        escape?.guide(now, odom && !exposed && transit ? odom : undefined, answer, roll) ?? roll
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
        !pressure &&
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
        (fieldClear(odom.x, odom.z, extent(odom.yaw)) || abs(odom.vx - command.vx) > usual.speed)
      const clear =
        brake &&
        !exposed &&
        clearSegment(odom.x, odom.z, extent(odom.yaw) - 1e-6, goal[3], goal[4], BUMPER - 1e-6)
      // Ask for wheel speeds, arm positions and treads, and see what comes of it. The
      // first frame is how the last command left everybody.
      const incoming = p.req.mode !== 'score' && progress < p.grab
      if (previous) {
        const aim = waypoint ? { ...command, ...waypoint, vx: 0, vz: 0 } : command
        const ours = steer.ask({ ...previous.own, mass: mass[+s.held] }, aim, {
          dock: !waypoint && !command.vx && !command.vz,
          slide: waypoint?.slide,
          guide: brake
            ? brakeToDock(goal[3], mass[+s.held], roll)
            : gently(s.held && p.c.piece === 'cone', guide),
        })
        // Nobody can see over the edge of a charge station but the camera.
        const seen =
          pilot && stations.some((s) => abs(previous.own.x - s.x) < s.halfLength + 1)
            ? observe().tracks.map((b) => ({ ...b, half: otherHalf }))
            : []
        // The pose due one slice from now, at the pace of the last one.
        const aimed = pressed(q, hands.record, now)
        const pace = arm - (previous.reach?.arm ?? times.at(-1)!)
        const next = pace > 0 ? pressed(p.robot(arm + pace).q, hands.record, now + step) : aimed
        const setpoint = hand.aim(p.c, s.held, [pose ?? aimed, aimed, next])
        pose = aimed
        const coming = collecting && tipFirst(p.c) && incoming && progress > p.feedStart - 1.6
        hands.advance(
          {
            t: now,
            own: previous.own,
            peers: previous.peers,
            q: setpoint,
            progress,
            drive: offDeck(previous.own, ours, seen),
            others: reference(worldAt, now, i % attention === 1),
          },
          coming
            ? linedUp && progress >= p.feedStart - chute.wait
              ? 'ready'
              : 'coming'
            : undefined,
        )
        pressure = pressureOf(previous.own, field.bumps)
      }
      const last = blows.record(now, previous ? field.bumps : [])
      const [own, ...peers] = field.bodies
      const frame: Frame = {
        own: { ...own, mass: mass[+s.held] },
        peers: peers.map((peer) => ({ ...peer })),
        last,
        maxOffset: 0,
      }
      escape?.record(now, pressure)
      roll?.record(step, pressure)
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
      // At a displaced handoff the drive goal is the only request issued so far.
      if (pilot && previous && steer.request) {
        const v = steer.request
        // It was issued at the start of the slice that has just passed.
        while (errors.length < i - 1) {
          requests.push(NaN, NaN)
          errors.push(Infinity)
        }
        requests.push(v.vx, v.vz)
        errors.push(
          waypoint || v.override
            ? Infinity
            : max(
                hypot(v.vx - command.vx, v.vz - command.vz),
                hypot(b.vx - command.vx, b.vz - command.vz),
              ),
        )
      }
      const angle = abs(turn(b.yaw - command.yaw))
      const strayed = (limits: typeof usual) =>
        delta > limits.offset ||
        angle > limits.angle ||
        hypot(b.vx - command.vx, b.vz - command.vz) > limits.speed ||
        abs(b.omega - command.omega) > limits.spin
      const displaced = strayed(dock ? docked : usual)
      frame.maxOffset = maxOffset = max(maxOffset, delta)
      // A cone is let go early enough to meet the hand, once the player can see that
      // the robot is nearly lined up.
      linedUp =
        delta < 0.035 &&
        angle < 0.03 &&
        (rate > 0.84 || (!!dock?.pickup && !displaced)) &&
        abs(arm - progress) < 0.015 &&
        hypot(b.x - p.pick[3], b.z - p.pick[4]) < 0.19 &&
        (!frame.last || now - frame.last.time > 0.35)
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
      // On its side it goes nowhere. The crew has to come out for it.
      down = field.fallen ? down + step : 0
      if (now > base.total + 45 || paused > 20 || down > 1) {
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
        if (collecting && field.blocked && progress >= p.reachStart && progress < p.grab)
          leant += step
        if (leant > patience) {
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
      const followRate = displaced ? 1 - clamp((lag - usual.offset) * 1.8, 0, 0.86) : 1
      const scheduled =
        (!displaced || delta <= (pilot?.slack(usual.offset) ?? 0)) && pilot?.rateAt(now + step)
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
/** Seconds past the usual moment before a robot gives up on an empty hand. A cube that lies
 *  at an angle can take the wheels a full second to turn and pull in. */
const patience = 1.2
