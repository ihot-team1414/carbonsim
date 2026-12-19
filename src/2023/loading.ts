import { reachGap, toolFront } from './approach'
import { clearance, otherHalf, type Robot } from './avoidance'
import { occupancy, pathCost, travel } from './availability'
import { measuredBrake } from './braking'
import { freeThrowClear } from './cubeThrow'
import { inside, plan, thrown, timedThrow, type Plan, type Request } from './motion'
import type { Parked } from './navigation'
import {
  decisionPeriod,
  forecast,
  latency,
  type Estimate,
  type Track,
} from './perception'
import { alternateAim, alternatePickups } from './variation'

// Keep the delivery, assigned node and measured momentum through a change
// of loading station. The worker reconstructs this from the same prefix.
export function pickupRequest(p: Plan): Request {
  const { q, yaw } = p.sample(p.total)
  const issued = p.observedAt?.(p.total)
  const prior = issued?.plan ?? p
  const remaining = prior.feedStart - (timedThrow(prior) ? p.total : (issued?.elapsed ?? p.total))
  return {
    mode: 'cycle',
    x: q[3],
    z: q[4],
    yaw,
    exitSpeed: p.req.exitSpeed,
    brake: measuredBrake(p, p.total, false),
    signal: prior.incoming && remaining > 0 ? remaining : undefined,
    throwSeed: prior.req.throwSeed,
  }
}

function available(p: Plan) {
  return (
    p.req.mode === 'cycle' &&
    !p.req.roundTrip &&
    !p.req.deflection &&
    p.req.throwElapsed === undefined &&
    !p.c.preferredPickup &&
    !p.c.loose &&
    !p.c.feedError
  )
}

function access(p: Plan, view: Estimate, eta: number, fresh = false) {
  // Keep coasting tracks in collision checks. Require a new observation
  // before counting another decision toward abandoning the preferred bay.
  const since = fresh ? view.time - latency - decisionPeriod : -Infinity
  return occupancy(view, p.pick[3], p.pick[4], eta, p.sample(p.grab).yaw, since)
}

function nearDock(p: Plan, x: number, z: number) {
  return Math.hypot(p.pick[3] - x, p.pick[4] - z)
}

// Score the whole trip, including the exit with the piece. Keep the
// preferred feed if no alternate has a safe approach and a valid grip.
function bestFeed(p: Plan, view: Estimate, request: Request, crossing = view) {
  let best = Infinity
  let chosen: Plan | undefined
  const fixed = view.tracks.filter((b) => b.stationary)
  const options = alternatePickups(p.c).map((c) => ({ c, request }))
  // If a parked bumper closes the usual low pass, a different aim can
  // put the wrist comfortably clear of it. Never change a released throw
  // or overwrite a replacement aim the player has already been given.
  if (p.incoming && p.c.seed && request.throwSeed === undefined && fixed.length && options.length) {
    const rail = options[0].c
    for (let i = 0; i < 6; i++) {
      const pass = { ...request, throwSeed: alternateAim(p.c.seed, i) }
      options.push({ c: rail, request: pass }, { c: { ...rail, pickupVariant: undefined }, request: pass })
    }
  }
  for (const { c, request: cue } of options) {
    try {
      const next = plan(c, cue)
      if (next.missed || !next.flight.scored) continue
      let reach = Infinity
      if (next.incoming) {
        const aim = next.req.throwSeed ?? c.seed
        if (
          aim && fixed.length &&
          !freeThrowClear(aim, () => fixed, next.incoming.duration, c.pickupVariant === 'railPass')
        ) continue
        const { q, yaw } = next.sample(next.grab)
        reach = reachGap(q[3], q[4], yaw, toolFront(q, c, true), fixed)
        if (reach < 0.06) continue
      }
      const gap = access(next, crossing, next.intakeStart)
      if (gap < 0.13) continue
      const dock = { x: next.pick[3], z: next.pick[4], yaw: next.sample(next.grab).yaw }
      // A slow track can appear to drift away during a long forecast.
      // Budget room to turn and leave if it stays where we last saw it.
      let room = Infinity
      for (const b of view.tracks)
        if (Math.hypot(b.vx, b.vz) < 0.65) room = Math.min(room, clearance(dock, b))
      if (room < 0.07) continue
      const retry = p.req.throwSeed === undefined ? undefined : p
      // Include the first turn out of the bay. A clear grip can still
      // leave us trapped if a corner swings into the waiting robot.
      const cost =
        next.free +
        pathCost(next, view, next.driveStart + 0.75, retry) +
        12 * Math.max(0, 0.42 - room, 0.3 - reach)
      if (cost < best) {
        chosen = next
        best = cost
        if (p.incoming && reach >= 0.3 && room >= 0.25) return next
      }
    } catch {
      // The alternate may not be reachable from the measured stop.
    }
  }
  return chosen
}

function alternative(p: Plan, view: Estimate, request: Request, atRelease?: Track) {
  // The other bay may be open but on the far side of the same robot.
  // Reserve the observed footprint of a parked robot. Just before an
  // irreversible throw, also protect against a newly seen robot sitting
  // directly on our receiving pose. Other traffic keeps its forecast.
  const parked: Parked[] = []
  const others: Track[] = []
  const tracks = view.tracks.map((b) => {
    const rest = b.stationary ?? (b === atRelease ? b : undefined)
    if (!rest || nearDock(p, b.x, b.z) >= 1.3) {
      others.push(b)
      return b
    }
    const { x, z, yaw } = rest
    const radius = otherHalf * (Math.abs(Math.cos(yaw)) + Math.abs(Math.sin(yaw)))
    parked.push({ x, z, radius })
    return { ...b, x, z, yaw, stationary: rest, vx: 0, vz: 0, omega: 0 }
  })
  if (!parked.length) return bestFeed(p, view, request)
  const { time } = view
  const observed = { time, tracks, predict: forecast(tracks, time) }
  // The straight-in estimate would close a shelf behind a parked robot.
  // Check that bumper against the actual turn and the final dock instead.
  const crossing = { time, tracks: others, predict: forecast(others, time) }
  const around = { ...request, parked }
  return bestFeed(p, observed, around, crossing) ?? bestFeed(p, observed, request)
}

// A player may be ready to throw immediately. Use the camera history we
// already have at departure, before giving that release signal.
export function choosePickup(p: Plan, view: Estimate) {
  if (!available(p) || !view.tracks.length || p.req.x === undefined) return p
  if (nearDock(p, p.req.x, p.req.z ?? 0) < 0.5) return p
  const parkedOnTarget = view.tracks.some((b) => b.stationary && nearDock(p, b.x, b.z) < 0.55)
  const occupied = view.tracks.some(
    (b) =>
      (b.stationary && nearDock(p, b.x, b.z) < 1) ||
      (b.uncertainty < 0.12 && Math.hypot(b.vx, b.vz) < 0.65 && nearDock(p, b.x, b.z) < 1.25),
  )
  if (!occupied || (!parkedOnTarget && access(p, view, p.intakeStart, true) >= -0.08)) return p
  return alternative(p, view, p.req) ?? p
}

export class Loading {
  private since?: number
  private approach?: { time: number; progress: number; x: number; z: number }
  private next = 0
  chosen?: Plan
  blocked = false
  constructor(private readonly allowChange = true) {}

  observe(p: Plan, own: Robot, view: Estimate, measured: () => Plan, progress = view.time) {
    const now = view.time
    const player = timedThrow(p) ? now : progress
    if (p.incoming && player >= p.feedStart) {
      // A settled cube can remain untouched while another robot parks on
      // our receiving pose. Do not grab it remotely or drive into the
      // parked robot. A short crossing must not discard a playable pass.
      if (
        !thrown(p.c) || p.req.roundTrip || p.missed || p.lostThrow ||
        progress >= (p.capture?.contact ?? p.grab) ||
        now < p.feedStart + p.incoming.duration + latency
      ) return false
      const dock = { x: p.pick[3], z: p.pick[4], yaw: p.sample(p.grab).yaw }
      const parked = view.tracks.flatMap((b) =>
        b.stationary && b.seen > now - latency - decisionPeriod ? [b.stationary] : [],
      )
      const occupied = parked.some((b) => clearance(dock, b) < 0.02)
      // A parked bumper beside the cube can leave the chassis dock open
      // but hold the wrist retracted. Require a sustained lack of motion
      // as well as fresh camera evidence before giving up this approach.
      const near = parked.some((b) => nearDock(p, b.x, b.z) < 2)
      const last = this.approach
      if (!near) this.approach = undefined
      else if (!last || progress - last.progress > 0.15 || Math.hypot(own.x - last.x, own.z - last.z) > 0.2)
        this.approach = { time: now, progress, x: own.x, z: own.z }
      const stalled = this.approach && now - this.approach.time >= 1.5
      if (!occupied && !stalled) {
        this.since = undefined
        return false
      }
      this.since ??= now
      if (now - this.since < 2 * decisionPeriod - 1e-9) return false
      const prefix = measured()
      if (prefix.total < prefix.feedStart + p.incoming.duration + latency) return false
      this.blocked = true
      return true
    }
    if (!this.allowChange || !available(p)) return false
    const eta = travel(p.pick[3] - own.x, p.pick[4] - own.z)
    const atRelease =
      p.incoming && p.req.signal !== undefined && p.feedStart - player <= decisionPeriod + 1e-9
        ? view.tracks.find(
            (b) =>
              b.seen > now - latency - decisionPeriod &&
              nearDock(p, b.x, b.z) < 0.38 &&
              Math.hypot(b.vx, b.vz) < 0.65,
          )
        : undefined
    if (!atRelease && (!view.tracks.length || access(p, view, eta, true) > 0.03)) {
      this.since = undefined
      return false
    }
    this.since ??= now
    // Let a short crossing clear. Require several observations before
    // changing a driver's choice, then commit once for this delivery.
    // Cube pickups have an earlier commit point, especially when the
    // player needs a signal to throw. A cone can wait one more update.
    const confirm = (p.c.piece === 'cube' ? 2 : 3) * decisionPeriod
    if (!atRelease && now - this.since < confirm - 1e-9) return false
    // A now-confirmed parked bumper can be the last observation
    // before the player releases. Recheck even during the cooldown.
    if (
      now < this.next &&
      !atRelease &&
      !(p.incoming && view.tracks.some((b) => b.stationary && nearDock(p, b.x, b.z) < 0.8))
    )
      return false
    this.next = now + 0.3
    const prefix = measured()
    if (prefix.feedStart <= prefix.total) return false
    const state = prefix.sample(prefix.total)
    if (state.held || !inside(state.q, p.c.piece, false)) return false
    try {
      this.chosen = alternative(p, view, pickupRequest(prefix), atRelease)
    } catch {
      // Keep following the current command if the arm cannot withdraw.
    }
    return !!this.chosen
  }
}
