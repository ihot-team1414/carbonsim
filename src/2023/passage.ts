import { sweptClear } from './approach'
import { clearance, trafficRisk, type Robot } from './avoidance'
import { stations } from './fieldLayout'
import { BUMPER, DRIVE_ACCEL, clamp, extent, thrown, type Pose } from './kinematics'
import { blocked, floorClear, type Plan } from './motion'
import { clearSegment, fieldClear, lanePath } from './navigation'
import type { Intent } from './passing'
import { horizon, type Estimate } from './perception'
import { swerve, weights } from './physics'
import { terrainPose } from './terrain'

const { abs, ceil, hypot, max, min } = Math
const station = stations[0]
const laneOf = (z: number) => (abs(z - station.z) < station.halfWidth ? 4 : z < station.z ? 2 : 3)
type Drift = Pick<Robot, 'x' | 'z' | 'vx' | 'vz'>
type Knot = Intent['knots'][number]

function reference(p: Plan, t: number) {
  const phase = p.phases.find((s) => t < s.end) ?? p.phases.at(-1)!
  return { q: phase.at(t), yaw: phase.yaw(t), phase }
}

function velocity(p: Plan, k: Knot) {
  const h = 0.002
  const a = reference(p, k.t - h),
    b = reference(p, k.t + h)
  const scale = k.rate / (2 * h)
  return {
    vx: k.vx + scale * (b.q[3] - a.q[3]),
    vz: k.vz + scale * (b.q[4] - a.q[4]),
    omega: scale * (b.yaw - a.yaw),
  }
}

// Recheck the route as each camera frame arrives. A distant glancing
// prediction can move by half a metre before the next steering decision.
function stillClear(p: Plan, prior: Intent, start: Knot, view: Estimate, dt: number, slack = 0.04) {
  const j = Math.round((view.time - prior.time) / dt)
  const a = prior.knots[j]
  if (
    !a ||
    !prior.knots[j + 1] ||
    abs(a.t - start.t) > 0.005 ||
    abs(a.rate - start.rate) > 0.01 ||
    hypot(a.x - start.x, a.z - start.z) > slack
  )
    return false
  const firstX = reference(p, start.t).q[3] + start.x
  for (let i = j + 2; i < prior.knots.length && (i - j) * dt <= horizon; i += 2) {
    const k = prior.knots[i],
      { q, yaw } = reference(p, k.t)
    const robot = { x: q[3] + k.x, z: q[4] + k.z, yaw }
    const ahead = (i - j) * dt
    for (const b of view.predict(view.time + ahead)) {
      const following = b.vx * (robot.x - firstX) > 0
      const margin = following
        ? 0.045 - 0.55 * max(0, ahead - 0.85)
        : 0.04 - 0.57 * max(0, ahead - 0.87)
      if (clearance(robot, b) < margin) return false
    }
  }
  return true
}

/** How far behind a route the wheels can be and still catch up with it. */
export const catchUp = 0.3

// Use the same station passages as the departure solver. Reserve a change
// of passage for a substantial obstruction near a guard. Transverse
// crossings and faster traffic driving away can use the local controller.
export function detour(
  p: Plan,
  t: number,
  rate: number,
  d: Drift,
  stop: number,
  view: Estimate,
  dt: number,
  prior?: Intent,
): Intent | undefined {
  const first = { ...d, t, rate }
  const keep = (slack?: number) => prior && stillClear(p, prior, first, view, dt, slack)
  if (keep()) return prior
  // Wheels run a little late up a ramp. Between the guards it is too late to
  // choose again, and turning back costs far more than catching up.
  return search(p, first, stop, view, dt) ?? (keep(catchUp) ? prior : undefined)
}

function search(
  p: Plan,
  first: Knot,
  stop: number,
  view: Estimate,
  dt: number,
): Intent | undefined {
  const { t, rate, ...d } = first
  const start = reference(p, t)
  if ((p.c.passage && p.c.passage !== 'auto') || p.req.lanes?.[start.phase.name] !== undefined)
    return
  // A large longitudinal offset means our nominal arrival is stale.
  // Let the current correction finish before comparing its gate time.
  if (!view.tracks.length || stop - t < 0.85 || start.phase.approach || abs(d.x) > 1.5 * BUMPER)
    return
  const finish = reference(p, stop)
  const x = start.q[3] + d.x,
    z = start.q[4] + d.z
  const sign = Math.sign(finish.q[3] - x)
  if (
    sign * (station.x - x) < station.guardHalfLength + extent(start.yaw) ||
    sign * (finish.q[3] - station.x) < 1.1 ||
    sign * (station.x - reference(p, min(stop, t + horizon)).q[3]) > 1.7
  )
    return

  const peers: Robot[][] = []
  let lane = 0,
    gap = 0.02
  for (let i = 1; i <= Math.round(horizon / dt); i++) {
    const { q, yaw } = reference(p, min(stop, t + i * dt))
    if (abs(q[3] - station.x) > 1.8) continue
    const others = (peers[i] = view.predict(view.time + i * dt))
    for (const [j, b] of others.entries()) {
      const track = view.tracks[j]
      // A robot parked at the next dock can close the way in from the grid as well.
      const ahead = sign * (station.x - b.x)
      const reach = ahead > 0 && hypot(track.vx, track.vz) < 0.3 ? 2.3 : 1.35
      if (abs(ahead) > reach || sign * track.vx > 1.3 || abs(track.vz) > 1.55) continue
      const distance = clearance({ x: q[3], z: q[4], yaw }, b)
      if (distance >= gap) continue
      gap = distance
      lane = laneOf(q[4])
    }
  }
  // A stopped robot just past the mouth of the cable lane can trap us
  // against the guard. Compare other passages before committing to it.
  if (!lane && sign > 0 && finish.q[4] < station.z - 1 && abs(d.x) < 0.28) {
    const queued = view.tracks.some(
      (b) =>
        b.x > station.x + 0.5 &&
        b.z < station.z - 0.3 &&
        b.z > station.z - 2.7 &&
        abs(b.z - finish.q[4]) < 1.15 &&
        abs(b.vx) < 1.5,
    )
    if (queued) lane = 2
  }
  if (!lane) return
  for (let i = 1; i <= Math.round(horizon / dt); i++) peers[i] ??= view.predict(view.time + i * dt)

  // Start the new spline at the projected braking point. Superimpose
  // the remaining braking motion so position and velocity match now.
  // Overlap the two ramps to keep rolling into the other passage.
  const initial = velocity(p, first),
    { vx, vz } = initial
  const brake = hypot(vx, vz) / 4.05
  const delay = max(0, brake - 0.9)
  const from: Pose = [
    start.q[0],
    start.q[1],
    start.q[2],
    x + (vx * brake) / 2,
    z + (vz * brake) / 2,
  ]
  if (sign * (station.x - from[3]) < station.guardHalfLength + 0.52) return
  const floor = !!p.incoming || p.c.source === 'floor' || thrown(p.c)
  const mass = weights(p.c, start.phase.loaded).reduce((a, b) => a + b, 0)
  let best = Infinity,
    choice: Intent | undefined

  function consider(at: (u: number) => Pose, n: number, passage: number) {
    // The area under this piecewise linear rate must equal the remaining
    // nominal time. Ramp smoothly from the current rate back to full speed at the dock.
    const ramp = min(10, Math.floor(n / 3))
    const cruise = ((stop - t) / dt - (ramp * (rate + 1)) / 2) / (n - ramp)
    if (cruise < 0.18 || cruise > 1) return
    const rateAt = (j: number) =>
      cruise + (rate - cruise) * max(0, 1 - j / ramp) + (1 - cruise) * max(0, 1 - (n - j) / ramp)
    const knots = [first]
    let cost = n * dt,
      prev = initial
    let px = x,
      pz = z,
      radius = extent(start.yaw)
    let beforeX = d.x + (d.vx * dt) / 2,
      beforeZ = d.z + (d.vz * dt) / 2
    for (let i = 1; i <= n; i++) {
      const a = knots[i - 1]
      const rate = rateAt(i)
      const u = a.t + (dt * (a.rate + rate)) / 2
      const { q, yaw, phase } = reference(p, u)
      // The previous and next half-step offsets determine both position
      // and velocity. This integrates exactly under Passing.offset's
      // constant acceleration, including a zero-drift handoff at the end.
      let afterX = 0,
        afterZ = 0
      if (i < n - 2) {
        const m = (i + 0.5) * dt
        const line = at(clamp((m - delay) / (dt * n - delay), 0, 1))
        const base = reference(p, u + (dt * (3 * rate + rateAt(i + 1))) / 8).q
        const slide = brake ? max(0, brake - m) ** 2 / (2 * brake) : 0
        // A flush dock has no tolerance for rounding across the rail.
        const margin = 0.009 * Math.sin(Math.PI * min(1, (n - i - 0.5) / 10)) ** 2
        afterX = line[3] - vx * slide - base[3] - sign * margin
        afterZ = line[4] - vz * slide - base[4]
      }
      const k = {
        t: u,
        rate,
        x: (beforeX + afterX) / 2,
        z: (beforeZ + afterZ) / 2,
        vx: (afterX - beforeX) / dt,
        vz: (afterZ - beforeZ) / dt,
      }
      beforeX = afterX
      beforeZ = afterZ
      const x = q[3] + k.x,
        z = q[4] + k.z
      const r =
        extent(yaw) + min(0.009, 0.02 * hypot(x - finish.q[3], z - finish.q[4]), hypot(k.x, k.z))
      if (
        !fieldClear(x, z, r) ||
        !clearSegment(px, pz, radius, x, z, r) ||
        (floor && !phase.loaded && !floorClear(p.c, x, z, yaw, p.incoming))
      )
        return

      const v = velocity(p, k),
        speed = hypot(v.vx, v.vz)
      const ax = (v.vx - prev.vx) / dt,
        az = (v.vz - prev.vz) / dt,
        alpha = (v.omega - prev.omega) / dt
      // Leave spare wheel voltage for acceleration peaks inside each sample.
      if (
        speed > 4.8 ||
        hypot(ax, az) > DRIVE_ACCEL - 0.2 ||
        abs(alpha) > 7.85 ||
        swerve(v, yaw, ax, az, mass, alpha).some((w) => w.usage > 0.97)
      )
        return
      if (phase.approach) {
        const pose: Pose = [q[0], q[1], q[2], x, z]
        if (
          blocked(pose, p.c, phase.loaded, true, 0.002) ||
          !sweptClear(
            pose,
            p.c,
            phase.loaded,
            finish.yaw,
            yaw,
            speed,
            terrainPose(x, z, yaw),
            peers[i],
          )
        )
          return
      }
      if (peers[i]) {
        const robot = { x, z, yaw }
        const gap = trafficRisk(robot, peers[i])
        if (gap < -0.12 || peers[i].some((b) => clearance(robot, b) < 0.12)) return
        cost += max(0, 0.12 - gap) * dt * 4
      }
      knots.push(k)
      prev = v
      px = x
      pz = z
      radius = r
    }
    if (cost >= best) return
    best = cost
    choice = { time: view.time, progress: t, goal: 1, passage, knots }
  }

  const cone = p.c.piece === 'cone' && t >= p.grab
  const beside = lane === 2 ? 3 : 2
  for (const next of lane === 4 ? [3, 2] : cone ? [beside] : [4, beside]) {
    // A stationary blocker occupies a passage even if we would not
    // reach it before this forecast expires.
    if (
      view.tracks.some(
        (b) => abs(b.x - station.x) < 1.1 && laneOf(b.z) === next && hypot(b.vx, b.vz) < 0.65,
      )
    )
      continue
    let path
    try {
      path = lanePath(from, finish.q, false, next, 0, undefined, cone)
    } catch {
      // The divider can block this entrance from the measured position.
      continue
    }
    if (!path) continue
    for (const scale of [1.055, 1.11, 1.22]) {
      const n = ceil(max(stop - t, delay + scale * path.minTime) / dt)
      if (n * dt >= best || n * dt > stop - t + 3) break
      consider(path.interpolate, n, next)
    }
  }
  return choice
}
