import { trafficRisk, type Robot, type Forecast } from './avoidance'
import { detour } from './passage'
import { inside, DRIVE_ACCEL, clamp, extent, thrown, type Pose } from './kinematics'
import { blocked, floorClear, type Plan } from './motion'
import { BUMPER_EXIT_SPEED, reachGap, sweptClear, toolFront } from './approach'
import { clearSegment, fieldClear } from './navigation'
import { terrainPose } from './terrain'
import { decisionPeriod, forecast, horizon, type Estimate } from './perception'
import { RollingPlan, type Change } from './rolling'

const { hypot, max, min, abs, sqrt } = Math
export type Response = { time: number; change: Change }

// Convert seconds of progress along the reference path into elapsed time
// on the field. A slowing robot takes longer to reach the same crossing.
function projected(tracks: Estimate['tracks'], position: number, rate: number): Forecast {
  const at = forecast(tracks)
  return (t) => at((t - position) / max(0.4, rate))
}

// A drive trial only needs the chassis and joint path. Evaluating the
// unrelated free-flight and roller models for every candidate knot is
// particularly expensive for a tumbling cube.
function reference(plan: Plan, t: number) {
  t = clamp(t, 0, plan.total)
  const phase = plan.phases.find((s) => t < s.end) ?? plan.phases.at(-1)!
  return { q: phase.at(t), yaw: phase.yaw(t), phase, t }
}

// Keep the derivative of path speed inside the available acceleration
// circle, including the centripetal and tangent terms already in the path.
export function progressRate(plan: Plan, t: number, rate: number, target: number, dt: number) {
  if (rate === target) return rate
  const h = 0.01,
    a = reference(plan, t - h),
    b = reference(plan, t),
    c = reference(plan, t + h)
  const vx = (c.q[3] - a.q[3]) / (2 * h),
    vz = (c.q[4] - a.q[4]) / (2 * h)
  const speed = hypot(vx, vz)
  const k = (rate / h) ** 2
  const ax = k * (a.q[3] + c.q[3] - 2 * b.q[3])
  const az = k * (a.q[4] + c.q[4] - 2 * b.q[4])
  const tangent = (ax * vx + az * vz) / max(speed, 1e-6)
  const normal = (ax * vz - az * vx) / max(speed, 1e-6)
  const available = sqrt(max(0, (DRIVE_ACCEL - 1.03) ** 2 - normal ** 2))
  const turn = abs(c.yaw - a.yaw) / (2 * h)
  const yawRoom = max(0, 8 - k * abs(a.yaw + c.yaw - 2 * b.yaw))
  const slope = min(2.4, yawRoom / max(0.05, turn))
  const down = min(slope, max(0, available + tangent) / max(speed, 0.1))
  const up = min(slope, max(0, available - tangent) / max(speed, 0.1))
  return rate + clamp(target - rate, -down * dt, up * dt)
}

// Position and velocity relative to our own path in field coordinates.
// Positions are integrated from the acceleration, so a new prediction
// can change the steering without changing the already driven prefix.
type Drift = { x: number; z: number; vx: number; vz: number }
const zero: Drift = { x: 0, z: 0, vx: 0, vz: 0 }
export const interval = 0.05
type Knot = Drift & { t: number; rate: number }
export type Intent = {
  time: number
  progress: number
  goal: number
  passage?: number
  knots: Knot[]
}
type Limit = { ax: number; az: number }
type State = {
  limits?: Limit[]
  t: number
  rate: number
  q: Pose
  yaw: number
  speed: number
  vx: number
  vz: number
  ax: number
  az: number
  end: number
  tuck: boolean
  reach: boolean
  front: number
  loaded: boolean
}
function preview(p: Plan, t: number, rate: number, target: number, stop: number, lifting: boolean) {
  const points: State[] = []
  const h = 0.0125
  for (let i = 0; i <= Math.ceil((horizon + 1.4) / interval); i++) {
    const goal = t < stop - 0.15 ? target : 1
    const b = reference(p, t)
    // A sideways escape after grip must not slow the lift. The
    // departure can adjust the drive clock once folding has begun.
    const raising = lifting && b.phase.name === 'Lift'
    let next = raising ? 1 : progressRate(p, t, rate, goal, interval)
    // The reference tangent can rotate quickly. Budget for both ends of
    // the next control period, including the speed we are about to gain.
    if (i < 3 && rate !== next) {
      const end = t + ((rate + next) * interval) / 2
      const cap = progressRate(p, end, next, goal > rate ? 2 : -1, interval) - next
      if (abs(cap) < abs(next - rate)) next = rate + cap
    }
    const m = t + ((rate + next) * interval) / 4
    const a = reference(p, m - h),
      mid = reference(p, m),
      c = reference(p, m + h)
    const k = ((rate + next) / (2 * h)) ** 2
    const dx = (c.q[3] - a.q[3]) / (2 * h),
      dz = (c.q[4] - a.q[4]) / (2 * h)
    const slope = (next - rate) / interval
    points.push({
      t,
      rate,
      q: b.q,
      yaw: b.yaw,
      speed: b.phase.speed(b.t) * rate,
      vx: dx * rate,
      vz: dz * rate,
      ax: k * (c.q[3] + a.q[3] - 2 * mid.q[3]) + dx * slope,
      az: k * (c.q[4] + a.q[4] - 2 * mid.q[4]) + dz * slope,
      end: stop - t,
      tuck:
        (raising || ['Tuck', 'Retract'].includes(b.phase.name)) &&
        !inside(b.q, p.c.piece, b.phase.loaded),
      reach: !!b.phase.approach,
      front: raising || b.phase.approach ? toolFront(b.q, p.c, b.phase.loaded) : 0,
      loaded: !p.missed && b.t >= p.grab && b.t < p.drop,
    })
    if (i < 3) {
      const limits: Limit[] = []
      for (const u of [0, 1]) {
        const x = t + interval * u * (rate + (u * (next - rate)) / 2)
        const r = rate + u * (next - rate),
          h = 0.004
        const a = reference(p, x - h).q,
          mid = reference(p, x).q,
          c = reference(p, x + h).q
        const at = (j: number) =>
          (r / h) ** 2 * (a[j] - 2 * mid[j] + c[j]) + (slope * (c[j] - a[j])) / (2 * h)
        limits.push({ ax: at(3), az: at(4) })
      }
      points[i].limits = limits
    }
    t += ((next + rate) * interval) / 2
    rate = next
  }
  return points
}

function advance(d: Drift, ax: number, az: number, dt: number): Drift {
  return {
    x: d.x + dt * (d.vx + (ax * dt) / 2),
    z: d.z + dt * (d.vz + (az * dt) / 2),
    vx: d.vx + dt * ax,
    vz: d.vz + dt * az,
  }
}

// Least squared acceleration to reach a lateral target with zero relative
// velocity in n equal steps. Spend only the available acceleration on the
// correction, accounting for longitudinal thrust and the turn already due.
function stepToward(d: Drift, point: State, x: number, z: number, n: number) {
  if (!x && !z && !d.vx && !d.vz && !d.x && !d.z) return zero
  const pos = 6 / (n * (n + 1) * interval ** 2),
    vel = (4 * n + 1) / (n * (n + 1) * interval)
  let ax = (x - d.x) * pos - d.vx * vel,
    az = (z - d.z) * pos - d.vz * vel
  if (n === 1) {
    ax = -d.vx / interval
    az = -d.vz / interval
  }
  const sq = ax * ax + az * az
  const limit = (DRIVE_ACCEL - 0.52) ** 2
  if ((point.ax + ax) ** 2 + (point.az + az) ** 2 > limit && sq > 1e-12) {
    const dot = ax * point.ax + az * point.az
    const room = max(0, limit - point.ax ** 2 - point.az ** 2)
    const fraction = clamp((sqrt(dot * dot + room * sq) - dot) / sq, 0, 1)
    ax *= fraction
    az *= fraction
  }
  if (point.limits)
    for (const end of point.limits) {
      const size = ax * ax + az * az
      const cap = (DRIVE_ACCEL - 0.09) ** 2
      if (size < 1e-12 || (end.ax + ax) ** 2 + (end.az + az) ** 2 <= cap) continue
      const dot = ax * end.ax + az * end.az,
        room = max(0, cap - end.ax ** 2 - end.az ** 2)
      const u = clamp((sqrt(dot * dot + room * size) - dot) / size, 0, 1)
      ax *= u
      az *= u
    }
  const next = advance(d, ax, az, interval)
  if (abs(next.x) + abs(next.z) + abs(next.vx) + abs(next.vz) < 1e-10) return zero
  return next
}

function maneuver(
  p: Plan,
  t: number,
  rate: number,
  drift: Drift,
  stop: number,
  heading: number,
  estimate: Estimate,
  patience: number,
  lifting: boolean,
) {
  const peers = Array.from({ length: Math.round(horizon / interval) }, (_, i) =>
    estimate.predict(estimate.time + (i + 1) * interval),
  )
  // With a clear lane, constant progress already has zero cost. Avoid
  // the acceleration search while retaining the same command for replay.
  if (rate === 1 && !drift.x && !drift.z && !drift.vx && !drift.vz) {
    let u = t
    const knots: Knot[] = [{ ...zero, t, rate }]
    for (const others of peers) {
      u += interval
      const { q, yaw, phase } = reference(p, u)
      if (trafficRisk({ x: q[3], z: q[4], yaw }, others) < 0.09) break
      if (
        (phase.approach || lifting) &&
        reachGap(q[3], q[4], yaw, toolFront(q, p.c, phase.loaded), others) < 0.15
      )
        break
      knots.push({ ...zero, t: u, rate })
    }
    if (knots.length === peers.length + 1) {
      knots.push({ ...zero, t: u + interval, rate })
      return { time: estimate.time, progress: t, goal: 1, knots }
    }
  }
  const floor = !!p.incoming || p.c.source === 'floor' || thrown(p.c)
  let best = Infinity,
    choice: Intent | undefined
  const trial: Knot[] = []
  for (const goal of [1, 0.91, 0.76, 0.53, 0.25, 0]) {
    const price = (0.34 + patience) * (1 - goal) + 0.048 * abs(rate - goal)
    if (price > best) continue
    const points = preview(p, t, rate, goal, stop, lifting)
    const arrival = points.findIndex((a) => a.end < 0.12)
    const stopIndex = arrival < 0 ? points.length : arrival
    const ref = points[15]
    // A stationary lift has no drive tangent yet. Step across the
    // lengthwise traffic lane, then join the original departure.
    const direction = lifting ? undefined : p.sample(min(stop, t + 1))
    const x = direction ? direction.q[3] - points[0].q[3] : 1,
      z = direction ? direction.q[4] - points[0].q[4] : 0
    const norm = max(1e-6, hypot(x, z))
    const nx = -z / norm,
      nz = x / norm
    function consider(bend: number, span: number, along = 0) {
      const cross = (drift.x + 0.45 * drift.vx) * nx + (drift.z + 0.45 * drift.vz) * nz
      const cost =
        price +
        abs(bend) * (0.014 + 0.012 / span) +
        0.075 * abs(along) +
        0.035 * min(1, abs(cross - bend))
      if (cost >= best) return
      let d = drift,
        peak = 0,
        risk = 0,
        effort = 0
      trial.length = 0
      trial.push({ ...d, t, rate })
      for (let i = 0; i < points.length - 1; i++) {
        const a = points[i],
          b = points[i + 1]
        const time = i * interval
        const remaining = (stopIndex - i) * interval
        const returning = remaining < 1.28 || time > span + 0.23
        const toward = returning ? 0 : bend
        const n = returning
          ? max(1, Math.round(clamp(min(remaining - 0.04, span + 1.66 - time), 0, 1.28) / interval))
          : max(5, Math.round((span - time) / interval))
        const extra = returning ? 0 : along
        const q = stepToward(d, a, nx * toward + nz * extra, nz * toward - nx * extra, n)
        const x = b.q[3] + q.x,
          z = b.q[4] + q.z
        const dv = hypot(q.vx - d.vx, q.vz - d.vz)
        const speed = hypot(b.vx + q.vx, b.vz + q.vz)
        if (q !== zero || d !== zero) {
          const margin = min(0.012, hypot(q.x, q.z))
          if (speed > max(4.82, b.speed + 0.05) || !fieldClear(x, z, extent(b.yaw) + margin)) return
          if (
            !clearSegment(
              a.q[3] + d.x,
              a.q[4] + d.z,
              extent(a.yaw) + min(0.012, hypot(d.x, d.z)),
              x,
              z,
              extent(b.yaw) + margin,
            )
          )
            return
          if (floor && !b.loaded && !floorClear(p.c, x, z, b.yaw, p.incoming)) return
          if (b.end < 0.12 && hypot(q.x, q.z) > 0.00001) return
          if (b.reach || b.tuck) {
            const pose: Pose = [b.q[0], b.q[1], b.q[2], x, z]
            if (
              (b.tuck && speed > BUMPER_EXIT_SPEED) ||
              blocked(pose, p.c, b.loaded, true, 0.002) ||
              !sweptClear(
                pose,
                p.c,
                b.loaded,
                b.tuck ? b.yaw : heading,
                b.yaw,
                speed,
                terrainPose(x, z, b.yaw),
              )
            )
              return
          }
        }
        if (i >= peers.length) {
          trial.push({ ...q, t: b.t, rate: b.rate })
          d = q
          if (q === zero) break
          continue
        }
        const gap = trafficRisk({ x, z, yaw: b.yaw }, peers[i])
        // Prefer room for the full reach when the chassis can take a
        // clean line. A folded fallback is cheaper than a bumper hit.
        const hand = reachGap(x, z, b.yaw, b.front, peers[i])
        const danger = max(0, 0.09 - gap, 0.35 * (0.15 - hand)) + 0.65 * max(0, -0.2 - gap)
        const weight = 1 - (0.66 * i) / peers.length
        peak = max(peak, danger * weight)
        risk += interval * weight * danger
        effort += 0.002 * dv + 0.001 * min(2, hypot(q.x, q.z))
        if (cost + peak + 1.25 * risk + effort >= best) return
        trial.push({ ...q, t: b.t, rate: b.rate })
        d = q
      }
      if (hypot(d.x, d.z) + hypot(d.vx, d.vz) > 1e-7) return
      best = cost + peak + 1.25 * risk + effort
      choice = { time: estimate.time, progress: t, goal, knots: trial.slice() }
    }
    consider(0, 0.75)
    if (best < 0.01) break
    if (norm < 0.04 || ref.end < -0.55) continue
    if (goal <= 0.25 && best > 0.2) {
      for (const back of [-0.7, -1.5]) {
        for (const shift of [0, 1, -1, 1.6, -1.6]) consider(shift, 1.15, back)
      }
    }
    const bends = lifting ? [0.55, 0.95, 1.25, 1.48, 1.72, 2.02] : [0.32, 0.65, 1, 1.35, 1.62, 1.94]
    for (const bend of bends) {
      for (const span of [0.64, 0.97, 1.27]) {
        consider(bend, span)
        consider(-bend, span)
      }
    }
  }
  return choice
}

// A robot can accelerate into the rollers after the pickup is already
// committed. Give faster traffic more lead time. For a slower crossing
// require a near-term threat so uncertainty alone won't send us sideways.
function closingOnLift(view: Estimate, q: Pose, yaw: number, front: number) {
  const x = q[3],
    z = q[4]
  for (const [i, track] of view.tracks.entries()) {
    if (abs(track.vx) <= abs(track.vz)) continue
    const dx = x - track.x,
      dz = z - track.z
    if (dx * Math.cos(yaw) + dz * Math.sin(yaw) >= 0) continue
    const closing = (dx * track.vx + dz * track.vz) / hypot(dx, dz)
    if (closing <= 1.5) continue
    const steps = closing > 2.35 ? 8 : 4
    for (let k = 1; k <= steps; k++) {
      const peer = view.predict(view.time + k * decisionPeriod)[i]
      if (reachGap(x, z, yaw, front, [peer]) < -0.06) return true
    }
  }
  return false
}

export class Passing {
  readonly path: RollingPlan
  readonly changes: Response[] = []
  readonly intents: Intent[] = []
  private current?: Intent
  private alternative?: Intent
  private next = 0
  private patience = 0
  private last?: Change
  constructor(base: Plan, from: number) {
    this.path = new RollingPlan(base, from)
  }
  get plan() {
    return this.path.current.plan
  }
  offset(now: number): Drift {
    const current = this.current
    if (!current) return zero
    const i = Math.floor((now - current.time + 1e-8) / interval)
    const a = current.knots[i],
      b = current.knots[i + 1]
    if (!a) return zero
    if (!b) return a
    const dt = now - current.time - i * interval
    return advance(a, (b.vx - a.vx) / interval, (b.vz - a.vz) / interval, dt)
  }
  rateAt(now: number) {
    if (!this.current) return
    const cursor = (now - this.current.time) / interval
    const i = Math.floor(cursor + 1e-8)
    const a = this.current.knots[i],
      b = this.current.knots[i + 1]
    if (!a || !b) return
    return a.rate + (b.rate - a.rate) * clamp(cursor - i, 0, 1)
  }
  update(now: number, progress: number, rate: number, observe: () => Estimate, measured?: Robot) {
    if (now + 1e-8 < this.next) return this.current?.goal ?? 1
    this.next = now + decisionPeriod
    const estimate = observe()
    const d = this.offset(now)
    const deviated = abs(d.x) + abs(d.z) + abs(d.vx) + abs(d.vz) > 1e-7
    const predict = projected(estimate.tracks, progress, rate)
    const revision = this.path.at(progress, predict)
    if (revision.change && revision.change !== this.last)
      this.changes.push({ time: now, change: revision.change })
    this.last = revision.change
    const p = this.plan
    const s = p.sample(progress)
    const i = p.phases.indexOf(s.phase)
    const next = p.phases[i + 1]
    const lifting =
      s.phase.name === 'Lift' &&
      s.held &&
      (p.incoming || (p.c.piece === 'cube' && p.c.source === 'floor')) &&
      next?.name === 'Tuck' &&
      p.phases[i + 2]?.name === 'Drive' &&
      (deviated || closingOnLift(estimate, s.q, s.yaw, toolFront(s.q, p.c, true)))
    // A blended departure starts moving while the last link is folding.
    // Respond to a nearby crossing before the formal Drive phase begins.
    const leaving =
      s.phase.name === 'Tuck' &&
      next &&
      ['Drive', 'To pickup', 'Return'].includes(next.name) &&
      (s.phase.speed(s.phase.end) > 0.01 || deviated) &&
      (deviated ||
        Array.from({ length: 6 }, (_, i) => (i + 1) * 0.1).some((dt) => {
          if (dt > s.phase.end - progress + 0.3) return false
          const { q, yaw } = reference(p, progress + dt)
          return trafficRisk({ x: q[3], z: q[4], yaw }, estimate.predict(now + dt)) < 0.04
        }))
    const drive = ['Drive', 'To pickup', 'Return', 'Strafe'].includes(s.phase.name)
    const driveIndex = lifting ? i + 2 : leaving ? i + 1 : i
    const stop =
      lifting || leaving || drive
        ? (p.phases[driveIndex + 1]?.approach?.stop ?? p.phases[driveIndex].end)
        : (s.phase.approach?.stop ?? progress)
    if (stop - progress > 0.08 && (estimate.tracks.length || deviated)) {
      const heading = p.sample(stop).yaw
      // Wheel odometry and the IMU report a shove before the next
      // camera frame. Start the next trial at the measured state so it
      // can take a different side instead of chasing a displaced target.
      let start = d
      if (measured && hypot(measured.x - s.q[3] - d.x, measured.z - s.q[4] - d.z) > 0.045) {
        const h = 0.003
        const a = p.sample(progress - h).q,
          b = p.sample(progress + h).q
        start = {
          x: measured.x - s.q[3],
          z: measured.z - s.q[4],
          vx: measured.vx - (rate * (b[3] - a[3])) / (2 * h),
          vz: measured.vz - (rate * (b[4] - a[4])) / (2 * h),
        }
      }
      const route =
        leaving || lifting
          ? undefined
          : detour(p, progress, rate, start, stop, estimate, interval, this.alternative)
      if (route && route === this.current) return route.goal
      this.alternative = route
      const chosen =
        route ?? maneuver(p, progress, rate, start, stop, heading, estimate, this.patience, lifting)
      if (chosen) {
        this.current = chosen
        this.intents.push(chosen)
        this.patience = clamp(this.patience + (chosen.goal < 0.34 ? 0.05 : -0.035), 0, 0.62)
        return chosen.goal
      }
      if (this.current && now < this.current.time + (this.current.knots.length - 1) * interval)
        return this.current.goal
    }
    // A cut can cancel the tail of a longer route. Record that decision
    // too, so scrubbing stops drawing the old bend at the same instant.
    if (this.current && now < this.current.time + (this.current.knots.length - 1) * interval)
      this.intents.push({ time: now, progress, goal: 1, knots: [] })
    this.current = undefined
    this.alternative = undefined
    this.patience = 0
    return 1
  }
}
