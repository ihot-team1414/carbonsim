// Predict the clearance of two oriented square bumpers on all four separating
// axes. A negative value means overlap. Distances are in metres.
import { BUMPER, DRIVE_ACCEL, clamp, extent } from './kinematics'
import { type Base, type Twist } from './physics'
import { fieldClear } from './navigation'

const { abs, cos, sin, hypot, min, max } = Math
export const otherHalf = 0.41
export type Robot = Base & { vx: number; vz: number; uncertainty?: number }
export type Forecast = (seconds: number) => Robot[]
export function clearance(a: Base, b: Base, half = BUMPER) {
  const dx = b.x - a.x,
    dz = b.z - a.z
  const overlap = abs(cos(a.yaw - b.yaw)) + abs(sin(a.yaw - b.yaw))
  const axis = (yaw: number) =>
    max(abs(dx * cos(yaw) + dz * sin(yaw)), abs(dx * sin(yaw) - dz * cos(yaw)))
  return max(axis(a.yaw) - half - otherHalf * overlap, axis(b.yaw) - otherHalf - half * overlap)
}
export function trafficRisk(robot: Base, others: (Base & { uncertainty?: number })[]) {
  let worst = 1
  for (const b of others) {
    if (abs(robot.x - b.x) > 2.3 || abs(robot.z - b.z) > 2.3) continue
    worst = min(worst, clearance(robot, b) - (b.uncertainty ?? 0))
  }
  return worst
}

// Evaluate candidate Live commands against the same short observation
// forecast. The command never sees the replay clock.
export function steer(
  robot: Base,
  twist: Twist,
  command: Twist,
  predict: Forecast,
  accel = DRIVE_ACCEL,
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
        threat = bots.find((b) => clearance(pose, b) - (b.uncertainty ?? 0) === gap)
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
      0,
      0.08,
      0.16,
      0.24,
      0.32,
      0.42,
      0.52,
      0.65,
      0.8,
      1,
      1.2,
      1.4,
      Math.PI / 2,
      1.85,
      2.2,
      2.6,
      Math.PI,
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
