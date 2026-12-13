import { clearance, trafficRisk, type Forecast, type Robot } from './avoidance'
import { FINAL_ALIGNMENT, reachUsage, sweptClear } from './approach'
import { FIELD_MAX_Z } from './fieldLayout'
import { clamp, extent, fk, grip, thrown, type Pose } from './kinematics'
import {
  blocked,
  DRIVE_ACCEL,
  DRIVE_SPEED,
  EXTEND_SPEED,
  floorClear,
  type Phase,
  type Plan,
} from './motion'
import { fieldClear } from './navigation'
import { dynamics } from './physics'
import { terrainPose } from './terrain'

const { abs, hypot, max, min, sqrt } = Math
type Point = { x: number; z: number }
type Reason = 'pass' | 'throw'
type Window = { from: number; until: number }
type Change = Window & Point & { reason: Reason; leg: number }
export type Revision = { plan: Plan; change?: Change }

// Extrapolate a *seen* delivery from two positions. In free flight use
// ballistic time to the next carpet contact and a short rolling runout.
// A rebound invalidates the old velocity. Sample again after each one.
// Neither argument gives the estimator access to future contact states.
export function projectedCube(previous: number[], current: number[], dt: number) {
  const [x, y, z] = current
  const g = 9.80665
  const vy = (y - previous[1]) / dt - 0.5 * g * dt
  const air = (vy + sqrt(vy * vy + 2 * g * max(0, y + grip('cube') - 0.155))) / g
  const lead = air + min(0.24, 0.11 + 0.4 * air)
  const rail = FIELD_MAX_Z - 0.16
  const side = z + (lead * (z - previous[2])) / dt
  return {
    x: x + (lead * (x - previous[0])) / dt,
    z: side > rail ? rail - 0.35 * (side - rail) : side,
  }
}

// A compact change to the actual steering command. Position, velocity
// and acceleration agree at both joins, including a moving start.
function shifted(q: Pose, t: number, change: Window & Point): Pose {
  if (t <= change.from || t >= change.until) return q
  const u = (t - change.from) / (change.until - change.from)
  const w = (4 * u * (1 - u)) ** 3
  return [q[0], q[1], q[2], q[3] + change.x * w, q[4] + change.z * w]
}
function steer(leg: Phase, change: Change): Phase {
  const at = (t: number) => shifted(leg.at(t), t, change)
  const speed = (t: number) => {
    if (t <= change.from || t >= change.until) return leg.speed(t)
    const a = at(t - 0.0001),
      b = at(t + 0.0001)
    return hypot(b[3] - a[3], b[4] - a[4]) / 0.0002
  }
  return { ...leg, at, speed }
}

// Deployment does not end steering. A correction may continue through
// the reach, but must rejoin the original line before final alignment.
function steeringWindow(p: Plan, i: number): Phase {
  const leg = p.phases[i]
  const reach = p.phases[i + 1]
  if (!reach?.approach || reach.approach.stop - leg.end <= FINAL_ALIGNMENT) return leg
  return {
    ...leg,
    end: reach.approach.stop - FINAL_ALIGNMENT,
    at: (t) => (t < leg.end ? leg : reach).at(t),
    yaw: (t) => (t < leg.end ? leg : reach).yaw(t),
    speed: (t) => (t < leg.end ? leg : reach).speed(t),
  }
}

function revise(base: Plan, changes: Change[]): Plan {
  const phases = base.phases.slice()
  for (const d of changes) {
    phases[d.leg] = steer(phases[d.leg], d)
    if (d.until > phases[d.leg].end) phases[d.leg + 1] = steer(phases[d.leg + 1], d)
  }
  function sample(t: number) {
    const s = base.sample(t)
    const phase = phases[base.phases.indexOf(s.phase)]
    if (s.phase === phase) return s
    const q = phase.at(t)
    const dx = q[3] - s.q[3],
      dz = q[4] - s.q[4]
    if (!dx && !dz) return { ...s, phase }
    const cargo = s.held ? [s.cargo[0] + dx, s.cargo[1], s.cargo[2] + dz] : s.cargo
    return { ...s, phase, q, cargo, speed: phase.speed(t), f: fk(q, base.c.piece) }
  }
  const forces = (t: number) => {
    const old = base.forces(t),
      h = 0.01
    if (!changes.some((d) => t > d.from - h && t < d.until + h)) return old
    const a = sample(t - h),
      b = sample(t),
      c = sample(t + h)
    const load = dynamics(
      base.c,
      b.held,
      a.q,
      b.q,
      c.q,
      h,
      b.yaw,
      (c.yaw - a.yaw) / (2 * h),
      (a.yaw + c.yaw - 2 * b.yaw) / h ** 2,
    )
    return { ...load, roller: old.roller, usage: max(old.roller.usage, load.usage) }
  }
  // A replacement replay may ask for the already driven prefix again.
  // Apply the same spatial corrections on top of the original lane.
  const coordinate: NonNullable<Plan['req']['coordinate']> = (leg, c, clear, rest) => {
    let solved = base.req.coordinate?.(leg, c, clear, rest) ?? leg
    for (const d of changes) if (base.phases[d.leg].name === leg.name) solved = steer(solved, d)
    return solved
  }
  return { ...base, req: { ...base.req, coordinate }, phases, sample, forces }
}

type Target = Point & { reason: Reason; closest?: number }
function passing(leg: Phase, from: number, predict: Forecast): Target | undefined {
  let when = 0,
    gap = 0.58,
    other: Robot | undefined
  for (let t = from + 0.46; t < min(leg.end - 0.27, from + 1.94); t += 0.055) {
    const q = leg.at(t),
      own = { x: q[3], z: q[4], yaw: leg.yaw(t) }
    for (const peer of predict(t)) {
      if (abs(own.x - peer.x) > 2 || abs(own.z - peer.z) > 2) continue
      const d = clearance(own, peer)
      if (d < gap) {
        gap = d
        when = t
        other = peer
      }
    }
  }
  if (!other) return
  const q = leg.at(when),
    a = leg.at(when - 0.04),
    b = leg.at(when + 0.04)
  const x = a[4] - b[4],
    z = b[3] - a[3],
    length = hypot(x, z)
  if (length < 0.07) return
  const side = Math.sign((q[3] - other.x) * x + (q[4] - other.z) * z)
  const gain = (side * min(0.6, 0.7 - gap)) / length
  return { reason: 'pass', closest: when, x: x * gain, z: z * gain }
}

function tracking(p: Plan, leg: Phase, from: number, original: Phase): Target | undefined {
  const flight = p.incoming
  if (!flight || leg.name !== 'To pickup') return
  const age = from - p.feedStart
  if (age < 0.05 || age >= flight.duration) return
  const predicted = projectedCube(flight.at(age - 0.035).cargo, flight.at(age).cargo, 0.035)
  const apex = (from + leg.end) / 2
  const aimed = leg.at(apex),
    reference = original.at(apex)
  // Account for the steering already requested at this point. An
  // unchanged bearing must not add the same offset on every observation.
  const dx = predicted.x - flight.landing.x - (aimed[3] - reference[3]),
    dz = predicted.z - flight.landing.z - (aimed[4] - reference[4])
  // Aim the approach toward the new estimate. Consume only the part of
  // the remaining steering budget that can still be undone at the dock.
  const gain = min(0.8, 0.58 / max(0.01, hypot(dx, dz)))
  if (hypot(dx, dz) < 0.065) return
  return { reason: 'throw', x: dx * gain, z: dz * gain }
}

function correction(
  p: Plan,
  index: number,
  from: number,
  target: Target,
  predict?: Forecast,
): Change | undefined {
  const leg = steeringWindow(p, index)
  const reach = p.phases[index + 1]
  const until = min(
    leg.end,
    target.closest ? from + clamp(2 * (target.closest - from), 1.65, 3.1) : leg.end,
  )
  const span = until - from
  const floor = !leg.loaded && (p.c.source === 'floor' || thrown(p.c))
  const a = leg.at(from + span / 2 - 0.04),
    b = leg.at(from + span / 2 + 0.04)
  const vx = b[3] - a[3],
    vz = b[4] - a[4]
  const near = target.closest ?? from + span / 2
  const right = leg.at(near)
  const baseline = predict
    ? trafficRisk({ x: right[3], z: right[4], yaw: leg.yaw(near) }, predict(near))
    : 1
  const cross = (target.x * vz - target.z * vx) / max(1e-6, vx * vx + vz * vz)
  const alternatives = [target, { x: vz * cross, z: -vx * cross }]
  const coarse: Robot[][] = [],
    fine: Robot[][] = []
  function safe(change: Change, dense: boolean) {
    const h = 0.005,
      n = Math.ceil(span / (dense ? 0.005 : 0.036))
    const cache = dense ? fine : coarse
    for (let i = 1; i < n; i++) {
      const t = from + (span * i) / n,
        raw = leg.at(t),
        q = shifted(raw, t, change),
        yaw = leg.yaw(t)
      const x = q[3],
        z = q[4]
      const radius = extent(yaw)
      if (!fieldClear(x, z, radius + 0.003) || (floor && !floorClear(p.c, x, z, yaw, p.incoming)))
        return false
      // At full speed a turning corner can travel nearly 20 mm in half
      // a sample. Subdivide beside the guard, even on a short correction.
      if (dense && !fieldClear(x, z, radius + 0.02)) {
        for (let j = -4; j <= 4; j++) {
          if (!j) continue
          const u = t + (j * span) / (8 * n)
          const point = shifted(leg.at(u), u, change)
          if (!fieldClear(point[3], point[4], extent(leg.yaw(u)) + 0.003)) return false
        }
      }
      const l = shifted(leg.at(t - h), t - h, change),
        r = shifted(leg.at(t + h), t + h, change)
      if (
        hypot(r[3] - l[3], r[4] - l[4]) > 2 * h * DRIVE_SPEED ||
        hypot(r[3] - 2 * x + l[3], r[4] - 2 * z + l[4]) > (DRIVE_ACCEL - 0.01) * h * h
      )
        return false
      const peers = predict && (cache[i] ??= predict(t))
      if (peers) {
        const gap = trafficRisk({ x, z, yaw }, peers)
        if (
          gap < 0.035 ||
          (gap < 0.13 && gap < trafficRisk({ x: raw[3], z: raw[4], yaw }, peers) - 0.001) ||
          (target.closest && gap < min(0.66, baseline + 0.025) && abs(t - near) < 0.26)
        )
          return false
      }
      if (dense || i % 2 === 1) {
        const lo = leg.yaw(t - h),
          hi = leg.yaw(t + h)
        const load = dynamics(
          p.c,
          leg.loaded,
          l,
          q,
          r,
          h,
          yaw,
          (hi - lo) / (2 * h),
          (hi + lo - 2 * yaw) / h ** 2,
        )
        if (load.usage > 0.993) return false
        if (reach?.approach && t >= reach.start) {
          const ground = terrainPose(x, z, yaw)
          const speed = hypot(r[3] - l[3], r[4] - l[4]) / (2 * h)
          if (
            speed > EXTEND_SPEED ||
            reachUsage(load, ground) > 0.993 ||
            blocked(q, p.c, leg.loaded, true, 0.002) ||
            !sweptClear(q, p.c, leg.loaded, reach.yaw(reach.end), yaw, speed, ground, peers)
          )
            return false
        }
      }
    }
    return true
  }
  for (const factor of [1, 0.68, 0.44, 0.26, 0.15, 0.09])
    for (const v of alternatives) {
      const x = factor * v.x,
        z = factor * v.z
      if (hypot(x, z) < 0.045 || hypot(x, z) > (span ** 2 * DRIVE_ACCEL) / 20) continue
      const change = { x, z, leg: index, from, until, reason: target.reason }
      if (safe(change, false) && safe(change, true)) return change
    }
}

// Decisions use a simulation clock, independent of rendering cadence. Retain
// only accepted trajectories so rewinding does not sample a future decision.
export class RollingPlan {
  private readonly prompts: { from: number; leg: number; observe: boolean }[] = []
  private readonly revisions: Revision[] = []
  private next = 0
  current: Revision
  constructor(
    readonly base: Plan,
    private readonly predict?: Forecast,
    cursor = 0,
  ) {
    this.current = { plan: base }
    this.revisions.push(this.current)
    if (!base.c.seed) return
    for (const [index, phase] of base.phases.entries()) {
      if (!['To pickup', 'Drive', 'Return'].includes(phase.name)) continue
      const leg = steeringWindow(base, index)
      const begin = max(leg.start, cursor)
      if (predict)
        for (let from = begin + 0.23; from < leg.end - 1.05; from += 0.42)
          this.prompts.push({ from, leg: index, observe: false })
      if (leg.name === 'To pickup' && base.incoming) {
        const hit = base.incoming.impact
        const cues = [0.085, hit + 0.07, hit + 0.42, hit + 0.79]
        for (const strike of base.req.deflection?.hits ?? []) {
          // Estimate the new velocity from two observations after contact.
          const cue = strike.time + 0.075
          if (cues.every((other) => Math.abs(cue - other) > 0.05)) cues.push(cue)
        }
        for (const age of cues) {
          const from = base.feedStart + age
          if (from >= begin + 0.06 && from < leg.end - 0.87)
            this.prompts.push({ from, leg: index, observe: true })
        }
      }
    }
    this.prompts.sort((a, b) => a.from - b.from)
  }
  at(t: number): Revision {
    while (this.next < this.prompts.length && this.prompts[this.next].from <= t) {
      const { leg, from, observe } = this.prompts[this.next++]
      const latest = this.revisions.at(-1)!
      const p = latest.plan,
        drive = steeringWindow(p, leg)
      if (drive.speed(from) < 0.35) continue
      const target = observe
        ? tracking(p, drive, from, steeringWindow(this.base, leg))
        : passing(drive, from, this.predict!)
      if (!target) continue
      if (target.closest && latest.change?.reason === 'pass' && latest.change.until > from + 0.68)
        continue
      const change = correction(p, leg, from, target, this.predict)
      if (change) {
        const changes = this.revisions
          .slice(1)
          .map((r) => r.change!)
          .concat(change)
        this.revisions.push({ plan: revise(this.base, changes), change })
      }
    }
    this.current = this.revisions.findLast((r) => !r.change || r.change.from <= t)!
    return this.current
  }
}
