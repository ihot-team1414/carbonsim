// Predict the clearance of two oriented square bumpers on all four separating
// axes. A negative value means overlap. Distances are in metres.
import { BUMPER, clamp, extent, smooth, thrown, type Pose } from './kinematics'
import { type Base, dynamics, type Twist } from './physics'
import { detours } from './trafficSpline'
import { fieldClear } from './navigation'
import type { Request, Phase } from './motion'

const { abs, cos, sin, hypot, min, max } = Math
export const otherHalf = 0.41
export type Robot = Base & { vx: number; vz: number }
export type Forecast = (seconds: number) => Robot[]
export function clearance(a: Base, b: Base, half = BUMPER) {
  const dx = b.x - a.x,
    dz = b.z - a.z
  const overlap = abs(cos(a.yaw - b.yaw)) + abs(sin(a.yaw - b.yaw))
  const axis = (yaw: number) =>
    max(abs(dx * cos(yaw) + dz * sin(yaw)), abs(dx * sin(yaw) - dz * cos(yaw)))
  return max(axis(a.yaw) - half - otherHalf * overlap, axis(b.yaw) - otherHalf - half * overlap)
}
export function trafficRisk(robot: Base, others: Base[]) {
  let worst = 1
  for (const b of others) {
    if (abs(robot.x - b.x) > 2.3 || abs(robot.z - b.z) > 2.3) continue
    worst = min(worst, clearance(robot, b))
  }
  return worst
}
function deformation(leg: Phase, start: number, delay: number, bend: number, offset: number) {
  const end = leg.end + delay,
    span = end - start
  const a = leg.at(start),
    b = leg.at(leg.end)
  const dx = b[3] - a[3],
    dz = b[4] - a[4],
    scale = bend / max(0.001, hypot(dx, dz))
  // Ramp the time scale at the joins, then hold it constant through
  // midfield. A quintic across the entire leg puts almost twice the
  // average time penalty at its centre, causing a visible second brake.
  const ramp = min(0.85, span * 0.24)
  function elapsed(t: number) {
    if (delay <= 0.36) return t - delay * smooth(progress(t))
    const x = clamp(t - start, 0, span)
    const u = min(x, span - x, ramp) / ramp
    const edge = ramp * u ** 3 * (1 - 0.5 * u)
    const area = x < ramp ? edge : x > span - ramp ? span - ramp - edge : x - ramp / 2
    return t - (delay * area) / (span - ramp)
  }
  const progress = (t: number) => clamp((t - start) / span, 0, 1)

  const at = (t: number): Pose => {
    const u = progress(t),
      v = u + offset * u * (1 - u)
    const d = scale * (4 * v * (1 - v)) ** 3
    const q = leg.at(elapsed(t))
    return [q[0], q[1], q[2], q[3] - dz * d, q[4] + dx * d]
  }
  const speed = (t: number) => {
    if (t <= start) return leg.speed(t)
    if (t >= end) return leg.speed(leg.end)
    const a = at(t - 0.0001),
      b = at(t + 0.0001)
    return hypot(b[3] - a[3], b[4] - a[4]) / 0.0002
  }
  return {
    ...leg,
    at,
    speed,
    end,
    yaw: (t: number) => leg.yaw(elapsed(t)),
    avoidance: { bend, delay },
  }
}

// Keep the winning parameters, not a sampled trajectory. A replay uses the
// original drive clocks and the exact same continuous curves as the search.
type Adjustment = { from: number; until: number; amount: number; ox: number; oz: number }
type Curve =
  | { kind: 'bend'; delay: number; bend: number; offset: number }
  | { kind: 'launch'; delay: number; bend: number }
  | { kind: 'spline'; delay: number; bias: number; wait?: number }
export type Detour = { curve?: Curve; adjustment?: Adjustment; peak: number }

function launchCurve(leg: Phase, rest: Phase, delay: number, bend: number) {
  const base = {
    ...rest,
    end: rest.end + delay,
    at: (t: number) => rest.at(t - delay),
    speed: (t: number) => rest.speed(t - delay),
    yaw: (t: number) => rest.yaw(t - delay),
  }
  const p = deformation(base, rest.start + delay, 0, bend, 0)
  return { ...p, avoidance: { bend, delay: base.end - leg.end, fromRest: true } }
}
// Build against the actual departure epoch. Keep the waiting time
// separate from spline travel so worker replay reconstructs the same
// folded hold, moving start and obstacle samples.
function delayedDetour(leg: Phase, rest: Phase, wait: number, delay: number, predict: Forecast) {
  const build = detours(rest, rest.start, delay, (t) => predict(t + wait), otherHalf)
  return (bias: number) => {
    const p = build(bias)
    return {
      ...p,
      end: p.end + wait,
      at: (t: number) => p.at(t - wait),
      speed: (t: number) => p.speed(t - wait),
      yaw: (t: number) => p.yaw(t - wait),
      avoidance: { bend: p.avoidance.bend, delay: p.end + wait - leg.end, fromRest: true },
    }
  }
}
function adjust(leg: Phase, initial: Phase, { from, until, amount, ox, oz }: Adjustment) {
  const at = (t: number): Pose => {
    const q = initial.at(t)
    if (t <= from || t >= until) return q
    const u = (t - from) / (until - from)
    const d = amount * (4 * u * (1 - u)) ** 3
    return [q[0], q[1], q[2], q[3] + d * ox, q[4] + d * oz]
  }
  const speed = (t: number) => {
    if (t <= from || t >= until) return initial.speed(t)
    const a = at(t - 0.0001),
      b = at(t + 0.0001)
    return hypot(b[3] - a[3], b[4] - a[4]) / 0.0002
  }
  return {
    ...initial,
    at,
    speed,
    avoidance: { bend: amount, delay: initial.end - leg.end, ...initial.avoidance },
  }
}

export function replayDetours(
  predict: Forecast,
  routes: Record<string, Detour>,
): NonNullable<Request['coordinate']> {
  return (leg, _config, _clear, rest) => {
    const route = routes[leg.name]
    if (!route) return leg
    const { curve, adjustment, peak } = route
    let p = leg
    if (curve?.kind === 'bend')
      p = deformation(leg, leg.start, curve.delay, curve.bend, curve.offset)
    if (curve?.kind === 'spline')
      p =
        curve.wait === undefined
          ? detours(leg, leg.start, curve.delay, predict, otherHalf)(curve.bias)
          : delayedDetour(leg, rest!, curve.wait, curve.delay, predict)(curve.bias)
    if (curve?.kind === 'launch') p = launchCurve(leg, rest!, curve.delay, curve.bend)
    if (adjustment) p = adjust(leg, p, adjustment)
    return { ...p, peak, detour: route }
  }
}

export function routeTraffic(
  predict: Forecast,
  cursor = 0,
  extra = 0,
  limit = Infinity,
  maxWait?: number,
): NonNullable<Request['coordinate']> {
  // The first pass compares passages on the move. A long standing start
  // is useful only once we know the other passages are closed as well.
  const prompt = maxWait !== undefined
  return (leg, config, clear, rest) => {
    const start = max(leg.start, cursor),
      span = leg.end - start
    if (span < 0.95 || !['To pickup', 'Drive', 'Return'].includes(leg.name)) return leg
    const a = leg.at(start),
      b = leg.at(leg.end)
    if (hypot(a[3] - b[3], a[4] - b[4]) < 1.35) return leg
    const dt = 0.04
    // Reserve the pickup and initial tuck. A thrown cube is on the
    // floor, so the approach overlaps braking and we can leave sooner
    // than at the cube chute. Check the actual moving departure on
    // the next leg and again when validating the full cycle.
    const dwell =
      leg.name === 'Drive'
        ? 2.48
        : config.source === 'low'
          ? config.piece === 'cone' || thrown(config)
            ? 1.35
            : 1.8
          : config.source === 'high' && config.piece === 'cone'
            ? 3.9
            : 2.38
    const frames: Robot[][] = []
    const frame = (i: number) => (frames[i] ??= predict(start + i * dt))
    const target = { x: b[3], z: b[4], yaw: leg.yaw(leg.end) }
    function dockGap(end: number) {
      let gap = 1
      for (let i = Math.round((end - start) / dt); i * dt < end - start + dwell; i += 2)
        gap = min(gap, trafficRisk(target, frame(i)))
      return gap
    }
    let closest = 1,
      when = 0
    function gap(path: Phase, cutoff: number) {
      let result = 1
      // A coarse second difference rules out impossible turns before
      // paying for the dense motor and bumper checks.
      let last: Pose | undefined, prior: Pose | undefined
      for (let i = 0; start + i * dt < path.end; i++) {
        const t = start + i * dt,
          q = path.at(t),
          yaw = path.yaw(t)
        if (path !== leg) {
          if (!clear(q, yaw)) return -Infinity
          if (
            prior &&
            last &&
            hypot(q[3] - 2 * last[3] + prior[3], q[4] - 2 * last[4] + prior[4]) > 5.7 * dt * dt
          )
            return -Infinity
          prior = last
          last = q
        }
        const d = trafficRisk({ x: q[3], z: q[4], yaw }, frame(i))
        if (path === leg && d < closest) {
          closest = d
          when = (i * dt) / span
        }
        result = min(result, d)
        if (result < cutoff) return result
      }
      return result
    }
    const baseline = min(gap(leg, -Infinity), dockGap(leg.end))
    if (baseline > (prompt ? 0.06 : 0.11) && !(extra && leg.name === 'To pickup')) return leg
    let best = leg,
      bestGap = extra && leg.name === 'To pickup' ? -1 : baseline
    const fine: Robot[][] = []
    function tryRoute(p: Phase, dock: number, curve?: Curve, adjustment?: Adjustment) {
      if (dock <= bestGap) return false
      const risk = min(dock, gap(p, bestGap))
      if (risk <= bestGap) return false
      let peak = 0,
        margin = risk
      let prev: Pose | undefined
      let index = 0
      for (let t = start + 0.005; t < p.end; t += 0.01) {
        const q = p.at(t),
          yaw = p.yaw(t)
        if (!clear(q, yaw)) return false
        const h = 0.005,
          lo = p.at(t - h),
          hi = p.at(t + h)
        if (hypot(hi[3] - 2 * q[3] + lo[3], hi[4] - 2 * q[4] + lo[4]) > 5.7 * h * h) return false
        const left = p.yaw(t - h),
          right = p.yaw(t + h)
        if (prev && hypot(q[3] - 2 * lo[3] + prev[3], q[4] - 2 * lo[4] + prev[4]) > 5.7 * h * h)
          return false
        prev = q
        if (!clear(lo, left)) return false
        // A bumper can clip a guard between two motor samples.
        for (const u of [t - h / 2, t + h / 2]) if (!clear(p.at(u), p.yaw(u))) return false
        const f = dynamics(
          config,
          leg.loaded,
          lo,
          q,
          hi,
          h,
          yaw,
          (right - left) / (2 * h),
          (right + left - 2 * yaw) / (h * h),
        )
        if (f.usage > 0.997 || abs(right + left - 2 * yaw) > 8.01 * h * h) return false
        peak = max(peak, f.usage)
        margin = min(margin, trafficRisk({ x: q[3], z: q[4], yaw }, (fine[index++] ??= predict(t))))
        if (margin <= bestGap) return false
      }
      best = { ...p, peak, detour: { curve, adjustment, peak } }
      bestGap = margin
      return bestGap >= (prompt ? 0.03 : 0.042)
    }
    // Test spatial alternatives at the original arrival time first. A
    // blocked destination also needs a later, clear manipulation window.
    const offset = clamp((0.5 - when) * 3, -0.75, 0.75)
    // Only when the through-route is blocked, check later departure
    // slots from a folded stop. Never insert a stop into moving traffic.
    // Continue scanning where the previous arrival window stopped.
    // Once the launch pose is occupied, a longer hold is unsafe too.
    let departure = 0,
      safeUntil = -1
    function launch(until: number) {
      if (!rest || (cursor > 0 && cursor > rest.start - 0.84)) return false
      const q = rest.at(rest.start)
      const origin = { x: q[3], z: q[4], yaw: rest.yaw(rest.start) }
      // Include the preceding retract at the grid, or the lost tuck
      // overlap when leaving pickup. Neither earns a fresh wait budget.
      const spent = leg.name === 'To pickup' ? rest.start : rest.end - leg.end
      const cap = maxWait === undefined ? 4.4 : max(0, maxWait - spent)
      while (departure * dt <= cap && rest.end + departure * dt - leg.end <= min(limit, until)) {
        const i = departure++
        const delay = i * dt
        if (trafficRisk(origin, frame(i)) < 0.05) {
          departure = Infinity
          break
        }
        safeUntil = delay
        if (i % 3 || (leg.name === 'To pickup' && rest.end + delay - leg.end < extra)) continue
        const dock = dockGap(rest.end + delay)
        if (dock < 0.04) continue
        for (const bend of [0, 0.45, -0.45, 0.85, -0.85]) {
          if (tryRoute(launchCurve(leg, rest, delay, bend), dock, { kind: 'launch', delay, bend }))
            return true
        }
      }
      return false
    }
    function splineFromRest(stop: Phase, wait: number, travel: number, dock: number) {
      const build = delayedDetour(leg, stop, wait, travel, predict)
      for (const bias of [0, 1.55, -1.55]) {
        if (tryRoute(build(bias), dock, { kind: 'spline', delay: travel, bias, wait })) return true
      }
      return false
    }
    const foldedStart = prompt && !cursor && rest && leg.end < rest.end ? rest : undefined
    const windows = [0, 0.18, 0.36, 0.59, 0.88, 1.23, 1.65, 2.15, 2.75, 3.5, 4.4]
    // If the first two arrival windows are occupied, optimize a longer
    // pass. The same curvature, bumper and voltage constraints still apply.
    if (extra >= 4.4) windows.push(4.65, 4.95, 5.4, 5.95, 6.55, 7.25)
    // A grid occupied through several crossings can still be reached
    // from the shelf. Extend travel only, never the standing-start cap.
    if (extra > 4.4) windows.push(7.75, 8.4, 9.15, 9.95)
    for (const delay of windows) {
      if (delay >= (prompt ? 0.88 : 0.59) && launch(delay + min(0.35, delay * 0.25))) return best
      if (delay > limit) break
      if (leg.name === 'To pickup' && delay < extra) continue
      const dock = dockGap(leg.end + delay)
      if (dock <= bestGap || dock < 0.035) continue
      // If a simple bend cannot get through at speed, reserve a short
      // steering allowance and spend the rest of the slack at launch.
      if (!cursor && rest && delay >= 0.88) {
        const travel = 0.42
        const wait = leg.end + delay - rest.end - travel
        if (wait >= 0 && safeUntil >= wait && splineFromRest(rest, wait, travel, dock)) return best
      }
      if (delay < span * 0.65)
        for (const bend of [0.42, -0.42, 0.84, -0.84, 1.28, -1.28, 1.7, -1.7, 2.1, -2.1]) {
          for (const skew of abs(offset) > 0.18 ? [0, offset] : [0]) {
            if (
              tryRoute(deformation(leg, start, delay, bend, skew), dock, {
                kind: 'bend',
                delay,
                bend,
                offset: skew,
              })
            )
              return best
          }
        }
      if (span + delay > 1.8) {
        const build = detours(leg, start, delay, predict, otherHalf)
        for (const bias of [0, 1.55, -1.55, 3, -3]) {
          if (tryRoute(build(bias), dock, { kind: 'spline', delay, bias })) return best
        }
      }
      if (
        delay > 0 &&
        delay < span * 0.65 &&
        tryRoute(deformation(leg, start, delay, 0, 0), dock, {
          kind: 'bend',
          delay,
          bend: 0,
          offset: 0,
        })
      )
        return best
      // If moving while the arm folds commits us to a blocked crossing,
      // steer from rest as soon as it folds. Keep the same arrival.
      if (foldedStart && safeUntil >= 0 && bestGap < 0.015 && delay <= 2.75) {
        const travel = leg.end + delay - foldedStart.end
        if (travel > 0.2 && splineFromRest(foldedStart, 0, travel, dock)) return best
      }
    }
    // A corner may still graze the chosen curve in a narrow lane.
    // Refine locally in both field axes with zero derivatives at the joins.
    if (bestGap < 0.035 && bestGap > -0.28 && !Number.isFinite(limit)) {
      const initial = best,
        end = initial.end,
        dock = dockGap(end)
      let at = start,
        low = 1
      for (let i = 0; start + i * dt < end; i++) {
        const t = start + i * dt,
          q = initial.at(t)
        const g = trafficRisk({ x: q[3], z: q[4], yaw: initial.yaw(t) }, frame(i))
        if (g < low) {
          low = g
          at = t
        }
      }
      if (dock > 0.015)
        for (const range of [1.35, 0.88, 1.9]) {
          const from = max(start, at - range),
            until = min(end, at + range)
          if (until - from < 0.65) continue
          for (let j = 0; j < 12; j++) {
            const angle = (Math.PI * j) / 6,
              ox = cos(angle),
              oz = sin(angle)
            for (const amount of [0.07, 0.16, 0.29, 0.46]) {
              const adjustment = { from, until, amount, ox, oz }
              if (
                tryRoute(adjust(leg, initial, adjustment), dock, initial.detour?.curve, adjustment)
              )
                return best
            }
          }
        }
    }
    return best
  }
}

// Share one 1.6 s replay forecast across all candidate velocities. Only
// the local chassis is integrated. The replay clock and peers stay untouched.
export function steer(
  robot: Base,
  twist: Twist,
  command: Twist,
  predict: Forecast,
  accel = 5.7,
): Twist {
  const dt = 0.05
  const future = Array.from({ length: 32 }, (_, i) => predict((i + 1) * dt))
  const speed = hypot(command.vx, command.vz)
  const margin = speed ? 0.22 : 0.065
  let best = Infinity,
    choice = command
  let threat: Robot | undefined

  function consider(vx: number, vz: number, cost: number, hold = future.length) {
    if (cost >= best) return
    let { x, z, yaw } = robot
    let { vx: u, vz: w, omega } = twist
    let worst = 0
    for (let i = 0; i < future.length; i++) {
      const bots = future[i]
      const dx = (i < hold ? vx : command.vx) - u,
        dz = (i < hold ? vz : command.vz) - w
      const k = min(1, (accel * dt) / max(1e-8, hypot(dx, dz)))
      const du = dx * k,
        dw = dz * k
      const turn = clamp(command.omega - omega, -8 * dt, 8 * dt)
      const angle = yaw + (omega + turn / 2) * dt
      if (fieldClear(x, z, extent(angle))) {
        yaw = angle
        omega += turn
      } else omega = 0
      // A wall can stop one component while the other keeps sliding.
      const edge = extent(yaw)
      let nx = x + (u + du / 2) * dt,
        nz = z + (w + dw / 2) * dt
      u += du
      w += dw
      if (!fieldClear(nx, nz, edge)) {
        if (fieldClear(x, nz, edge)) {
          nx = x
          u = 0
        } else if (fieldClear(nx, z, edge)) {
          nz = z
          w = 0
        } else {
          nx = x
          nz = z
          u = w = 0
        }
      }
      x = nx
      z = nz
      const pose = { x, z, yaw }
      const gap = trafficRisk(pose, bots)
      const danger = max(0, margin - gap)
      if (!speed && best === Infinity && danger > worst && gap < 0)
        threat = bots.find((b) => clearance(pose, b) === gap)
      // Penalize the deepest excursion as well as time spent too close.
      worst = max(worst, danger)
      cost += 14 * danger * danger
      if (cost + 90 * worst * worst >= best) return
    }
    cost += 90 * worst * worst
    // Leave a clear manual command untouched. On a detour, measure actual
    // forward progress after acceleration and any sliding along the rails.
    if (speed && cost) {
      const advance = (x - robot.x) * command.vx + (z - robot.z) * command.vz
      cost += max(0, 1 - advance / (speed * speed * dt * future.length))
    }
    if (cost >= best) return
    best = cost
    choice = { vx, vz, omega: command.omega }
  }

  consider(command.vx, command.vz, 0)
  if (!best) return command
  if (!speed) {
    // Step across the incoming path instead of running ahead of a slow
    // peer. A close, stationary neighbour alone should never cause drift.
    if (!threat) return command
    const heading = Math.atan2(threat.vz, threat.vx)
    for (const v of [0.45, 0.85, 1.25, 1.7])
      for (let i = 0; i < 16; i++) {
        const a = heading + (i * Math.PI) / 8
        consider(v * cos(a), v * sin(a), 0.035 * v * v + 0.2 * cos(a - heading) ** 2)
      }
  } else {
    // Prefer the side we're already moving toward when both lanes are open.
    const lateral = clamp((twist.vz * command.vx - twist.vx * command.vz) / (speed * speed), -1, 1)
    function turn(u: number, w: number, cost: number, hold: number) {
      consider(
        u * command.vx - w * command.vz,
        u * command.vz + w * command.vx,
        cost + 0.4 * max(0, -w * lateral),
        hold,
      )
    }
    const angles = [
      0, 0.08, 0.16, 0.24, 0.32, 0.42, 0.52, 0.65, 0.8, 1, 1.2, 1.4,
      Math.PI / 2, 1.85, 2.2, 2.6, Math.PI,
    ]
    for (const scale of [1, 0.8, 0.55, 0.3, 0]) {
      // Try a full-speed swerve for 300 or 600 ms followed by the driver's
      // heading. A sustained turn may miss a gap that a short turn clears.
      const holds = scale === 1 ? [6, 12, future.length] : [future.length]
      for (const a of angles) {
        if (!scale && a) break
        if (!a && scale === 1) continue
        const u = scale * cos(a),
          w = scale * sin(a)
        // Penalize lost speed squared, then turns past 60 degrees. When
        // the lane is sealed, braking beats driving sideways or backwards.
        const cost = 0.9 * (1 - scale * scale) + 0.22 * a * a + max(0, 0.5 * scale - u)
        if (cost >= best) break
        for (const hold of holds) {
          turn(u, w, cost, hold)
          if (a && a !== Math.PI) turn(u, -w, cost, hold)
        }
      }
    }
  }
  return choice
}
