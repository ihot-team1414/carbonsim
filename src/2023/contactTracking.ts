import { clearExit, fieldCoast } from './fieldContact'
import { FIELD_MAX_Z, FIELD_MIN_Z, stations } from './fieldLayout'
import { contactNormal, type BumperRoll, type Pressure } from './glance'
import { clearance, otherHalf } from './avoidance'
import type { Body } from './bumperContact'
import { BUMPER, PATH_ACCEL, STEP, clamp, extent, folded } from './kinematics'
import {
  clearSegment,
  fieldBarriers,
  fieldClear,
  fitField,
  lanePath,
  recoveryPath,
  replayClear,
} from './navigation'
import { decisionPeriod, type Estimate } from './perception'

const { abs, cos, hypot, sin } = Math
export type Point = Pick<Body, 'x' | 'z'>

// A projected corner can be legal at both ends and go straight through
// the guard. Check the whole segment with the current bumper projection,
// including while we reuse a target from a previous camera update.
function reachable(own: Body, to: Point) {
  const r = extent(own.yaw)
  if (!fieldClear(to.x, to.z, r)) return false
  if (!fieldClear(own.x, own.z, r)) return clearExit(own, to.x, to.z, own.half)
  return clearSegment(own.x, own.z, r - 1e-6, to.x, to.z, r - 1e-6)
}

// A corner hit can rotate the measured bumper slightly into the field
// envelope. Allow only a separating move through the nearest legal pose.
function canRetreat(own: Body, to: Point) {
  const r = extent(own.yaw)
  if (fieldClear(own.x, own.z, r)) return reachable(own, to)
  const edge = { ...own }
  fitField(edge, r)
  return (
    (edge.x - own.x) * (to.x - edge.x) >= 0 &&
    (edge.z - own.z) * (to.z - edge.z) >= 0 &&
    reachable(edge, to)
  )
}

// Only at the first frame of a new recording there is no previous peer
// pose to integrate. Choose the nearest valid separating face of the two
// squares. Velocities and the impact still go through the impulse solve.
export function startAtContact(own: Body, peer: Body) {
  let best = Infinity,
    point: Point | undefined
  const r = (peer.half * extent(peer.yaw)) / BUMPER
  for (const yaw of [own.yaw, peer.yaw]) {
    const width = extent(own.yaw - yaw) + (peer.half * extent(peer.yaw - yaw)) / BUMPER
    for (let i = 0; i < 4; i++) {
      const a = yaw + (i * Math.PI) / 2,
        nx = cos(a),
        nz = sin(a)
      const distance = width - (peer.x - own.x) * nx - (peer.z - own.z) * nz
      if (distance >= best) continue
      const x = peer.x + nx * distance,
        z = peer.z + nz * distance
      if (replayClear(x, z, r)) {
        best = distance
        point = { x, z }
      }
    }
  }
  if (point) Object.assign(peer, point)
}

// A shove can leave the chassis on the opposite side of a divider or
// station guard. Follow the first metre of the field planner's route,
// then check again from the measured position, including any new impacts.
function aroundRail(own: Body, goal: Body) {
  const dx = goal.x - own.x,
    dz = goal.z - own.z
  const count = Math.ceil(hypot(dx, dz) / 0.15)
  for (let i = 1; i < count; i++) {
    if (fieldClear(own.x + (dx * i) / count, own.z + (dz * i) / count, BUMPER)) continue
    try {
      const route = lanePath(folded(own.x, own.z), folded(goal.x, goal.z), true)
      if (!route) return
      for (let u = 0.04; u < 1; u += 0.04) {
        const [, , , x, z] = route.interpolate(u)
        if (hypot(x - own.x, z - own.z) >= 0.9) return { x, z }
      }
    } catch {
      // A fresh collision can pinch off the corridor. Retry after separation.
    }
    return
  }
}

// If a bumper blocks our approach, steer around one edge. Keep that side
// until we have passed the other robot. Flipping at the nearest corner
// while under pressure just rocks the two bodies against each other.
function sidestep(own: Body, peers: Body[], goal: Point, previous?: Point) {
  const dx = goal.x - own.x,
    dz = goal.z - own.z
  if (hypot(dx, dz) < 0.12) return
  for (const b of peers) {
    if (clearance(own, b) > 0.06) continue
    const x = b.x - own.x,
      z = b.z - own.z
    if (x * dx + z * dz < 0.08) continue
    const c = cos(b.yaw),
      s = sin(b.yaw)
    const side = abs(c * x + s * z) > abs(c * z - s * x)
    const tx = side ? -s : c,
      tz = side ? c : s
    const aim = previous ?? goal
    const sliding = b.vx * tx + b.vz * tz
    const nearest =
      abs(sliding) > 0.55
        ? -Math.sign(sliding)
        : (aim.x - b.x) * tx + (aim.z - b.z) * tz > 0
          ? 1
          : -1
    const width = b.half + extent(own.yaw - b.yaw)
    for (const sign of [nearest, -nearest]) {
      const d = x * tx + z * tz + sign * (width + 0.28)
      const to = { x: own.x + tx * d - 0.15 * x, z: own.z + tz * d - 0.15 * z }
      fitField(to, extent(own.yaw))
      if (((to.x - b.x) * tx + (to.z - b.z) * tz) * sign < width + 0.12) continue
      if (reachable(own, to) && peers.every((p) => clearance({ ...to, yaw: own.yaw }, p) > 0))
        return to
    }
  }
}

export class DockTracker {
  private target?: Point
  private next = 0
  private retreat?: Point
  private nextTurn = 0
  private rejoining = false

  resume(now: number, via: Point) {
    this.rejoining = true
    this.target = via
    this.next = now + decisionPeriod
  }

  // A corner hit can trap a rotating bumper between another robot
  // and the grid. Once the arm is back inside, find room to turn
  // while translating. Leave the exact dock as the scoring target.
  turnSpace(own: Body, goal: Body, view: Estimate) {
    if (hypot(own.x - goal.x, own.z - goal.z) >= BUMPER) return
    if (view.time < this.nextTurn && (!this.retreat || canRetreat(own, this.retreat)))
      return this.retreat
    this.nextTurn = view.time + decisionPeriod
    this.retreat = undefined
    const radius = BUMPER * Math.SQRT2
    const side = Math.sign(goal.z) || 1
    const future = view.predict(view.time + 0.3)
    for (const back of [BUMPER, BUMPER / 2, BUMPER / 4]) {
      const x = goal.x - back
      for (const shift of [-side, 0, side]) {
        const to = { x, z: goal.z + (shift * STEP) / 2, yaw: goal.yaw }
        fitField(to, radius)
        if (hypot(x - to.x, goal.z - to.z) > 0.35 || !fieldClear(to.x, to.z, radius)) continue
        const clear = future.every((peer, i) => {
          if (clearance(to, peer) > 0.06) return true
          // A robot already pressing us into the wall can cover every
          // turning point. Require a lateral way around that contact.
          const b = view.tracks[i]
          if (clearance(own, b) >= 0.05) return false
          const cross = (to.x - own.x) * (b.z - own.z) - (to.z - own.z) * (b.x - own.x)
          return abs(cross) > 0.03
        })
        if (clear && canRetreat(own, to)) return (this.retreat = { x: to.x, z: to.z })
      }
    }
  }

  steer(t: number, own: Body, peers: Body[], goal: Body, stalled = false) {
    if (t < this.next && (!this.target || reachable(own, this.target))) return this.target
    if (stalled && hypot(goal.x - own.x, goal.z - own.z) > 0.9) {
      const stationary = peers
        .filter((b) => hypot(b.vx, b.vz) < 0.8)
        .map((b) => ({
          x: b.x,
          z: b.z,
          radius: (b.half * extent(b.yaw)) / BUMPER,
        }))
      const via = recoveryPath([own.x, own.z], [goal.x, goal.z], extent(own.yaw), stationary)
      if (via && reachable(own, via)) {
        this.next = t + 0.2
        return (this.target = via)
      }
    }
    // Wheels would take the corner of a ramp or a guard in their stride and get stuck on it.
    const beyond = hypot(goal.x - own.x, goal.z - own.z) > BUMPER && !reachable(own, goal)
    if (beyond) {
      const clear = { x: own.x, z: own.z }
      fitField(clear, extent(own.yaw) + 0.02)
      const step = hypot(clear.x - own.x, clear.z - own.z)
      // With a corner hooked behind the end of a guard, get away from that first.
      if (step > 0.04 && step < 0.5) {
        this.next = t + 0.1
        return (this.target = clear)
      }
    }
    const rail = aroundRail(own, goal)
    this.target =
      sidestep(own, peers, rail ?? goal, this.target) ??
      (rail && reachable(own, rail) ? rail : undefined)
    if (!this.target && (beyond || (this.rejoining && !reachable(own, goal)))) {
      const obstacles = peers.map((b) => ({
        x: b.x,
        z: b.z,
        radius: (b.half * extent(b.yaw)) / BUMPER,
      }))
      const via = recoveryPath([own.x, own.z], [goal.x, goal.z], extent(own.yaw), obstacles, true)
      if (via && reachable(own, via)) this.target = via
    }
    this.next = t + (this.target ? 0.35 : 0.22)
    return this.target
  }
}

/** A corner behind the end of a guard holds the robot while the wheels turn, and so does
 *  a ramp that the bumper already leans on. Only the odometry shows it, because every new
 *  trial starts from where the robot stands. Step aside, or back off for a run-up. */
export class Unhook {
  private since?: number
  private out?: Point & { yaw?: number }
  private until = 0
  private tries = 0
  steer(t: number, own: Body, asked?: { vx: number; vz: number }) {
    const { out } = this
    if (out && (t > this.until || hypot(out.x - own.x, out.z - own.z) < 0.03)) this.out = undefined
    if (hypot(own.vx, own.vz) > 0.2) {
      this.since = undefined
      this.tries = 0
    } else if (asked && hypot(asked.vx, asked.vz) > 0.4) this.since ??= t
    if (this.out || this.since === undefined || t - this.since < 0.35) return this.out
    const clear = { x: own.x, z: own.z }
    fitField(clear, extent(own.yaw) + 0.03)
    const step = hypot(clear.x - own.x, clear.z - own.z)
    const ramp = stations.find(
      (s) =>
        abs(own.x - s.x) > s.halfLength &&
        abs(own.x - s.x) < s.halfLength + 1 &&
        abs(own.z - s.z) < s.halfWidth &&
        (s.x - own.x) * (asked?.vx ?? 0) > 0,
    )
    if (step > 0.04 && step < 0.5) this.out = clear
    else if (ramp) this.out = { x: own.x - 0.5 * Math.sign(ramp.x - own.x), z: own.z }
    if (this.out) {
      this.until = t + 1
      // What did not work once will not work twice. Leave out the turn.
      if (this.tries++ % 2) this.out = { ...this.out, yaw: own.yaw }
    }
    this.since = undefined
    return this.out
  }
}

// A swerve correction can be right on its reference while both bumpers
// are still pressed together. Recompute a way out from the measured pose
// to the actual destination. Use only bumper load and the delayed camera.
export class ContactEscape {
  /** The deck tips under a robot and can throw what it holds. Keep off it. */
  constructor(private readonly level = false) {}
  private sampled = -Infinity
  private load = 0
  private pushed = -Infinity
  private braking = 0
  private parallel = 0
  private first = -Infinity
  private last = -Infinity
  private next = -Infinity
  private until = -Infinity
  private around = false
  private gateUntil = -Infinity
  private check = -Infinity
  private normal?: { nx: number; nz: number }
  private side?: Point
  private target?: Point

  record(now: number, pressure?: Pressure) {
    const dt = Math.min(0.05, now - this.sampled)
    this.sampled = now
    if (!pressure) {
      this.load = Math.max(0, this.load - dt)
      return
    }
    const face = contactNormal(pressure)
    if (!face) return
    const d = this.normal
    if (now - this.last > 0.2 || (d && d.nx * face.nx + d.nz * face.nz < 0)) {
      this.load = 0
      this.first = now
      this.next = now
      this.side = undefined
    }
    if (this.first < now) this.load = Math.min(0.6, this.load + dt)
    if (this.load >= 0.035) this.pushed = now
    this.last = now
    this.normal = face
  }

  // Command across the loaded face, never back along the shove. Compare
  // both edges and keep the chosen side while there is room to slide.
  private slide(own: Body, goal: Point, view: Estimate) {
    const { nx, nz } = this.normal!
    const r = extent(own.yaw)
    const away = clamp(0.09 - 0.13 * (own.vx * nx + own.vz * nz), 0.09, 0.36)
    const future = view.predict(view.time + 0.4)
    let best = -Infinity
    let choice
    for (const sign of [1, -1]) {
      const tx = -sign * nz,
        tz = sign * nx
      const to = { x: own.x + 1.35 * tx - away * nx, z: own.z + 1.35 * tz - away * nz }
      fitField(to, r)
      // At the end of a divider, a projected point can reach the other
      // side of the rail. Keep the move parallel to the boundary instead.
      if (!reachable(own, to)) {
        if (abs(tx) > abs(tz)) to.z = own.z
        else to.x = own.x
        fitField(to, r)
      }
      const room = tx * (to.x - own.x) + tz * (to.z - own.z)
      if (room < 0.18 || !reachable(own, to)) continue
      const aim = tx * (goal.x - own.x) + tz * (goal.z - own.z)
      let score = 1.4 * room + 0.22 * (tx * own.vx + tz * own.vz) + 0.15 * clamp(aim, -1, 1)
      if (this.side) score += Math.min(2.4, 2 * room) * (tx * this.side.x + tz * this.side.z)
      for (const [i, b] of view.tracks.entries()) {
        const dx = b.x - own.x,
          dz = b.z - own.z
        if (clearance(own, b) < 0.22 && dx * nx + dz * nz > 0.5) {
          const shift = dx * tx + dz * tz + 0.2 * (b.vx * tx + b.vz * tz)
          score -= 0.6 * shift + 4 * Math.max(0, r + otherHalf - (room - shift))
        } else {
          const gap = clearance({ ...to, yaw: own.yaw }, future[i])
          score -= 4 * Math.max(0, 0.15 - gap)
        }
      }
      if (score > best) {
        best = score
        choice = { to, side: { x: tx, z: tz } }
      }
    }
    if (choice) {
      this.side = choice.side
      return choice.to
    }
  }

  private deckBlocked(view: Estimate, r: number) {
    const s = stations[0]
    return view.tracks.some(
      ({ stationary: b }) =>
        b && abs(b.x - s.x) < s.guardHalfLength + r + 0.3 && abs(b.z - s.z) < r + otherHalf,
    )
  }

  // The strip between a guard and a divider only fits one chassis.
  // Once pushed into it, use the near ramp. Commit to the new passage
  // until the loaded robot can start its replacement drive.
  private ramp(own: Body, goal: Point, view: Estimate) {
    const s = stations[0]
    const r = extent(own.yaw)
    const side = Math.sign(own.z - s.z)
    const across = abs(own.z - s.z)
    const edge = s.x - s.guardHalfLength - r
    const exit = s.x + s.guardHalfLength + r
    if (
      goal.x < s.x + s.halfLength ||
      own.x < edge - 1.7 ||
      own.x > exit + 0.3 ||
      across > s.halfWidth + 1.9
    ) {
      this.around = false
      return
    }
    // A stationary bumper closes the channel. Never commit to the
    // deck through it, even if that robot appeared after our first turn.
    if (this.deckBlocked(view, r)) {
      this.around = false
      return
    }
    if (!this.around) {
      if (
        own.vx > -0.45 ||
        across < s.halfWidth ||
        !view.tracks.some((b) => b.x > own.x - 0.17 && b.x - own.x < 1.6 && abs(b.z - own.z) < 1.1)
      )
        return
      this.around = true
    }
    // Another robot can be entering the same corridor from behind.
    // Clear the end of the divider and yield outside, off the guard.
    if (own.x < s.x && across > s.halfWidth && own.x > edge - 0.2) {
      const next = view.predict(view.time + 0.45)
      const mouth = { x: edge, z: s.z + side * (s.halfWidth + r), yaw: own.yaw }
      const closing = view.tracks.findIndex(
        (b, i) => b.x < own.x - 0.55 && b.vx > 0.9 && clearance(mouth, next[i]) < 0.2,
      )
      if (closing >= 0) {
        const b = next[closing]
        const to = { x: Math.min(own.x, s.x - 0.2), z: b.z + side * (r + otherHalf + 0.22) }
        fitField(to, r)
        if (clearance({ ...to, yaw: own.yaw }, b) > 0.06) return to
      }
    }
    if (across < s.halfWidth - r - 0.08) {
      if (own.x > exit) {
        this.around = false
        return
      }
      return { x: exit + 0.3, z: s.z }
    }
    if (own.x < edge - 0.03) return { x: Math.min(edge - 0.16, own.x + 0.12), z: s.z + side * 0.28 }
    return { x: edge - 0.24, z: s.z + side * (s.halfWidth + r + 0.085) }
  }

  // A fast crossing at the exit can leave less room than the stopping
  // distance. Brake back into the open throat while it is still available.
  private yieldAtExit(now: number, own: Body, observe: () => Estimate) {
    const s = stations[0]
    const r = extent(own.yaw)
    const edge = s.x + s.guardHalfLength + r
    if (own.x < edge - 0.8 || own.x > edge + 0.95 || abs(own.z - s.z) > s.halfWidth - r) return
    if (now >= this.check && now > this.gateUntil) {
      this.check = now + decisionPeriod
      const view = observe()
      const future = view.predict(view.time + 0.32)
      const stop = { x: own.x + 0.16 * own.vx, z: own.z + 0.16 * own.vz, yaw: own.yaw }
      if (
        view.tracks.some(
          (b, i) =>
            b.x > edge + 0.15 &&
            abs(b.z - own.z) > 0.5 &&
            clearance(own, b) < 0.45 &&
            clearance(stop, future[i]) < 0.01 &&
            (own.vz - b.vz) * (b.z - own.z) > 0.38,
        )
      )
        this.gateUntil = now + 0.52
    }
    if (now < this.gateUntil) return { x: s.x + 0.2, z: s.z }
  }

  // Two bumpers cannot pass between the guard and the divider. Intervene
  // only on a loaded approach whose measured stop runs into that strip.
  atDivider(own: Body, goal: Point, view: Estimate) {
    const s = stations[0]
    const [nose, , wall] = fieldBarriers[0]
    const guard = s.z + s.halfWidth
    const edge = s.x - s.guardHalfLength - BUMPER
    if (
      this.level ||
      own.vx < 1 ||
      own.x < edge - 2 ||
      own.x > nose ||
      own.z < guard + BUMPER ||
      goal.z < guard - BUMPER ||
      goal.x < s.x + s.halfLength ||
      !this.crossingReady(view.time)
    )
      return
    const time = hypot(own.vx, own.vz) / Math.min(PATH_ACCEL, 324 / own.mass)
    const x = own.x + (own.vx * time) / 2
    const z = own.z + (own.vz * time) / 2
    if (x < edge - 2 * BUMPER || x > nose || z < guard + BUMPER || z > wall - BUMPER) return
    if (this.deckBlocked(view, extent(own.yaw))) return

    // Before the guard, offer the normal checked splice for an oncoming
    // bumper entering the lane. A failed offer leaves steering unchanged.
    if (x < edge) {
      if (
        view.tracks.some(
          (b) =>
            !b.stationary &&
            b.uncertainty < 0.15 &&
            b.vx < -0.5 &&
            b.x > nose - otherHalf &&
            b.z > guard - otherHalf &&
            b.z < wall - otherHalf + b.uncertainty &&
            b.z + 0.35 * b.vz > guard + otherHalf &&
            b.x - own.x < 1.2 * (own.vx - b.vx) + BUMPER + otherHalf,
        )
      )
        return 'ramp'
      return
    }

    // Later, a robot accelerating across the exit can close the whole
    // lane. Require measured motion and a clear stopping segment.
    const dt = clamp((goal.x + BUMPER - own.x) / own.vx, 0.6, 1.15)
    const crossing = view.tracks.some((b) => {
      const accel = Math.min(4, b.az ?? 0)
      // Keep gaining lateral room toward the bay if even the leading
      // corner cannot reach the guard before the next decision and stop.
      const h = decisionPeriod + time
      if (
        own.vz > 0 &&
        goal.z > own.z &&
        b.z + h * (b.vz + (h * accel) / 2) + b.uncertainty + otherHalf * Math.SQRT2 < guard
      )
        return false
      return (
        !b.stationary &&
        b.uncertainty < 0.12 &&
        b.z < guard &&
        b.vx < 0 &&
        b.vz > 0.55 &&
        accel > 1.25 &&
        b.x + dt * b.vx > s.x + s.guardHalfLength + otherHalf &&
        b.z + dt * Math.min(4, b.vz + 0.5 * dt * accel) > guard - otherHalf
      )
    })
    const stop = { x, z, yaw: own.yaw }
    if (
      !crossing ||
      !reachable(own, stop) ||
      view.predict(view.time + time).some((b) => clearance(stop, b) < 0.05)
    )
      return
    // Brake along the measured velocity before turning. Keep the same
    // scoring target and let the existing recovery recheck the deck.
    this.around = true
    this.next = view.time + time
    this.until = this.next + 0.6
    this.target = { x: own.x, z: own.z }
    return 'ramp'
  }

  // Unload the bumper before splicing a new path across the deck.
  crossingReady(now: number) {
    return now - this.last >= decisionPeriod / 2
  }

  // After a sustained shove, the measured rail clearance can be shorter
  // than planned. Keep the chosen waypoint and constrain the wheel request.
  guide(
    now: number,
    own: Body | undefined,
    dt: number,
    roll?: BumperRoll,
  ): Pick<BumperRoll, 'steer'> | undefined {
    if (!own || now - this.pushed >= 1.65) {
      this.braking = 0
      return roll
    }
    const side = Math.sign(own.vz)
    const speed = abs(own.vz)
    const h = decisionPeriod
    const brake = 4.6
    const hold = this.braking === side
    // Allow the slide to finish ordinary turns. Under pressure reserve
    // emergency braking for approaches needing a full chassis length.
    const travel = now - this.last < 0.35 ? 2 * BUMPER : BUMPER
    const fast = speed ** 2 > 2 * PATH_ACCEL * travel
    const stop = speed / brake
    // follow() slews yaw rate at up to 12 rad/s². A square's projection
    // grows by at most BUMPER per radian and never exceeds the half diagonal.
    const radius = Math.min(
      BUMPER * Math.SQRT2,
      extent(own.yaw) + BUMPER * stop * (abs(own.omega) + 6 * stop),
    )
    const room = (side > 0 ? FIELD_MAX_Z - own.z : own.z - FIELD_MIN_Z) - radius
    if (
      (!hold && !fast) ||
      speed < PATH_ACCEL * h ||
      room > speed * (h + stop / 2) + (hold ? BUMPER : 0)
    ) {
      this.braking = 0
      return roll
    }
    // Budget one steering interval plus the remaining stopping distance.
    // (speed + next) h / 2 + next² / (2 brake) <= room
    const half = (brake * h) / 2
    const next = Math.sqrt(Math.max(0, half ** 2 + brake * (2 * room - speed * h))) - half
    const limit = clamp((next - speed) / h, -PATH_ACCEL, PATH_ACCEL)
    // Slow along the rail too when coasting would clip a guard. Blend
    // over a decision period so the steering does not flip at a corner.
    const blocked = !reachable(own, { x: own.x + 4 * h * own.vx, z: own.z })
    const last = hold ? this.parallel : 0
    const mix = clamp(+blocked, last - dt / h, last + dt / h)
    this.parallel = mix
    this.braking = side
    return {
      steer(b, goal) {
        const v = roll?.steer(b, goal) ?? goal
        const dx = v.vx - b.vx,
          dz = v.vz - b.vz
        const scale = Math.min(1, (PATH_ACCEL * dt) / Math.max(0.001, hypot(dx, dz)))
        if (side * dz * scale <= limit * dt) return v
        const lateral = dt * Math.sqrt(Math.max(0, PATH_ACCEL ** 2 - limit ** 2))
        const dvx =
          (1 - mix) * clamp(dx * scale, -lateral, lateral) + mix * clamp(-b.vx, -lateral, lateral)
        return { ...v, vx: b.vx + dvx, vz: b.vz + side * limit * dt }
      },
    }
  }

  // An impact already in progress belongs to the contact controller.
  // Retire the offset only if the measured chassis can coast clear for
  // a decision but braking the old offset from there would hit a wall.
  blockedReturn(now: number, own: Body, goal: Body, via: Point) {
    if (this.around || now <= this.gateUntil || now - this.last <= 0.18) return false
    const stop = hypot(goal.vx, goal.vz) / (2 * PATH_ACCEL)
    if (!stop || !reachable(own, via)) return false
    const coast = fieldCoast(own, decisionPeriod, false)(decisionPeriod)
    if (abs(coast.speed - hypot(own.vx, own.vz)) > 1e-8) return false
    return !reachable(own, { x: coast.x + stop * goal.vx, z: coast.z + stop * goal.vz })
  }

  finishSlide() {
    this.until = -Infinity
  }

  bypass(now: number) {
    if (now < this.until) return this.around ? 'ramp' : 'slide'
  }

  steer(
    now: number,
    own: Body,
    observe: () => Estimate,
    goal: Point,
    loaded = false,
    pinned?: number,
  ) {
    const committed = now <= this.until
    if (!committed) this.around = false
    // After a station redirect, let the drive follow its checked exit
    // around the crossing. Reversing would put us back in the queue.
    const gate =
      loaded && pinned === undefined && !this.around && this.yieldAtExit(now, own, observe)
    if (gate && reachable(own, gate)) {
      this.until = now + 0.18
      return (this.target = gate)
    }
    if (!committed && (now - this.last > 0.1 || this.last - this.first < 0.035)) return
    if (now < this.next && (!this.target || reachable(own, this.target))) return this.target
    this.next = now + decisionPeriod
    const dx = goal.x - own.x,
      dz = goal.z - own.z
    const distance = hypot(dx, dz)
    const closing = own.vx * dx + own.vz * dz
    const view = observe()
    // Give the dock tracker room to restore the heading when a
    // corner hit has left us within one chassis length of the bay.
    if (loaded && !this.around && distance < 2 * BUMPER && abs(sin(own.yaw)) > 0.25) {
      this.target = undefined
      return
    }
    const ramp = loaded && !this.level && pinned === undefined && this.ramp(own, goal, view)
    if (ramp && reachable(own, ramp)) {
      this.until = now + 0.6
      return (this.target = ramp)
    }
    const obstacles = view.tracks.flatMap((track) => {
      const pose = track.stationary ?? track
      const near = clearance(own, pose) < 0.27
      if (!near && !track.stationary && hypot(track.vx, track.vz) > 0.68) return []
      return [{ x: pose.x, z: pose.z, radius: (otherHalf * extent(pose.yaw)) / BUMPER }]
    })
    if (!committed && now - this.first < 0.22 && (distance < 0.48 || closing > 1.15 * distance)) {
      this.target = undefined
      return
    }
    if (now - this.last < 0.16) {
      const slide = this.slide(own, goal, view)
      if (slide) {
        if (
          !committed &&
          !loaded &&
          now - this.first < 0.22 &&
          dx * (slide.x - own.x) + dz * (slide.z - own.z) < 0
        ) {
          this.target = undefined
          this.side = undefined
          return
        }
        this.until = now + 0.65
        return (this.target = slide)
      }
    }
    const next = recoveryPath(
      [own.x, own.z],
      [goal.x, goal.z],
      extent(own.yaw),
      obstacles,
      committed,
    )
    if (next && reachable(own, next)) {
      if (now - this.last < 0.18) this.until = now + 1.65
      return (this.target = next)
    }
    this.target = undefined
  }
}
